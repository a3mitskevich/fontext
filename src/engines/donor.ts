import { formsLigature, missingFromSelection } from "../core";
import type { Font } from "../font/font";
import { createFont } from "../glyphs";
import { sfntTable } from "../font/sfnt";
import { toBuffer } from "../input";
import { assertMergeInput, mergeWithDiagnostics } from "../merge";
import type { Optimization } from "../optimization";
import type { FontWarning, SubsetDonor } from "../types";
import { hbSubset, SubsetFlag } from "./hb-subset";
import { kernLossWarnings } from "./kerning";
import type { SubsetSelection } from "./shared";
import { loadSource, type SourceFont } from "./source";

export interface SubsetSource extends SourceFont {
  /** Requested characters known to be available before merging, including ligature inputs. */
  readonly available?: ReadonlySet<number>;
  /** Requested ligatures formed entirely by one of the inputs before merging. */
  readonly formed?: ReadonlySet<string>;
  readonly mergeWarnings?: readonly FontWarning[];
}

function requested(selection: SubsetSelection): Set<number> {
  const points = new Set(selection.codePoints);
  for (const text of selection.ligatures ?? []) {
    for (const char of text) {
      points.add(char.codePointAt(0) ?? 0);
    }
  }
  return points;
}

/** Check the final result too, after layout processing, the optional transform and each split. */
export function checkSelection(
  selection: SubsetSelection,
  { available, formed }: SubsetSource,
  result: Font,
): void {
  if (!available) {
    return;
  }
  for (const cp of requested(selection)) {
    if (available.has(cp) && !result.glyphForCodePoint(cp)) {
      throw new Error(`The subset lost U+${cp.toString(16).toUpperCase()} from an input font`);
    }
  }
  for (const text of selection.ligatures ?? []) {
    if (formed?.has(text) && !formsLigature(result, text)) {
      throw new Error(`The subset lost the requested ligature ${JSON.stringify(text)}`);
    }
  }
}

/** Only compare ligatures whose letters all come from this input, at the selected axes. */
async function formedLigatures(
  texts: readonly string[],
  points: ReadonlySet<number>,
  source: SourceFont,
  original: Font,
): Promise<string[]> {
  const own = texts.filter((text) =>
    [...text].every((char) => points.has(char.codePointAt(0) ?? 0)),
  );
  if (own.length === 0) {
    return [];
  }
  const font = Object.keys(source.axes).length > 0 ? await createFont(source.content) : original;
  return own.filter((text) => formsLigature(font, text));
}

/**
 * Add only the donor glyphs required for the missing code points, with their layout closure.
 * The regular subset pipeline then handles optimization, warnings, chunks and the transform
 * once, with the original primary as the reference for size and axis reports.
 */
export async function addDonor(
  primary: SourceFont,
  selection: SubsetSelection,
  donor: SubsetDonor,
  { dropTables, layoutFeatures }: Optimization,
  ignoreControls = false,
): Promise<SubsetSource> {
  // Use original coverage so instancing cannot change which input wins an overlap.
  const first = await createFont(primary.input);
  const points = requested(selection);
  const available = new Set([...points].filter((cp) => first.glyphForCodePoint(cp)));
  const missing = missingFromSelection(first, points, ignoreControls);
  if (missing.length === 0) {
    return { ...primary, available };
  }

  const input = toBuffer(donor.input);
  assertMergeInput(input, "donor");
  const second = await loadSource(input, donor.axes);
  if (sfntTable(second.content, "fvar")) {
    throw new Error("Pin all donor axes with donor.axes before subsetting");
  }
  const font = await createFont(input);
  const extra = new Set(missing.filter((cp) => font.glyphForCodePoint(cp)));
  if (extra.size === 0) {
    return { ...primary, available };
  }

  assertMergeInput(primary.input, "primary");
  // Exclude unwanted kerning before merging so it cannot change how the primary kerns.
  // Keep GSUB intact until the final pass checks the requested ligatures.
  const supplement = await hbSubset(second.content, {
    unicodes: extra,
    layoutFeatures:
      typeof layoutFeatures === "string" ? "*" : [...layoutFeatures, ...font.gsubFeatures()],
    dropTables: dropTables.includes("GPOS") ? ["MATH", "GPOS"] : ["MATH"],
    flags: SubsetFlag.NO_HINTING | SubsetFlag.GLYPH_NAMES,
  });
  // Reduce the working set before rebuilding layout tables.
  // Legacy kern needs the original IDs until the final pass restores pairs and reports losses.
  const base =
    !dropTables.includes("kern") && sfntTable(primary.content, "kern")
      ? primary.content
      : await hbSubset(primary.content, {
          keepEverything: true,
          unicodes: points,
          glyphs: [],
          dropTables: ["kern"],
        });
  const { ligatures = [] } = selection;
  const formed = new Set([
    ...(await formedLigatures(ligatures, available, primary, first)),
    ...(await formedLigatures(ligatures, extra, second, font)),
  ]);
  const { content, kernLoss } = await mergeWithDiagnostics(base, supplement);
  for (const cp of extra) {
    available.add(cp);
  }
  return {
    ...primary,
    content,
    available,
    formed,
    mergeWarnings: kernLoss ? kernLossWarnings(kernLoss) : [],
  };
}
