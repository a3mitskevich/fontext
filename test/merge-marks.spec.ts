import * as hb from "harfbuzzjs";
import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import type { SubsetOption } from "../src";
import { withGposKern } from "./merge-fixtures";
import { extract, importFontext, multiLookupFont, scriptsFont } from "./setup";

const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));
const open = (bytes: Buffer) => new hb.Font(new hb.Face(new hb.Blob(bytes), 0));
const options: SubsetOption = { engine: "subset", formats: ["ttf"], fontName: "Marks" };

function positions(bytes: Buffer, text: string) {
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(open(bytes), buffer);
  return buffer.getGlyphInfosAndPositions();
}

function advances(bytes: Buffer, text: string) {
  return positions(bytes, text).map(({ xAdvance }) => xAdvance);
}

function mapped(font: Ot.Font, cp: number) {
  const glyph = font.cmap?.unicode.get(cp);
  expect.assert(glyph);
  return glyph;
}

/** A second mark in GDEF, without a GSUB or GPOS table of its own. */
function extraMark() {
  const donor = decode(multiLookupFont);
  const mark = mapped(donor, 98);
  donor.cmap?.unicode.clear();
  donor.cmap?.unicode.set(0x03_00, mark);
  donor.gdef = new Ot.Gdef.Table();
  donor.gdef.glyphClassDef = new Map([[mark, Ot.Gdef.GlyphClass.Mark]]);
  donor.gsub = null;
  return encode(donor);
}

/** Only the dot above blocks the fi ligature. */
function filteredLigature(filter: "class" | "set" | "both") {
  const font = decode(scriptsFont);
  const acute = mapped(font, 0x03_01);
  const dot = mapped(font, 0x03_a9);
  font.cmap?.unicode.delete(0x03_a9);
  font.cmap?.unicode.set(0x03_07, dot);
  font.gdef = new Ot.Gdef.Table();
  font.gdef.glyphClassDef = new Map([
    [acute, Ot.Gdef.GlyphClass.Mark],
    [dot, Ot.Gdef.GlyphClass.Mark],
  ]);
  if (filter === "class") {
    font.gdef.markAttachClassDef = new Map([[dot, 1]]);
  } else {
    font.gdef.markGlyphSets = [new Set([dot])];
  }
  expect.assert(font.gsub);
  font.gsub.lookups[0].ignoreGlyphs = new Set([acute]);
  if (filter === "both") {
    font.gdef.markAttachClassDef = new Map([[acute, 1]]);
    return withConflictingFlags(font);
  }
  return encode(font);
}

/** The writer selects a single filter. Add a conflicting attachment type by hand. */
function withConflictingFlags(font: Ot.Font) {
  const raw = FontIo.writeFont(font);
  const gsub = raw.tables.get("GSUB");
  expect.assert(gsub);
  const list = gsub.readUInt16BE(8);
  const flags = list + gsub.readUInt16BE(list + 2) + 2;
  expect(gsub.readUInt16BE(flags)).toBe(0x10);
  gsub.writeUInt16BE(0x01_10, flags);
  return FontIo.writeSfntOtf(raw);
}

