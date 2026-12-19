import { glyphCount } from "../src/font/tables";
import { createFont } from "../src/glyphs";
import { describe, it, expect } from "vitest";
import type { MinifyOption } from "../src";
import { requiredSfntTable, sfntTable, withTable } from "../src/font/sfnt";
import { extract, textFont, ttfOriginalFont, variableFont } from "./setup";
import { readKernPairs } from "./ttf-utils";

// A PCLT table is 54 bytes; its content doesn't matter to the copy
const PCLT_LENGTH = 54;
const pclt = Uint8Array.from({ length: PCLT_LENGTH }, (_, index) => index);
const pcltFont = Buffer.from(withTable(textFont, "PCLT", pclt));

async function ttfOf(font: Buffer, option: Partial<MinifyOption>): Promise<Buffer> {
  const { ttf } = await extract(font, {
    fontName: "test",
    formats: ["ttf"],
    ...option,
  } as MinifyOption);
  if (!ttf) {
    throw new Error("No TTF in the result");
  }
  return ttf;
}

type EngineCase = [engine: string, option: Partial<MinifyOption>];

const SOURCE_ENGINES: EngineCase[] = [
  ["subset", { engine: "subset", characters: "AVfi" }],
  ["convert", { engine: "convert" }],
];

describe("keepTables option", () => {
  it.each(SOURCE_ENGINES)("should copy meta from the source (%s engine)", async (_, option) => {
    expect(sfntTable(await ttfOf(variableFont, option), "meta")).toBeUndefined();
    const ttf = await ttfOf(variableFont, { ...option, keepTables: ["meta"] });
    expect(sfntTable(ttf, "meta")).toStrictEqual(sfntTable(variableFont, "meta"));
  });

  it.each(SOURCE_ENGINES)("should copy PCLT from the source (%s engine)", async (_, option) => {
    expect(sfntTable(await ttfOf(pcltFont, option), "PCLT")).toBeUndefined();
    const ttf = await ttfOf(pcltFont, { ...option, keepTables: ["PCLT"] });
    expect(Buffer.from(requiredSfntTable(ttf, "PCLT"))).toStrictEqual(Buffer.from(pclt));
  });

  it("should keep gasp without hinting", async () => {
    const option = { engine: "subset", characters: "abc", hinting: false } as const;
    expect(sfntTable(await ttfOf(textFont, option), "gasp")).toBeUndefined();
    const ttf = await ttfOf(textFont, { ...option, keepTables: ["gasp"] });
    expect(sfntTable(ttf, "gasp")).toStrictEqual(sfntTable(textFont, "gasp"));
    expect(sfntTable(ttf, "fpgm")).toBeUndefined();
  });

  it("should change nothing for tables the output keeps anyway", async () => {
    const option = { engine: "subset", characters: "abc" } as const;
    await expect(ttfOf(textFont, { ...option, keepTables: ["gasp"] })).resolves.toStrictEqual(
      await ttfOf(textFont, option),
    );
  });

  it("should change nothing for tables the source lacks", async () => {
    const option = { engine: "subset", characters: "abc" } as const;
    await expect(
      ttfOf(textFont, { ...option, keepTables: ["meta", "PCLT"] }),
    ).resolves.toStrictEqual(await ttfOf(textFont, option));
  });

  it("should restore legacy kerning next to the kept tables", async () => {
    const ttf = await ttfOf(pcltFont, {
      engine: "subset",
      characters: "AVTWYavy",
      keepTables: ["PCLT"],
    });
    expect(sfntTable(ttf, "PCLT")).toBeDefined();
    expect(readKernPairs(ttf).length).toBeGreaterThan(0);
  });

  it("should check keepTables in the icon engine, which ignores them", async () => {
    const option = { fontName: "icons", ligatures: ["home"], keepTables: ["LTSH"] };
    await expect(extract(ttfOriginalFont, option as MinifyOption)).rejects.toThrow(
      'Invalid tag(s) in keepTables: "LTSH"',
    );
  });
});

