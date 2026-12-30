import type { ExtractedResult, FontWarning, SubsetOption } from "../types";
import type { Optimization } from "../optimization";
import {
  createFont,
  findMetaByCodePoints,
  findMissingCodePoints,
  parseUnicodeRanges,
} from "../glyphs";
import type { OpenedFont } from "../font/font";
import { isVariationSelector, missingCodePoints } from "../core";
import { singleGlyph } from "./ligature-check";
import { missingCharactersWarning } from "./missing-characters";
import { unpinnedAxesWarning } from "./instance";
import { addDonor, type SubsetSource } from "./donor";
import { buildReport } from "./report";
import { encodeFromTtf, type SubsetSelection, subsetToTtf } from "./shared";
import { loadSource, readInput } from "./source";
import { type BuiltFont, buildChunks, type ChunkPlan, planChunks } from "./split";

/** Code points of the characters and unicode ranges; ligatures are kept apart from them. */
function collectCodePoints(option: SubsetOption): Set<number> {
  const points = new Set<number>();
  for (const char of option.characters ?? "") {
    points.add(Number(char.codePointAt(0)));
  }
  for (const range of option.unicodeRanges ?? []) {
    for (const cp of parseUnicodeRanges([range])) {
      points.add(cp);
    }
  }
  return points;
}

function withLigatures(points: Set<number>, ligatures: readonly string[] = []) {
  for (const text of ligatures) {
    for (const char of text) {
      points.add(Number(char.codePointAt(0)));
    }
  }
  return points;
}

/** Check the final result too, after layout processing, the optional transform and each split. */
function checkMappings(
  selection: SubsetSelection,
  { available, sequences, excluded }: SubsetSource,
  result: OpenedFont,
  script?: string,
): void {
  if (!available) {
    return;
  }
  const forbidden = excluded && result.codePoints.find(excluded);
  if (forbidden !== undefined) {
    throw new Error(`The subset added excluded U+${forbidden.toString(16).toUpperCase()}`);
  }
  const points =
    script === undefined
      ? available
      : withLigatures(new Set(selection.codePoints), selection.ligatures);
  for (const cp of points) {
    if (available.has(cp) && !result.glyphForCodePoint(cp)) {
      throw new Error(`The subset lost U+${cp.toString(16).toUpperCase()} from an input font`);
    }
  }
  for (const [base, selector] of sequences ?? []) {
    if (
      available.has(base) &&
      (script === undefined || (points.has(base) && points.has(selector))) &&
      !result.variationGlyph(base, selector)
    ) {
      throw new Error(
        `The subset lost the variation sequence ${JSON.stringify(String.fromCodePoint(base, selector))}`,
      );
    }
  }
}

function checkLigatures(
  ligatures: readonly string[],
  formed: SubsetSource["formed"],
  result: OpenedFont,
  selectorLigatures?: ReadonlyMap<string, ReadonlySet<number>>,
): void {
  for (const text of ligatures) {
    // Compare selector offsets within the text. A transform may renumber glyphs.
    const unused = selectorLigatures?.get(text);
    const missing = (unused || formed?.has(text)) && !singleGlyph(result, text);
    if (missing || (unused && !result.unusedSelectors(text).isSubsetOf(unused))) {
      throw new Error(`The subset lost the requested ligature ${JSON.stringify(text)}`);
    }
  }
}

/** Subsets the source to the selection in every requested format. */
async function buildSubset(
  source: SubsetSource,
  selection: SubsetSelection,
  option: SubsetOption,
  optimization: Optimization,
  script?: string,
): Promise<BuiltFont> {
  const { formats } = optimization;
  const { safariFix, transform } = option;
  const { ttf, warnings, selectorLigatures } = await subsetToTtf(source.content, selection, {
    optimization,
    safariFix,
    transform,
    script,
    axes: source.axes,
    donorGpos: source.donorGpos,
    kernLimit: source.kernLimit,
  });
  // Report selection losses in the transformed font before any encoder can fail.
  const subsetted = await createFont(ttf);
  checkMappings(selection, source, subsetted, script);
  if (selection.ligatures?.length && (source.formed || selectorLigatures)) {
    checkLigatures(selection.ligatures, source.formed, subsetted, selectorLigatures);
  }
  const fonts = await encodeFromTtf(ttf, formats);
  return {
    result: {
      ...fonts,
      meta: findMetaByCodePoints(subsetted, subsetted.codePoints),
      report: buildReport(source, fonts, formats, {
        ttf,
        axes: subsetted.axes,
        coverage: script === undefined ? source.coverage : undefined,
      }),
      warnings,
    },
    codePoints: subsetted.codePoints,
  };
}

