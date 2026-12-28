import type * as Builder from "ot-builder";
import type { Ot } from "ot-builder";
import { cmapFormats } from "./font/cmap";
import type { Font } from "./font/font";
import { emptyTruncatedTables, sfntTable, withTable } from "./font/sfnt";

const BMP_END = 0xff_ff;
const OS2_FIRST_CHAR_INDEX = 64;
const OS2_UNICODE_RANGE_2 = 46;

/** A format 12 group maps a consecutive run of code points to consecutive glyph IDs. */
function fullEncoding(
  points: readonly number[],
  glyphFor: (cp: number) => number | undefined,
): Buffer {
  const data = Buffer.alloc(16 + 12 * points.length);
  data.writeUInt16BE(12);
  let length = 16;
  let lastCode = -1;
  let lastGlyph = -1;
  for (const cp of points) {
    const id = glyphFor(cp);
    if (id) {
      if (length === 16 || cp !== lastCode + 1 || id !== lastGlyph + 1) {
        data.writeUInt32BE(cp, length);
        data.writeUInt32BE(id, length + 8);
        length += 12;
      }
      data.writeUInt32BE(cp, length - 8);
      lastCode = cp;
      lastGlyph = id;
    }
  }
  data.writeUInt32BE(length, 4);
  data.writeUInt32BE((length - 16) / 12, 12);
  return data.subarray(0, length);
}

/** HarfBuzz subsetting can drop the entire nominal map for an unsupported encoding record.
 * Preserve the original glyph IDs and format 14 before any axis or glyph selection.
 */
export function prepareSubsetCmap(sfnt: Uint8Array, font: Font): Uint8Array {
  const data = sfntTable(sfnt, "cmap");
  if (!data) {
    return sfnt;
  }
  const { normalize, variants } = cmapFormats(data);
  if (!normalize) {
    return sfnt;
  }
  const full = fullEncoding(font.codePoints, font.glyphForCodePoint);
  return withTable(emptyTruncatedTables(sfnt), "cmap", fullCmap(full, variants));
}

function mergedEncoding(font: Ot.Font, cmap: Ot.Cmap.Table): Buffer {
  const order = font.glyphs.decideOrder();
  const points = Array.from(cmap.unicode.entries(), ([cp]) => cp).toSorted((a, b) => a - b);
  return fullEncoding(points, (cp) => {
    const glyph = cmap.unicode.get(cp);
    return glyph && order.reverse(glyph);
  });
}

/**
 * The format 4 optimizer repeatedly copies the glyph array for a run of aliases.
 * Once aliases alone could fill half the 64 KiB table, emit format 12 directly.
 * The writer still computes OS/2 ranges and encodes the variation sequences.
 */
export function writeMergedFont(font: Ot.Font, { FontIo, Ot }: typeof Builder): Ot.Sfnt {
  const { cmap } = font;
  const aliasLimit = 16_384;
  if (!cmap || cmap.unicode.size <= font.glyphs.decideOrder().length + aliasLimit) {
    const result = FontIo.writeFont(font);
    fixLargeCmap(result, font);
    return result;
  }
  const sample = new Ot.Cmap.Table();
  sample.vs = cmap.vs;
  // Keep both ends of each run for the first and last character indices.
  // OS/2 Unicode blocks start on 16-code-point boundaries.
  for (const [cp, glyph] of cmap.unicode.entries()) {
    if (cp % 16 === 0 || !cmap.unicode.get(cp - 1) || !cmap.unicode.get(cp + 1)) {
      sample.unicode.set(cp, glyph);
    }
  }
  const result = FontIo.writeFont({ ...font, cmap: sample });
  const encoded = result.tables.get("cmap");
  const variants = encoded && cmapFormats(encoded).variants;
  result.tables.set("cmap", fullCmap(mergedEncoding(font, cmap), variants));
  return result;
}

/**
 * The writer packs one subtable per format, sharing offsets across platforms. A sparse
 * BMP union can overflow format 4's uint16 length. Even with a valid format 12 beside it,
 * browsers reject the whole cmap. Keep only the full encoding and any variation sequences.
 */
