import { FontIo, Ot } from "ot-builder";
import { describe, expect, it, test } from "vitest";
import type { LayoutFeatures, SubsetOption } from "../src";
import { advance } from "./merge-shaping";
import { extract, multiLookupFont, scriptsFont } from "./setup";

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

const accent = "A\u0301";
const options: SubsetOption = {
  engine: "subset",
  fontName: "accent",
  formats: ["ttf"],
  preset: "geometry",
  ligatures: [accent],
  dropTables: ["GDEF"],
};

const cases = (input: Buffer) =>
  [
    ["primary", input, options],
    ["donor", multiLookupFont, { ...options, characters: "b", donor: { input } }],
  ] as const;

const dependent = classifiedLigature(true);
const independent = classifiedLigature(false);
const features: LayoutFeatures[] = ["all", "default", ["liga"]];

describe.each(features.map((layoutFeatures) => ({ layoutFeatures })))(
  "dropping GDEF with $layoutFeatures",
  ({ layoutFeatures }) => {
    it.each(cases(dependent))(
      "should identify GDEF as the cause of the lost %s substitution",
      async (_, input, request) => {
        const settings = { ...request, layoutFeatures };
        expect(advance(dependent, accent)).toBe(800);
        const { ttf } = await extract(input, { ...settings, dropTables: [] });
        expect.assert(ttf);
        expect(advance(ttf, accent)).toBe(800);
        await expect(extract(input, settings)).rejects.toThrow(
          `Cannot drop GDEF: required for ligatures "${accent}"`,
        );
      },
    );

    it.each(cases(independent))(
      "should let the %s substitution survive without GDEF",
      async (_, input, request) => {
        const { ttf } = await extract(input, { ...request, layoutFeatures });
        expect.assert(ttf);
        expect(advance(ttf, accent)).toBe(800);
      },
    );
  },
);

test("should name only the missing feature when the lookup ignores no classes", async () => {
  await expect(extract(independent, { ...options, layoutFeatures: ["kern"] })).rejects.toThrow(
    /^Ligatures do not form .*GSUB feature\(s\) liga/u,
  );
});

test("should identify both GDEF and a missing feature when neither alone is enough", async () => {
  await expect(extract(dependent, options)).rejects.toThrow(
    /^Cannot drop GDEF.*GSUB feature\(s\) liga/u,
  );
});

test("should distinguish a lost lookup from a separately filtered ligature", async () => {
  const font = FontIo.readFont(FontIo.readSfntOtf(multiLookupFont), Ot.ListGlyphStoreFactory);
  const feature = font.gsub?.features.find(({ tag }) => tag === "liga");
  expect.assert(feature);
  feature.tag = "rlig";
  const primary = FontIo.writeSfntOtf(FontIo.writeFont(font));
  await expect(
    extract(primary, {
      ...options,
      ligatures: [accent, "abc"],
      donor: { input: dependent },
      layoutFeatures: ["liga"],
    }),
  ).rejects.toThrow(
    `Cannot drop GDEF: required for ligatures "${accent}". Ligatures do not form with these layoutFeatures: "abc"; they need the GSUB feature(s) rlig`,
  );
});
