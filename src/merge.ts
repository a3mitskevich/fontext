import { isDeepStrictEqual } from "node:util";
import type { Ot } from "ot-builder";
import { openFont, type Font } from "./font/font";
import type { KernLoss } from "./font/kern";
import type { MalformedFontError } from "./font/reader";
import { checkGlyphTables, requiredSfntTable, sfntTable } from "./font/sfnt";
import { glyphCount } from "./font/tables";
import { toBuffer } from "./input";
import { prepareLayout } from "./merge-layout";
import { extendDeviceWidths, normalizeOrigins } from "./merge-metrics";
import type { FontInput } from "./types";

const TRUETYPE = 0x00_01_00_00;
const MAX_GLYPHS = 0xff_ff;
const UNSUPPORTED = ["CFF ", "CFF2", "COLR", "SVG ", "sbix", "CBDT", "EBDT", "morx", "mort"];

/** Reject unsupported outlines and glyph-indexed artwork before a subset can discard them. */
export function assertMergeInput(bytes: Buffer, role: string): void {
  if (
    bytes.length < 12 ||
    (bytes.readUInt32BE(0) !== TRUETYPE && bytes.toString("latin1", 0, 4) !== "true")
  ) {
    throw new Error(`The ${role} font must be a single uncompressed TrueType (glyf) TTF`);
  }
  checkGlyphTables(bytes);
  const unsupported = UNSUPPORTED.find((tag) => sfntTable(bytes, tag));
  if (unsupported) {
    throw new Error(`Cannot merge the ${role} font with a ${unsupported.trim()} table`);
  }
  for (const tag of ["head", "maxp", "cmap", "hhea", "hmtx", "glyf", "loca"]) {
    if (!sfntTable(bytes, tag)) {
      throw new Error(`Cannot merge the ${role} font without its ${tag} table`);
    }
  }
}

const countGlyphs = (bytes: Buffer) => glyphCount(requiredSfntTable(bytes, "maxp"));

/** Both glyph stores stay in order. Even glyphs with no Unicode mapping can be layout targets. */
function checkMapping(first: Font, second: Font, offset: number, output: Font): void {
  if (first.unitsPerEm !== output.unitsPerEm || !isDeepStrictEqual(first.axes, output.axes)) {
    throw new Error("Font merge changed the primary units per em or variation axes");
  }
  const union = new Set([...first.codePoints, ...second.codePoints]);
  for (const cp of union) {
    const primary = first.glyphForCodePoint(cp);
    const expected = primary ?? offset + (second.glyphForCodePoint(cp) ?? 0);
    if (output.glyphForCodePoint(cp) !== expected) {
      throw new Error(`Font merge lost or remapped U+${cp.toString(16).toUpperCase()}`);
    }
    if (primary !== undefined && first.advanceWidth(primary) !== output.advanceWidth(primary)) {
      throw new Error(
        `Font merge changed the primary advance of U+${cp.toString(16).toUpperCase()}`,
      );
    }
    if (primary === undefined) {
      const scaled =
        (second.advanceWidth(expected - offset) * first.unitsPerEm) / second.unitsPerEm;
      if (Math.abs(output.advanceWidth(expected) - scaled) > 0.5) {
        throw new Error(
          `Font merge changed the donor advance of U+${cp.toString(16).toUpperCase()}`,
        );
      }
    }
  }
  if (output.codePoints.length !== union.size) {
    throw new Error("Font merge changed the Unicode repertoire");
  }
}

/**
 * Use HarfBuzz's nominal mappings even when there is no Windows cmap for ot-builder to read.
 * Keep the variation sequences ot-builder read from format 14.
 */
function useUnicodeMap(font: Ot.Font, source: Font): void {
  const map = font.cmap?.unicode;
  if (!map) {
    throw new Error("Missing cmap");
  }
  const glyphs = font.glyphs.decideOrder();
  map.clear();
  for (const cp of source.codePoints) {
    const glyph = source.glyphForCodePoint(cp);
    if (glyph) {
      map.set(cp, glyphs.at(glyph));
    }
  }
}

const hasGlyphNames = (font: Ot.Font) =>
  font.post?.majorVersion === 1 || font.post?.majorVersion === 2;

