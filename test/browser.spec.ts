import { describe, it, expect, vi } from "vitest";
import { Font as HbFont } from "harfbuzzjs";
import fs from "fs";
import path from "path";
import {
  createFont,
  findLigaturesByRaws,
  findMissingCodePoints,
  parseUnicodeRanges,
  findMetaByCodePoints,
  findMetaByLigatures,
  type VariationAxis,
} from "../src/browser";
import { withTable } from "../src/font/sfnt";
import { textFont } from "./setup";

const fontPath = path.resolve(import.meta.dirname, "../assets/font.ttf");
const fontBuffer = fs.readFileSync(fontPath);
const fontUint8 = new Uint8Array(fontBuffer);

describe("browser entry point", () => {
  describe("createFont", () => {
    it("looks up the full cmap only on the first request for glyph aliases", async () => {
      const lookup = vi.spyOn(HbFont.prototype, "nominalGlyph");
      try {
        await expect(findMissingCodePoints(textFont, "A")).resolves.toEqual([]);
        const font = await createFont(textFont);
        expect(lookup.mock.calls).toEqual([[0x41]]);

        const hyphen = font.glyphForCodePoint(0x2d);
        expect.assert(hyphen);
        lookup.mockClear();
        expect(font.stringsForGlyph(0)).toEqual([]);
        const { stringsForGlyph } = font;
        expect(stringsForGlyph(hyphen)).toEqual(["-", "\u00ad"]);
        expect(font.stringsForGlyph(hyphen)).toEqual(["-", "\u00ad"]);
        expect(lookup).toHaveBeenCalledTimes(font.codePoints.length);

        const other = await createFont(textFont);
        expect(other.stringsForGlyph(hyphen)).toEqual(["-", "\u00ad"]);
        expect(lookup).toHaveBeenCalledTimes(2 * font.codePoints.length);
      } finally {
        lookup.mockRestore();
      }
    });

    it("still rejects a cmap mapping past U+10FFFF when opening the font", async () => {
      // Format 10 maps two consecutive code points starting at U+10FFFF to glyphs 6 and 7.
      const cmap = Buffer.from(
        "000000010003000a0000000c000a000000000018000000000010ffff0000000200060007",
        "hex",
      );
      const input = withTable(textFont, "cmap", cmap);
      await expect(createFont(input)).rejects.toThrow(RangeError);
      await expect(findMissingCodePoints(input, "A")).rejects.toThrow(RangeError);
    });

    it("should create a font from Uint8Array", async () => {
      const font = await createFont(fontUint8);
      expect(font).toBeDefined();
      expect(font.codePoints.length).toBeGreaterThan(0);
    });

    it("should create a font from ArrayBuffer", async () => {
      const font = await createFont(fontUint8.buffer);
      expect(font).toBeDefined();
      expect(font.codePoints.length).toBeGreaterThan(0);
    });

    it("should read the variation axes of a variable font", async () => {
      const variable = fs.readFileSync(
        path.resolve(import.meta.dirname, "../assets/font-variable.ttf"),
      );
      const font = await createFont(new Uint8Array(variable));
      const axes: readonly VariationAxis[] = font.axes;
      expect(axes.map(({ tag }) => tag)).toStrictEqual(["wght", "wdth"]);
    });
  });

  describe("findMissingCodePoints", () => {
    it("should list the code points the font does not map, each once", async () => {
      await expect(findMissingCodePoints(fontUint8, "\uE88A\nA\nb")).resolves.toStrictEqual([
        // Material Icons maps the lowercase letters its ligatures are made of
        0x0a, 0x41,
      ]);
      await expect(findMissingCodePoints(fontUint8.buffer, "\uE88A")).resolves.toStrictEqual([]);
      await expect(
        findMissingCodePoints(fontUint8, "\uE88A\nA\u200D", { ignoreControls: true }),
      ).resolves.toStrictEqual([0x41]);
    });

    it("should reject WOFF2 and text that is not a string", async () => {
      const woff2 = new Uint8Array(
        fs.readFileSync(path.resolve(import.meta.dirname, "../assets/font.woff2")),
      );
      await expect(findMissingCodePoints(woff2, "a")).rejects.toThrow(
        "WOFF2 input is not supported",
      );
      await expect(findMissingCodePoints(fontUint8, 1 as unknown as string)).rejects.toThrow(
        "text must be a string",
      );
    });
  });

  describe("findLigaturesByRaws", () => {
    it("should resolve raw unicode to ligature strings", async () => {
      const ligatures = await findLigaturesByRaws(fontUint8, ["\uE000"]);
      expect(ligatures.length).toBeGreaterThan(0);
    });

    it("should return empty array for empty raws", async () => {
      await expect(findLigaturesByRaws(fontUint8, [])).resolves.toEqual([]);
    });
  });

  describe("parseUnicodeRanges", () => {
    it("should parse single codepoint", () => {
      const cps = parseUnicodeRanges(["U+0061"]);
      expect(cps).toEqual([0x61]);
    });

    it("should parse range", () => {
      const cps = parseUnicodeRanges(["U+0061-U+0063"]);
      expect(cps).toEqual([0x61, 0x62, 0x63]);
    });

    it("should throw on invalid range", () => {
      expect(() => parseUnicodeRanges(["invalid"])).toThrow("Invalid unicode range");
    });

    it("should throw on codepoint exceeding U+10FFFF", () => {
      expect(() => parseUnicodeRanges(["U+110000"])).toThrow("Codepoint exceeds U+10FFFF");
    });
  });

  describe("findMetaByCodePoints", () => {
    it("names a shared glyph after the first selection and serializes all aliases in cmap order", async () => {
      const font = await createFont(textFont);
      const meta = findMetaByCodePoints(font, [0xad, 0x41, 0x2d]);
      expect(meta.map(({ name }) => name)).toEqual(["\u00ad", "A"]);
      expect(meta[0].unicode).toEqual(["-", "\u00ad"]);
      const json = JSON.stringify(meta);
      expect(JSON.parse(json)).toStrictEqual(meta);
      meta[0].unicode.pop();
      expect(findMetaByCodePoints(font, [0x2d])[0].unicode).toEqual(["-", "\u00ad"]);
    });

    it("reports outline errors while selecting glyphs", async () => {
      const font = await createFont(textFont);
      const broken = {
        ...font,
        svgPath() {
          throw new Error("Invalid outline");
        },
      };
      expect(() => findMetaByCodePoints(broken, [0x41])).toThrow("Invalid outline");
    });

    it("should return glyph metadata for valid codepoints", async () => {
      const font = await createFont(fontUint8);
      const meta = findMetaByCodePoints(font, [0x61]);
      expect(meta.length).toBe(1);
      expect(meta[0].svg).toContain("<svg");
    });

    it("should skip missing codepoints", async () => {
      const font = await createFont(fontUint8);
      const meta = findMetaByCodePoints(font, [0x00]);
      expect(meta).toEqual([]);
    });
  });

  describe("findMetaByLigatures", () => {
    it("should extract glyph metadata from ligature strings", async () => {
      const font = await createFont(fontUint8);
      const meta = findMetaByLigatures(font, ["abc"]);
      expect(meta.length).toBe(1);
      expect(meta[0].svg).toContain("<svg");
    });

    it("should return empty for empty ligatures", async () => {
      const font = await createFont(fontUint8);
      const meta = findMetaByLigatures(font, []);
      expect(meta).toEqual([]);
    });
  });
});
