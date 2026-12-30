import { isControlOrIgnorable, isVariationSelector } from "../core";
import type { OpenedFont } from "../font/font";
import { createFont } from "../glyphs";
import { MalformedFontError } from "../font/reader";
import { sfntTable, withTable } from "../font/sfnt";
import { toBuffer } from "../input";
import { assertMergeInput, mergeWithDiagnostics } from "../merge";
import type { Optimization } from "../optimization";
import type { CoverageReport, FontWarning, SubsetOption } from "../types";
import { hbSubset, SubsetFlag } from "./hb-subset";
import { fallbackGlyphLimit, kernLossWarnings } from "./kerning";
import { loadSource, type OpenedInput, readInput, type SourceFont } from "./source";

type Sequence = readonly [base: number, selector: number];

export interface SubsetSource extends SourceFont {
  readonly mergedFont?: OpenedFont;
  /** Requested characters known to be available before merging, including ligature inputs. */
  readonly available?: ReadonlySet<number>;
  readonly coverage?: CoverageReport;
  /** Requested gaps outside the donor allowlist, including ones assigned to no chunk. */
  readonly excluded?: (cp: number) => boolean;
  /** Requested ligatures formed entirely by one of the inputs before merging. */
  readonly formed?: ReadonlySet<string>;
  /** Explicit Unicode variation sequences supported by the font supplying their base. */
  readonly sequences?: readonly Sequence[];
  readonly mergeWarnings?: readonly FontWarning[];
  readonly donorGpos?: boolean;
  readonly kernLimit?: number;
}

/** A selector need not have its own nominal glyph. Check only pairs requested together. */
function variationSequences(
  texts: readonly string[],
  primary: OpenedFont,
  donor?: OpenedFont,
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
    if (source?.variationGlyph(base, selector)) {
      sequences.push([base, selector]);
    }
  }
  return sequences;
}

