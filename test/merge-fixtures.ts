import { FontIo, Ot } from "ot-builder";

/** Each sparse BMP map fits format 4, but together they need over 65,535 bytes. */
export function sparseCmap(source: Buffer, start: number, supplementary = false): Buffer {
  const font = FontIo.readFont(FontIo.readSfntOtf(source), Ot.ListGlyphStoreFactory);
  const { cmap } = font;
  const a = cmap?.unicode.get(65);
  const v = cmap?.unicode.get(86);
  if (!cmap || !a || !v) {
    throw new Error("The sparse fixture needs A and V");
  }
  cmap.unicode.clear();
  for (let i = 0; i < 4200; i++) {
    cmap.unicode.set(start + 2 * i, i % 2 ? a : v);
  }
  if (supplementary) {
    cmap.unicode.set(0x2_00_00, a);
    cmap.vs.set(start, 0xe_01_00, a);
  }
  return FontIo.writeSfntOtf(FontIo.writeFont(font));
}

/** Give the A V legacy pair of the scripts fixture aliases in two right-to-left scripts. */
export function withRtlPairs(source: Buffer): Buffer {
  const raw = FontIo.readSfntOtf(source);
  const font = FontIo.readFont(raw, Ot.ListGlyphStoreFactory);
  const { cmap } = font;
  const a = cmap?.unicode.get(65);
  const v = cmap?.unicode.get(86);
  const kern = raw.tables.get("kern");
  if (!cmap || !a || !v || !kern) {
    throw new Error("The RTL fixture needs legacy kerning for A V");
  }
  cmap.unicode.set(0x05_d0, a);
  cmap.unicode.set(0x05_d1, v);
  cmap.unicode.set(0x06_27, a);
  cmap.unicode.set(0x06_2f, v);
  const result = FontIo.writeFont(font);
  result.tables.set("kern", kern);
  return FontIo.writeSfntOtf(result);
}

/** Add one Latin GPOS pair to the multi-lookup fixture, which has 600-unit advances. */
export function withGposKern(source: Buffer, adjustment = -50): Buffer {
  const font = FontIo.readFont(FontIo.readSfntOtf(source), Ot.ListGlyphStoreFactory);
  const left = font.cmap?.unicode.get(0x62);
  const right = font.cmap?.unicode.get(0x63);
  if (!left || !right) {
    throw new Error("The kerning fixture needs b and c");
  }
  const pair = new Ot.Gpos.Pair();
  pair.adjustments.set(
    [left],
    [right],
    [{ ...Ot.Gpos.ZeroAdjustment, dWidth: adjustment }, Ot.Gpos.ZeroAdjustment],
  );
  const kern = { tag: "kern", lookups: [pair] };
  const script = {
    defaultLanguage: { requiredFeature: null, features: [kern] },
    languages: new Map([["TRK ", { requiredFeature: null, features: [kern] }]]),
  };
  font.gpos = new Ot.Gpos.Table(new Map([["latn", script]]), [kern], [pair]);
  return FontIo.writeSfntOtf(FontIo.writeFont(font));
}

/** AV and VA adjust the first glyph and consume the second, even for zero adjustments. */
export function withPairValues(
  source: Buffer,
  kind: "pairs" | "classes" | "mixed",
  secondAdvance = 0,
): Buffer {
  const raw = FontIo.readSfntOtf(source);
  raw.tables.delete("kern");
  // DFLT, kern, one PairPos lookup. A and V are glyphs 6 and 7 in font-scripts.
  // prettier-ignore
  const header = [
    1, 0, 10, 30, 44,
    1, 0x44_46, 0x4c_54, 8, 4, 0, 0, 0xff_ff, 1, 0,
    1, 0x6b_65, 0x72_6e, 8, 0, 1, 0,
    1, 4,
  ];
  // Format 1 matches only AV and VA. Format 2 also matches AA and VV (zero deltas).
  const pairs = [1, 30, 4, 4, 2, 14, 22, 1, 7, -80, 0, 1, 6, -35, secondAdvance, 1, 2, 6, 7];
  // prettier-ignore
  const classes = [
    2, 40, 4, 4, 48, 58, 2, 3,
    0, 0, 0, 0, -80, 0, 0, 0, -35, secondAdvance, 0, 0,
    1, 2, 6, 7,
    1, 6, 2, 0, 1,
    1, 6, 2, 1, 2,
  ];
  // A format 1 exception for AV with no second record allows the next VA to match.
  const exception = [1, 18, 4, 0, 1, 12, 1, 7, -50, 1, 1, 6];
  const lookup = {
    pairs: [9, 0, 1, 8, 1, 2, 0, 8, ...pairs],
    classes: [2, 0, 1, 8, ...classes],
    mixed: [2, 0, 2, 10, 10 + 2 * exception.length, ...exception, ...classes],
  }[kind];
  const words = [...header, ...lookup];
  const gpos = Buffer.alloc(2 * words.length);
  words.forEach((value, i) => gpos.writeUInt16BE(value & 0xff_ff, 2 * i));
  raw.tables.set("GPOS", gpos);
  return FontIo.writeSfntOtf(raw);
}
