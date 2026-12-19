import { describe, expect, it } from "vitest";
import { cffFont, extract, importFontext, scriptsFont, textFont, ttfOriginalFont } from "./setup";

const fontName = "Icons";
const icon = () =>
  extract(ttfOriginalFont, {
    fontName,
    ligatures: ["search", "home"],
    formats: ["ttf", "woff2", "woff"],
  });

describe("generateAssets", () => {
  it("uses the same names, paths and boxes for all the assets", async () => {
    const { generateAssets } = await importFontext();
    const result = await icon();
    const options = { fontName, css: true, scss: true, types: true, sprite: true, glyphs: true };
    const files = generateAssets(result, options);
    expect(generateAssets(result, options)).toStrictEqual(files);
    expect(files["Icons.d.ts"]).toBe('export type IconName = "home" | "search";\n');
    expect(files["Icons.css"]).toContain(
      'url("Icons.woff2") format("woff2"), url("Icons.woff") format("woff"), url("Icons.ttf") format("truetype")',
    );
    expect(files["Icons.css"]).toContain(
      '.icon-home::before { font-family: "Icons"; content: "\uE88A"; }',
    );
    expect(files["Icons.scss"]).toContain('"icon-home": "\uE88A"');
    for (const { name, svg } of result.meta) {
      const file = files[`Icons/icon-${name}.svg`];
      const sprite = files["Icons.sprite.svg"];
      expect(sprite).toContain(`<symbol id="icon-${name}"`);
      const attributes = svg.match(/(?:d|viewBox)="[^"]*"/gu);
      expect(attributes).toHaveLength(2);
      expect.assert(attributes);
      for (const attr of attributes) {
        expect(file).toContain(attr);
        expect(sprite).toContain(attr);
      }
    }
  });

  it("escapes CSS strings, URLs and TS literals and disambiguates filenames", async () => {
    const { generateAssets } = await importFontext();
    const result = await icon();
    const names = ["X", "x", "x", '../"</style>'];
    result.meta = names.map((name) => ({ ...result.meta[0], name, unicode: [] }));
    const files = generateAssets(result, {
      fontName: 'My "Font"',
      css: true,
      types: true,
      sprite: true,
      glyphs: true,
    });
    const css = files['My "Font".css'];
    expect(css).toContain("My%20%22Font%22.woff2");
    expect(css).not.toContain("</style>");
    expect(css).toContain(".icon-x-3::before");
    expect(files['My "Font".d.ts']).toContain(JSON.stringify(names[3]));
    expect(files['My "Font".sprite.svg']).not.toContain("../");
    expect(Object.keys(files)).toContain('My "Font"/icon-x-2.svg');
    expect(() => generateAssets(result, { fontName: "../escape", glyphs: true })).toThrow(
      "filename",
    );
    result.meta[0].svg = '<svg viewBox="1 2 3 4"><path d="bad"/></svg>';
    expect(() => generateAssets(result, { fontName, sprite: true })).toThrow("Invalid SVG");
  });

  it("emits one face per script, with custom URLs and no icon classes", async () => {
    const { generateAssets } = await importFontext();
    const result = await extract(scriptsFont, {
      fontName,
      engine: "subset",
      characters: "AV1ΩД",
      split: "scripts",
      formats: ["woff2"],
    });
    const files = generateAssets(result, {
      fontName,
      engine: "subset",
      css: true,
      scss: true,
      url: (name) => `/static/${name}`,
    });
    const css = files["Icons.css"];
    expect(css).toBe(files["Icons.scss"]);
    expect(css.match(/@font-face/gu)).toHaveLength(3);
    expect.assert(result.chunks);
    for (const chunk of result.chunks) {
      expect(css).toContain(`unicode-range: ${chunk.unicodeRange};`);
      expect(css).toContain(`"/static/Icons.${chunk.script}.woff2"`);
    }
    expect(css).not.toContain("::before");
    expect(css).not.toContain('"Icons.woff2"');
  });

  it("declares CFF as OpenType and rejects styles without browser formats", async () => {
    const { generateAssets } = await importFontext();
    const convert = await extract(cffFont, { fontName, engine: "convert", formats: ["ttf"] });
    const assets = generateAssets(convert, { fontName, engine: "convert", css: true });
    expect(assets["Icons.css"]).toContain('format("opentype")');
    const svg = await extract(textFont, { fontName, engine: "convert", formats: ["svg"] });
    expect(() => generateAssets(svg, { fontName, css: true })).toThrow("CSS output requires");
  });
});

describe("scanIcons", () => {
  it("recognizes complete names without inventing matches for identifiers or fragments", async () => {
    const { scanIcons } = await importFontext();
    const sources = [
      "<span> home </span>",
      '"search" "search" \x60add\x60',
      "archive",
      "const more = 0;",
      "'missing-name' 'home-page' 'a'",
    ];
    const selection = await scanIcons(ttfOriginalFont, sources);
    expect(selection).toStrictEqual({
      ligatures: ["add", "archive", "home", "search"],
      unicodeRanges: [],
    });
    const result = await extract(ttfOriginalFont, { fontName, ...selection, formats: ["woff2"] });
    expect(result.meta.map(({ name }) => name)).toStrictEqual(selection.ligatures);
  });

  it.each([
    String.raw`\uE88A`,
    String.raw`\u{e88a}`,
    String.raw`\e88a `,
    "&#xE88A;",
    "&#59530;",
    "U+E88A",
    "\uE88A",
  ])("recognizes %s and deduplicates glyphs", async (source) => {
    const { scanIcons } = await importFontext();
    await expect(scanIcons(ttfOriginalFont, [source, source])).resolves.toStrictEqual({
      ligatures: [],
      unicodeRanges: ["U+E88A"],
    });
    await expect(scanIcons(ttfOriginalFont, [source, "'home'"])).resolves.toStrictEqual({
      ligatures: ["home"],
      unicodeRanges: [],
    });
  });

  it("matches the classes of a generated stylesheet", async () => {
    const { scanIcons } = await importFontext();
    const found = await scanIcons(ttfOriginalFont, [
      '<i className="button icon-search icon-home" />',
      '"icon-add"',
      "'my-icon-menu'",
    ]);
    expect(found.ligatures).toStrictEqual(["add", "home", "search"]);
  });

  it("accepts mapped points alone and rejects invalid input", async () => {
    const { scanIcons } = await importFontext();
    const selection = await scanIcons(textFont, ["U+0041 U+10FFFF U+FFFFFFFF 'home'"]);
    expect(selection).toStrictEqual({ ligatures: [], unicodeRanges: ["U+0041"] });
    await expect(scanIcons(textFont, [1] as unknown as string[])).rejects.toThrow(
      "array of source strings",
    );
  });
});
