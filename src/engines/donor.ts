import { formsLigature, isVariationSelector, missingFromSelection } from "../core";
import type { OpenedFont } from "../font/font";
import { createFont } from "../glyphs";
import { MalformedFontError } from "../font/reader";
import { sfntTable, withTable } from "../font/sfnt";
import { toBuffer } from "../input";
import { assertMergeInput, mergeWithDiagnostics } from "../merge";
import type { Optimization } from "../optimization";
import type { FontWarning, SubsetOption } from "../types";
import { hbSubset, SubsetFlag } from "./hb-subset";
import { kernLossWarnings } from "./kerning";
import type { SubsetSelection } from "./shared";
import { loadSource, type SourceFont } from "./source";

type Sequence = readonly [base: number, selector: number];

export interface SubsetSource extends SourceFont {
  /** Requested characters known to be available before merging, including ligature inputs. */
  readonly available?: ReadonlySet<number>;
  /** Requested ligatures formed entirely by one of the inputs before merging. */
  readonly formed?: ReadonlySet<string>;
  /** Explicit Unicode variation sequences supported by the font supplying their base. */
  readonly sequences?: readonly Sequence[];
  readonly mergeWarnings?: readonly FontWarning[];
  readonly donorGpos?: boolean;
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

/** A selector need not have its own nominal glyph. Check only pairs requested together. */
function variationSequences(
  texts: readonly string[],
  primary: OpenedFont,
  donor: OpenedFont,
): Sequence[] {
  const pairs = new Set<string>();
  for (const text of texts) {
    for (const [pair] of text.matchAll(/.\p{Variation_Selector}/gsu)) {
      pairs.add(pair);
    }
  }
  const sequences: Sequence[] = [];
  for (const [char, variation] of pairs) {
    const base = Number(char.codePointAt(0));
    const selector = Number(variation.codePointAt(0));
    const source = primary.glyphForCodePoint(base) ? primary : donor;
    if (source.variationGlyph(base, selector)) {
      sequences.push([base, selector]);
    }
  }
  return sequences;
}

/** Check the final result too, after layout processing, the optional transform and each split. */
export function checkSelection(
  selection: SubsetSelection,
  { available, formed, sequences }: SubsetSource,
  result: OpenedFont,
): void {
  if (!available) {
    return;
  }
  const points = requested(selection);
  for (const cp of points) {
    if (available.has(cp) && !result.glyphForCodePoint(cp)) {
      throw new Error(`The subset lost U+${cp.toString(16).toUpperCase()} from an input font`);
    }
  }
  for (const [base, selector] of sequences ?? []) {
    if (
      available.has(base) &&
      points.has(base) &&
      points.has(selector) &&
      !result.variationGlyph(base, selector)
    ) {
      throw new Error(
        `The subset lost the variation sequence ${JSON.stringify(String.fromCodePoint(base, selector))}`,
      );
    }
  }
  for (const text of selection.ligatures ?? []) {
    if (formed?.has(text) && !formsLigature(result, text)) {
      throw new Error(`The subset lost the requested ligature ${JSON.stringify(text)}`);
    }
  }
}

/** Check ownership after normalization too. HarfBuzz can form Á without a nominal acute. */
async function formedLigatures(
  texts: readonly string[],
  owned: ReadonlySet<number>,
  requestedPoints: ReadonlySet<number>,
  source: SourceFont,
  original: OpenedFont,
  inputs: Set<number>,
  primary?: OpenedFont,
): Promise<Set<string>> {
  const result = new Set<string>();
  if (texts.length === 0) {
    return result;
  }
  const font = Object.keys(source.axes).length > 0 ? await createFont(source.content) : original;
  const intermediate = (cp: number) => !requestedPoints.has(cp) && original.glyphForCodePoint(cp);
  // A decomposition can cross the font boundary even if the literal text is one code point.
  const supplies = (cp: number) =>
    owned.has(cp) || (intermediate(cp) && !primary?.glyphForCodePoint(cp));
  for (const text of texts) {
    const own = [...text].every((char, index, chars) => {
      const cp = Number(char.codePointAt(0));
      return (
        owned.has(cp) ||
        (index > 0 &&
          isVariationSelector(cp) &&
          original.variationGlyph(Number(chars[index - 1].codePointAt(0)), cp))
      );
    });
    const trace = font.traceLigature(text);
    const normalized =
      trace.formed && trace.normalized.length > 0 && trace.normalized.every(supplies);
    if (own || normalized) {
      if (trace.formed) {
        result.add(text);
      }
      for (const cp of trace.inputs) {
        if (intermediate(cp)) {
          inputs.add(cp);
        }
      }
    }
  }
  return result;
}

/** Keep the original glyph IDs for legacy kerning. Otherwise reduce the primary before merging. */
async function preparePrimary(content: Buffer, points: ReadonlySet<number>, dropKern: boolean) {
  let warnings: FontWarning[] = [];
  if (!dropKern) {
    try {
      if (sfntTable(content, "kern")) {
        return { base: content, warnings };
      }
    } catch (error) {
      if (!(error instanceof MalformedFontError)) {
        throw error;
      }
      warnings = kernLossWarnings(error);
    }
  }
  const reduced = await hbSubset(content, {
    keepEverything: true,
    unicodes: points,
    glyphs: [],
    dropTables: ["kern"],
  });
  // Subsetting a font whose cmap already contains zero subtables can omit the table entirely.
  const base = sfntTable(reduced, "cmap") ? reduced : withTable(reduced, "cmap", new Uint8Array(4));
  return { base, warnings };
}

/**
 * Add only the donor glyphs required for the missing code points, with their layout closure.
 * The regular subset pipeline then handles optimization, warnings, chunks and the transform
 * once, with the original primary as the reference for size and axis reports.
 */
export async function addDonor(
  primary: SourceFont,
  selection: SubsetSelection,
  { donor, ignoreControls, characters = "" }: SubsetOption,
  { dropTables, layoutFeatures, glyphNames }: Optimization,
): Promise<SubsetSource> {
  if (!donor) {
    return primary;
  }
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
  const { ligatures = [] } = selection;
  const inputs = new Set<number>();
  const formed = await formedLigatures(ligatures, available, points, primary, first, inputs);
  const gaps = new Set(ligatures.length > 0 ? missing : []);
  const candidates = ligatures.filter(
    (text) => !formed.has(text) && [...text].some((char) => gaps.has(Number(char.codePointAt(0)))),
  );
  const added = await formedLigatures(candidates, extra, points, second, font, inputs, first);
  // HarfBuzz can compose letters before GSUB, even partway if the font lacks the full composition.
  // Keep the intermediate mappings until the final subset selects the actual layout glyphs.
  for (const cp of inputs) {
    if (first.glyphForCodePoint(cp)) {
      points.add(cp);
    } else {
      extra.add(cp);
    }
  }
  if (extra.size === 0) {
    return { ...primary, available };
  }
  assertMergeInput(primary.input, "primary");
  // Exclude unwanted kerning before merging so it cannot change how the primary kerns.
  // Keep GSUB intact until the final pass checks the requested ligatures.
  const supplement = await hbSubset(second.content, {
    // HarfBuzz needs both members of a variation sequence to retain its format 14 mapping.
    unicodes: [...extra, ...[...points].filter((cp) => isVariationSelector(cp))],
    layoutFeatures:
      typeof layoutFeatures === "string" ? "*" : [...layoutFeatures, ...font.gsubFeatures()],
    dropTables: dropTables.includes("GPOS") ? ["MATH", "GPOS"] : ["MATH"],
    // NO_HINTING can discard zero second ValueRecords that control overlapping GPOS pairs.
    // The merger removes donor instructions itself.
    flags: glyphNames ? SubsetFlag.GLYPH_NAMES : 0,
  });
  const { base, warnings } = await preparePrimary(
    primary.content,
    points,
    dropTables.includes("kern"),
  );
  const { content, kernLoss } = await mergeWithDiagnostics(base, supplement, {
    glyphNames,
    codePoints: extra,
  });
  for (const cp of extra) {
    available.add(cp);
  }
  return {
    ...primary,
    content,
    available,
    formed: new Set([...formed, ...added]),
    sequences: variationSequences([characters, ...ligatures], first, font),
    donorGpos: !Object.hasOwn(primary.inputTables, "GPOS") && Boolean(sfntTable(content, "GPOS")),
    mergeWarnings: kernLoss ? kernLossWarnings(kernLoss) : warnings,
  };
}
