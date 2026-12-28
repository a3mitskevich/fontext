import type * as Builder from "ot-builder";
import type { Ot } from "ot-builder";
import type { Font } from "./font/font";

const BMP_END = 0xff_ff;
const OS2_FIRST_CHAR_INDEX = 64;
const OS2_UNICODE_RANGE_2 = 46;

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
export function readUnicodeFont(original: Ot.Sfnt, source: Font, { FontIo, Ot }: typeof Builder) {
  const data = original.tables.get("cmap");
  if (!data) {
    throw new Error("Missing cmap");
  }
  const variations = variationCmap(data);
  const tables = new Map(original.tables).set("cmap", variations);
  const standard = new Ot.StandardGlyphNamer();
  const namer: Ot.GlyphNamer = {
    nameGlyph({ post, encoding }, gid, glyph) {
      const index = {
        getIndex: () => source.stringsForGlyph(gid)[0]?.codePointAt(0),
        getVariantIndex: () => encoding?.getVariantIndex(glyph),
      };
      return standard.nameGlyph({ post, encoding: index }, gid, glyph);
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
