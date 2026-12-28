import * as hb from "harfbuzzjs";
import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import type { SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { requiredSfntTable, withTable } from "../src/font/sfnt";
import { withGposKern } from "./merge-fixtures";
import { sortPairSets } from "../src/font/gpos";
import { extract, importFontext, multiLookupFont, scriptsFont, variableFont } from "./setup";

const options: SubsetOption = { engine: "subset", formats: ["ttf"], fontName: "Layout" };
const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));

function advance(bytes: Buffer, text: string, weight = 400) {
  const font = new hb.Font(new hb.Face(new hb.Blob(bytes), 0));
  font.setVariations([new hb.Variation("wght", weight)]);
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  return buffer.getGlyphInfosAndPositions().reduce((sum, item) => sum + (item.xAdvance ?? 0), 0);
}

// Intersecting rows make the writer group the second glyphs by class instead of glyph ID.
function pairFont() {
  const font = decode(multiLookupFont);
  const pair = new Ot.Gpos.Pair();
  const order = font.glyphs.decideOrder();
  for (const [left, rights] of [
    [1, [3, 4, 9, 10]],
    [2, [3, 4]],
    [3, [1, 5, 7, 8, 10]],
    [4, [1, 7]],
    [7, [6]],
  ] as const) {
    for (const right of rights) {
      pair.adjustments.set(
        [order.at(left)],
        [order.at(right)],
        [{ ...Ot.Gpos.ZeroAdjustment, dWidth: -10 * left - right }, Ot.Gpos.ZeroAdjustment],
      );
    }
  }
  const kern = { tag: "kern", lookups: [pair] };
  const script = {
    defaultLanguage: { requiredFeature: null, features: [kern] },
    languages: new Map(),
  };
  font.gpos = new Ot.Gpos.Table(new Map([["DFLT", script]]), [kern], [pair]);
  const sfnt = FontIo.writeFont(font);
  sortPairSets(sfnt.tables.get("GPOS"));
  return FontIo.writeSfntOtf(sfnt);
}

function withScript(input: Buffer, tag: string, from: string, start: number) {
  const font = decode(input);
  const { cmap, gsub } = font;
  expect.assert(cmap && gsub);
  const script = gsub.scripts.get("DFLT");
  expect.assert(script);
  gsub.scripts = new Map([[tag, script]]);
  const liga = gsub.features.find((feature) => feature.tag === "liga");
  expect.assert(liga);
  liga.tag = "rlig";
  const letters = [...from].map((c) => cmap.unicode.get(Number(c.codePointAt(0))));
  cmap.unicode.clear();
  for (const [i, glyph] of letters.entries()) {
    expect.assert(glyph);
    cmap.unicode.set(start + i, glyph);
  }
  return encode(font);
}

