import { Face } from "harfbuzzjs";
import { describe, expect, it, vi } from "vitest";
import { createFont, findMissingCodePoints } from "../src/browser";
import { requiredSfntTable, withTable } from "../src/font/sfnt";
import { withTruncatedTable } from "./font-containers";
import { cffFont, importFontext, scriptsFont } from "./setup";

describe("font table access", () => {
  it("checks coverage and reads ligatures and metrics without retaining HarfBuzz table blobs", async () => {
    const node = await importFontext();
    const reference = vi.spyOn(Face.prototype, "referenceTable");
    try {
      await expect(node.findMissingCodePoints(scriptsFont, "AV")).resolves.toEqual([]);
      await expect(findMissingCodePoints(cffFont, "fi")).resolves.toEqual([]);
      const font = await createFont(cffFont);
      expect(font.ligatures()).toHaveLength(3);
      expect(font.advanceHeight(7)).toBe(1100);
      expect(reference).not.toHaveBeenCalled();
    } finally {
      reference.mockRestore();
    }
  });

  it("only enumerates the cmap once when the list or glyph aliases are requested", async () => {
    const node = await importFontext();
    const collect = vi.spyOn(Face.prototype, "collectUnicodes");
    try {
      await expect(node.findMissingCodePoints(scriptsFont, "AV")).resolves.toEqual([]);
      await expect(findMissingCodePoints(cffFont, "fi")).resolves.toEqual([]);
      const font = await createFont(cffFont);
      expect(collect).not.toHaveBeenCalled();
      expect(font.stringsForGlyph(2)).toEqual(["f"]);
      expect(font.codePoints).toContain(102);
      expect(font.codePoints).toBe(font.codePoints);
      const other = await createFont(scriptsFont);
      expect(other.codePoints).toContain(65);
      expect(other.stringsForGlyph(6)).toEqual(["A"]);
      expect(collect).toHaveBeenCalledTimes(2);
    } finally {
      collect.mockRestore();
    }
  });

  it.each([
    ["Buffer", Buffer.alloc(cffFont.length + 8)],
    ["Uint8Array", new Uint8Array(cffFont.length + 8)],
  ] as const)("keeps the CFF font snapshot after its %s is reused", async (_, storage) => {
    const input = storage.subarray(8);
    input.set(cffFont);
    const font = await createFont(input);
    input.fill(0);

    expect(font.shape("fi")).toEqual([{ id: 7, text: "fi" }]);
    expect(font.advanceHeight(7)).toBe(1100);
    const records = font.ligatures();
    expect(records[0]).toEqual({ glyph: 7, components: [2, 3] });
    expect(font.ligatures()).toBe(records);
  });

  it("keeps the full format 13 range for a later alias lookup", async () => {
    // One group maps U+20000 through U+200FF to glyph 6.
    const cmap = Buffer.from(
      "00000001000000060000000c000d00000000001c000000000000000100020000000200ff00000006",
      "hex",
    );
    const input = withTable(scriptsFont, "cmap", cmap);
    const font = await createFont(input);
    input.fill(0);
    expect(font.codePoints).toHaveLength(256);
    expect(font.stringsForGlyph(6).at(-1)).toBe("\u{200FF}");
  });

  it("snapshots OS/2 and falls back to hhea for legacy or empty OS/2", async () => {
    const hhea = Buffer.from(requiredSfntTable(scriptsFont, "hhea"));
    hhea.writeInt16BE(925, 4);
    hhea.writeInt16BE(-225, 6);
    const source = withTable(scriptsFont, "hhea", hhea);
    for (const [data, height] of [
      [source, 1000],
      [withTable(source, "OS/2", new Uint8Array(68)), 1150],
      [withTable(source, "OS/2", new Uint8Array()), 1150],
    ] as const) {
      const input = Buffer.from(data);
      const font = await createFont(input);
      input.fill(0);
      expect(font.advanceHeight(0)).toBe(height);
    }
  });

  it("treats zero-length tables as absent", async () => {
    const empty = new Uint8Array();
    const head = requiredSfntTable(cffFont, "head");
    await expect(createFont(withTruncatedTable(cffFont, "head", head.length))).rejects.toThrow(
      "Malformed font: it has no head table",
    );
    await expect(createFont(withTruncatedTable(cffFont, "head", head.length - 1))).rejects.toThrow(
      "Malformed head table",
    );
    const source = withTable(withTable(cffFont, "GSUB", empty), "cmap", empty);
    for (const tag of ["vhea", "vmtx"]) {
      const font = await createFont(withTable(source, tag, empty));
      expect(font.codePoints).toEqual([]);
      expect(font.ligatures()).toEqual([]);
      expect(font.advanceHeight(7)).toBe(1000);
    }
    const noMetrics = withTable(withTable(scriptsFont, "OS/2", empty), "hhea", empty);
    const font = await createFont(noMetrics);
    expect(() => font.advanceHeight(0)).toThrow("it has neither vmtx");
  });

  it("reports a short vhea at open time but defers vmtx and GSUB errors until use", async () => {
    const short = new Uint8Array(2);
    await expect(createFont(withTable(cffFont, "vhea", short))).rejects.toThrow(
      "Malformed vhea table",
    );
    const font = await createFont(withTable(withTable(cffFont, "GSUB", short), "vmtx", short));
    expect(font.advanceHeight(0)).toBe(0);
    expect(() => font.advanceHeight(1)).toThrow("Malformed vmtx table");
    expect(() => font.ligatures()).toThrow("Malformed GSUB table");
    expect(() => font.ligatures()).toThrow("Malformed GSUB table");
  });

  it("defers errors in short fallback metrics until the first height query", async () => {
    const os2 = await createFont(withTable(scriptsFont, "OS/2", new Uint8Array([0, 1])));
    expect(() => os2.advanceHeight(0)).toThrow("Malformed OS/2 table");
    const legacy = withTable(scriptsFont, "OS/2", new Uint8Array(68));
    const hhea = await createFont(withTable(legacy, "hhea", new Uint8Array(6)));
    expect(() => hhea.advanceHeight(0)).toThrow("Malformed hhea table");
  });
});