/**
 * The chunks of a split by script. Only code points the source maps are split, so a unicode range
 * over scripts the font lacks gives no chunks for them.
 */
function planSplit(source: OpenedFont, selection: SubsetSelection): ChunkPlan[] {
  const mapped = new Set(source.codePoints);
  const codePoints = selection.codePoints.filter((codePoint) => mapped.has(codePoint));
  const chunks = planChunks({ ...selection, codePoints }, source);
  // Unmapped selectors can retain format 14 mappings, but must never create a script chunk.
  const selectors = selection.codePoints.filter((cp) => !mapped.has(cp) && isVariationSelector(cp));
  if (selectors.length === 0) {
    return chunks;
  }
  return chunks.map(({ script, selection: chunk }) => ({
    script,
    selection: { ...chunk, codePoints: [...chunk.codePoints, ...selectors] },
  }));
}

/** Only open a nominal font if neither merging nor splitting needed the source. */
async function missingCharacters(
  source: SubsetSource,
  { characters, ignoreControls }: SubsetOption,
  knownMissing?: number[],
): Promise<FontWarning | undefined> {
  if (!characters) {
    return undefined;
  }
  const missing =
    knownMissing ?? (await findMissingCodePoints(source.content, characters, { ignoreControls }));
  return missingCharactersWarning(missing.filter((cp) => !source.excluded?.(cp)));
}

/** Keep the original font only until coverage and donor selection are complete. */
async function prepareSubset(content: Buffer, option: SubsetOption, optimization: Optimization) {
  const { ligatures = [] } = option;
  const { formats } = optimization;

  const points = collectCodePoints(option);
  if (points.size === 0 && ligatures.every((ligature) => ligature.length === 0)) {
    throw new Error("No characters to subset. Provide characters, unicodeRanges, or ligatures.");
  }

  if (formats.every((f) => f === "svg")) {
    throw new Error("Subset engine does not support SVG format. Use icon engine for SVG output.");
  }

  const { axes } = option;
  const opened = option.donor || option.coverage ? await readInput(content) : undefined;
  const primary = await loadSource(opened ?? content, axes);
  const selection: SubsetSelection = { codePoints: [...points], ligatures };
  const source: SubsetSource = opened
    ? await addDonor(primary, opened.font, withLigatures(points, ligatures), option, optimization)
    : primary;
  return planSubset(source, selection, option);
}

/** Share the checked merge with the split and warning, keeping no font across a transform. */
async function planSubset(
  { mergedFont, ...source }: SubsetSource,
  selection: SubsetSelection,
  { split, characters, ignoreControls }: SubsetOption,
) {
  const font = mergedFont ?? (split ? await createFont(source.content) : undefined);
  const plans = split && font ? planSplit(font, selection) : undefined;
  const missing =
    font && typeof characters === "string"
      ? missingCodePoints(font, characters, ignoreControls)
      : undefined;
  return { source, selection, plans, missing };
}

export async function extractSubset(
  content: Buffer,
  option: SubsetOption,
  optimization: Optimization,
): Promise<ExtractedResult> {
  const { source, selection, plans, missing } = await prepareSubset(content, option, optimization);
  const built = await buildSubset(source, selection, option, optimization);
  // Warnings about the whole selection go to the unsplit font only
  const warnings = [
    unpinnedAxesWarning(source.inputAxes, option.axes),
    await missingCharacters(source, option, missing),
    ...(source.mergeWarnings ?? []),
  ].filter((warning) => warning !== undefined);
  const result = { ...built.result, warnings: [...warnings, ...built.result.warnings] };
  if (!plans) {
    return result;
  }
  const chunks = await buildChunks(plans, (plan) =>
    buildSubset(source, plan.selection, option, optimization, plan.script),
  );
  return { ...result, chunks };
}