describe("merged glyph classes", () => {
  it("uses the filtering set in preference to the mark attachment type", async () => {
    const { mergeFonts } = await importFontext();
    const first = filteredLigature("both");
    const other = extraMark();
    const result = await extract(first, {
      ...options,
      characters: "fi\u0301\u0307\u0300",
      donor: { input: other },
    });
    for (const data of [
      first,
      await mergeFonts(first, other),
      await mergeFonts(other, first),
      result.ttf as Buffer,
    ]) {
      expect(advances(data, "f\u0301i")).toEqual([600, 0]);
      expect(advances(data, "f\u0307i")).toEqual([600, 0, 600]);
    }
  });

  it("keeps fallback mark positioning when the donor contributes no GPOS lookups", async () => {
    const { mergeFonts } = await importFontext();
    const font = decode(scriptsFont);
    mapped(font, 0x03_01).horizontal = { start: 0, end: 250 };
    const first = encode(font);
    const second = decode(withGposKern(multiLookupFont));
    expect.assert(second.gpos);
    expect.assert(second.cmap);
    const positioning = second.gpos.scripts.get("latn");
    expect.assert(positioning);
    second.gpos.scripts = new Map([["DFLT", positioning]]);
    const b = mapped(second, 98);
    const c = mapped(second, 99);
    second.cmap.unicode.clear();
    second.cmap.unicode.set(0x03_92, b);
    second.cmap.unicode.set(0x03_93, c);
    const input = encode(second);
    const empty = await extract(input, { ...options, characters: "Β" });
    expect(decode(empty.ttf as Buffer).gpos?.lookups).toHaveLength(0);
    const single = await extract(first, { ...options, characters: "A\u0301Β", donor: { input } });
    const split = await extract(first, {
      ...options,
      characters: "A\u0301ΒΓ",
      donor: { input },
      split: "scripts",
    } satisfies SubsetOption);
    const latin = split.chunks?.find(({ script }) => script === "latin");
    const greek = split.chunks?.find(({ script }) => script === "greek");
    for (const data of [
      first,
      await mergeFonts(first, empty.ttf as Buffer),
      single.ttf as Buffer,
      latin?.ttf as Buffer,
    ]) {
      expect(positions(data, "A\u0301")[1]).toMatchObject({ xAdvance: 0, xOffset: -250 });
    }
    expect(advances(greek?.ttf as Buffer, "ΒΓ")).toEqual([550, 600]);
  });

  it("keeps class zero unassigned when HarfBuzz writes a gap in the donor's classes", async () => {
    const font = decode(multiLookupFont);
    const marks = [98, 99, 100].map((cp) => mapped(font, cp));
    font.cmap?.unicode.clear();
    marks.forEach((mark, i) => font.cmap?.unicode.set(0x03_00 + i * 2, mark));
    font.gdef = new Ot.Gdef.Table();
    font.gdef.glyphClassDef = new Map(marks.map((mark) => [mark, Ot.Gdef.GlyphClass.Mark]));
    font.gdef.markAttachClassDef = new Map([
      [marks[0], 1],
      [marks[2], 2],
    ]);
    const first = filteredLigature("class");
    const result = await extract(first, {
      ...options,
      characters: "fi\u0301\u0307\u0300\u0302\u0304",
      donor: { input: encode(font) },
      split: "scripts",
    } satisfies SubsetOption);
    for (const data of [first, result.ttf as Buffer, result.chunks?.[0].ttf as Buffer]) {
      expect(advances(data, "f\u0301i")).toEqual([600, 0]);
      expect(advances(data, "f\u0307i")).toEqual([600, 0, 600]);
    }
  });

  it("keeps a selective filter when the primary already uses attachment class 255", async () => {
    const { mergeFonts } = await importFontext();
    const font = decode(extraMark());
    expect.assert(font.gdef);
    font.gdef.markAttachClassDef = new Map([[mapped(font, 0x03_00), 255]]);
    const first = encode(font);
    const second = filteredLigature("class");
    const filled = await extract(first, {
      ...options,
      characters: "fi\u0301\u0307\u0300",
      donor: { input: second },
    });
    for (const data of [second, await mergeFonts(first, second), filled.ttf as Buffer]) {
      expect(advances(data, "f\u0301i")).toEqual([600, 0]);
      expect(advances(data, "f\u0307i")).toEqual([600, 0, 600]);
    }
  });

  it("keeps IgnoreMarks in substitutions and positioning when only one side has lookups", async () => {
    const { mergeFonts } = await importFontext();
    const font = decode(scriptsFont);
    const acute = mapped(font, 0x03_01);
    font.gdef = new Ot.Gdef.Table();
    font.gdef.glyphClassDef = new Map([[acute, Ot.Gdef.GlyphClass.Mark]]);
    expect.assert(font.gsub);
    font.gsub.lookups[0].ignoreGlyphs = new Set([acute]);
    const pair = new Ot.Gpos.Pair();
    pair.ignoreGlyphs = new Set([acute]);
    pair.adjustments.set(
      [mapped(font, 65)],
      [mapped(font, 86)],
      [{ ...Ot.Gpos.ZeroAdjustment, dWidth: -40 }, Ot.Gpos.ZeroAdjustment],
    );
    const kern = { tag: "kern", lookups: [pair] };
    const language = { requiredFeature: null, features: [kern] };
    font.gpos = new Ot.Gpos.Table(
      new Map([["DFLT", { defaultLanguage: language, languages: new Map() }]]),
      [kern],
      [pair],
    );
    const first = encode(font);
    const second = extraMark();
    const result = await extract(first, {
      ...options,
      characters: "fiAV\u0301\u0300",
      donor: { input: second },
      split: "scripts",
    } satisfies SubsetOption);
    for (const data of [
      first,
      await mergeFonts(first, second),
      await mergeFonts(second, first),
      result.ttf as Buffer,
      result.chunks?.[0].ttf as Buffer,
    ]) {
      expect(advances(data, "f\u0301i")).toEqual([600, 0]);
      expect(advances(data, "A\u0301V")).toEqual([560, 0, 600]);
    }
  });

  it("preserves a selective mark filter when the other input adds marks", async () => {
    const { mergeFonts } = await importFontext();
    const input = filteredLigature("set");
    for (const data of [
      input,
      await mergeFonts(input, extraMark()),
      await mergeFonts(extraMark(), input),
    ]) {
      expect(advances(data, "f\u0301i")).toHaveLength(2);
      expect(advances(data, "f\u0307i")).toHaveLength(3);
    }
  });

  it("keeps the shaper's zero advance for nonspacing marks from a font without GDEF", async () => {
    const { mergeFonts } = await importFontext();
    const font = decode(scriptsFont);
    mapped(font, 0x03_01).horizontal = { start: 0, end: 300 };
    // A spacing glyph also reachable through a mark must keep its ordinary advance.
    font.cmap?.unicode.set(0x03_07, mapped(font, 65));
    const first = encode(font);
    const second = extraMark();
    const filled = await extract(first, {
      ...options,
      characters: "A\u0301\u0300",
      donor: { input: second },
    });
    for (const data of [
      first,
      await mergeFonts(first, second),
      await mergeFonts(second, first),
      filled.ttf as Buffer,
    ]) {
      expect(advances(data, "A\u0301")).toEqual([600, 0]);
      expect(advances(data, "A")).toEqual([600]);
    }
  });
});

