import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import type { SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { advance } from "./merge-shaping";
import { extract, multiLookupFont, scriptsFont } from "./setup";

const HEART = 0x27_64;
const VS16 = 0xfe_0f;
const text = String.fromCodePoint(HEART, VS16);
const options: SubsetOption = {
  engine: "subset",
  fontName: "heart",
  formats: ["ttf"],
  preset: "geometry",
  ligatures: [text],
};

/** Reuse the fi glyphs, with the same advance for each but different outlines. */
function heartFont(mode: "liga" | "ignored" | "format 14" | "variant with GSUB"): Buffer {
  const font = FontIo.readFont(FontIo.readSfntOtf(scriptsFont), Ot.ListGlyphStoreFactory);
  const { cmap, gsub } = font;
  const base = cmap?.unicode.get(102);
  const selector = cmap?.unicode.get(105);
  const liga = gsub?.lookups[0];
  expect.assert(cmap && base && selector && gsub && liga?.type === Ot.Gsub.LookupType.Ligature);
  cmap.unicode.clear();
  cmap.unicode.set(HEART, base);
  if (mode === "liga") {
    cmap.unicode.set(VS16, selector);
  } else if (mode === "format 14" || mode === "variant with GSUB") {
    cmap.vs.set(HEART, VS16, selector);
  }
  if (mode === "variant with GSUB") {
    const single = new Ot.Gsub.Single();
    single.mapping.set(selector, liga.mapping[0].to);
    gsub.features[0].lookups = [single];
    gsub.lookups = [single];
  }
  return FontIo.writeSfntOtf(FontIo.writeFont(font));
}

/** The ccmp step leaves an unencoded intermediate if liga is removed. */
function chainedHeart(sameOutline = false): Buffer {
  const font = FontIo.readFont(FontIo.readSfntOtf(heartFont("liga")), Ot.ListGlyphStoreFactory);
  const gsub = font.gsub;
  const liga = gsub?.lookups[0];
  const language = gsub?.scripts.get("DFLT")?.defaultLanguage;
  expect.assert(gsub && language && liga?.type === Ot.Gsub.LookupType.Ligature);
  const [base, selector] = liga.mapping[0].from;
  const intermediate = font.glyphs.decideOrder().at(6);
  if (sameOutline) {
    const target = liga.mapping[0].to;
    intermediate.geometry = target.geometry;
    const position = new Ot.Gpos.Single();
    position.adjustments.set(target, { ...Ot.Gpos.ZeroAdjustment, dWidth: -50 });
    const kern = { tag: "kern", lookups: [position] };
    const lang = { requiredFeature: null, features: [kern] };
    font.gpos = new Ot.Gpos.Table(
      new Map([["DFLT", { defaultLanguage: lang, languages: new Map() }]]),
      [kern],
      [position],
    );
  }
  const single = new Ot.Gsub.Single();
  single.mapping.set(base, intermediate);
  liga.mapping = [{ from: [intermediate, selector], to: liga.mapping[0].to }];
  const feature = { tag: "ccmp", lookups: [single] };
  gsub.lookups.unshift(single);
  gsub.features.unshift(feature);
  language.features.unshift(feature);
  return FontIo.writeSfntOtf(FontIo.writeFont(font));
}

describe("requested ligatures with a variation selector", () => {
  const heart = heartFont("liga");
  const variant = heartFont("variant with GSUB");
  const chain = chainedHeart();
  const identical = chainedHeart(true);

  it.each([
    ["primary", identical, options],
    ["donor", multiLookupFont, { ...options, characters: "b", donor: { input: identical } }],
  ] as const)(
    "should distinguish the %s ligature from its identical intermediate",
    async (_, input, request) => {
      const font = await openFont(identical);
      const [target] = font.shape(text);
      const [intermediate] = font.shape(text, ["-liga"]);
      expect(font.svgPath(target.id)).toBe(font.svgPath(intermediate.id));
      expect(font.advanceWidth(target.id)).toBe(font.advanceWidth(intermediate.id));
      expect(advance(identical, text)).toBe(550);
      const { ttf } = await extract(input, {
        ...request,
        layoutFeatures: ["ccmp", "liga", "kern"],
      });
      expect.assert(ttf);
      expect(advance(ttf, text)).toBe(550);
      await expect(
        extract(input, { ...request, layoutFeatures: ["ccmp", "kern"] }),
      ).rejects.toThrow("GSUB feature(s) liga");
    },
  );

  it.each([
    ["primary", chain, options],
    ["donor", multiLookupFont, { ...options, characters: "b", donor: { input: chain } }],
  ] as const)("should reject a %s intermediate left by ccmp alone", async (_, input, request) => {
    const source = await openFont(chain);
    const [{ id }] = source.shape(text);
    const [intermediate] = source.shape(text, ["-liga"]);
    expect(source.stringsForGlyph(intermediate.id)).toEqual([]);
    expect(source.svgPath(intermediate.id)).not.toBe(source.svgPath(id));
    await expect(extract(input, { ...request, layoutFeatures: ["ccmp"] })).rejects.toThrow(
      "GSUB feature(s) liga",
    );
    const { ttf } = await extract(input, { ...request, layoutFeatures: ["ccmp", "liga"] });
    expect.assert(ttf);
    const subset = await openFont(ttf);
    const [glyph] = subset.shape(text);
    expect(subset.svgPath(glyph.id)).toBe(source.svgPath(id));
  });

  it.each([
    ["primary", heart, heart, options],
    ["donor", heart, multiLookupFont, { ...options, characters: "b", donor: { input: heart } }],
    ["format 14", variant, variant, options],
  ] as const)(
    "should reject a silent fallback to the %s glyph",
    async (_, font, input, request) => {
      const source = await openFont(font);
      const expected = source.shape(text);
      expect(expected).toHaveLength(1);
      const [{ id }] = expected;
      expect(id).not.toBe(source.glyphForCodePoint(HEART));
      expect(id).not.toBe(source.variationGlyph(HEART, VS16));
      await expect(extract(input, request)).rejects.toThrow("Cannot drop GSUB");
      await expect(
        extract(input, {
          ...request,
          preset: "outline-render",
          layoutFeatures: [],
          dropTables: ["GSUB", "GPOS", "GDEF", "kern"],
        }),
      ).rejects.toThrow("Cannot drop GSUB");
      await expect(extract(input, { ...request, dropTables: [] })).rejects.toThrow(
        "GSUB feature(s) liga",
      );
      const { ttf } = await extract(input, { ...request, layoutFeatures: ["liga"] });
      expect.assert(ttf);
      const subset = await openFont(ttf);
      const shaped = subset.shape(text);
      expect(shaped).toHaveLength(1);
      expect(shaped[0].id).not.toBe(id);
      expect(subset.svgPath(shaped[0].id)).toBe(source.svgPath(id));
    },
  );

  it.each(["ignored", "format 14"] as const)(
    "should keep the %s sequence without GSUB",
    async (mode) => {
      const input = heartFont(mode);
      const source = await openFont(input);
      const expected = source.shape(text);
      expect(expected).toHaveLength(1);
      const { ttf } = await extract(input, options);
      expect.assert(ttf);
      const subset = await openFont(ttf);
      const shaped = subset.shape(text);
      expect(shaped).toHaveLength(1);
      expect(shaped[0].id).not.toBe(expected[0].id);
      expect(subset.svgPath(shaped[0].id)).toBe(source.svgPath(expected[0].id));
    },
  );
});
