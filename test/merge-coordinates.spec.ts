import * as hb from "harfbuzzjs";
import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import { extract, importFontext, multiLookupFont, scriptsFont, variableFont } from "./setup";

const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));

async function subset(first: Buffer, characters: string, input?: Buffer) {
  const { ttf } = await extract(first, {
    engine: "subset",
    fontName: "Positions",
    formats: ["ttf"],
    characters,
    donor: input && { input },
  });
  expect.assert(ttf);
  return ttf;
}

function fiCarets(input: Buffer, weight = 400) {
  const font = new hb.Font(new hb.Face(new hb.Blob(input), 0));
  font.setVariations([new hb.Variation("wght", weight)]);
  const buffer = new hb.Buffer();
  buffer.addText("fi");
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  const glyphs = buffer.getGlyphInfos();
  expect(glyphs).toHaveLength(1);
  return font.getLigatureCarets(hb.Direction.LTR, glyphs[0].codepoint);
}

function addCaret(font: Ot.Font, fixed?: number) {
  const lookup = font.gsub?.lookups[0];
  expect.assert(lookup?.type === Ot.Gsub.LookupType.Ligature);
  const fi = lookup.mapping[0].to;
  const x = fixed ?? Ot.Var.Ops.scale(0.5, fi.horizontal.end);
  font.gdef = new Ot.Gdef.Table();
  font.gdef.ligCarets = new Map([[fi, [{ x }]]]);
}

describe("GDEF ligature carets", () => {
  it.each([500, 2000])("scales signed caret coordinates to %i units per em", async (upem) => {
    const { mergeFonts } = await importFontext();
    const primary = decode(await subset(multiLookupFont, "b"));
    primary.head.unitsPerEm = upem;
    const first = encode(primary);
    const donor = decode(scriptsFont);
    addCaret(donor, -40);
    const second = encode(donor);
    expect(fiCarets(second)).toEqual([-40]);
    for (const data of [await mergeFonts(first, second), await subset(first, "bfi", second)]) {
      expect(fiCarets(data)).toEqual([(-40 * upem) / 1000]);
    }
  });

  it("keeps the primary caret at half the variable ligature advance", async () => {
    const { mergeFonts } = await importFontext();
    const primary = decode(variableFont);
    addCaret(primary);
    const first = encode(primary);
    for (const data of [
      first,
      await mergeFonts(first, multiLookupFont),
      await subset(first, "bfi", multiLookupFont),
    ]) {
      expect(fiCarets(data)).toEqual([300]);
      expect(fiCarets(data, 900)).toEqual([350]);
    }
  });
});

/** Switch XAdvance fields to YAdvance after encoding to bypass the writer's YAdvance bug. */
function verticalAdjustment(kind: "single" | "pair" | "variable") {
  const font = decode(kind === "variable" ? variableFont : scriptsFont);
  const a = font.cmap?.unicode.get(65);
  const v = font.cmap?.unicode.get(86);
  expect.assert(a && v);
  const delta: number[] = [];
  delta[16] = -1;
  const adjustment =
    kind === "variable"
      ? { ...Ot.Gpos.ZeroAdjustment, dWidth: Ot.Var.Ops.minus(a.horizontal.end, 680) }
      : { ...Ot.Gpos.ZeroAdjustment, dWidth: -80, dWidthDevice: delta };
  const lookup = kind === "pair" ? new Ot.Gpos.Pair() : new Ot.Gpos.Single();
  if (lookup.type === Ot.Gpos.LookupType.Pair) {
    lookup.adjustments.set([a], [v], [adjustment, Ot.Gpos.ZeroAdjustment]);
  } else {
    lookup.adjustments.set(a, adjustment);
  }
  const feature = { tag: "vkrn", lookups: [lookup] };
  const language = { requiredFeature: null, features: [feature] };
  if (kind === "variable") {
    // Both tables refer to the same variation store, with different delta sets.
    addCaret(font);
  }
  font.gpos = new Ot.Gpos.Table(
    new Map([["DFLT", { defaultLanguage: language, languages: new Map() }]]),
    [feature],
    [lookup],
  );
  const sfnt = FontIo.writeFont(font);
  const gpos = sfnt.tables.get("GPOS");
  expect.assert(gpos);
  const list = gpos.readUInt16BE(8);
  const record = list + gpos.readUInt16BE(list + 2);
  const table = record + gpos.readUInt16BE(record + 6);
  expect(gpos.readUInt16BE(table + 4)).toBe(0x44);
  gpos.writeUInt16BE(0x88, table + 4);
  return FontIo.writeSfntOtf(sfnt);
}

function adjustmentOf(font: Ot.Font) {
  const a = font.cmap?.unicode.get(65);
  const v = font.cmap?.unicode.get(86);
  const lookup = font.gpos?.lookups[0];
  expect.assert(a && v && lookup);
  if (lookup.type === Ot.Gpos.LookupType.Pair) {
    return lookup.adjustments.get(a, v)?.[0];
  }
  expect.assert(lookup.type === Ot.Gpos.LookupType.Single);
  return lookup.adjustments.get(a);
}

describe("vertical GPOS adjustments", () => {
  it.each(["single", "pair"] as const)(
    "keeps %s pixel deltas on the vertical axis",
    async (kind) => {
      const { mergeFonts } = await importFontext();
      const input = verticalAdjustment(kind);
      const other = decode(multiLookupFont);
      other.head.unitsPerEm = 2000;
      const first = encode(other);
      for (const [data, height] of [
        [input, -80],
        [await mergeFonts(input, first), -80],
        [await mergeFonts(first, input), -160],
      ] as const) {
        const value = adjustmentOf(decode(data));
        expect(value).toMatchObject({ dWidth: 0, dHeight: height });
        expect(value?.dWidthDevice).toBeUndefined();
        expect(value?.dHeightDevice?.[16]).toBe(-1);
      }
    },
  );

  it("keeps a variable vertical advance with constant horizontal advance", async () => {
    const { mergeFonts } = await importFontext();
    const input = verticalAdjustment("variable");
    for (const data of [
      input,
      await mergeFonts(input, multiLookupFont),
      await subset(input, "bAVfi", multiLookupFont),
    ]) {
      const font = decode(data);
      const value = adjustmentOf(font);
      const weight = font.fvar?.axes[0].dim;
      expect.assert(value);
      expect.assert(weight);
      expect(Ot.Var.Ops.originOf(value.dHeight)).toBe(-80);
      expect(Ot.Var.Ops.evaluate(value.dHeight, new Map([[weight, 1]]))).toBe(20);
      expect(fiCarets(data, 900)).toEqual([350]);
    }
  });
});
