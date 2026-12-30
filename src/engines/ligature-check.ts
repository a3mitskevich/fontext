import { type OpenedFont as Font, openFont } from "../font/font";
import { hasSelector } from "../font/selectors";
import { sfntTable } from "../font/sfnt";
import { hbSubset, SubsetFlag, type SubsetInput } from "./hb-subset";

interface Ligature {
  text: string;
  id: number;
}

const quoted = (texts: readonly string[]): string =>
  texts.map((text) => JSON.stringify(text)).join(", ");

/** The glyph when shaping gives exactly one glyph other than .notdef. */
export function singleGlyph(
  font: Font,
  text: string,
  features?: readonly string[],
): number | undefined {
  if (hasSelector(text)) {
    return font.singleVisibleGlyph(text, features);
  }
  const [first, second] = font.shape(text, features);
  return first?.id && !second ? first.id : undefined;
}

async function subsetWithSourceIds(bytes: Uint8Array, input: SubsetInput): Promise<Font> {
  const flags = (input.flags ?? 0) | SubsetFlag.RETAIN_GIDS;
  return openFont(await hbSubset(bytes, { ...input, flags }));
}

function featureDiagnostic(source: Font, output: Font, lost: readonly Ligature[]): string {
  // Disabling a feature can suggest a tag for the diagnostic. Only the subset proves the loss.
  const kept = new Set(output.gsubFeatures());
  const needed = source
    .gsubFeatures()
    .filter((tag) => !kept.has(tag))
    .filter((tag) => lost.some(({ text, id }) => singleGlyph(source, text, [`-${tag}`]) !== id));
  const texts = lost.map(({ text }) => text);
  const advice =
    needed.length > 0
      ? `they need the GSUB feature(s) ${needed.join(", ")}, which the subset left out. Add them to layoutFeatures, or use "default" or "all"`
      : `use "default" or "all" for layoutFeatures`;
  return `Ligatures do not form with these layoutFeatures: ${quoted(texts)}; ${advice}`;
}

/**
 * Rejects a requested ligature lost when filtering layout features or dropping tables.
 * Ligatures the source doesn't form keep their letters, as before.
 */
export async function assertLigaturesKept(
  source: Font,
  subset: Uint8Array,
  ligatures: readonly string[],
  bytes: Uint8Array,
  input: SubsetInput,
): Promise<void> {
  const formed = ligatures.flatMap((text) => {
    const id = singleGlyph(source, text);
    return id === undefined ? [] : [{ text, id }];
  });
  if (formed.length === 0) {
    return;
  }
  const output = await openFont(subset);
  let retained: Font | undefined;
  const lost: Ligature[] = [];
  for (const item of formed) {
    const glyph = singleGlyph(output, item.text);
    // A hidden selector can leave a single base glyph. Undo renumbering via the cmap.
    const cp = glyph === undefined ? undefined : output.stringsForGlyph(glyph)[0]?.codePointAt(0);
    let original: number | undefined;
    if (cp !== undefined) {
      original = source.glyphForCodePoint(cp);
    } else if (glyph !== undefined) {
      // For unencoded glyphs, repeat the same filtering once with the source IDs.
      retained ??= await subsetWithSourceIds(bytes, input);
      original = singleGlyph(retained, item.text);
    }
    if (original !== item.id) {
      lost.push(item);
    }
  }
  if (lost.length === 0) {
    return;
  }
  if (input.dropTables?.includes("GSUB")) {
    const texts = lost.map(({ text }) => text);
    throw new Error(`Cannot drop GSUB: required for ligatures ${quoted(texts)}`);
  }
  if (!input.dropTables?.includes("GDEF") || !sfntTable(bytes, "GDEF")) {
    throw new Error(featureDiagnostic(source, output, lost));
  }

  // Restore just GDEF. A filtered feature can independently break another ligature.
  const dropTables = input.dropTables.filter((tag) => tag !== "GDEF");
  const withGdef = await subsetWithSourceIds(bytes, { ...input, dropTables });
  const dependent: string[] = [];
  const filtered: Ligature[] = [];
  let allFeatures: Font | undefined;
  for (const item of lost) {
    if (singleGlyph(withGdef, item.text) === item.id) {
      dependent.push(item.text);
    } else {
      filtered.push(item);
      // If restoring features alone also fails, this ligature needs both.
      allFeatures ??= await subsetWithSourceIds(bytes, { ...input, layoutFeatures: "*" });
      if (singleGlyph(allFeatures, item.text) !== item.id) {
        dependent.push(item.text);
      }
    }
  }
  const messages = [];
  if (dependent.length > 0) {
    messages.push(`Cannot drop GDEF: required for ligatures ${quoted(dependent)}`);
  }
  if (filtered.length > 0) {
    messages.push(featureDiagnostic(source, withGdef, filtered));
  }
  throw new Error(messages.join(". "));
}