/** The reader supplies names for unnamed glyphs, but each input has its own naming scope. */
function mergeGlyphNames(basis: Ot.Font, addition: Ot.Font, Post: typeof Ot.Post): void {
  if (!hasGlyphNames(basis) && !hasGlyphNames(addition)) {
    return;
  }
  basis.post = basis.post
    ? { ...basis.post, majorVersion: 2, minorVersion: 0 }
    : new Post.Table(2, 0);
  const nextSuffix = new Map<string, number>();
  for (const glyph of basis.glyphs.decideOrder()) {
    const name = glyph.name ?? ".gid";
    let candidate = name;
    let suffix = nextSuffix.get(name) ?? 2;
    while (nextSuffix.has(candidate)) {
      const ending = `.${suffix++}`;
      candidate = name.slice(0, 255 - ending.length) + ending;
    }
    glyph.name = candidate;
    nextSuffix.set(name, suffix);
    nextSuffix.set(candidate, 2);
  }
}

interface MergedFont {
  readonly content: Buffer;
  /** Subsetting removes the original kern table and must report any pairs GPOS couldn't take. */
  readonly kernLoss: KernLoss | MalformedFontError | undefined;
}

async function combine(
  primary: Buffer,
  secondary: Buffer,
  first: Font,
  second: Font,
): Promise<MergedFont> {
  const { CliProc, FontIo, Ot } = await import("ot-builder");
  const original = FontIo.readSfntOtf(primary);
  const other = FontIo.readSfntOtf(secondary);
  // Primary glyph IDs stay valid. Preserve MATH as-is to avoid parsing the empty
  // MathGlyphInfo offsets that ot-builder rejects in DejaVu.
  const math = original.tables.get("MATH");
  original.tables.delete("MATH");
  other.tables.delete("MATH");
  const basis = FontIo.readFont(original, Ot.ListGlyphStoreFactory);
  const addition = FontIo.readFont(other, Ot.ListGlyphStoreFactory);
  useUnicodeMap(basis, first);
  useUnicodeMap(addition, second);
  // Instructions from a different font can reference incompatible fpgm, prep and cvt programs.
  for (const glyph of addition.glyphs.decideOrder()) {
    glyph.hints = null;
  }
  CliProc.rebaseFont(addition, basis.head.unitsPerEm);
  if (basis.fvar) {
    normalizeOrigins(addition, Ot);
  }
  const kernLoss = prepareLayout(basis, addition, original.tables.get("kern"), Ot.Gpos);
  CliProc.mergeFonts(basis, addition, Ot.ListGlyphStoreFactory, { preferOverride: false });
  CliProc.consolidateFont(basis);
  mergeGlyphNames(basis, addition, Ot.Post);
  const result = FontIo.writeFont(basis);
  if (math) {
    result.tables.set("MATH", math);
  }
  // The writer omits glyf for empty glyphs. Follow hb-subset and pad the empty
  // TrueType table with one byte outside the zero-length glyph ranges.
  if (!result.tables.has("glyf") && result.tables.get("loca")?.every((byte) => byte === 0)) {
    result.tables.set("glyf", Buffer.alloc(1));
  }
  // Primary glyph indices remain valid for legacy kern. Keep its non-indexed metadata too.
  for (const tag of ["kern", "gasp", "meta", "PCLT", "VDMX"]) {
    const data = original.tables.get(tag);
    if (data) {
      result.tables.set(tag, data);
    }
  }
  extendDeviceWidths(original, result);
  return { content: FontIo.writeSfntOtf(result), kernLoss };
}

/**
 * Combine two glyf TTFs into one TTF. The first font supplies the metrics, axes and every
 * shared code point. Pin a variable second font with convert before calling this function.
 */
export async function mergeFonts(first: FontInput, second: FontInput): Promise<Buffer> {
  const { content } = await mergeWithDiagnostics(first, second);
  return content;
}

export async function mergeWithDiagnostics(
  first: FontInput,
  second: FontInput,
): Promise<MergedFont> {
  const primary = Buffer.from(toBuffer(first));
  const secondary = Buffer.from(toBuffer(second));
  assertMergeInput(primary, "first");
  assertMergeInput(secondary, "second");
  if (sfntTable(secondary, "fvar")) {
    throw new Error("The second font must be static. Pin all its axes with convert before merging");
  }
  const offset = countGlyphs(primary);
  const total = offset + countGlyphs(secondary);
  if (total > MAX_GLYPHS) {
    throw new Error(`Cannot merge ${total} glyphs into one TTF (maximum ${MAX_GLYPHS})`);
  }

  const firstFont = await openFont(primary);
  const secondFont = await openFont(secondary);
  let merged: MergedFont;
  try {
    merged = await combine(primary, secondary, firstFont, secondFont);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot merge the two TrueType fonts: ${message}`, { cause: error });
  }
  const output = merged.content;
  assertMergeInput(output, "merged");
  if (countGlyphs(output) !== total) {
    throw new Error("Font merge changed the number of glyphs");
  }
  checkMapping(firstFont, secondFont, offset, await openFont(output));
  return merged;
}
