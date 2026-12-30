import { isDeepStrictEqual } from "node:util";
import type * as Builder from "ot-builder";
import type { Ot } from "ot-builder";
import type { Font } from "./font/font";
import { sortPairSets } from "./font/gpos";
import type { KernLoss } from "./font/kern";
import { expandLegacyOs2 } from "./font/prepare";
import type { MalformedFontError } from "./font/reader";
import { omitTruncatedMetadata } from "./font/sfnt";
import { toBuffer } from "./input";
import { restoreCaretValues } from "./merge-carets";
import { checkPostNames } from "./merge-checks";
import { prepareGlyphClasses } from "./merge-classes";
import {
  fixSupplementaryCoverage,
  readUnicodeFont,
  updateFixedPitch,
  writeMergedFont,
} from "./merge-cmap";
import { prepareLayout } from "./merge-layout";
import {
  checkScaledGlyphs,
  extendDeviceWidths,
  normalizeOrigins,
  scaleDonor,
} from "./merge-metrics";
import { preservePairConsumption, preserveVerticalDeltas } from "./merge-positioning";
import { expandNullVariations, preserveFeatures } from "./merge-variations";

const HEAD_FLAGS = 16;
// Primary glyph IDs and axis order stay valid. Avoid decoding MATH with empty offsets
// (DejaVu), avar 2.0 and STAT 1.0, which ot-builder cannot read.
const PASSTHROUGH = ["MATH", "avar", "STAT"];

/** Both glyph stores stay in order. Even glyphs with no Unicode mapping can be layout targets. */
export function checkMapping(first: Font, second: Font, offset: number, output: Font): void {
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

export interface MergedFont {
  readonly content: Buffer;
  /** Subsetting removes the original kern table and must report any pairs GPOS couldn't take. */
  readonly kernLoss: KernLoss | MalformedFontError | undefined;
}

function readMergeFont(sfnt: Ot.Sfnt, source: Font, builder: typeof Builder) {
  // Some static fonts (including DejaVu) set bit 1 despite individual xMin/lsb differences.
  // Read origins from glyf and hmtx like HarfBuzz. The writer recomputes this bit on output.
  const head = sfnt.tables.get("head");
  if (head && !sfnt.tables.has("fvar")) {
    const flags = head.readUInt16BE(HEAD_FLAGS) & ~builder.Ot.Head.Flags.LeftSidebearingAtX0;
    head.writeUInt16BE(flags, HEAD_FLAGS);
  }
  const tables = new Map(sfnt.tables);
  for (const tag of PASSTHROUGH) {
    tables.delete(tag);
  }
  const os2 = expandLegacyOs2(tables.get("OS/2"), tables.get("hhea"));
  if (os2) {
    tables.set("OS/2", os2);
  }
  expandNullVariations(tables);
  return readUnicodeFont({ ...sfnt, tables }, source, builder);
}

export async function combine(
  primary: Buffer,
  secondary: Buffer,
  first: Font,
  second: Font,
  glyphNames: boolean,
): Promise<MergedFont> {
  const builder = await import("ot-builder");
  const { CliProc, FontIo, Ot } = builder;
  const original = FontIo.readSfntOtf(toBuffer(omitTruncatedMetadata(primary)));
  const other = FontIo.readSfntOtf(toBuffer(omitTruncatedMetadata(secondary)));
  const basis = readMergeFont(original, first, builder);
  const addition = readMergeFont(other, second, builder);
  await restoreCaretValues(basis, original, Ot.Var);
  await restoreCaretValues(addition, other, Ot.Var);
  prepareGlyphClasses(basis, addition, original, other, Ot);
  preservePairConsumption(basis, original, Ot);
  preservePairConsumption(addition, other, Ot);
  // Instructions from a different font can reference incompatible fpgm, prep and cvt programs.
  for (const glyph of addition.glyphs.decideOrder()) {
    glyph.hints = null;
  }
  // The primary controls whether the output has vmtx. Use the same fallback as openFont.
  if (basis.vhea && (!addition.vhea || !other.tables.has("vmtx"))) {
    const start =
      addition.os2 && addition.os2.version > 0
        ? Ot.Var.Ops.originOf(addition.os2.sTypoAscender)
        : Ot.Var.Ops.originOf(addition.hhea?.ascender ?? 0);
    const height = second.advanceHeight(0);
    for (const glyph of addition.glyphs.decideOrder()) {
      glyph.vertical = { start, end: start - height };
    }
  }
  scaleDonor(addition, basis.head.unitsPerEm, builder);
  if (basis.fvar) {
    normalizeOrigins(addition, Ot);
  }
  checkScaledGlyphs(addition, Boolean(basis.vhea), Ot);
  updateFixedPitch(basis, addition, Ot.Var);
  const kernLoss = prepareLayout(basis, addition, original.tables.get("kern"), Ot);
  const restoreGsub = preserveFeatures(basis.gsub, addition.gsub);
  const restoreGpos = preserveFeatures(basis.gpos, addition.gpos);
  CliProc.mergeFonts(basis, addition, Ot.ListGlyphStoreFactory, { preferOverride: false });
  // No glyphs were removed. Consolidation would rebuild variation regions a second time.
  restoreGsub?.(basis.gsub);
  restoreGpos?.(basis.gpos);
  if (glyphNames) {
    mergeGlyphNames(basis, addition, Ot.Post);
  } else if (basis.post) {
    basis.post = { ...basis.post, majorVersion: 3, minorVersion: 0 };
  }
  // Browsers require post even when neither input provides glyph names.
  basis.post ??= new Ot.Post.Table(3, 0);
  preserveVerticalDeltas(basis.gpos, Ot);
  const result = writeMergedFont(basis, builder);
  // The writer averages nonzero uint16 advances into a signed FWORD.
  const os2 = result.tables.get("OS/2");
  if (os2 && os2.readInt16BE(2) < 0) {
    throw new Error("Merged OS/2 xAvgCharWidth exceeds the signed 16-bit range");
  }
  fixSupplementaryCoverage(os2, first, second);
  checkPostNames(result.tables.get("post"));
  sortPairSets(result.tables.get("GPOS"));
  // The writer omits glyf for empty glyphs. Follow hb-subset and pad the empty
  // TrueType table with one byte outside the zero-length glyph ranges.
  if (!result.tables.has("glyf") && result.tables.get("loca")?.every((byte) => byte === 0)) {
    result.tables.set("glyf", Buffer.alloc(1));
  }
  // Primary glyph indices remain valid for legacy kern. Keep name records byte-for-byte.
  // The reader decodes Windows encoding 10 as UTF-32 instead of UTF-16BE.
  for (const tag of [...PASSTHROUGH, "kern", "name", "gasp", "meta", "PCLT", "VDMX"]) {
    const data = original.tables.get(tag);
    if (data) {
      result.tables.set(tag, data);
    }
  }
  extendDeviceWidths(original, result);
  return { content: FontIo.writeSfntOtf(result), kernLoss };
}
