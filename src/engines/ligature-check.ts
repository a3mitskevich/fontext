import { type Font, openFont } from "../font/font";
import { hbSubset, SubsetFlag, type SubsetInput } from "./hb-subset";

const quoted = (texts: readonly string[]): string =>
  texts.map((text) => JSON.stringify(text)).join(", ");

/** The glyph when shaping gives exactly one glyph other than .notdef. */
function singleGlyph(font: Font, text: string, features?: readonly string[]): number | undefined {
  const [first, second] = font.shape(text, features);
  return first?.id && !second ? first.id : undefined;
}

function lostLigaturesError(lost: readonly string[], needed: readonly string[]): Error {
  const advice =
    needed.length > 0
      ? `they need the GSUB feature(s) ${needed.join(", ")}, which the subset left out. Add them to layoutFeatures, or use "default" or "all"`
      : `use "default" or "all" for layoutFeatures`;
  return new Error(`Ligatures do not form with these layoutFeatures: ${quoted(lost)}; ${advice}`);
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
  const lost: typeof formed = [];
  for (const item of formed) {
    const glyph = singleGlyph(output, item.text);
    // A hidden selector can leave a single base glyph. Undo renumbering via the cmap.
    const cp = glyph === undefined ? undefined : output.stringsForGlyph(glyph)[0]?.codePointAt(0);
    let original: number | undefined;
    if (cp !== undefined) {
      original = source.glyphForCodePoint(cp);
    } else if (glyph !== undefined) {
      // For unencoded glyphs, repeat the same filtering once with the source IDs.
      retained ??= await openFont(
        await hbSubset(bytes, { ...input, flags: (input.flags ?? 0) | SubsetFlag.RETAIN_GIDS }),
      );
      original = singleGlyph(retained, item.text);
    }
    if (original !== item.id) {
      lost.push(item);
    }
  }
  if (lost.length === 0) {
    return;
  }
  const texts = lost.map(({ text }) => text);
  if (input.dropTables?.includes("GSUB")) {
    throw new Error(`Cannot drop GSUB: required for ligatures ${quoted(texts)}`);
  }
  if (input.layoutFeatures === "*" && input.dropTables?.includes("GDEF")) {
    throw new Error(`Cannot drop GDEF: required for ligatures ${quoted(texts)}`);
  }
  // Disabling a feature can suggest a tag for the diagnostic. Only the subset proves the loss.
  const kept = new Set(output.gsubFeatures());
  const needed = source
    .gsubFeatures()
    .filter((tag) => !kept.has(tag))
    .filter((tag) => lost.some(({ text, id }) => singleGlyph(source, text, [`-${tag}`]) !== id));
  throw lostLigaturesError(texts, needed);
}
