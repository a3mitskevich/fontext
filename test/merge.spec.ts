import { describe, it, expect } from "vitest";
import * as hb from "harfbuzzjs";
import type { SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { requiredSfntTable, sfntTable, withTable } from "../src/font/sfnt";
import { glyphCount } from "../src/font/tables";
import { withGposKern, withRtlPairs } from "./merge-fixtures";
import {
  cffFont,
  extract,
  importFontext,
  multiLookupFont,
  scriptsFont,
  textFont,
  ttfOriginalFont,
  variableFont,
  woff2OriginalFont,
} from "./setup";
import { kernTable, readHhea, readKernPairs } from "./ttf-utils";

const options: SubsetOption = { engine: "subset", fontName: "Pair", formats: ["ttf"] };

async function subset(bytes: Buffer, characters: string): Promise<Buffer> {
  const result = await extract(bytes, { ...options, characters });
  return result.ttf as Buffer;
}

function advance(bytes: Buffer, text: string, language?: string): number {
  const font = new hb.Font(new hb.Face(new hb.Blob(bytes), 0));
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  if (language) {
    buffer.setLanguage(language);
  }
  hb.shape(font, buffer);
  return buffer.getGlyphInfosAndPositions().reduce((sum, glyph) => sum + (glyph.xAdvance ?? 0), 0);
}

describe("mergeFonts", () => {
  it("uses the actual side bearing when the static head flags claim a zero origin", async () => {
    const { mergeFonts } = await importFontext();
    // Each glyph in the scripts fixture has a long hmtx record.
    // As in DejaVu, the bearing can differ from xMin even with bit 1 of head.flags set.
    const original = await openFont(scriptsFont);
    const omega = Number(original.glyphForCodePoint(0x03_a9));
    const metrics = Buffer.from(requiredSfntTable(scriptsFont, "hmtx"));
    const bearing = 4 * omega + 2;
    metrics.writeInt16BE(metrics.readInt16BE(bearing) - 125, bearing);
    const input = Buffer.from(withTable(scriptsFont, "hmtx", metrics));
    const before = await openFont(input);
    const expected = before.svgPath(omega);
    expect(expected).not.toBe(original.svgPath(omega));
    const filled = await extract(multiLookupFont, {
      ...options,
      characters: "bΩ",
      donor: { input },
    });
    for (const data of [
      await mergeFonts(input, multiLookupFont),
      await mergeFonts(multiLookupFont, input),
      await mergeFonts(variableFont, input),
      filled.ttf as Buffer,
    ]) {
      const font = await openFont(data);
      const id = Number(font.glyphForCodePoint(0x03_a9));
      expect(font.svgPath(id)).toBe(expected);
      expect(font.advanceWidth(id)).toBe(600);
    }
    expect(Buffer.from(requiredSfntTable(input, "head")).readUInt16BE(16) & 2).toBe(2);
  });

  it("keeps the first cmap, line metrics and axes, scales additions and leaves both inputs untouched", async () => {
    const { mergeFonts } = await importFontext();
    const first = Buffer.from(variableFont);
    const second = Uint8Array.from(textFont);
    const output = await mergeFonts(first, second.buffer);
    const font = await openFont(output);
    const primary = await openFont(first);
    const donor = await openFont(second);
    expect(font.codePoints).toEqual(
      [...new Set([...primary.codePoints, ...donor.codePoints])].toSorted((a, b) => a - b),
    );
    expect(font.axes).toEqual(primary.axes);
    expect(readHhea(output)).toEqual(readHhea(first));
    expect(font.unitsPerEm).toBe(primary.unitsPerEm);
    expect(advance(output, "A")).toBe(600);
    expect(advance(output, "B")).toBe(
      Math.round((advance(textFont, "B") * primary.unitsPerEm) / donor.unitsPerEm),
    );
    const offset = glyphCount(requiredSfntTable(first, "maxp"));
    expect(font.glyphForCodePoint(0x42)).toBe(offset + Number(donor.glyphForCodePoint(0x42)));
    expect(output.equals(await mergeFonts(first, second))).toBe(true);
    expect(first.equals(variableFont)).toBe(true);
    expect(Buffer.from(second).equals(textFont)).toBe(true);
  });

  it("keeps DFLT ligatures when the other input defines latn, in either order and with a donor", async () => {
    const { mergeFonts } = await importFontext();
    const fi = await subset(scriptsFont, "fi");
    const home = await subset(ttfOriginalFont, "home");
    const donor = await extract(fi, {
      ...options,
      ligatures: ["fi", "home"],
      donor: { input: home },
    });
    for (const bytes of [
      await mergeFonts(fi, home),
      await mergeFonts(home, fi),
      donor.ttf as Buffer,
    ]) {
      const font = await openFont(bytes);
      expect(font.shape("fi")).toHaveLength(1);
      expect(font.shape("home")).toHaveLength(1);
      expect(advance(bytes, "fi")).toBe(Math.round(font.unitsPerEm * 0.6));
    }
  });

  it("applies legacy kerning in visual order for both directions and script chunks", async () => {
    const { mergeFonts } = await importFontext();
    const first = withRtlPairs(scriptsFont);
    const input = withGposKern(multiLookupFont);
    const merged = await mergeFonts(first, input);
    const filled = await extract(first, {
      ...options,
      characters: "AVbcאבاد",
      donor: { input },
      split: "scripts",
    } satisfies SubsetOption);
    for (const [script, pair, reverse] of [
      ["latin", "AV", "VA"],
      ["hebrew", "בא", "אב"],
      ["arabic", "دا", "اد"],
    ]) {
      const chunk = filled.chunks?.find((item) => item.script === script);
      for (const data of [merged, filled.ttf as Buffer, chunk?.ttf as Buffer]) {
        expect(advance(data, pair)).toBe(1120);
        expect(advance(data, reverse)).toBe(1200);
      }
    }
  });

  it("keeps legacy pairs active alongside the donor's GPOS pairs", async () => {
    const { mergeFonts } = await importFontext();
    const input = withGposKern(multiLookupFont);
    const merged = await mergeFonts(scriptsFont, input);
    const donor = await extract(scriptsFont, {
      ...options,
      characters: "AVbc\u0301",
      donor: { input },
    });
    expect(readKernPairs(merged)).toEqual(readKernPairs(scriptsFont));
    for (const bytes of [merged, donor.ttf as Buffer, await subset(merged, "AVbc\u0301")]) {
      expect(advance(bytes, "AV")).toBe(1120);
      expect(advance(bytes, "A\u0301V")).toBe(1120);
      expect(advance(bytes, "bc")).toBe(1150);
      expect(advance(bytes, "AV", "tr")).toBe(1120);
      expect(advance(bytes, "bc", "tr")).toBe(1150);
    }
  });

  it("keeps digit ligatures using latn as a fallback when a DFLT script is added", async () => {
    const { mergeFonts } = await importFontext();
    const digits = await subset(ttfOriginalFont, "123");
    const letters = await subset(multiLookupFont, "abc");
    for (const [first, second] of [
      [digits, letters],
      [letters, digits],
    ]) {
      const donor = { input: second };
      const merged = await mergeFonts(first, second);
      const byText = await extract(first, { ...options, characters: "123abc", donor });
      const byName = await extract(first, { ...options, ligatures: ["123", "abc"], donor });
      for (const bytes of [merged, byText.ttf as Buffer, byName.ttf as Buffer]) {
        const font = await openFont(bytes);
        expect(font.shape("123")).toHaveLength(1);
        expect(font.shape("abc")).toHaveLength(1);
      }
    }
  });

  it("reports unsupported legacy kerning even when the donor adds GPOS kerning", async () => {
    const selection = {
      ...options,
      characters: "AVbc",
      donor: { input: withGposKern(multiLookupFont) },
    };
    const mixed = kernTable([
      { coverage: 1, pairs: readKernPairs(scriptsFont) },
      { coverage: 0x02_01, pairs: [] },
    ]);
    const result = await extract(withTable(scriptsFont, "kern", mixed), selection);
    expect(advance(result.ttf as Buffer, "AV")).toBe(1120);
    expect(result.warnings).toEqual([
      { code: "legacy-kern", message: expect.stringContaining("1 subtable") },
    ]);
    const apple = new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0]);
    const invalidGlyph = kernTable([{ coverage: 1, pairs: [[1, 0xff_ff, -80]] }]);
    for (const kern of [apple, mixed.subarray(0, 6), invalidGlyph]) {
      const { warnings, ttf } = await extract(withTable(scriptsFont, "kern", kern), selection);
      expect(warnings.map(({ code }) => code)).toEqual(["legacy-kern"]);
      expect(advance(ttf as Buffer, "bc")).toBe(1150);
    }
  });

  it("honors independent kern and GPOS filters before combining pairs", async () => {
    const selection = {
      ...options,
      characters: "AVbc",
      donor: { input: withGposKern(multiLookupFont) },
    };
    const legacy = await extract(scriptsFont, { ...selection, dropTables: ["GPOS"] });
    const filtered = await extract(scriptsFont, { ...selection, layoutFeatures: ["liga"] });
    const modern = await extract(scriptsFont, { ...selection, dropTables: ["kern"] });
    for (const result of [legacy, filtered]) {
      expect(readKernPairs(result.ttf as Buffer)).toEqual([[1, 2, -80]]);
      expect(advance(result.ttf as Buffer, "bc")).toBe(1200);
    }
    expect(advance(modern.ttf as Buffer, "AV")).toBe(1200);
    expect(advance(modern.ttf as Buffer, "bc")).toBe(1150);
  });

  it("writes a reusable glyf table when all outlines are empty", async () => {
    const { mergeFonts } = await importFontext();
    const space = await subset(scriptsFont, " ");
    const cap = await subset(scriptsFont, "A");
    const merged = await mergeFonts(space, space);
    const donor = await extract(cap, {
      ...options,
      characters: " ",
      donor: { input: space },
    });
    for (const bytes of [merged, donor.ttf as Buffer]) {
      expect(requiredSfntTable(bytes, "glyf").length).toBeGreaterThan(0);
      expect(requiredSfntTable(bytes, "loca").every((byte) => byte === 0)).toBe(true);
      const reused = await openFont(await mergeFonts(bytes, cap));
      expect(reused.codePoints).toEqual([0x20, 0x41]);
    }
  });

  it("preserves primary MATH with empty MathGlyphInfo and ignores the donor's MATH", async () => {
    const { mergeFonts } = await importFontext();
    // Header, MathConstants, four null offsets as in DejaVu Sans, empty MathVariants.
    const math = Buffer.alloc(242);
    math.writeUInt16BE(1);
    math.writeUInt16BE(10, 4);
    math.writeUInt16BE(224, 6);
    math.writeUInt16BE(232, 8);
    const source = Buffer.from(withTable(scriptsFont, "MATH", math));
    expect(requiredSfntTable(await mergeFonts(source, multiLookupFont), "MATH")).toEqual(math);
    expect(sfntTable(await mergeFonts(multiLookupFont, source), "MATH")).toBeUndefined();
    const result = await extract(multiLookupFont, {
      ...options,
      characters: "bΩ",
      donor: { input: source },
      dropTables: ["MATH"],
    });
    const output = await openFont(result.ttf as Buffer);
    expect(output.codePoints).toEqual([0x62, 0x03_a9]);
    expect(result.report.tables?.output.MATH).toBeUndefined();
  });

  it("accepts a Unicode BMP cmap without a Windows record on either side", async () => {
    const { mergeFonts } = await importFontext();
    const cmap = Buffer.from(requiredSfntTable(scriptsFont, "cmap"));
    cmap.writeUInt16BE(0, 4);
    cmap.writeUInt16BE(3, 6);
    const source = Buffer.from(withTable(scriptsFont, "cmap", cmap));
    for (const bytes of [
      await mergeFonts(source, multiLookupFont),
      await mergeFonts(multiLookupFont, source),
    ]) {
      const font = await openFont(bytes);
      expect(font.glyphForCodePoint(0x03_a9)).toBeGreaterThan(0);
      expect(font.glyphForCodePoint(0x62)).toBeGreaterThan(0);
    }
  });

  it("rejects unsupported inputs and a combined glyph store larger than uint16", async () => {
    const { mergeFonts } = await importFontext();
    await expect(mergeFonts(woff2OriginalFont, scriptsFont)).rejects.toThrow("first font");
    await expect(mergeFonts(scriptsFont, cffFont)).rejects.toThrow("second font");
    await expect(mergeFonts(scriptsFont, variableFont)).rejects.toThrow("static");
    const color = withTable(scriptsFont, "COLR", new Uint8Array(4));
    await expect(mergeFonts(scriptsFont, color)).rejects.toThrow("COLR");
    const maxp = Buffer.from(requiredSfntTable(scriptsFont, "maxp"));
    maxp.writeUInt16BE(0xff_ff, 4);
    await expect(mergeFonts(withTable(scriptsFont, "maxp", maxp), scriptsFont)).rejects.toThrow(
      "65535",
    );
  });
});
