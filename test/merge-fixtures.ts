import { FontIo, Ot } from "ot-builder";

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