function fixLargeCmap(result: Ot.Sfnt, font: Ot.Font): void {
  const data = result.tables.get("cmap");
  if (!data || data.length <= BMP_END || !font.cmap) {
    return;
  }
  const offsets = new Map<number, number>();
  for (let i = 0; i < data.readUInt16BE(2); i++) {
    const offset = data.readUInt32BE(8 + 8 * i);
    offsets.set(data.readUInt16BE(offset), offset);
  }
  const bmp = offsets.get(4);
  if (bmp === undefined) {
    return;
  }
  const next = Math.min(data.length, ...[...offsets.values()].filter((offset) => offset > bmp));
  if (next - bmp <= BMP_END) {
    return;
  }
  const full = offsets.get(12);
  const vs = offsets.get(14);
  const unicode =
    full === undefined
      ? mergedEncoding(font, font.cmap)
      : data.subarray(full, full + data.readUInt32BE(full + 4));
  const variants = vs === undefined ? undefined : data.subarray(vs, vs + data.readUInt32BE(vs + 2));
  result.tables.set("cmap", fullCmap(unicode, variants));
}

function fullCmap(unicode: Buffer, variants?: Uint8Array): Buffer {
  const count = variants ? 3 : 2;
  const directory = Buffer.alloc(4 + 8 * count);
  directory.writeUInt16BE(count, 2);
  // Unicode, full repertoire
  directory.writeUInt16BE(4, 6);
  directory.writeUInt32BE(directory.length, 8);
  if (variants) {
    // Unicode variation sequences
    directory.writeUInt16BE(5, 14);
    directory.writeUInt32BE(directory.length + unicode.length, 16);
  }
  // Windows, full repertoire
  directory.writeUInt16BE(3, directory.length - 8);
  directory.writeUInt16BE(10, directory.length - 6);
  directory.writeUInt32BE(directory.length, directory.length - 4);
  return Buffer.concat(variants ? [directory, unicode, variants] : [directory, unicode]);
}

/**
 * The writer wraps usFirstCharIndex and tests surrogate code units for bit 57.
 * https://learn.microsoft.com/typography/opentype/spec/os2#usfirstcharindex
 */
export function fixSupplementaryCoverage(os2: Buffer | undefined, first: Font, second: Font): void {
  const last = Math.max(first.codePoints.at(-1) ?? 0, second.codePoints.at(-1) ?? 0);
  if (!os2 || last <= BMP_END) {
    return;
  }
  // Bit 57 is bit 25 of the second big-endian uint32.
  os2[OS2_UNICODE_RANGE_2] |= 0x02;
  const start = Math.min(first.codePoints[0] ?? Infinity, second.codePoints[0] ?? Infinity);
  if (start > BMP_END) {
    os2.writeUInt16BE(BMP_END, OS2_FIRST_CHAR_INDEX);
  }
}

/**
 * Let ot-builder read only format 14. Its format 4 decoder adds idDelta to zero
 * glyph array entries, which can fail before HarfBuzz's nominal map takes over.
 * Keep the original subtable offsets when shortening the directory.
 * https://learn.microsoft.com/typography/opentype/spec/cmap#format-4-segment-mapping-to-delta-values
 */
function variationCmap(data: Buffer): Buffer {
  const count = data.readUInt16BE(2);
  for (let i = 0; i < count; i++) {
    const entry = 4 + 8 * i;
    const offset = data.readUInt32BE(entry + 4);
    if (
      data.readUInt16BE(offset) === 14 &&
      data.readUInt16BE(entry) === 0 &&
      data.readUInt16BE(entry + 2) === 5
    ) {
      const result = Buffer.from(data);
      result.writeUInt16BE(1, 2);
      data.copy(result, 4, entry, entry + 8);
      return result;
    }
  }
  const header = Buffer.from(data.subarray(0, 4));
  header.writeUInt16BE(0, 2);
  return header;
}

