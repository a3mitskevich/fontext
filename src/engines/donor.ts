import { missingFromSelection } from "../core";
import type { Font } from "../font/font";
import { createFont } from "../glyphs";
import { sfntTable } from "../font/sfnt";
import { toBuffer } from "../input";
import { assertMergeInput, mergeFonts } from "../merge";
import type { SubsetDonor } from "../types";
import { hbSubset, SubsetFlag } from "./hb-subset";
import type { SubsetSelection } from "./shared";
import { loadSource, type SourceFont } from "./source";

export interface SubsetSource extends SourceFont {
  /** Requested characters known to be available before merging, including ligature inputs. */
  readonly available?: ReadonlySet<number>;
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
  available: ReadonlySet<number>,
  result: Font,
): void {
  for (const cp of requested(selection)) {
    if (available.has(cp) && !result.glyphForCodePoint(cp)) {
      throw new Error(`The subset lost U+${cp.toString(16).toUpperCase()} from an input font`);
    }
  }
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
  const extra = missing.filter((cp) => font.glyphForCodePoint(cp));
  if (extra.length === 0) {
    return { ...primary, available };
  }

  assertMergeInput(primary.input, "primary");
  const supplement = await hbSubset(second.content, {
    unicodes: extra,
    layoutFeatures: "*",
    flags: SubsetFlag.NO_HINTING | SubsetFlag.GLYPH_NAMES,
  });
  // Reduce the working set before rebuilding layout tables.
  // Legacy kern needs the original IDs until the final pass restores pairs and reports losses.
  const base = sfntTable(primary.content, "kern")
    ? primary.content
    : await hbSubset(primary.content, { keepEverything: true, unicodes: points, glyphs: [] });
  const content = await mergeFonts(base, supplement);
  for (const cp of extra) {
    available.add(cp);
  }
  return { ...primary, content, available };
}
