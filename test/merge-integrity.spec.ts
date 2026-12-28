import { FontIo, type Ot } from "ot-builder";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withTable } from "../src/font/sfnt";
import { extract, importFontext, multiLookupFont, scriptsFont } from "./setup";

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
