import { isDeepStrictEqual } from "node:util";
import { openFont, type Font } from "./font/font";
import { checkGlyphTables, requiredSfntTable, sfntTable } from "./font/sfnt";
import { glyphCount } from "./font/tables";
import { toBuffer } from "./input";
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
  }
  if (output.codePoints.length !== union.size) {
    throw new Error("Font merge changed the Unicode repertoire");
  }
}

async function combine(primary: Buffer, secondary: Buffer): Promise<Buffer> {
  const { CliProc, FontIo, Ot } = await import("ot-builder");
  const original = FontIo.readSfntOtf(primary);
  const basis = FontIo.readFont(original, Ot.ListGlyphStoreFactory);
  const addition = FontIo.readFont(FontIo.readSfntOtf(secondary), Ot.ListGlyphStoreFactory);
  // Instructions from a different font can reference incompatible fpgm, prep and cvt programs.
  for (const glyph of addition.glyphs.decideOrder()) {
    glyph.hints = null;
  }
  CliProc.rebaseFont(addition, basis.head.unitsPerEm);
  CliProc.mergeFonts(basis, addition, Ot.ListGlyphStoreFactory, { preferOverride: false });
  CliProc.consolidateFont(basis);
  const result = FontIo.writeFont(basis);
  // Primary glyph indices remain valid for legacy kern. Keep its non-indexed metadata too.
  for (const tag of ["kern", "gasp", "meta", "PCLT"]) {
    const data = original.tables.get(tag);
    if (data) {
      result.tables.set(tag, data);
    }
  }
  return FontIo.writeSfntOtf(result);
}

/**
 * Combine two glyf TTFs into one TTF. The first font supplies the metrics, axes and every
 * shared code point. Pin a variable second font with convert before calling this function.
 */
export async function mergeFonts(first: FontInput, second: FontInput): Promise<Buffer> {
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

  let output: Buffer;
  try {
    output = await combine(primary, secondary);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot merge the two TrueType fonts: ${message}`, { cause: error });
  }
  if (countGlyphs(output) !== total) {
    throw new Error("Font merge changed the number of glyphs");
  }
  checkMapping(await openFont(primary), await openFont(secondary), offset, await openFont(output));
  return output;
}
