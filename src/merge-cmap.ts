import type { Ot } from "ot-builder";
import type { Font } from "./font/font";

/**
 * Format 14 default ranges refer back to the nominal map. ot-builder resolves them
 * before we supply HarfBuzz's map and loses them when there is no Windows subtable.
 * Explicit variants already point at the right glyphs and need no restoration.
 */
function restoreDefaults(cmap: Ot.Cmap.Table, data: Buffer, offset: number): void {
  const count = data.readUInt32BE(offset + 6);
  for (let i = 0; i < count; i++) {
    const record = offset + 10 + 11 * i;
    const selector = data.readUIntBE(record, 3);
    const defaults = data.readUInt32BE(record + 3);
    const ranges = defaults ? data.readUInt32BE(offset + defaults) : 0;
    for (let j = 0; j < ranges; j++) {
      const range = offset + defaults + 4 + 4 * j;
      const start = data.readUIntBE(range, 3);
      const end = start + data.readUInt8(range + 3);
      for (let cp = start; cp <= end; cp++) {
        const glyph = cmap.unicode.get(cp);
        if (glyph) {
          cmap.vs.set(cp, selector, glyph);
        }
      }
    }
  }
}

/** Normalize both the base characters and their default variants before resolving overlaps. */
export function useUnicodeMap(font: Ot.Font, source: Font, original: Ot.Sfnt): void {
  const { cmap } = font;
  const data = original.tables.get("cmap");
  if (!cmap || !data) {
    throw new Error("Missing cmap");
  }
  const glyphs = font.glyphs.decideOrder();
  cmap.unicode.clear();
  for (const cp of source.codePoints) {
    const glyph = source.glyphForCodePoint(cp);
    if (glyph) {
      cmap.unicode.set(cp, glyphs.at(glyph));
    }
  }
  const count = data.readUInt16BE(2);
  for (let i = 0; i < count; i++) {
    const entry = 4 + 8 * i;
    if (data.readUInt16BE(entry) === 0 && data.readUInt16BE(entry + 2) === 5) {
      const offset = data.readUInt32BE(entry + 4);
      if (data.readUInt16BE(offset) === 14) {
        restoreDefaults(cmap, data, offset);
      }
    }
  }
}
