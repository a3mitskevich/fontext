import type { FontWarning } from "../types";
import { openFont } from "../font/font";
import {
  type GlyphMatch,
  hasGposKern,
  type KernLoss,
  subsetFallbackKern,
  subsetKern,
} from "../font/kern";
import { MalformedFontError } from "../font/reader";
import { hasTableData, requiredSfntTable, sfntTable, withTable } from "../font/sfnt";
import { glyphCount } from "../font/tables";
import type { SubsetSelection } from "./shared";

/** A subset font with the legacy kerning it could keep, and warnings about what it could not. */
export interface KernedFont {
  readonly font: Uint8Array;
  readonly warnings: FontWarning[];
}

type Anchor = readonly [oldGlyph: number, newGlyph: number];

const range = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(to - from, 0) }, (_, index) => from + index);

/**
 * Old glyph id → new glyph id. hb-subset numbers the glyphs it keeps in their old order, so
 * between two glyphs matched through the cmap the rest are known when the subset kept all of them
 * or none. When it kept some of them, they are unmatched. When the cmap matches break the order,
 * they are all that is trusted.
 */
export function matchGlyphs(
  coded: ReadonlyMap<number, number>,
  oldCount: number,
  newCount: number,
): GlyphMatch {
  const anchors: Anchor[] = [
    [0, 0],
    ...[...coded].filter(([oldGlyph]) => oldGlyph !== 0).toSorted(([a], [b]) => a - b),
    [oldCount, newCount],
  ];
  const isOrdered = anchors.every(
    ([oldGlyph, newGlyph], index) =>
      index === 0 || (oldGlyph > anchors[index - 1][0] && newGlyph > anchors[index - 1][1]),
  );
  if (!isOrdered) {
    return { map: coded, unmatched: new Set(range(1, oldCount).filter((g) => !coded.has(g))) };
  }
  const gaps = anchors.slice(1).map((end, index) => ({
    start: anchors[index],
    oldGlyphs: range(anchors[index][0] + 1, end[0]),
    newSize: end[1] - anchors[index][1] - 1,
  }));
  const renumbered = gaps
    .filter(({ oldGlyphs, newSize }) => newSize === oldGlyphs.length)
    .flatMap(({ start: [oldStart, newStart], oldGlyphs }) =>
      oldGlyphs.map((glyph): Anchor => [glyph, glyph - oldStart + newStart]),
    );
  const unmatched = gaps
    .filter(({ oldGlyphs, newSize }) => newSize > 0 && newSize !== oldGlyphs.length)
    .flatMap(({ oldGlyphs }) => oldGlyphs);
  return { map: new Map([[0, 0], ...coded, ...renumbered]), unmatched: new Set(unmatched) };
}

async function matchSubsetGlyphs(source: Uint8Array, subset: Uint8Array): Promise<GlyphMatch> {
  const [from, to] = await Promise.all([openFont(source), openFont(subset)]);
  const coded = new Map(
    to.codePoints.flatMap((codePoint): Anchor[] => {
      const oldGlyph = from.glyphForCodePoint(codePoint);
      const newGlyph = to.glyphForCodePoint(codePoint);
      return oldGlyph === undefined || newGlyph === undefined ? [] : [[oldGlyph, newGlyph]];
    }),
  );
  return matchGlyphs(
    coded,
    glyphCount(requiredSfntTable(source, "maxp")),
    glyphCount(requiredSfntTable(subset, "maxp")),
  );
}

const count = (value: number, noun: string): string => `${value} ${noun}${value === 1 ? "" : "s"}`;

/** What was left out, or an empty string when nothing was. */
function lossDescription({ isApple, skippedSubtables, unmatchedPairs }: KernLoss): string {
  if (isApple) {
    return "it is an Apple kern table (version 1), which is not read, so it was left out";
  }
  const parts = [
    ...(skippedSubtables > 0
      ? [
          `${count(skippedSubtables, "subtable")} of format 2 or 3, cross-stream or vertical kerning`,
        ]
      : []),
    ...(unmatchedPairs > 0
      ? [
          `${count(unmatchedPairs, "pair")} of glyphs without a code point that could not be matched`,
        ]
      : []),
  ];
  return parts.length === 0 ? "" : `part of it was left out: ${parts.join("; ")}`;
}

