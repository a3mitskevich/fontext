import { FontIo, Ot } from "ot-builder";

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