describe("glyph-indexed tables in convert", () => {
  // A single SVG document for the last glyph. The document offset is relative to the list.
  const svg = Buffer.alloc(24);
  svg.writeUInt32BE(10, 2);
  svg.writeUInt16BE(1, 10);
  svg.writeUInt16BE(241, 12);
  svg.writeUInt16BE(241, 14);
  svg.writeUInt32BE(14, 16);
  const doc = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><g id="glyph241"/></svg>');
  svg.writeUInt32BE(doc.length, 20);
  const source = Buffer.from(withTable(textFont, "SVG ", Buffer.concat([svg, doc])));
  const convert = { engine: "convert", keepTables: ["SVG"] } as const;

  it("keeps all glyphs, source IDs, table bytes and the report through WOFF2", async () => {
    const result = await extract(source, {
      fontName: "test",
      engine: "convert",
      keepTables: ["SVG"],
      formats: ["ttf", "woff2"],
    });
    const output = result.ttf as Buffer;
    const original = await createFont(source);
    const decoded = await createFont(result.woff2 as Buffer);
    expect(original.codePoints.map((cp) => original.glyphForCodePoint(cp))).toEqual(
      decoded.codePoints.map((cp) => decoded.glyphForCodePoint(cp)),
    );
    expect(requiredSfntTable(output, "maxp").subarray(4, 6)).toEqual(
      requiredSfntTable(source, "maxp").subarray(4, 6),
    );
    // A stable count alone could hide holes left by RETAIN_GIDS.
    // Compare unmapped outlines by their original IDs. Glyph zero follows notdefOutline.
    const count = glyphCount(requiredSfntTable(source, "maxp"));
    const glyphs = (font: typeof original) =>
      Array.from({ length: count - 1 }, (_, i) => [font.svgPath(i + 1), font.advanceWidth(i + 1)]);
    expect(glyphs(decoded)).toStrictEqual(glyphs(original));
    expect(requiredSfntTable(output, "SVG ")).toEqual(requiredSfntTable(source, "SVG "));
    expect(result.report.tables?.output.SVG).toBe(svg.length + doc.length);
    const reopened = await ttfOf(result.woff2 as Buffer, {
      engine: "convert",
      keepTables: ["SVG "],
    });
    expect(requiredSfntTable(reopened, "SVG ")).toEqual(requiredSfntTable(source, "SVG "));
  });

  it.each(["morx", "kerx", "EBDT", "EBLC"])("copies %s and associated tables", async (tag) => {
    const headers: Record<string, string[]> = {
      morx: ["morx", "feat"],
      kerx: ["kerx", "ankr"],
      EBDT: ["EBDT", "EBLC"],
      EBLC: ["EBDT", "EBLC"],
    };
    const input = Buffer.from(
      headers[tag].reduce<Uint8Array>(
        (font, key) => withTable(font, key, Buffer.from([0, 2, 0, 0, 0, 0, 0, 0])),
        textFont,
      ),
    );
    const output = await ttfOf(input, { engine: "convert", keepTables: [tag] });
    for (const key of headers[tag]) {
      expect(requiredSfntTable(output, key)).toEqual(requiredSfntTable(input, key));
    }
  });

  it.each([
    { engine: "subset", characters: "a" },
    { engine: "icon", ligatures: ["a"] },
    { split: "scripts" },
    { axes: { wght: 500 } },
    { transform: (bytes: Uint8Array) => bytes },
    { formats: ["svg"] },
  ])("rejects unsafe combinations %j", async (extra) => {
    await expect(
      extract(source, { fontName: "test", ...convert, ...extra } as MinifyOption),
    ).rejects.toThrow("require binary convert");
  });

  it("rejects dangling bitmap data and conflicting drops", async () => {
    const incomplete = Buffer.from(withTable(textFont, "EBDT", Buffer.alloc(4)));
    await expect(ttfOf(incomplete, { engine: "convert", keepTables: ["EBDT"] })).rejects.toThrow(
      "both EBDT and EBLC",
    );
    const complete = Buffer.from(withTable(incomplete, "EBLC", Buffer.alloc(8)));
    await expect(
      ttfOf(complete, { engine: "convert", keepTables: ["EBDT"], dropTables: ["EBLC"] }),
    ).rejects.toThrow("companion EBLC");
    await expect(
      ttfOf(source, { engine: "convert", keepTables: ["SVG"], dropTables: ["SVG "] }),
    ).rejects.toThrow("both name");
  });

  it("leaves convert byte-identical for absent tags", async () => {
    await expect(ttfOf(textFont, { engine: "convert", keepTables: ["SVG"] })).resolves.toEqual(
      await ttfOf(textFont, { engine: "convert" }),
    );
  });
});
