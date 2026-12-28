import { describe, expect, it } from "vitest";
import type { SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { requiredSfntTable, withTable } from "../src/font/sfnt";
import { extract, importFontext, multiLookupFont, scriptsFont, variableFont } from "./setup";
import { withRecordPastEnd } from "./ttf-utils";

const options: SubsetOption = { engine: "subset", fontName: "Coverage", formats: ["ttf"] };

function words(values: number[]) {
  const data = Buffer.alloc(2 * values.length);
  values.forEach((value, i) => data.writeUInt16BE(value, i * 2));
  return data;
}

/** A last-resort mapping. The range is longer than the entire glyph store. */
function manyToOne(input: Buffer, glyph: number) {
  const directory = [0, 1, 0, 6, 0, 12];
  const group = [2, 0, 2, 255, 0, glyph];
  return Buffer.from(
    withTable(input, "cmap", words([...directory, 13, 0, 0, 28, 0, 0, 0, 1, ...group])),
  );
}

function legacyEncoding(format: number, platform: number, encoding: number) {
  const directory = words([0, 1, platform, encoding, 0, 12]);
  const bmpCode = platform === 3 ? 0xf0_41 : 65;
  const cp = format === 12 ? 0x2_00_01 : bmpCode;
  // Map just one character to the scripts fixture's A, plus the BMP sentinel in format 4.
  const bmp = [4, 32, 0, 4, 4, 1, 0, cp, 0xff_ff, 0, cp, 0xff_ff, (6 - cp) & 0xff_ff, 1, 0, 0];
  const full = [12, 0, 0, 28, 0, 0, 0, 1, 2, 1, 2, 1, 0, 6];
  const cmap = Buffer.concat([directory, words(format === 4 ? bmp : full)]);
  const input = withTable(withTable(scriptsFont, "kern", null), "cmap", cmap);
  return { input, cp };
}

describe("merged Unicode encodings", () => {
  it.each([
    [4, 0, 0],
    [4, 0, 1],
    [4, 0, 2],
    [4, 3, 0],
    [12, 0, 6],
  ])(
    "keeps format %i under platform %i encoding %i through donor selection",
    async (format, platform, encoding) => {
      const { mergeFonts } = await importFontext();
      const { input, cp } = legacyEncoding(format, platform, encoding);
      const reference = await openFont(input);
      expect(reference.glyphForCodePoint(cp)).toBe(6);
      const character = String.fromCodePoint(cp);
      const plain = await extract(input, { ...options, characters: character });
      expect(plain.meta.map(({ name }) => name)).toEqual([character]);
      const characters = `${character}b`;
      for (const [first, second] of [
        [input, multiLookupFont],
        [multiLookupFont, input],
      ]) {
        const merged = await mergeFonts(first, second);
        const filled = await extract(first, { ...options, characters, donor: { input: second } });
        expect.assert(filled.ttf);
        for (const data of [merged, filled.ttf]) {
          const font = await openFont(data);
          const id = font.glyphForCodePoint(cp);
          expect.assert(id);
          expect(font.svgPath(id)).toBe(reference.svgPath(6));
          expect(font.glyphForCodePoint(98)).toBeDefined();
        }
      }
    },
  );

  it("keeps every alias in a format 13 range, including the last one", async () => {
    const { mergeFonts } = await importFontext();
    const input = manyToOne(scriptsFont, 6);
    const first = 0x2_00_00;
    const last = first + 255;
    const before = await openFont(input);
    expect(before.glyphForCodePoint(last)).toBe(6);
    for (const data of [
      await mergeFonts(input, multiLookupFont),
      await mergeFonts(multiLookupFont, input),
    ]) {
      const font = await openFont(data);
      const glyph = font.glyphForCodePoint(first);
      expect.assert(glyph);
      expect(font.glyphForCodePoint(last)).toBe(glyph);
      expect(font.stringsForGlyph(glyph)).toHaveLength(256);
      expect(font.svgPath(glyph)).toBe(before.svgPath(6));
      expect(font.glyphForCodePoint(last + 1)).toBeUndefined();
    }
  });

  it("preserves primary precedence at the end of a format 13 range", async () => {
    const { mergeFonts } = await importFontext();
    const input = manyToOne(scriptsFont, 6);
    const overlap = manyToOne(scriptsFont, 7);
    const font = await openFont(await mergeFonts(input, overlap));
    expect(font.glyphForCodePoint(0x2_00_ff)).toBe(6);
  });

  it("still reports an unreadable kern when normalizing the primary cmap", async () => {
    const input = withRecordPastEnd(manyToOne(scriptsFont, 6), "kern");
    for (const characters of ["\u{200FF}", "\u{200FF}b"]) {
      const result = await extract(input, {
        ...options,
        characters,
        donor: { input: multiLookupFont },
      });
      expect(result.warnings.map(({ code }) => code)).toEqual(["legacy-kern"]);
      expect(result.meta.map(({ name }) => name).toSorted()).toEqual([...characters].toSorted());
    }
  });

  it("writes dense aliases directly in format 12 with OS/2 coverage and variants", async () => {
    const { mergeFonts } = await importFontext();
    const first = 0x04_01;
    const last = 0x84_00;
    const directory = words([0, 2, 0, 5, 0, 48, 0, 6, 0, 20]);
    const full = words([13, 0, 0, 28, 0, 0, 0, 1, 0, first, 0, last, 0, 6]);
    // A non-default mapping inside the run, U+4E01 U+E0100.
    const variants = Buffer.from(
      "000e0000001e000000010e0100000000000000001500000001004e010007",
      "hex",
    );
    const input = withTable(scriptsFont, "cmap", Buffer.concat([directory, full, variants]));
    const empty = await extract(scriptsFont, { ...options, characters: "Z" });
    expect.assert(empty.ttf);
    const data = await mergeFonts(input, empty.ttf);
    const font = await openFont(data);
    expect(font.stringsForGlyph(6)).toHaveLength(32_768);
    expect(font.variationGlyph(0x4e_01, 0xe_01_00)).toBe(7);
    const os2 = Buffer.from(requiredSfntTable(data, "OS/2"));
    expect(os2.readUInt16BE(64)).toBe(first);
    expect(os2.readUInt16BE(66)).toBe(last);
    // Cyrillic and CJK Unified Ideographs.
    expect(os2.readUInt32BE(42) & (1 << 10)).toBe(1 << 10);
    expect(os2.readUInt32BE(46) & (1 << 27)).toBe(1 << 27);
    const cmap = Buffer.from(requiredSfntTable(data, "cmap"));
    expect(cmap.readUInt16BE(cmap.readUInt32BE(8))).toBe(12);
    const reused = await extract(data, { ...options, characters: "\u0401\u4e01\u{E0100}\u8400" });
    expect.assert(reused.ttf);
    const subset = await openFont(reused.ttf);
    expect(subset.codePoints).toEqual([first, 0x4e_01, last]);
    expect(subset.variationGlyph(0x4e_01, 0xe_01_00)).toBeDefined();
  });

  it("uses the full format 10 map ahead of a BMP fallback and retains format 14", async () => {
    const bmp = requiredSfntTable(scriptsFont, "cmap").subarray(12);
    const full = words([10, 0, 0, 22, 0, 0, 2, 255, 0, 1, 6]);
    // Non-default U+200FF U+E0100 selects glyph 7 instead of glyph 6.
    const variants = Buffer.from(
      "000e0000001e000000010e01000000000000000015000000010200ff0007",
      "hex",
    );
    const directory = words([0, 3, 0, 4, 0, 28, 0, 5, 0, 50, 3, 1, 0, 80]);
    const cmap = Buffer.concat([directory, full, variants, bmp]);
    const input = Buffer.from(withTable(scriptsFont, "cmap", cmap));
    const result = await extract(multiLookupFont, {
      ...options,
      characters: "b\u{200FF}\u{E0100}",
      donor: { input },
    });
    const original = await openFont(input);
    expect(original.variationGlyph(0x2_00_ff, 0xe_01_00)).toBe(7);
    expect.assert(result.ttf);
    const output = await openFont(result.ttf);
    expect(output.codePoints).toEqual([98, 0x2_00_ff]);
    const variant = output.variationGlyph(0x2_00_ff, 0xe_01_00);
    expect.assert(variant);
    expect(output.svgPath(variant)).toBe(original.svgPath(7));
    expect(variant).not.toBe(output.glyphForCodePoint(0x2_00_ff));
  });

  it("pins a format 13 donor before selecting a single alias in a script chunk", async () => {
    const font = await openFont(variableFont);
    const input = manyToOne(variableFont, Number(font.glyphForCodePoint(65)));
    const result = await extract(multiLookupFont, {
      ...options,
      characters: "b\u{200FF}",
      donor: { input, axes: { wght: 900, "*": "default" } },
      split: "scripts",
    } satisfies SubsetOption);
    const chunk = result.chunks?.find(({ script }) => script === "han");
    expect(chunk?.codePoints).toEqual([0x2_00_ff]);
    for (const data of [result.ttf, chunk?.ttf]) {
      expect.assert(data);
      const output = await openFont(data);
      const glyph = output.glyphForCodePoint(0x2_00_ff);
      expect.assert(glyph);
      expect(output.advanceWidth(glyph)).toBe(700);
      expect(output.glyphForCodePoint(0x2_00_00)).toBeUndefined();
    }
  });

  it.each([
    [0, 3],
    [6, 3],
    [10, 4],
    [13, 6],
  ])(
    "subsets format %i in either role and when the primary covers the request",
    async (format, encoding) => {
      const array = Buffer.alloc(262);
      array.writeUInt16BE(array.length, 2);
      array[6 + 65] = 6;
      const subtable = new Map([
        [0, array],
        [6, words([6, 12, 0, 65, 1, 6])],
        [10, words([10, 0, 0, 22, 0, 0, 0, 65, 0, 1, 6])],
        [13, words([13, 0, 0, 28, 0, 0, 0, 1, 0, 65, 0, 65, 0, 6])],
      ]).get(format);
      expect.assert(subtable);
      const cmap = Buffer.concat([words([0, 1, 0, encoding, 0, 12]), subtable]);
      const input = Buffer.from(withTable(scriptsFont, "cmap", cmap));
      for (const [first, second] of [
        [input, multiLookupFont],
        [multiLookupFont, input],
      ]) {
        const result = await extract(first, {
          ...options,
          characters: "Ab",
          donor: { input: second },
        });
        expect.assert(result.ttf);
        const output = await openFont(result.ttf);
        expect(output.codePoints).toEqual([65, 98]);
        expect(result.report.tables?.input.cmap).toBe(requiredSfntTable(first, "cmap").length);
        expect(result.warnings).toEqual([]);
      }
      const plain = await extract(input, { ...options, characters: "A" });
      const covered = await extract(input, {
        ...options,
        characters: "A",
        donor: { input: Buffer.alloc(0) },
      });
      expect(covered).toStrictEqual(plain);
    },
  );
});
