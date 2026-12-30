import { FontIo, Ot } from "ot-builder";
import * as hb from "harfbuzzjs";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { requiredSfntTable, withTable } from "../src/font/sfnt";
import type { readUnicodeFont } from "../src/merge-cmap";
import { sparseCmap } from "./merge-fixtures";
import { extract, importFontext, multiLookupFont, scriptsFont, ttfOriginalFont } from "./setup";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Simulate a regression in the external writer while keeping the actual TTF serialization. */
function changeOutput(change: (font: Ot.Font) => void): void {
  const write = FontIo.writeFont;
  vi.spyOn(FontIo, "writeFont").mockImplementationOnce((font) => {
    change(font);
    return write(font);
  });
}

describe("mergeFonts integrity checks", () => {
  it("copies both inputs before awaiting the merge implementation", async () => {
    const { mergeFonts } = await importFontext();
    const first = Buffer.from(scriptsFont);
    const second = Uint8Array.from(multiLookupFont);
    const pending = mergeFonts(first, second);
    first.fill(0);
    second.fill(0);
    const merged = await pending;
    expect(merged).toEqual(await mergeFonts(scriptsFont, multiLookupFont));
  });

  it("preserves existing fixed-pitch exceptions until a variant introduces another width", async () => {
    const { mergeFonts } = await importFontext();
    const font = FontIo.readFont(FontIo.readSfntOtf(scriptsFont), Ot.ListGlyphStoreFactory);
    const symbol = font.cmap?.unicode.get(0x03_a9);
    const alternate = font.cmap?.unicode.get(86);
    expect.assert(symbol);
    expect.assert(alternate);
    expect.assert(font.post);
    expect.assert(font.cmap);
    font.post.isFixedPitch = true;
    symbol.horizontal = { start: 0, end: 1200 };
    const first = FontIo.writeSfntOtf(FontIo.writeFont(font));
    const same = await mergeFonts(first, first);
    expect(Buffer.from(requiredSfntTable(same, "post")).readUInt32BE(12)).toBe(1);
    alternate.horizontal = { start: 0, end: 900 };
    font.cmap.vs.set(65, 0xfe_0f, alternate);
    const input = FontIo.writeSfntOtf(FontIo.writeFont(font));
    const varied = await mergeFonts(first, input);
    expect(Buffer.from(requiredSfntTable(varied, "post")).readUInt32BE(12)).toBe(0);
  });

  it.each([
    [600, 1],
    [900, 0],
  ] as const)("updates fixed pitch for a donor with a %i-unit advance", async (width, expected) => {
    const { mergeFonts } = await importFontext();
    const primary = FontIo.readSfntOtf(Buffer.from(scriptsFont));
    const post = primary.tables.get("post");
    expect.assert(post);
    post.writeUInt32BE(1, 12);
    const first = FontIo.writeSfntOtf(primary);
    const donor = FontIo.readFont(FontIo.readSfntOtf(multiLookupFont), Ot.ListGlyphStoreFactory);
    const b = donor.cmap?.unicode.get(98);
    expect.assert(b);
    b.horizontal = { start: 0, end: width };
    const input = FontIo.writeSfntOtf(FontIo.writeFont(donor));
    const filled = await extract(first, {
      engine: "subset",
      fontName: "Pitch",
      formats: ["ttf"],
      characters: "Ab\u0301",
      donor: { input },
    });
    expect.assert(filled.ttf);
    for (const data of [await mergeFonts(first, input), filled.ttf]) {
      const font = await openFont(data);
      const upper = Number(font.glyphForCodePoint(65));
      const lower = Number(font.glyphForCodePoint(98));
      expect(font.advanceWidth(upper)).toBe(600);
      expect(font.advanceWidth(lower)).toBe(width);
      expect(Buffer.from(requiredSfntTable(data, "post")).readUInt32BE(12)).toBe(expected);
    }
  });

  it("keeps the decoded font type independent of ot-builder's internal glyph store", () => {
    // Inferring ListStore breaks declaration emit with a symlinked node_modules (TS2883).
    expectTypeOf<ReturnType<typeof readUnicodeFont>["glyphs"]>().toEqualTypeOf<Ot.Font["glyphs"]>();
  });

  it.each([
    { supplementary: false, selector: "", formats: [12, 12] },
    { supplementary: true, selector: "\u{E0100}", formats: [12, 14, 12] },
  ])(
    "keeps an oversized BMP union reusable with supplementary mappings $supplementary",
    async ({ supplementary, selector, formats }) => {
      const { mergeFonts } = await importFontext();
      const first = sparseCmap(scriptsFont, 0x34_00);
      const second = sparseCmap(scriptsFont, 0x60_00, supplementary);
      const primary = await openFont(first);
      const donor = await openFont(second);
      const points = [...primary.codePoints, ...donor.codePoints];
      const characters = points.map((cp) => String.fromCodePoint(cp)).join("") + selector;
      const options = {
        engine: "subset",
        fontName: "Sparse",
        formats: ["ttf"],
        characters,
      } satisfies SubsetOption;
      const merged = await mergeFonts(first, second);
      const cmap = Buffer.from(requiredSfntTable(merged, "cmap"));
      // HarfBuzz shaping accepts a wrapped length that browser sanitizers reject.
      const written = Array.from({ length: cmap.readUInt16BE(2) }, (_, i) =>
        cmap.readUInt16BE(cmap.readUInt32BE(8 + 8 * i)),
      );
      expect(written).toEqual(formats);
      const reused = await extract(merged, options);
      const filled = await extract(first, { ...options, donor: { input: second } });
      for (const data of [merged, reused.ttf, filled.ttf]) {
        expect.assert(data);
        const font = await openFont(data);
        expect(font.codePoints).toEqual(points);
        const instance = new hb.Font(new hb.Face(new hb.Blob(data), 0));
        expect(instance.variationGlyph(0x60_00, 0xe_01_00)).toBe(font.glyphForCodePoint(0x2_00_00));
      }
    },
  );

  it("reports supplementary Unicode coverage in OS/2 even without any BMP glyphs", async () => {
    const { mergeFonts } = await importFontext();
    const options = {
      engine: "subset",
      fontName: "Planes",
      formats: ["ttf"],
    } satisfies SubsetOption;
    const symbol = String.fromCodePoint(0x10_ff_fd);
    const { ttf: icon } = await extract(ttfOriginalFont, { ...options, characters: symbol });
    const { ttf: letter } = await extract(scriptsFont, { ...options, characters: "A" });
    expect.assert(icon);
    expect.assert(letter);
    const { ttf: filled } = await extract(letter, {
      ...options,
      characters: `A${symbol}`,
      donor: { input: icon },
    });
    expect.assert(filled);
    for (const [data, first] of [
      [await mergeFonts(icon, icon), 0xff_ff],
      [await mergeFonts(icon, letter), 65],
      [filled, 65],
    ] as const) {
      const os2 = Buffer.from(requiredSfntTable(data, "OS/2"));
      expect(os2.readUInt16BE(64)).toBe(first);
      expect(os2.readUInt16BE(66)).toBe(0xff_ff);
      expect(os2.readUInt32BE(46) & (1 << 25)).toBe(1 << 25);
    }
  });

  it("keeps holes in a format 4 glyph array with a nonzero delta", async () => {
    const { mergeFonts } = await importFontext();
    const source = await openFont(scriptsFont);
    const a = Number(source.glyphForCodePoint(65));
    const v = Number(source.glyphForCodePoint(86));
    // A..C and the sentinel. Delta -1 applies to the two nonzero entries only.
    const header = [0, 1, 3, 1, 0, 12, 4, 38, 0, 4, 4, 1, 0];
    const segments = [67, 0xff_ff, 0, 65, 0xff_ff, 0xff_ff, 1, 4, 0];
    const words = [...header, ...segments, a + 1, 0, v + 1];
    const cmap = Buffer.alloc(2 * words.length);
    words.forEach((value, i) => cmap.writeUInt16BE(value, i * 2));
    const first = Buffer.from(withTable(scriptsFont, "cmap", cmap));
    const options = { engine: "subset", fontName: "Gaps", formats: ["ttf"] } satisfies SubsetOption;
    const { ttf: other } = await extract(multiLookupFont, { ...options, characters: "b" });
    expect.assert(other);
    const filled = await extract(first, {
      ...options,
      characters: "ABCb",
      donor: { input: other },
    });
    for (const data of [
      await mergeFonts(first, other),
      await mergeFonts(other, first),
      filled.ttf as Buffer,
    ]) {
      const font = await openFont(data);
      expect(font.codePoints).toEqual([65, 67, 98]);
      const firstId = Number(font.glyphForCodePoint(65));
      const lastId = Number(font.glyphForCodePoint(67));
      expect(font.svgPath(firstId)).toBe(source.svgPath(a));
      expect(font.svgPath(lastId)).toBe(source.svgPath(v));
    }
    expect(filled.warnings).toEqual([
      { code: "missing-characters", message: expect.stringContaining("U+0042") },
    ]);
  });

  it.each(["name", "OS/2"])("rejects a primary without the required %s table", async (tag) => {
    const { mergeFonts } = await importFontext();
    const incomplete = FontIo.readSfntOtf(scriptsFont);
    incomplete.tables.delete(tag);
    const input = FontIo.writeSfntOtf(incomplete);
    await expect(mergeFonts(input, multiLookupFont)).rejects.toThrow(`without its ${tag} table`);
    await expect(
      extract(input, {
        engine: "subset",
        fontName: "Incomplete",
        characters: "Ab",
        donor: { input: multiLookupFont },
      }),
    ).rejects.toThrow(`without its ${tag} table`);
    await expect(mergeFonts(multiLookupFont, input)).resolves.toBeInstanceOf(Buffer);
  });

  it("distinguishes a missing table from a failure inside the font reader", async () => {
    const { mergeFonts } = await importFontext();
    const incomplete = FontIo.readSfntOtf(scriptsFont);
    incomplete.tables.delete("glyf");
    await expect(mergeFonts(multiLookupFont, FontIo.writeSfntOtf(incomplete))).rejects.toThrow(
      "second font without its glyf table",
    );
    const truncated = withTable(scriptsFont, "loca", new Uint8Array(1));
    await expect(mergeFonts(truncated, multiLookupFont)).rejects.toMatchObject({
      message: expect.stringContaining("Cannot merge the two TrueType fonts"),
      cause: expect.any(Error),
    });
  });

  it("rejects a writer that drops the second glyph store", async () => {
    const { mergeFonts } = await importFontext();
    vi.spyOn(FontIo, "writeFont").mockReturnValueOnce(FontIo.readSfntOtf(scriptsFont));
    await expect(mergeFonts(scriptsFont, multiLookupFont)).rejects.toThrow("number of glyphs");
  });

  it("reports a missing cmap when the reader discards an input encoding", async () => {
    const { mergeFonts } = await importFontext();
    const decoded = FontIo.readSfntOtf(scriptsFont);
    decoded.tables.delete("cmap");
    vi.spyOn(FontIo, "readSfntOtf").mockReturnValueOnce(decoded);
    await expect(mergeFonts(scriptsFont, multiLookupFont)).rejects.toThrow(
      "Cannot merge the two TrueType fonts: Missing cmap",
    );
  });

  it("rejects a changed em size even when the glyph count is correct", async () => {
    const { mergeFonts } = await importFontext();
    changeOutput((font) => {
      font.head.unitsPerEm *= 2;
    });
    await expect(mergeFonts(scriptsFont, multiLookupFont)).rejects.toThrow("units per em");
  });

  it("rejects changes to the first font's advance widths", async () => {
    const { mergeFonts } = await importFontext();
    changeOutput((font) => {
      const glyph = font.cmap?.unicode.get(0x41);
      expect.assert(glyph);
      glyph.horizontal = { start: 0, end: 601 };
    });
    await expect(mergeFonts(scriptsFont, multiLookupFont)).rejects.toThrow("advance of U+41");
  });

  it("rejects a remapped donor character even if the repertoire stays the same", async () => {
    const { mergeFonts } = await importFontext();
    changeOutput((font) => {
      font.cmap?.unicode.set(0x62, font.glyphs.decideOrder().at(1));
    });
    await expect(mergeFonts(scriptsFont, multiLookupFont)).rejects.toThrow("remapped U+62");
  });

  it("rejects a changed advance for a character only the donor supplies", async () => {
    const { mergeFonts } = await importFontext();
    changeOutput((font) => {
      const glyph = font.cmap?.unicode.get(0x62);
      expect.assert(glyph);
      glyph.horizontal = { start: 0, end: 601 };
    });
    await expect(mergeFonts(scriptsFont, multiLookupFont)).rejects.toThrow("donor advance of U+62");
  });

  it("rejects a spurious mapping even if both input repertoires survive", async () => {
    const { mergeFonts } = await importFontext();
    changeOutput((font) => {
      font.cmap?.unicode.set(0x26_03, font.glyphs.decideOrder().at(1));
    });
    await expect(mergeFonts(scriptsFont, multiLookupFont)).rejects.toThrow("Unicode repertoire");
  });
});
