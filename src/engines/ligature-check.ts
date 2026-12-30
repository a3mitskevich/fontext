import { type Font, type OpenedFont, openFont } from "../font/font";

const quoted = (texts: readonly string[]): string =>
  texts.map((text) => JSON.stringify(text)).join(", ");

/** The glyph when shaping gives exactly one glyph other than .notdef. */
function singleGlyph(font: Font, text: string, features?: readonly string[]): number | undefined {
  const [first, second] = font.shape(text, features);
  return first?.id && !second ? first.id : undefined;
}

/**
 * Subsetting renumbers glyphs. Map a remaining base or variation glyph back through the
 * source cmap. Glyphs reachable only by substitution have no such mapping.
 */
function sourceGlyph(
  source: OpenedFont,
  output: OpenedFont,
  text: string,
  glyph: number,
): number | undefined {
  const [char] = output.stringsForGlyph(glyph);
  if (char !== undefined) {
    return source.glyphForCodePoint(Number(char.codePointAt(0)));
  }
  for (const [pair] of text.matchAll(/.\p{Variation_Selector}/gsu)) {
    const [base, selector] = [...pair].map((c) => Number(c.codePointAt(0)));
    if (output.variationGlyph(base, selector) === glyph) {
      return source.variationGlyph(base, selector);
    }
  }
  return undefined;
}

function lostLigaturesError(lost: readonly string[], needed: readonly string[]): Error {
  const advice =
    needed.length > 0
      ? `they need the GSUB feature(s) ${needed.join(", ")}, which the subset left out. Add them to layoutFeatures, or use "default" or "all"`
      : `use "default" or "all" for layoutFeatures`;
  return new Error(`Ligatures do not form with these layoutFeatures: ${quoted(lost)}; ${advice}`);
}

/**
 * Throws when a requested ligature the source forms no longer forms in the subset, because its
 * layout features left out the feature that forms it; the subset would hold the ligature glyph
 * that nothing reaches. Ligatures the source doesn't form keep their letters, as before.
 */
export async function assertLigaturesKept(
  source: OpenedFont,
  subset: Uint8Array,
  ligatures: readonly string[],
  droppedGsub = false,
): Promise<void> {
  const formed = ligatures.flatMap((text) => {
    const id = singleGlyph(source, text);
    return id === undefined ? [] : [{ text, id }];
  });
  if (formed.length === 0) {
    return;
  }
  const output = await openFont(subset);
  const kept = new Set(output.gsubFeatures());
  // Only pass plain feature tags to HarfBuzz's feature-string parser.
  const removed = source
    .gsubFeatures()
    .filter((tag) => !kept.has(tag) && /^[a-z0-9]+ *$/iu.test(tag));
  const disabled = removed.map((tag) => `-${tag}`);
  const lost = formed.filter(({ text, id }) => {
    const glyph = singleGlyph(output, text);
    if (glyph === undefined) {
      return true;
    }
    // HarfBuzz can hide a selector and leave just the base when GSUB is gone.
    const original = sourceGlyph(source, output, text, glyph);
    if (original !== undefined) {
      return original !== id;
    }
    // Unencoded intermediate and final glyphs may even share outlines and advances.
    // Replay the feature selection in the source so the glyph IDs are comparable.
    return disabled.length > 0 && singleGlyph(source, text, disabled) !== id;
  });
  if (lost.length === 0) {
    return;
  }
  const texts = lost.map(({ text }) => text);
  if (droppedGsub) {
    throw new Error(`Cannot drop GSUB: required for ligatures ${quoted(texts)}`);
  }
  // Disabling a required feature in the source changes the resulting glyph.
  const needed = removed.filter((tag) =>
    lost.some(({ text, id }) => singleGlyph(source, text, [`-${tag}`]) !== id),
  );
  throw lostLigaturesError(texts, needed);
}
