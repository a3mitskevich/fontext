import { createReader } from "../font/reader";
import { requiredSfntTable, sfntTable, withTable } from "../font/sfnt";

export function lineMetrics(source: Uint8Array) {
  const hhea = createReader(requiredSfntTable(source, "hhea"), "hhea table");
  return { ascent: hhea.int16(4), descent: hhea.int16(6) };
}

/** Keep generated glyph-dependent fields and transfer only the source line metrics. */
export function copyLineMetrics(source: Uint8Array, built: Uint8Array): Buffer {
  const hhea = new Uint8Array(requiredSfntTable(built, "hhea"));
  hhea.set(createReader(requiredSfntTable(source, "hhea"), "hhea table").bytes(4, 6), 4);
  const updated = withTable(built, "hhea", hhea);
  const original = sfntTable(source, "OS/2");
  if (!original || original.length < 78) {
    return Buffer.from(updated);
  }
  const os2 = new Uint8Array(requiredSfntTable(updated, "OS/2"));
  // Copy sTypoAscender, sTypoDescender, sTypoLineGap, usWinAscent, usWinDescent and USE_TYPO_METRICS
  os2.set(original.subarray(68, 78), 68);
  os2[63] = (os2[63] & 0x7f) | (original[63] & 0x80);
  return Buffer.from(withTable(updated, "OS/2", os2));
}