/** Check ownership after normalization too. HarfBuzz can form Á without a nominal acute. */
async function formedLigatures(
  texts: readonly string[],
  owned: ReadonlySet<number>,
  source: SourceFont,
  original: OpenedFont,
  selection: {
    points: ReadonlySet<number>;
    inputs: Set<number>;
    excluded?: (cp: number) => boolean;
    selectors: readonly number[];
  },
  primary?: OpenedFont,
): Promise<Set<string>> {
  const result = new Set<string>();
  if (texts.length === 0) {
    return result;
  }
  const font = Object.keys(source.axes).length > 0 ? await createFont(source.content) : original;
  const { points, inputs, excluded, selectors } = selection;
  let restricted: OpenedFont | undefined;
  const intermediate = (cp: number) => !points.has(cp) && original.glyphForCodePoint(cp);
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
    let trace = (restricted ?? font).traceLigature(text);
    // Without Ǻ the same text can still compose to Å and then use a GSUB substitution.
    // Retry once with the excluded mappings removed, keeping all other normalization paths.
    if (
      primary &&
      !restricted &&
      excluded &&
      [...trace.inputs].some(
        (cp) => excluded(cp) && !isVariationSelector(cp) && font.glyphForCodePoint(cp),
      )
    ) {
      const unicodes = font.codePoints.filter((cp) => !excluded(cp));
      unicodes.push(...selectors);
      const reduced = await hbSubset(source.content, {
        keepEverything: true,
        unicodes,
        glyphs: [],
      });
      restricted = await createFont(reduced);
      trace = restricted.traceLigature(text);
    }
    const forms =
      trace.formed && (own || (trace.normalized.length > 0 && trace.normalized.every(supplies)));
    if (forms) {
      result.add(text);
    }
    // With an allowlist, keep partial compositions even if a mark is missing or excluded.
    // The sequence Å followed by an acute still needs Å in the cmap.
    if (excluded || own || forms) {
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

/** Use the original cmap for literal inputs. Open the donor only at the first eligible gap. */
async function selectCoverage(
  first: OpenedFont,
  points: ReadonlySet<number>,
  { donor, ignoreControls, coverage }: SubsetOption,
) {
  const report: CoverageReport | undefined = coverage
    ? { fromPrimary: [], fromDonor: [], missing: [], excluded: [] }
    : undefined;
  const primaryPoints = new Set<number>();
  const extra = new Set<number>();
  const allowed = donor?.characters === undefined ? undefined : new Set(donor.characters);
  function classifyGap(cp: number) {
    if (ignoreControls && isControlOrIgnorable(cp)) {
      return "ignored";
    }
    return allowed && !allowed.has(String.fromCodePoint(cp)) ? "excluded" : "eligible";
  }

  const selectors: number[] = [];
  let second: OpenedInput | undefined;
  for (const cp of points) {
    if (donor && isVariationSelector(cp)) {
      selectors.push(cp);
    }
    const kind = first.glyphForCodePoint(cp) ? "primary" : classifyGap(cp);
    if (kind === "primary") {
      primaryPoints.add(cp);
      report?.fromPrimary.push(cp);
    } else if (kind === "excluded") {
      report?.excluded.push(cp);
    } else if (kind === "eligible") {
      if (donor && !second) {
        const input = toBuffer(donor.input);
        assertMergeInput(input, "donor");
        second = await readInput(input);
      }
      if (second?.font.glyphForCodePoint(cp)) {
        extra.add(cp);
        report?.fromDonor.push(cp);
      } else {
        report?.missing.push(cp);
      }
    }
  }
  return { primaryPoints, extra, second, selectors, classifyGap, coverage: report };
}

/** Plan ownership separately from the additional mappings needed internally for shaping. */
export async function addDonor(
  primary: SourceFont,
  first: OpenedFont,
  points: ReadonlySet<number>,
  option: SubsetOption,
  optimization: Optimization,
): Promise<SubsetSource> {
  const { donor, characters = "", ligatures = [] } = option;
  const filtered = donor?.characters !== undefined;
  const checkLayout = option.coverage === true || filtered;
  const plan = await selectCoverage(first, points, option);
  const { primaryPoints, extra, second, selectors, classifyGap, coverage } = plan;
  // Only requested nominal mappings are mandatory after a transform.
  const available = second ? primaryPoints.union(extra) : primaryPoints;
  const excluded = filtered
    ? (cp: number) => points.has(cp) && !available.has(cp) && classifyGap(cp) === "excluded"
    : undefined;
  const source = { ...primary, available, excluded, coverage };
  if (!second && !checkLayout) {
    return source;
  }
  const inputs = new Set<number>();
  const selection = { points, inputs, excluded, selectors };
  const formed = await formedLigatures(ligatures, primaryPoints, primary, first, selection);
  const sequences = variationSequences([characters, ...ligatures], first, second?.font);
  if (!second) {
    return { ...source, formed, sequences };
  }
  const supplement = await loadSource(second, donor?.axes);
  if (sfntTable(supplement.content, "fvar")) {
    throw new Error("Pin all donor axes with donor.axes before subsetting");
  }
  const eligible = (cp: number) => !primaryPoints.has(cp) && classifyGap(cp) === "eligible";
  const candidates = ligatures.filter(
    (text) => !formed.has(text) && [...text].some((char) => eligible(Number(char.codePointAt(0)))),
  );
  const added = await formedLigatures(candidates, extra, supplement, second.font, selection, first);
  // HarfBuzz can compose letters before GSUB, even partway if the font lacks the full composition.
  // Keep the intermediate mappings until the final subset selects the actual layout glyphs.
  for (const cp of inputs) {
    const owner = first.glyphForCodePoint(cp) ? primaryPoints : extra;
    owner.add(cp);
  }
  if (extra.size === 0) {
    return checkLayout ? { ...source, formed, sequences } : source;
  }
  // HarfBuzz needs both members of a variation sequence to retain its format 14 mapping.
  for (const cp of selectors) {
    primaryPoints.add(cp);
  }
  return mergeSelection(
    { ...source, formed: formed.union(added), sequences },
    { primaryPoints, selectors, extra, supplement, font: second.font },
    optimization,
  );
}

/** Reduce both fonts with their layout dependencies and merge only the chosen mappings. */
async function mergeSelection(
  primary: SubsetSource,
  plan: {
    primaryPoints: ReadonlySet<number>;
    selectors: readonly number[];
    extra: ReadonlySet<number>;
    supplement: SourceFont;
    font: OpenedFont;
  },
  { dropTables, layoutFeatures, glyphNames }: Optimization,
): Promise<SubsetSource> {
  const { primaryPoints, selectors, extra, supplement, font } = plan;
  assertMergeInput(primary.input, "primary");
  // Exclude unwanted kerning before merging so it cannot change how the primary kerns.
  // Keep GSUB intact until the final pass checks the requested ligatures.
  const reduced = await hbSubset(supplement.content, {
    unicodes: [...extra, ...selectors],
    layoutFeatures:
      typeof layoutFeatures === "string" ? "*" : [...layoutFeatures, ...font.gsubFeatures()],
    dropTables: dropTables.includes("GPOS") ? ["MATH", "GPOS"] : ["MATH"],
    // NO_HINTING can discard zero second ValueRecords that control overlapping GPOS pairs.
    // The merger removes donor instructions itself.
    flags: glyphNames ? SubsetFlag.GLYPH_NAMES : 0,
  });
  const dropKern = dropTables.includes("kern");
  const { base, warnings } = await preparePrimary(primary.content, primaryPoints, dropKern);
  const kernLimit = dropKern || !primary.inputTables.kern ? 0 : fallbackGlyphLimit(primary.content);
  const options = { glyphNames, codePoints: extra };
  const { content, kernLoss, mergedFont } = await mergeWithDiagnostics(base, reduced, options);
  return {
    ...primary,
    content,
    mergedFont,
    kernLimit,
    donorGpos: !Object.hasOwn(primary.inputTables, "GPOS") && Boolean(sfntTable(content, "GPOS")),
    mergeWarnings: kernLoss ? kernLossWarnings(kernLoss) : warnings,
  };
}