describe("merged layout", () => {
  it("keeps all pairs of a GPOS row searchable in a merge and a subset", async () => {
    const { mergeFonts } = await importFontext();
    const first = pairFont();
    const result = await extract(first, {
      ...options,
      characters: " abcdefghijklΩ",
      donor: { input: scriptsFont },
    });
    for (const data of [first, await mergeFonts(first, scriptsFont), result.ttf as Buffer]) {
      for (const [text, adjustment] of [
        [" b", -13],
        [" c", -14],
        [" h", -19],
        [" i", -20],
      ] as const) {
        expect(advance(data, text)).toBe(advance(data, " ") + advance(data, text[1]) + adjustment);
      }
    }
  });

  it.each([
    { type: 2, extension: [] },
    { type: 9, extension: [1, 2, 0, 8] },
  ])("moves both value records together in lookup type $type", ({ type, extension }) => {
    const header = [1, 0, 0, 0, 10, 1, 4, type, 0, 1, 8];
    const pair = [1, 0, 0x14, 0x04, 1, 12, 2];
    const words = [...header, ...extension, ...pair, 9, 10, 18, 30, 2, 40, 20, 60];
    const gpos = Buffer.alloc(words.length * 2);
    words.forEach((value, i) => gpos.writeUInt16BE(value, i * 2));
    sortPairSets(gpos);
    expect(
      Array.from({ length: 8 }, (_, i) => gpos.readUInt16BE(gpos.length - 16 + i * 2)),
    ).toEqual([2, 40, 20, 60, 9, 10, 18, 30]);
  });

  it.each([
    ["deva", "dev2", "१२", "३४५"],
    ["beng", "bng2", "১২", "৩৪৫"],
  ])("retains %s features when %s becomes the preferred tag", async (oldTag, newTag, one, two) => {
    const { mergeFonts } = await importFontext();
    const first = withScript(scriptsFont, oldTag, "fi", Number(one.codePointAt(0)));
    const second = withScript(multiLookupFont, newTag, "abc", Number(two.codePointAt(0)));
    const result = await extract(first, {
      ...options,
      characters: one + two,
      donor: { input: second },
    });
    for (const data of [
      await mergeFonts(first, second),
      await mergeFonts(second, first),
      result.ttf as Buffer,
    ]) {
      const font = await openFont(data);
      expect(font.shape(one)).toHaveLength(1);
      expect(font.shape(two)).toHaveLength(1);
    }
  });

  it("retains a donor variation selector without a nominal glyph, including in chunks", async () => {
    const font = decode(multiLookupFont);
    const { cmap } = font;
    const base = cmap?.unicode.get(98);
    const alt = cmap?.unicode.get(99);
    expect.assert(cmap);
    expect.assert(base);
    expect.assert(alt);
    cmap.unicode.clear();
    cmap.unicode.set(0x27_64, base);
    cmap.vs.set(0x27_64, 0xfe_0f, alt);
    alt.horizontal = { start: 0, end: 900 };
    const donor = { input: encode(font) };
    const result = await extract(scriptsFont, {
      ...options,
      characters: "A❤️\u180B",
      ignoreControls: true,
      donor,
      split: "scripts",
    } satisfies SubsetOption);
    expect(result.chunks?.map(({ script }) => script)).toEqual(["latin"]);
    const explicit = await extract(scriptsFont, {
      ...options,
      characters: "A",
      ligatures: ["❤️"],
      donor,
    });
    for (const data of [result.ttf, result.chunks?.[0].ttf, explicit.ttf]) {
      expect(advance(data as Buffer, "❤")).toBe(600);
      expect(advance(data as Buffer, "❤️")).toBe(900);
    }
  });

  it("retains the selected variant without importing an ignored selector glyph", async () => {
    const font = decode(multiLookupFont);
    const { cmap } = font;
    expect.assert(cmap);
    const selector = cmap.unicode.get(99);
    const alternate = cmap.unicode.get(100);
    expect.assert(selector);
    expect.assert(alternate);
    cmap.unicode.set(0xfe_0f, selector);
    cmap.vs.set(98, 0xfe_0f, alternate);
    alternate.horizontal = { start: 0, end: 900 };
    const result = await extract(scriptsFont, {
      ...options,
      characters: "Ab\uFE0F",
      donor: { input: encode(font) },
      ignoreControls: true,
    });
    const data = result.ttf as Buffer;
    const merged = await openFont(data);
    expect(merged.codePoints).toEqual([65, 98]);
    expect(advance(data, "b\uFE0F")).toBe(900);
  });

  it("keeps legacy pairs in existing positioning scripts and named languages", async () => {
    const { mergeFonts } = await importFontext();
    const first = decode(scriptsFont);
    const single = new Ot.Gpos.Single();
    const a = first.cmap?.unicode.get(65);
    expect.assert(a);
    single.adjustments.set(a, { ...Ot.Gpos.ZeroAdjustment, dX: 5 });
    const feature = { tag: "dist", lookups: [single] };
    const lang = { requiredFeature: null, features: [feature] };
    const gpos = new Ot.Gpos.Table();
    gpos.features.push(feature);
    gpos.lookups.push(single);
    gpos.scripts.set("DFLT", { defaultLanguage: lang, languages: new Map() });
    gpos.scripts.set("latn", { defaultLanguage: null, languages: new Map([["TRK ", lang]]) });
    first.gpos = gpos;
    const input = withTable(encode(first), "kern", requiredSfntTable(scriptsFont, "kern"));
    const merged = await mergeFonts(input, withGposKern(multiLookupFont));
    expect(advance(merged, "AV")).toBe(1120);
    const latin = decode(merged).gpos?.scripts.get("latn");
    expect(latin?.languages.get("TRK ")?.features.map(({ tag }) => tag)).toContain("kern");
    expect(latin?.defaultLanguage?.features.map(({ tag }) => tag)).toContain("kern");
  });

  it("retains required feature variations in named languages and rejects conflicting tags", async () => {
    const { mergeFonts } = await importFontext();
    const first = decode(variableFont);
    const { gsub, fvar } = first;
    expect.assert(gsub);
    expect.assert(fvar);
    const required = gsub.features[0];
    required.tag = "rlig";
    const language = { requiredFeature: required, features: [] };
    gsub.scripts.clear();
    gsub.scripts.set("latn", { defaultLanguage: null, languages: new Map([["TRK ", language]]) });
    gsub.featureVariations = [
      {
        conditions: [{ dim: fvar.axes[0].dim, min: 1, max: 1 }],
        substitutions: new Map([[required, { tag: "rlig", lookups: [] }]]),
      },
    ];
    const left = encode(first);
    const second = decode(multiLookupFont);
    const other = second.gsub;
    expect.assert(other);
    const plain = other.scripts.get("DFLT")?.defaultLanguage;
    expect.assert(plain);
    other.scripts.clear();
    other.scripts.set("latn", { defaultLanguage: null, languages: new Map([["TRK ", plain]]) });
    other.scripts.set("cyrl", { defaultLanguage: plain, languages: new Map() });
    const result = decode(await mergeFonts(left, encode(second)));
    const system = result.gsub?.scripts.get("latn")?.languages.get("TRK ");
    const feature = system?.requiredFeature;
    expect.assert(feature);
    expect(feature.tag).toBe("rlig");
    expect(result.gsub?.featureVariations?.[0].substitutions.get(feature)?.lookups).toEqual([]);
    plain.requiredFeature = other.features[0];
    plain.features = plain.features.slice(1);
    await expect(mergeFonts(left, encode(second))).rejects.toThrow(
      "Required feature cannot be merged",
    );
  });

  it("keeps a single-coordinate variation and same-tag donor features at every weight", async () => {
    const { mergeFonts } = await importFontext();
    const font = decode(variableFont);
    const { gsub, fvar } = font;
    expect.assert(gsub);
    expect.assert(fvar);
    const liga = gsub.features[0];
    const alternate = { ...liga };
    liga.lookups = [];
    gsub.featureVariations = [
      {
        conditions: [{ dim: fvar.axes[0].dim, min: 1, max: 1 }],
        substitutions: new Map([[liga, alternate]]),
      },
    ];
    const defaults = gsub.scripts.get("DFLT");
    expect.assert(defaults);
    gsub.scripts.set("latn", defaults);
    const first = encode(font);
    const second = decode(multiLookupFont);

    // Give the donor an unshared input for abc.
    const a = second.cmap?.unicode.get(97);
    expect.assert(a);
    second.cmap?.unicode.set(120, a);
    const donor = { input: encode(second) };
    const result = await extract(first, { ...options, characters: "fixbc", donor });
    for (const data of [await mergeFonts(first, donor.input), result.ttf as Buffer]) {
      expect(advance(data, "fi")).toBe(1200);
      expect(advance(data, "fi", 900)).toBe(700);
      expect(advance(data, "xbc", 900)).toBe(advance(donor.input, "xbc"));
    }
  });
});
