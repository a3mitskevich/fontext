import { CliProc, FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import { checkPostNames } from "../src/merge";
import { openFont } from "../src/font/font";
import { requiredSfntTable, sfntTable, withTable } from "../src/font/sfnt";
import { glyphCount } from "../src/font/tables";
import { withGposKern } from "./merge-fixtures";
import type { SubsetOption } from "../src";
import {
  extract,
  importFontext,
  multiLookupFont,
  scriptsFont,
  textFont,
  ttfOriginalFont,
  variableFont,
} from "./setup";

const options: SubsetOption = { engine: "subset", formats: ["ttf"], fontName: "Metrics" };

function deviceWidths(font: Buffer) {
  const table = Buffer.from(requiredSfntTable(font, "hdmx"));
  const count = glyphCount(requiredSfntTable(font, "maxp"));
  const size = table.readUInt32BE(4);
  expect(size).toBe(Math.ceil((2 + count) / 4) * 4);
  const records = table.readUInt16BE(2);
  expect(table.length).toBe(8 + size * records);
  return Array.from({ length: records }, (_, i) => {
    const offset = 8 + i * size;
    return {
      ppem: table[offset],
      max: table[offset + 1],
      widths: [...table.subarray(offset + 2, offset + 2 + count)],
    };
  });
}

describe("merged metrics", () => {
  it("preserves the position and advance of a donor glyph with a nonzero origin", async () => {
    const { mergeFonts } = await importFontext();
    const symbol = "\uEB3E";
    const icon = await extract(ttfOriginalFont, { ...options, characters: symbol });
    const reference = await openFont(await mergeFonts(scriptsFont, icon.ttf as Buffer));
    const referenceId = Number(reference.glyphForCodePoint(0xeb_3e));
    const donor = await extract(variableFont, {
      ...options,
      characters: `A${symbol}`,
      donor: { input: ttfOriginalFont },
    });
    const merged = await mergeFonts(variableFont, icon.ttf as Buffer);
    for (const data of [merged, donor.ttf as Buffer]) {
      const font = await openFont(data);
      const id = Number(font.glyphForCodePoint(0xeb_3e));
      expect(font.advanceWidth(id)).toBe(1000);
      expect(font.svgPath(id)).toEqual(reference.svgPath(referenceId));
    }
  });

  it("extends the primary device records with unhinted widths in merged glyph order", async () => {
    const { mergeFonts } = await importFontext();
    const merged = await mergeFonts(textFont, scriptsFont);
    const primary = deviceWidths(textFont);
    const records = deviceWidths(merged);
    const font = await openFont(merged);
    expect(records).toHaveLength(primary.length);
    const count = glyphCount(requiredSfntTable(scriptsFont, "maxp"));
    for (const [i, { ppem, max, widths }] of records.entries()) {
      const offset = primary[i].widths.length;
      const added = Array.from({ length: count }, (_, gid) =>
        Math.round((font.advanceWidth(offset + gid) * ppem) / font.unitsPerEm),
      );
      expect(ppem).toBe(primary[i].ppem);
      expect(widths).toEqual([...primary[i].widths, ...added]);
      expect(max).toBe(Math.max(...widths));
    }
  });

  it("compensates for the origins of both a composite and its components", async () => {
    const { mergeFonts } = await importFontext();
    const donor = FontIo.readFont(FontIo.readSfntOtf(scriptsFont), Ot.ListGlyphStoreFactory);
    const component = donor.cmap?.unicode.get(0x03_a9);
    const composite = donor.cmap?.unicode.get(0x04_14);
    expect.assert(component);
    expect.assert(composite);
    component.horizontal = { start: 30, end: 630 };
    composite.horizontal = { start: 15, end: 615 };
    const translate = Ot.Glyph.Transform2X3.Translate;
    composite.geometry = new Ot.Glyph.GeometryList([
      new Ot.Glyph.TtReference(component, translate(-100, 0)),
      new Ot.Glyph.TtReference(component, translate(100, 0)),
    ]);
    const input = FontIo.writeSfntOtf(FontIo.writeFont(donor));
    const before = await openFont(input);
    const after = await openFont(await mergeFonts(variableFont, input));
    for (const cp of [0x03_a9, 0x04_14]) {
      const original = Number(before.glyphForCodePoint(cp));
      const merged = Number(after.glyphForCodePoint(cp));
      expect(after.advanceWidth(merged)).toBe(before.advanceWidth(original));
      expect(after.svgPath(merged)).toBe(before.svgPath(original));
    }
  });

  it("omits unreadable device widths and sizes that would overflow a byte", async () => {
    const { mergeFonts } = await importFontext();
    const truncated = withTable(
      textFont,
      "hdmx",
      requiredSfntTable(textFont, "hdmx").subarray(0, 8),
    );
    const merged = await mergeFonts(truncated, scriptsFont);
    expect(sfntTable(merged, "hdmx")).toBeUndefined();
    const donor = FontIo.readFont(FontIo.readSfntOtf(scriptsFont), Ot.ListGlyphStoreFactory);
    const wide = donor.cmap?.unicode.get(0x03_a9);
    expect.assert(wide);
    wide.horizontal = { start: 0, end: 10_000 };
    const output = await mergeFonts(textFont, FontIo.writeSfntOtf(FontIo.writeFont(donor)));
    const sizes = deviceWidths(textFont).map(({ ppem }) => ppem);
    expect(sizes.some((size) => size > 25)).toBe(true);
    expect(deviceWidths(output).map(({ ppem }) => ppem)).toEqual(
      sizes.filter((size) => size <= 25),
    );
    wide.horizontal = { start: 0, end: 30_000 };
    const noSizes = await mergeFonts(textFont, FontIo.writeSfntOtf(FontIo.writeFont(donor)));
    expect(sfntTable(noSizes, "hdmx")).toBeUndefined();
  });

  it("keeps device metrics through donor subsetting and respects hinting and table filters", async () => {
    const request = { ...options, characters: "AΩ", donor: { input: scriptsFont } };
    const result = await extract(textFont, { ...request, hinting: true });
    const data = result.ttf as Buffer;
    const font = await openFont(data);
    const primary = await openFont(textFont);
    const original = deviceWidths(textFont);
    const records = deviceWidths(data);
    expect(records).toHaveLength(original.length);
    for (const [i, { ppem, widths }] of records.entries()) {
      expect(widths[Number(font.glyphForCodePoint(65))]).toBe(
        original[i].widths[Number(primary.glyphForCodePoint(65))],
      );
      const omega = Number(font.glyphForCodePoint(0x03_a9));
      expect(widths[omega]).toBe(Math.round((font.advanceWidth(omega) * ppem) / font.unitsPerEm));
    }
    expect(requiredSfntTable(data, "VDMX")).toEqual(requiredSfntTable(textFont, "VDMX"));
    for (const filters of [{ hinting: false }, { dropTables: ["VDMX", "hdmx"] }]) {
      const dropped = await extract(textFont, { ...request, ...filters });
      expect(sfntTable(dropped.ttf as Buffer, "hdmx")).toBeUndefined();
      expect(sfntTable(dropped.ttf as Buffer, "VDMX")).toBeUndefined();
    }
  });
});

function highEmFont() {
  const first = FontIo.readFont(FontIo.readSfntOtf(scriptsFont), Ot.ListGlyphStoreFactory);
  CliProc.rebaseFont(first, 16_384);
  return FontIo.writeSfntOtf(FontIo.writeFont(first));
}

describe("TrueType limits", () => {
  it.each([
    [100, 2200, "outline bounds"],
    [-1200, 1200, "coordinate delta"],
  ] as const)("rejects an unrepresentable outline scaled from %i to %i", async (x1, x2, reason) => {
    const { mergeFonts } = await importFontext();
    const primary = highEmFont();
    const second = FontIo.readFont(FontIo.readSfntOtf(multiLookupFont), Ot.ListGlyphStoreFactory);
    const geometry = second.cmap?.unicode.get(98)?.geometry;
    expect.assert(geometry?.type === Ot.Glyph.GeometryType.ContourSet);
    const contour = geometry.contours[0];
    contour[0] = { ...contour[0], x: x1 };
    contour[1] = { ...contour[1], x: x2 };
    const input = FontIo.writeSfntOtf(FontIo.writeFont(second));
    await expect(mergeFonts(primary, input)).rejects.toThrow(reason);
    await expect(
      extract(primary, { ...options, characters: "Ab", donor: { input } }),
    ).rejects.toThrow(reason);
  });

  it("rejects overflowing advances and GDEF caret positions in unencoded glyphs", async () => {
    const { mergeFonts } = await importFontext();
    const primary = highEmFont();
    const second = FontIo.readFont(FontIo.readSfntOtf(multiLookupFont), Ot.ListGlyphStoreFactory);
    const glyph = second.glyphs.decideOrder().at(14);
    second.cmap?.unicode.delete(0xe0_01);
    glyph.horizontal = { start: 0, end: 4000 };
    const wide = FontIo.writeSfntOtf(FontIo.writeFont(second));
    await expect(mergeFonts(primary, wide)).rejects.toThrow("horizontal metric limits");
    glyph.horizontal = { start: 0, end: 3000 };
    second.gdef = new Ot.Gdef.Table();
    second.gdef.ligCarets = new Map([[glyph, [{ x: 2000 }]]]);
    const caret = FontIo.writeSfntOtf(FontIo.writeFont(second));
    await expect(mergeFonts(primary, caret)).rejects.toThrow("GDEF");
  });

  it("rejects scaled GPOS values that would reverse a kerning adjustment", async () => {
    const { mergeFonts } = await importFontext();
    const primary = highEmFont();
    const input = withGposKern(multiLookupFont, 2000);
    await expect(mergeFonts(primary, input)).rejects.toThrow("GPOS");
    await expect(
      extract(primary, { ...options, characters: "Abc", donor: { input } }),
    ).rejects.toThrow("GPOS");
    // The negative endpoint (-32768) is representable.
    const valid = withGposKern(multiLookupFont, -2000);
    await expect(mergeFonts(primary, valid)).resolves.toBeInstanceOf(Buffer);
  });

  it("counts only custom post names at the last representable index", () => {
    // One standard name and 65,278 Pascal strings of length one fit. One more wraps.
    const count = 65_279;
    const start = 34 + 2 * count;
    const post = Buffer.alloc(start + 2 * count);
    post.writeUInt16BE(2);
    post.writeUInt16BE(count, 32);
    post.fill(Buffer.from([1, 65]), start);
    expect(() => checkPostNames(post.subarray(0, -2))).not.toThrow();
    expect(() => checkPostNames(post)).toThrow("maximum 65278");
  });
});