const legacyKernWarning = (description: string): FontWarning => ({
  code: "legacy-kern",
  message:
    `The font kerns in the legacy kern table, and ${description}. ` +
    "A version of the font with kerning in GPOS avoids this.",
});

export function kernLossWarnings(loss: KernLoss | MalformedFontError): FontWarning[] {
  const description =
    loss instanceof MalformedFontError ? `it was left out: ${loss.message}` : lossDescription(loss);
  return description ? [legacyKernWarning(description)] : [];
}

const isHebrew = (char: string) => /\p{Script=Hebrew}/u.test(char);

/** Only primary glyph IDs can occur in fallback pairs. A readable kerx excludes them all. */
export function fallbackGlyphLimit(primary: Uint8Array): number {
  return hasTableData(primary, "kerx") ? 0 : glyphCount(requiredSfntTable(primary, "maxp"));
}

/**
 * HarfBuzz's Hebrew shaper requires an explicit hebr script to use GPOS. Even a DFLT kern
 * feature leaves Hebrew using legacy pairs in visual order, unless kerx takes precedence.
 * Keep only direct cmap matches exclusive to Hebrew while the subset retains GPOS kerning.
 * https://github.com/harfbuzz/harfbuzz/blob/main/src/hb-ot-shaper-hebrew.cc#L194
 * https://github.com/harfbuzz/harfbuzz/blob/main/src/hb-ot-shape.cc#L143-L185
 */
async function hebrewFallback(
  source: Uint8Array,
  subset: Uint8Array,
  kern: Uint8Array,
  limit = fallbackGlyphLimit(source),
) {
  if (limit === 0 || !hasGposKern(sfntTable(subset, "GPOS"))) {
    return subset;
  }
  const hb = await import("harfbuzzjs");
  const face = new hb.Face(new hb.Blob(source), 0);
  const scripts = face.getTableScriptTags("GPOS");
  if (scripts.length === 0 || scripts.includes("hebr")) {
    return subset;
  }
  const to = await openFont(subset);
  const points = to.codePoints.filter((cp) => isHebrew(String.fromCodePoint(cp)));
  if (points.length === 0) {
    return subset;
  }
  const from = new hb.Font(face);
  const glyphs = new Map<number, number>();
  for (const cp of points) {
    const oldGlyph = from.nominalGlyph(cp);
    const newGlyph = to.glyphForCodePoint(cp);
    if (oldGlyph && newGlyph && to.stringsForGlyph(newGlyph).every((char) => isHebrew(char))) {
      glyphs.set(oldGlyph, newGlyph);
    }
  }
  const table = subsetFallbackKern(kern, glyphs, limit);
  return table ? withTable(subset, "kern", table) : subset;
}

/**
 * HarfBuzz drops the legacy kern table when it subsets, because it can't renumber its glyphs.
 * This puts back the pairs of the glyphs the subset kept and warns about the kerning it can't
 * carry over. Fonts with GPOS kerning keep only the Hebrew fallback above.
 * When the source can't be read for it, the subset stays as HarfBuzz made it.
 */
export async function restoreKerning(
  source: Uint8Array,
  subset: Uint8Array,
  selection?: SubsetSelection,
  kernLimit?: number,
): Promise<KernedFont> {
  try {
    const kern = sfntTable(source, "kern");
    if (!kern) {
      return { font: subset, warnings: [] };
    }
    if (hasGposKern(sfntTable(source, "GPOS"))) {
      // Avoid opening either font again for selections without Hebrew.
      const checkHebrew =
        !selection ||
        selection.codePoints.some((cp) => isHebrew(String.fromCodePoint(cp))) ||
        selection.ligatures?.some((text) => isHebrew(text));
      return {
        font: checkHebrew ? await hebrewFallback(source, subset, kern, kernLimit) : subset,
        warnings: [],
      };
    }
    const kept = subsetKern(kern, await matchSubsetGlyphs(source, subset));
    return {
      font: kept.table ? withTable(subset, "kern", kept.table) : subset,
      warnings: kernLossWarnings(kept.loss),
    };
  } catch (error) {
    if (error instanceof MalformedFontError) {
      return { font: subset, warnings: kernLossWarnings(error) };
    }
    throw error;
  }
}
