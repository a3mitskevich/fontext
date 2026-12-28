import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import type { FontTransform, SubsetOption } from "../src";
import { advance } from "./merge-shaping";
import { extract, importFontext, multiLookupFont, scriptsFont, variableFont } from "./setup";

const options: SubsetOption = { engine: "subset", formats: ["ttf"], fontName: "Variations" };
const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));

function heartFont() {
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

  return encode(font);
}

const dropGsub: FontTransform = (bytes) => {
  const raw = FontIo.readSfntOtf(Buffer.from(bytes));
  raw.tables.delete("GSUB");
  return FontIo.writeSfntOtf(raw);
};

const dropVariants =
  (script?: string): FontTransform =>
  (data, context) => {
    if (context?.script !== script) {
      return data;
    }
    const subset = decode(Buffer.from(data));
    subset.cmap?.vs.clear();
    return encode(subset);
  };

describe("Unicode variation sequences", () => {
  const heart = heartFont();

  it("checks GSUB ligatures containing a selector without a nominal glyph", async () => {
    const font = decode(scriptsFont);
    const f = font.cmap?.unicode.get(102);
    expect.assert(f);
    font.cmap?.vs.set(102, 0xe_01_00, f);
    const { ttf } = await extract(multiLookupFont, { ...options, characters: "b" });
    expect.assert(ttf);
    const ligature = "f\u{E0100}i";
    const selection = {
      ...options,
      characters: "b",
      ligatures: [ligature],
      donor: { input: encode(font) },
    };
    const intact = await extract(ttf, selection);
    expect.assert(intact.ttf);
    expect(advance(intact.ttf, ligature)).toBe(600);
    await expect(extract(ttf, { ...selection, transform: dropGsub })).rejects.toThrow(
      "requested ligature",
    );
  });

  it.each([
    {
      source: "primary",
      first: heart,
      input: scriptsFont,
      script: undefined,
      characters: "AΩ",
      ligatures: ["❤️"],
    },
    {
      source: "donor",
      first: scriptsFont,
      input: heart,
      script: "latin",
      characters: "AΩ",
      ligatures: ["❤️"],
    },
    {
      source: "donor",
      first: scriptsFont,
      input: heart,
      script: undefined,
      characters: "AΩ❤️",
      ligatures: [],
    },
  ])(
    "detects loss of a $source sequence in the $script transform",
    async ({ first, input, script, characters, ligatures }) => {
      const selection = {
        ...options,
        characters,
        ligatures,
        donor: { input },
        ignoreControls: true,
        split: "scripts",
      } satisfies SubsetOption;
      const intact = await extract(first, selection);
      expect.assert(intact.chunks);
      for (const data of [intact.ttf, ...intact.chunks.map((chunk) => chunk.ttf)]) {
        expect.assert(data);
        expect(advance(data, "❤️")).toBe(900);
      }
      await expect(
        extract(first, { ...selection, transform: dropVariants(script) }),
      ).rejects.toThrow("variation sequence");
    },
  );
});

/** From wght 650 the first rule keeps the original feature. The fallback disables it. */
function variationFallback(tag: "GSUB" | "GPOS", nullOffsets: boolean) {
  const font = decode(variableFont);
  const a = font.cmap?.unicode.get(65);
  expect.assert(a && font.fvar && font.gsub);
  const lookup = new Ot.Gpos.Single();
  lookup.adjustments.set(a, { ...Ot.Gpos.ZeroAdjustment, dWidth: -50 });
  const feature = { tag: "kern", lookups: [lookup] };
  const lang = { requiredFeature: null, features: [feature] };
  font.gpos = new Ot.Gpos.Table(
    new Map([["DFLT", { defaultLanguage: lang, languages: new Map() }]]),
    [feature],
    [lookup],
  );
  const dim = font.fvar.axes[0].dim;
  function setFallback<L>(table: Ot.GsubGpos.TableT<L>) {
    const original = table.features[0];
    table.featureVariations = [
      { conditions: [{ dim, min: 0.5, max: 1 }], substitutions: new Map() },
      { conditions: [], substitutions: new Map([[original, { ...original, lookups: [] }]]) },
    ];
  }
  if (tag === "GSUB") {
    setFallback(font.gsub);
  } else {
    setFallback(font.gpos);
  }
  const raw = FontIo.writeFont(font);
  const data = raw.tables.get(tag);
  expect.assert(data);
  if (nullOffsets) {
    const records = data.readUInt32BE(10) + 8;
    data.writeUInt32BE(0, records + 4);
    data.writeUInt32BE(0, records + 8);
  }
  return FontIo.writeSfntOtf(raw);
}

