import { FontIo, Ot } from "ot-builder";
import { describe, expect, it, test, vi } from "vitest";
import { extract as extractLocal, type SubsetOption } from "../src";
import * as subsetting from "../src/engines/hb-subset";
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
function chainedHeart(mode: "different" | "identical" | "required" | "base only"): Buffer {
  const font = FontIo.readFont(FontIo.readSfntOtf(heartFont("liga")), Ot.ListGlyphStoreFactory);
  const gsub = font.gsub;
  const liga = gsub?.lookups[0];
  const language = gsub?.scripts.get("DFLT")?.defaultLanguage;
  expect.assert(gsub && language && liga?.type === Ot.Gsub.LookupType.Ligature);
  const [base, selector] = liga.mapping[0].from;
  const intermediate = font.glyphs.decideOrder().at(6);
  if (mode !== "different") {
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
  if (mode === "required" || mode === "base only") {
    language.requiredFeature = language.features.pop() ?? null;
    const direct = { from: [base, selector], to: liga.mapping[0].to };
    liga.mapping = mode === "required" ? [...liga.mapping, direct] : [direct];
  }
  return FontIo.writeSfntOtf(FontIo.writeFont(font));
}

const cases = (input: Buffer) =>
  [
    ["primary", input, options],
    ["donor", multiLookupFont, { ...options, characters: "b", donor: { input } }],
  ] as const;

/** A second lookup skips base glyphs. Only GDEF marks the first result as a ligature. */
function classifiedLigature(ignoreBase: boolean) {
  const font = FontIo.readFont(FontIo.readSfntOtf(scriptsFont), Ot.ListGlyphStoreFactory);
  const base = font.cmap?.unicode.get(65);
  const mark = font.cmap?.unicode.get(0x03_01);
  const liga = font.gsub?.lookups[0];
  expect.assert(base && mark && font.gsub && liga?.type === Ot.Gsub.LookupType.Ligature);
  const to = liga.mapping[0].to;
  liga.mapping = [{ from: [base, mark], to }];
  base.horizontal = { start: 0, end: 800 };
  const replace = new Ot.Gsub.Single();
  replace.mapping.set(to, base);
  replace.ignoreGlyphs = new Set(ignoreBase ? [base] : []);
  font.gsub.lookups.push(replace);
  font.gsub.features[0].lookups.push(replace);
  font.gdef = new Ot.Gdef.Table();
  font.gdef.glyphClassDef = new Map([
    [base, Ot.Gdef.GlyphClass.Base],
    [mark, Ot.Gdef.GlyphClass.Mark],
    [to, Ot.Gdef.GlyphClass.Ligature],
  ]);
  return FontIo.writeSfntOtf(FontIo.writeFont(font));
}

describe("requested ligatures when dropping GDEF", () => {
  const source = classifiedLigature(true);
  const accent = "A\u0301";
  const settings = { ligatures: [accent], layoutFeatures: "all" as const };

  it.each(cases(source))(
    "should reject loss of the %s substitution even with all features",
    async (_, input, request) => {
      const subset = (dropTables: string[]) =>
        extract(input, { ...request, ...settings, dropTables });
      expect(advance(source, accent)).toBe(800);
      const { ttf } = await subset([]);
      expect.assert(ttf);
      expect(advance(ttf, accent)).toBe(800);
      await expect(subset(["GDEF"])).rejects.toThrow("Cannot drop GDEF");
    },
  );

  it.each(cases(classifiedLigature(false)))(
    "should let the %s substitution survive without GDEF",
    async (_, input, request) => {
      const { ttf } = await extract(input, { ...request, ...settings, dropTables: ["GDEF"] });
      expect.assert(ttf);
      expect(advance(ttf, accent)).toBe(800);
    },
  );
});

test("should share one verification pass across unencoded ligatures and skip it for text", async () => {
  const font = FontIo.readFont(FontIo.readSfntOtf(multiLookupFont), Ot.ListGlyphStoreFactory);
  expect.assert(font.cmap);
  for (const cp of [0xe0_01, 0xe0_02, 0xe0_03, 0xe0_04]) {
    font.cmap.unicode.delete(cp);
  }
  const subset = vi.spyOn(subsetting, "hbSubset");
  try {
    await extractLocal(scriptsFont, { ...options, ligatures: [], characters: "AV" });
    expect(subset.mock.calls.map(([, input]) => input.flags)).toEqual([
      subsetting.SubsetFlag.NO_HINTING | subsetting.SubsetFlag.NOTDEF_OUTLINE,
    ]);
    subset.mockClear();
    await extractLocal(FontIo.writeSfntOtf(FontIo.writeFont(font)), {
      ...options,
      layoutFeatures: ["liga"],
      ligatures: ["abc", "def", "ghi", "jkl"],
    });
    expect(subset).toHaveBeenCalledTimes(2);
    const [[source, input], [verified, check]] = subset.mock.calls;
    expect(verified).toBe(source);
    expect.assert(input.flags);
    expect(input.flags & subsetting.SubsetFlag.RETAIN_GIDS).toBe(0);
    expect(check).toEqual({
      ...input,
      flags: input.flags | subsetting.SubsetFlag.RETAIN_GIDS,
    });
  } finally {
    subset.mockRestore();
  }
});

describe("requested ligatures with a variation selector", () => {
  const heart = heartFont("liga");
  const variant = heartFont("variant with GSUB");
  const chain = chainedHeart("different");
  const identical = chainedHeart("identical");
  const required = chainedHeart("required");
  const unchanged = chainedHeart("base only");

  it.each(cases(required))(
    "should reject loss of a required %s substitution even if disabling liga keeps it",
    async (_, input, request) => {
      const source = await openFont(required);
      expect(source.shape(text, ["-liga"])).toEqual(source.shape(text));
      expect(advance(required, text)).toBe(550);
      await expect(
        extract(input, { ...request, layoutFeatures: ["ccmp", "kern"] }),
      ).rejects.toThrow("Ligatures do not form");
    },
  );

  it.each(cases(unchanged))(
    "should accept an unchanged %s glyph even if disabling liga changes it",
    async (_, input, request) => {
      const source = await openFont(unchanged);
      expect(source.shape(text, ["-liga"])).not.toEqual(source.shape(text));
      expect(advance(unchanged, text)).toBe(600);
      for (const preset of ["geometry", "outline-render"] as const) {
        const { ttf } = await extract(input, {
          ...request,
          preset,
          layoutFeatures: ["ccmp", "kern"],
        });
        expect.assert(ttf);
        expect(advance(ttf, text)).toBe(600);
      }
    },
  );

  it.each(cases(identical))(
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

  it.each(cases(chain))(
    "should reject a %s intermediate left by ccmp alone",
    async (_, input, request) => {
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
    },
  );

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