describe("merged default variation sequences", () => {
  it("keeps a Unicode-only default mapping ahead of an explicit donor variant", async () => {
    const { mergeFonts } = await importFontext();
    const font = decode(scriptsFont);
    const heart = mapped(font, 65);
    const alternate = mapped(font, 86);
    const { cmap } = font;
    expect.assert(cmap);
    cmap.unicode.clear();
    cmap.unicode.set(0x27_64, heart);
    cmap.vs.set(0x27_64, 0xfe_0f, heart);
    const raw = FontIo.writeFont(font);
    const table = raw.tables.get("cmap");
    expect.assert(table);
    // Keep platform 0 records (BMP and format 14), omit the trailing Windows record.
    expect(table.readUInt16BE(20)).toBe(3);
    table.writeUInt16BE(2, 2);
    const first = FontIo.writeSfntOtf(raw);
    cmap.vs.set(0x27_64, 0xfe_0f, alternate);
    const second = encode(font);
    const expected = open(first).nominalGlyph(0x27_64);
    expect(expected).toBeDefined();
    for (const bytes of [
      first,
      await mergeFonts(first, second),
      await mergeFonts(first, multiLookupFont),
    ]) {
      expect(open(bytes).variationGlyph(0x27_64, 0xfe_0f)).toBe(expected);
    }
  });
});