describe("OpenType feature variations", () => {
  it("rejects a truncated record array before expanding any null offsets", async () => {
    const { mergeFonts } = await importFontext();
    const raw = FontIo.readSfntOtf(variationFallback("GSUB", true));
    const data = raw.tables.get("GSUB");
    expect.assert(data);
    data.writeUInt32BE(0xff_ff_ff_ff, data.readUInt32BE(10) + 4);
    await expect(mergeFonts(FontIo.writeSfntOtf(raw), multiLookupFont)).rejects.toThrow(
      "Malformed GSUB feature variation records",
    );
  });

  it.each([
    ["GSUB", 1750],
    ["GPOS", 1200],
  ] as const)(
    "keeps the first matching %s variation with null offsets, including after subsetting",
    async (tag, regular) => {
      const { mergeFonts } = await importFontext();
      const input = variationFallback(tag, true);
      const explicit = variationFallback(tag, false);
      const characters = "Afib";
      const filled = await extract(explicit, {
        ...options,
        characters,
        donor: { input: multiLookupFont },
        split: "scripts",
      } satisfies SubsetOption);
      const subset = await extract(explicit, { ...options, characters: "Afi" });
      expect.assert(subset.ttf);
      for (const data of [
        input,
        explicit,
        await mergeFonts(input, multiLookupFont),
        await mergeFonts(subset.ttf, multiLookupFont),
        filled.ttf,
        filled.chunks?.[0].ttf,
      ]) {
        expect.assert(data);
        expect(advance(data, "Afi", 400)).toBe(regular);
        expect(advance(data, "Afi", 900)).toBe(1350);
      }
    },
  );

  it("orders substitutions by feature index even when the required feature sorts last", async () => {
    const { mergeFonts } = await importFontext();
    const font = decode(variableFont);
    const { gsub, fvar, cmap } = font;
    const a = cmap?.unicode.get(65);
    const v = cmap?.unicode.get(86);
    expect.assert(gsub);
    expect.assert(fvar);
    expect.assert(a);
    expect.assert(v);
    const liga = gsub.features[0];
    const single = new Ot.Gsub.Single();
    single.mapping.set(a, v);
    const required = { tag: "rlig", lookups: [single] };
    gsub.lookups.push(single);
    gsub.features.push(required);
    gsub.scripts.set("DFLT", {
      defaultLanguage: { requiredFeature: required, features: [liga] },
      languages: new Map(),
    });
    gsub.featureVariations = [
      {
        conditions: [{ dim: fvar.axes[0].dim, min: 0.5, max: 1 }],
        substitutions: new Map(
          [liga, required].map((feature) => [feature, { tag: feature.tag, lookups: [] }]),
        ),
      },
    ];
    const first = encode(font);
    const filled = await extract(first, {
      ...options,
      characters: "AfiVb",
      donor: { input: multiLookupFont },
    });
    expect.assert(filled.ttf);
    for (const data of [first, await mergeFonts(first, multiLookupFont), filled.ttf]) {
      const table = decode(data).gsub;
      const substitutions = table?.featureVariations?.[0].substitutions;
      expect.assert(table);
      expect.assert(substitutions);
      const indices = [...substitutions.keys()].map((feature) => table.features.indexOf(feature));
      expect(indices).toHaveLength(2);
      expect(indices[0]).toBeLessThan(indices[1]);
      expect(advance(data, "fi", 400)).toBe(600);
      expect(advance(data, "fi", 900)).toBe(1400);
    }
  });
});