/** Explicit variants already point to glyphs. Default ranges need the nominal map first. */
function restoreDefaults(cmap: Ot.Cmap.Table, data: Buffer, offset: number): void {
  const count = data.readUInt32BE(offset + 6);
  for (let i = 0; i < count; i++) {
    const record = offset + 10 + 11 * i;
    const selector = data.readUIntBE(record, 3);
    const defaults = data.readUInt32BE(record + 3);
    const ranges = defaults ? data.readUInt32BE(offset + defaults) : 0;
    for (let j = 0; j < ranges; j++) {
      const range = offset + defaults + 4 + 4 * j;
      const start = data.readUIntBE(range, 3);
      const end = start + data.readUInt8(range + 3);
      for (let cp = start; cp <= end; cp++) {
        const glyph = cmap.unicode.get(cp);
        if (glyph) {
          cmap.vs.set(cp, selector, glyph);
        }
      }
    }
  }
}

/** Use HarfBuzz's nominal map for both generated glyph names and Unicode coverage. */
export function readUnicodeFont(
  original: Ot.Sfnt,
  source: Font,
  { FontIo, Ot }: typeof Builder,
): Ot.Font {
  const data = original.tables.get("cmap");
  if (!data) {
    throw new Error("Missing cmap");
  }
  const variations = variationCmap(data);
  const tables = new Map(original.tables).set("cmap", variations);
  const standard = new Ot.StandardGlyphNamer();
  const namer: Ot.GlyphNamer = {
    nameGlyph({ post, encoding }, gid, glyph) {
      // The standard namer searches from suffix 2 for every repeated post name.
      // The final mergeGlyphNames pass resolves collisions across both inputs in glyph order.
      const name = gid === 0 ? ".notdef" : post?.getName(glyph);
      if (name) {
        return name;
      }
      const index = {
        getIndex: () => source.stringsForGlyph(gid)[0]?.codePointAt(0),
        getVariantIndex: () => encoding?.getVariantIndex(glyph),
      };
      return standard.nameGlyph({ encoding: index }, gid, glyph);
    },
  };
  const font = FontIo.readFont({ ...original, tables }, Ot.ListGlyphStoreFactory, {
    glyphNaming: { namer },
  });
  font.cmap ??= new Ot.Cmap.Table();
  const { cmap } = font;
  const glyphs = font.glyphs.decideOrder();
  for (const cp of source.codePoints) {
    const glyph = source.glyphForCodePoint(cp);
    if (glyph) {
      cmap.unicode.set(cp, glyphs.at(glyph));
    }
  }
  if (variations.readUInt16BE(2)) {
    restoreDefaults(cmap, variations, variations.readUInt32BE(8));
  }
  return font;
}

function* mappedGlyphs(cmap: Ot.Cmap.Table, exclude?: Ot.Cmap.Table) {
  for (const [cp, glyph] of cmap.unicode.entries()) {
    if (!exclude?.unicode.get(cp)) {
      yield glyph;
    }
  }
  for (const [cp, selector, glyph] of cmap.vs.entries()) {
    if (!exclude?.vs.get(cp, selector)) {
      yield glyph;
    }
  }
}

/** Only a new spacing width can invalidate the primary's post.isFixedPitch flag.
 * Some monospaced fonts already include exceptions such as double-width symbols.
 */
export function updateFixedPitch(primary: Ot.Font, donor: Ot.Font, { Ops }: typeof Ot.Var): void {
  if (!primary.post?.isFixedPitch || !primary.cmap || !donor.cmap) {
    return;
  }
  const widths = new Set<Ot.Var.Value>();
  for (const { horizontal } of mappedGlyphs(primary.cmap)) {
    const advance = Ops.minus(horizontal.end, horizontal.start);
    if (!Ops.isZero(advance)) {
      widths.add(Ops.isConstant(advance) ? Ops.originOf(advance) : advance);
    }
  }
  for (const { horizontal } of mappedGlyphs(donor.cmap, primary.cmap)) {
    const advance = Ops.originOf(Ops.minus(horizontal.end, horizontal.start));
    if (advance && !widths.has(advance)) {
      if (widths.size > 0) {
        primary.post.isFixedPitch = false;
        return;
      }
      widths.add(advance);
    }
  }
}
