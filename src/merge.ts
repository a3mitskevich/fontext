import { openFont, type OpenedFont } from "./font/font";
import { requiredSfntTable, sfntTable } from "./font/sfnt";
import { glyphCount } from "./font/tables";
import { toBuffer } from "./input";
import { assertMergeInput } from "./merge-checks";
import type { MergedFont } from "./merge-fonts";
import type { FontInput } from "./types";

export { assertMergeInput, checkPostNames } from "./merge-checks";

const MAX_GLYPHS = 0xff_ff;
const countGlyphs = (bytes: Buffer) => glyphCount(requiredSfntTable(bytes, "maxp"));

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
  donor?: { readonly glyphNames: boolean; readonly codePoints: ReadonlySet<number> },
): Promise<MergedFont & { mergedFont: OpenedFont }> {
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
  const source = await openFont(secondary);
  // Format 14 needs selectors in the HarfBuzz subset. Only map requested nominal glyphs.
  const secondFont = donor
    ? { ...source, codePoints: source.codePoints.filter((cp) => donor.codePoints.has(cp)) }
    : source;
  const { combine, checkMapping } = await import("./merge-fonts");
  let merged: MergedFont;
  try {
    merged = await combine(primary, secondary, firstFont, secondFont, donor?.glyphNames ?? true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot merge the two TrueType fonts: ${message}`, { cause: error });
  }
  const output = merged.content;
  assertMergeInput(output, "merged");
  if (countGlyphs(output) !== total) {
    throw new Error("Font merge changed the number of glyphs");
  }
  const mergedFont = await openFont(output);
  checkMapping(firstFont, secondFont, offset, mergedFont);
  return { ...merged, mergedFont };
}
