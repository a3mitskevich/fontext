import { describe, it, expect, expectTypeOf } from "vitest";
import type { ConvertOption, IconOption, MinifyOption, Preset, SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { sfntTable } from "../src/font/sfnt";
import { cffSubroutines } from "./cff-utils";
import { withGposKern } from "./merge-fixtures";
import {
  cffFont,
  extract,
  multiLookupFont,
  scriptsFont,
  textFont,
  ttfOriginalFont,
  variableFont,
} from "./setup";
import { readHhea } from "./ttf-utils";

const FORMAT_KEYS = ["ttf", "eot", "woff", "woff2", "svg"] as const;

type EngineCase = [engine: string, option: MinifyOption, font: Buffer];

const ENGINES: EngineCase[] = [
  ["icon", { fontName: "icons", ligatures: ["home"] }, ttfOriginalFont],
  ["subset", { fontName: "text", engine: "subset", characters: "abc" }, textFont],
  ["convert", { fontName: "text", engine: "convert" }, textFont],
];

const formatsOf = (result: Awaited<ReturnType<typeof extract>>): string[] =>
  FORMAT_KEYS.filter((format) => result[format] !== undefined);

async function ttfOf(font: Buffer, option: MinifyOption): Promise<Buffer> {
  const { ttf } = await extract(font, option);
  if (!ttf) {
    throw new Error("No TTF in the result");
  }
  return ttf;
}

const TEXT_SUBSET: MinifyOption = { fontName: "text", engine: "subset", characters: "abc" };
const CFF_SUBSET: MinifyOption = {
  fontName: "cff",
  engine: "subset",
  // Letters call the global subroutine, the ligatures at U+E001-U+E003 the local one
  characters: "fixyz\u{E001}\u{E002}\u{E003}",
  formats: ["ttf"],
};

const DEFAULT_FORMATS: Record<string, string[]> = {
  icon: ["ttf", "eot", "woff", "woff2", "svg"],
  subset: ["ttf", "woff", "woff2"],
  convert: ["ttf", "eot", "woff", "woff2", "svg"],
};

describe("preset option", () => {
  it("should accept a Preset variable in every engine's options", () => {
    expectTypeOf<Preset>().toExtend<IconOption["preset"]>();
    expectTypeOf<Preset>().toExtend<ConvertOption["preset"]>();
    expectTypeOf<Preset>().toExtend<SubsetOption["preset"]>();
  });

  it.each(ENGINES)(
    "should leave the engine's formats as they are (%s engine)",
    async (engine, option, font) => {
      for (const preset of ["web-font", "outline-render"] as const) {
        const result = await extract(font, { ...option, preset });
        expect(formatsOf(result)).toStrictEqual(DEFAULT_FORMATS[engine]);
      }
    },
  );

  it.each(ENGINES)("should write the explicit formats (%s engine)", async (_, option, font) => {
    const result = await extract(font, {
      ...option,
      preset: "outline-render",
      formats: ["woff", "ttf"],
    });
    expect(formatsOf(result)).toStrictEqual(["ttf", "woff"]);
  });

  it("should drop hinting and gasp for outline rendering and keep them for web fonts", async () => {
    const web = await ttfOf(textFont, { ...TEXT_SUBSET, preset: "web-font", formats: ["ttf"] });
    const outlines = await ttfOf(textFont, {
      ...TEXT_SUBSET,
      preset: "outline-render",
      formats: ["ttf"],
    });
    expect(sfntTable(web, "fpgm")).toBeDefined();
    expect(sfntTable(web, "gasp")).toBeDefined();
    expect(sfntTable(outlines, "fpgm")).toBeUndefined();
    expect(sfntTable(outlines, "gasp")).toBeUndefined();
  });

  it("should let explicit options override the preset", async () => {
    const ttf = await ttfOf(textFont, {
      ...TEXT_SUBSET,
      preset: "outline-render",
      formats: ["ttf"],
      hinting: true,
      nameIds: [1],
    });
    expect(sfntTable(ttf, "fpgm")).toBeDefined();
    const kept = await ttfOf(textFont, {
      ...TEXT_SUBSET,
      preset: "outline-render",
      formats: ["ttf"],
      keepTables: ["gasp"],
    });
    expect(sfntTable(kept, "gasp")).toBeDefined();
  });
});

describe("geometry preset", () => {
  const icon: IconOption = { fontName: "icons", ligatures: ["home"] };

  it.each([
    ["default icon", icon],
    ["icon", { ...icon, engine: "icon" }],
    ["convert", { fontName: "text", engine: "convert" }],
  ] as const)("should reject geometry at runtime for %s", async (_, option) => {
    await expect(extract(ttfOriginalFont, { ...option, preset: "geometry" })).rejects.toThrow(
      "The geometry preset requires the subset engine",
    );
  });

  const options: SubsetOption = {
    engine: "subset",
    fontName: "label",
    preset: "geometry",
    formats: ["ttf"],
    characters: "AVfi",
  };

  it.each([
    ["AVfi", undefined],
    ["AVfibc", { input: withGposKern(multiLookupFont) }],
  ] as const)(
    "should match the explicit recipe and keep metrics and paths for %s",
    async (characters, donor) => {
      const request = { ...options, characters, donor };
      const dropTables = ["GSUB", "GPOS", "GDEF", "kern"];
      const outline = await ttfOf(scriptsFont, { ...request, preset: "outline-render" });
      const explicit = await ttfOf(scriptsFont, {
        ...request,
        preset: "outline-render",
        layoutFeatures: [],
        dropTables,
      });
      const geometry = await ttfOf(scriptsFont, request);
      expect(geometry).toEqual(explicit);
      expect(geometry.length).toBeLessThan(outline.length);
      for (const tag of dropTables) {
        expect(sfntTable(geometry, tag)).toBeUndefined();
      }
      expect(readHhea(geometry)).toEqual(readHhea(outline));
      const before = await openFont(outline);
      const after = await openFont(geometry);
      expect(after.unitsPerEm).toBe(before.unitsPerEm);
      for (const char of characters) {
        const cp = Number(char.codePointAt(0));
        const original = before.glyphForCodePoint(cp);
        const glyph = after.glyphForCodePoint(cp);
        expect(original).toBeDefined();
        expect(glyph).toBeDefined();
        expect(after.advanceWidth(Number(glyph))).toBe(before.advanceWidth(Number(original)));
        expect(after.svgPath(Number(glyph))).toBe(before.svgPath(Number(original)));
      }
    },
  );

  it("should respect formats and leave unpinned axes variable", async () => {
    const result = await extract(variableFont, { ...options, formats: undefined });
    expect(formatsOf(result)).toEqual(DEFAULT_FORMATS.subset);
    expect(sfntTable(result.ttf as Buffer, "fvar")).toBeDefined();
    const pinned = await extract(variableFont, {
      ...options,
      formats: ["woff2"],
      axes: { wght: 700, "*": "default" },
    });
    expect(formatsOf(pinned)).toEqual(["woff2"]);
    expect(pinned.report.axes).toEqual({ variable: [], pinned: { wght: 700, wdth: 100 } });
  });

  it("should require pinning a variable donor and keep its instanced advance", async () => {
    const request = { ...options, characters: "bA" };
    const donor = { input: variableFont };
    await expect(extract(multiLookupFont, { ...request, donor })).rejects.toThrow(
      "Pin all donor axes",
    );
    const output = await ttfOf(multiLookupFont, {
      ...request,
      donor: { ...donor, axes: { wght: 700, "*": "default" } as const },
    });
    const font = await openFont(output);
    const glyph = Number(font.glyphForCodePoint(0x41));
    expect(font.advanceWidth(glyph)).toBe(660);
  });

  it("should let an empty drop list keep legacy kerning without enabling liga", async () => {
    const ttf = await ttfOf(scriptsFont, { ...options, dropTables: [] });
    expect(sfntTable(ttf, "kern")).toBeDefined();
    const font = await openFont(ttf);
    expect(font.shape("fi")).toHaveLength(2);
  });

  it("should reject losing a requested ligature from either input", async () => {
    await expect(extract(scriptsFont, { ...options, ligatures: ["fi"] })).rejects.toThrow(
      'Cannot drop GSUB: required for ligatures "fi"',
    );
    await expect(
      extract(scriptsFont, {
        ...options,
        donor: { input: multiLookupFont },
        ligatures: ["jkl"],
      }),
    ).rejects.toThrow('Cannot drop GSUB: required for ligatures "jkl"');
  });

  it("should let explicit layout features restore ligatures and respect explicit drops", async () => {
    const request = { ...options, layoutFeatures: ["liga"], ligatures: ["fi"] };
    const kept = await openFont(await ttfOf(scriptsFont, request));
    expect(kept.shape("fi")).toHaveLength(1);
    await expect(extract(scriptsFont, { ...request, dropTables: ["GSUB"] })).rejects.toThrow(
      "Cannot drop GSUB",
    );
  });
});

describe("preset option with CFF outlines", () => {
  it("should keep the subroutines of the source without a preset", async () => {
    expect(cffSubroutines(cffFont)).toStrictEqual({ global: 1, hasLocal: true });
    const ttf = await ttfOf(cffFont, CFF_SUBSET);
    expect(cffSubroutines(ttf)).toStrictEqual({ global: 1, hasLocal: true });
  });

  it("should desubroutinize web fonts", async () => {
    const ttf = await ttfOf(cffFont, { ...CFF_SUBSET, preset: "web-font" });
    expect(cffSubroutines(ttf)).toStrictEqual({ global: 0, hasLocal: false });
  });

  it("should keep the subroutines for outline rendering", async () => {
    const ttf = await ttfOf(cffFont, { ...CFF_SUBSET, preset: "outline-render" });
    expect(cffSubroutines(ttf)).toStrictEqual({ global: 1, hasLocal: true });
  });

  it.each(["web-font", "outline-render"] as const)(
    "should keep the outlines of the source (%s preset)",
    async (preset) => {
      const { meta } = await extract(cffFont, CFF_SUBSET);
      const optimized = await extract(cffFont, { ...CFF_SUBSET, preset });
      expect(meta).toHaveLength(8);
      expect(optimized.meta).toStrictEqual(meta);
    },
  );
});
