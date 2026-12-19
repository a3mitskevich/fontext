import { requiredSfntTable, sfntTable, withTable } from "../font/sfnt";
import { glyphCount } from "../font/tables";

export const INDEXED_TABLES = ["SVG ", "morx", "kerx", "EBDT", "EBLC"];
const BITMAP = ["EBDT", "EBLC"];

const count = (font: Uint8Array) => glyphCount(requiredSfntTable(font, "maxp"));

export function assertIndexedTables(tags: string[], option: Readonly<Record<string, unknown>>) {
  const { axes } = option;
  if (
    tags.some((tag) => INDEXED_TABLES.includes(tag)) &&
    (option.engine !== "convert" ||
      option.split !== undefined ||
      option.transform !== undefined ||
      (axes && Object.keys(axes).length > 0) ||
      (Array.isArray(option.formats) && option.formats.every((format) => format === "svg")))
  ) {
    throw new Error(
      "Glyph-indexed keepTables require binary convert without split, axes or transform",
    );
  }
}

/** A missing tag is a no-op, including for fonts with unmapped glyphs. */
export function keepsGlyphIds(tags: readonly string[], source: Uint8Array): boolean {
  return tags.some((tag) => INDEXED_TABLES.includes(tag) && sfntTable(source, tag) !== undefined);
}

function tablesToCopy(
  source: Uint8Array,
  tags: readonly string[],
  dropped: readonly string[],
): string[] {
  const copy = new Set(tags);
  const companions: Record<string, string[]> = {
    morx: ["feat"],
    kerx: ["ankr"],
    EBDT: BITMAP,
    EBLC: BITMAP,
  };
  for (const tag of tags.filter((name) => sfntTable(source, name))) {
    for (const companion of companions[tag] ?? []) {
      if (sfntTable(source, companion)) {
        if (dropped.includes(companion)) {
          throw new Error(`Cannot keep ${tag} and drop its companion ${companion}`);
        }
        copy.add(companion);
      } else if (BITMAP.includes(tag)) {
        throw new Error("Cannot keep bitmap data without both EBDT and EBLC");
      }
    }
  }
  return [...copy];
}

/** Indexed tables are only copied from an unsplit source with every original glyph retained. */
export function keepSourceTables(
  source: Uint8Array,
  subset: Uint8Array,
  tags: readonly string[],
  dropped: readonly string[] = [],
): Uint8Array {
  if (tags.length === 0) {
    return subset;
  }
  if (keepsGlyphIds(tags, source) && count(source) !== count(subset)) {
    throw new Error("Cannot keep glyph-indexed tables after the glyph count changed");
  }
  return tablesToCopy(source, tags, dropped).reduce((font, tag) => {
    const table = sfntTable(source, tag);
    return table && (INDEXED_TABLES.includes(tag) || !sfntTable(font, tag))
      ? withTable(font, tag, table)
      : font;
  }, subset);
}
