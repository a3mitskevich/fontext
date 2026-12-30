import * as hb from "harfbuzzjs";
import { FontIo } from "ot-builder";
import { describe, expect, it } from "vitest";
import type { MinifyOption, SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { requiredSfntTable, sfntTable, withTable } from "../src/font/sfnt";
import { withPairValues } from "./merge-fixtures";
import { advance } from "./merge-shaping";
import { extract, importFontext, multiLookupFont, scriptsFont, variableFont } from "./setup";
import { withRecordPastEnd } from "./ttf-utils";

const options: SubsetOption = { engine: "subset", formats: ["ttf"], fontName: "Shaping" };

async function fill(first: Buffer, second: Buffer, hinting = true) {
  const { ttf } = await extract(first, {
    ...options,
    characters: "AVb",
    hinting,
    donor: { input: second },
  });
  expect.assert(ttf);
  return ttf;
}

function legacyStat() {
  // Version 1.0 has no elidedFallbackNameID, so both arrays start two bytes earlier.
  const original = requiredSfntTable(variableFont, "STAT");
  const stat = Buffer.concat([original.subarray(0, 18), original.subarray(20)]);
  stat.writeUInt16BE(0, 2);
  stat.writeUInt32BE(stat.readUInt32BE(8) - 2, 8);
  stat.writeUInt32BE(stat.readUInt32BE(14) - 2, 14);
  return { original, stat, input: Buffer.from(withTable(variableFont, "STAT", stat)) };
}

function shortOs2() {
  const os2 = Buffer.from(requiredSfntTable(scriptsFont, "OS/2").subarray(0, 68));
  os2.writeUInt16BE(0);
  const hhea = Buffer.from(requiredSfntTable(scriptsFont, "hhea"));
  hhea.writeInt16BE(925, 4);
  hhea.writeInt16BE(-225, 6);
  hhea.writeInt16BE(30, 8);
  return Buffer.from(withTable(withTable(scriptsFont, "OS/2", os2), "hhea", hhea));
}

describe("legacy OS/2 version 0", () => {
  const legacy = shortOs2();

  it.each([
    ["primary", legacy, multiLookupFont, [925, -225, 30, 925, 225]],
    ["donor", multiLookupFont, legacy, [800, -200, 0, 800, 200]],
  ] as const)("accepts a 68-byte OS/2 in the %s", async (_, first, second, metrics) => {
    const { mergeFonts } = await importFontext();
    const filled = await extract(first, {
      ...options,
      characters: "Ab",
      donor: { input: second },
    });
    expect(filled.report.tables?.input["OS/2"]).toBe(requiredSfntTable(first, "OS/2").length);
    for (const data of [await mergeFonts(first, second), filled.ttf]) {
      expect.assert(data);
      const font = await openFont(data);
      expect(font.codePoints).toEqual(expect.arrayContaining([65, 98]));
      expect(font.advanceHeight(0)).toBe(metrics[0] - metrics[1]);
      const os2 = Buffer.from(requiredSfntTable(data, "OS/2"));
      expect([68, 70, 72, 74, 76].map((at) => os2.readInt16BE(at))).toEqual(metrics);
    }
    expect(legacy).toEqual(shortOs2());
  });

  it("keeps the ordinary subset when the legacy primary covers the request", async () => {
    const selection = { ...options, characters: "AV" };
    const ordinary = await extract(legacy, selection);
    const covered = await extract(legacy, { ...selection, donor: { input: multiLookupFont } });
    expect(ordinary.report.tables?.output["OS/2"]).toBe(78);
    expect(covered).toStrictEqual(ordinary);
  });
});

describe("merged shaping and style metadata", () => {
  it("prepares legacy tables together before pinning without a donor", async () => {
    const { input, stat } = legacyStat();
    const post = Buffer.alloc(32);
    post.writeUInt16BE(1);
    const os2 = requiredSfntTable(shortOs2(), "OS/2");
    const legacy = withTable(withTable(input, "OS/2", os2), "post", post);
    const damaged = withRecordPastEnd(legacy, "meta");
    const axes = { wght: 900, "*": "default" } as const;
    const result = await extract(damaged, { ...options, axes, characters: "V", glyphNames: true });
    expect(result.report.tables?.input).toMatchObject({ "OS/2": 68, post: 32, STAT: stat.length });
    expect(result.report.tables?.output["OS/2"]).toBe(78);
    expect(result.warnings).toEqual([]);
    expect.assert(result.ttf);
    expect(advance(result.ttf, "V")).toBe(700);
    const original = new hb.Font(new hb.Face(new hb.Blob(legacy), 0));
    const output = new hb.Font(new hb.Face(new hb.Blob(result.ttf), 0));
    const id = Number(original.nominalGlyph(86));
    expect(output.glyphName(1)).toBe(original.glyphName(id));
  });

  it.each([
    ["meta", undefined],
    ["gasp", undefined],
    ["post", 32],
    ["STAT", undefined],
    ["VDMX", undefined],
  ] as const)(
    "omits an unreadable %s record when merging either input and restores a required post",
    async (tag, length) => {
      const { mergeFonts } = await importFontext();
      const damaged = withRecordPastEnd(scriptsFont, tag);
      const before = Buffer.from(damaged);
      for (const data of [
        await mergeFonts(damaged, multiLookupFont),
        await mergeFonts(multiLookupFont, damaged),
        await fill(damaged, multiLookupFont),
      ]) {
        expect(requiredSfntTable(data, "post")).toHaveLength(32);
        expect(sfntTable(data, tag)?.length).toBe(length);
        const font = await openFont(data);
        expect(font.codePoints).toEqual(expect.arrayContaining([65, 86, 98]));
      }
      expect(damaged).toEqual(before);
    },
  );

  it.each([
    ["pairs", 0, 1720, 1720],
    ["classes", 0, 1720, 1800],
    ["mixed", 0, 1715, 1800],
    ["mixed", 20, 1735, 1800],
  ] as const)(
    "keeps the second glyph's role in overlapping GPOS %s with advance %i",
    async (kind, second, ava, aav) => {
      const { mergeFonts } = await importFontext();
      const input = withPairValues(scriptsFont, kind, second);
      for (const data of [
        input,
        await mergeFonts(input, multiLookupFont),
        await mergeFonts(multiLookupFont, input),
        await fill(input, multiLookupFont),
        await fill(multiLookupFont, input),
        await fill(multiLookupFont, input, false),
      ]) {
        expect(advance(data, "AVA")).toBe(ava);
        expect(advance(data, "AAV")).toBe(aav);
        expect(advance(data, "VAV")).toBe(1765 + second);
      }
    },
  );

  it("keeps avar 2.0 axis remapping for the variable primary", async () => {
    const { mergeFonts } = await importFontext();
    // At wght 650 the normalized coordinate 0.5 maps to 0.75. The width axis is linear.
    // The optional axis index map and variation store offsets are both null.
    // prettier-ignore
    const words = [
      2, 0, 0, 2,
      4, 0xc0_00, 0xc0_00, 0, 0, 0x20_00, 0x30_00, 0x40_00, 0x40_00,
      3, 0xc0_00, 0xc0_00, 0, 0, 0x40_00, 0x40_00,
      0, 0, 0, 0,
    ];
    const avar = Buffer.alloc(2 * words.length);
    words.forEach((value, i) => avar.writeUInt16BE(value, i * 2));
    const input = Buffer.from(withTable(variableFont, "avar", avar));
    expect(advance(input, "A", 650)).toBe(675);
    const filled = await extract(input, {
      ...options,
      characters: "Ab",
      donor: { input: multiLookupFont },
    });
    for (const data of [await mergeFonts(input, multiLookupFont), filled.ttf]) {
      expect.assert(data);
      expect(requiredSfntTable(data, "avar")).toEqual(avar);
      expect(advance(data, "A", 650)).toBe(675);
      expect(advance(data, "b", 650)).toBe(600);
    }
  });

  it("keeps a null axis value offset when subsetting a STAT 1.0 font with axes only", async () => {
    const { mergeFonts } = await importFontext();
    const original = requiredSfntTable(variableFont, "STAT");
    const stat = Buffer.concat([original.subarray(0, 18), original.subarray(20, 36)]);
    stat.writeUInt16BE(0, 2);
    stat.writeUInt32BE(18, 8);
    stat.fill(0, 12, 18);
    const input = withTable(variableFont, "STAT", stat);
    const combined = await mergeFonts(input, multiLookupFont);
    const { ttf } = await extract(combined, { ...options, characters: "Ab" });
    expect.assert(ttf);
    const output = Buffer.from(requiredSfntTable(ttf, "STAT"));
    expect(output.readUInt32BE(14)).toBe(0);
    expect(output.subarray(20)).toEqual(stat.subarray(18));
  });

  it.each([
    { engine: "icon", ligatures: ["fi"] },
    { engine: "subset", characters: "AV" },
    { engine: "convert" },
  ] satisfies Partial<MinifyOption>[])(
    "tolerates an unreadable STAT record in $engine",
    async (selection) => {
      const damaged = withRecordPastEnd(variableFont, "STAT");
      const without = withTable(variableFont, "STAT", null);
      const request = { ...options, ...selection };
      const reference = await extract(without, request);
      const result = await extract(damaged, request);
      expect(result.meta).toEqual(reference.meta);
      expect(result.report.tables?.input.STAT).toBe(requiredSfntTable(variableFont, "STAT").length);
    },
  );

  it.each([
    { characters: "AV", donor: undefined },
    { characters: "AVb", donor: { input: multiLookupFont } },
  ])(
    "keeps the legacy kern warning with STAT 1.0 for $characters",
    async ({ characters, donor }) => {
      const { original, input } = legacyStat();
      const damaged = withRecordPastEnd(input, "kern");
      const result = await extract(damaged, { ...options, characters, donor });
      expect(result.warnings.map(({ code }) => code)).toEqual(["legacy-kern"]);
      expect(result.meta.map(({ name }) => name)).toEqual([...characters]);
      expect.assert(result.ttf);
      expect(requiredSfntTable(result.ttf, "STAT")).toEqual(original);
      expect(new hb.Face(new hb.Blob(result.ttf), 0).getName(259, "en")).toBe("Bold");
    },
  );

  it.each([
    ["kern", ["legacy-kern"]],
    ["DSIG", []],
    ["STAT", []],
    ["post", []],
    ["hdmx", []],
    ["MATH", []],
  ] as const)(
    "pins either input with a legacy STAT and an unreadable %s record",
    async (tag, warnings) => {
      const damaged = withRecordPastEnd(legacyStat().input, tag);
      const axes = { wght: 900, "*": "default" } as const;
      const primary = await extract(damaged, {
        ...options,
        characters: "AVb",
        axes,
        donor: { input: multiLookupFont },
      });
      expect(primary.warnings.map(({ code }) => code)).toEqual(warnings);
      const filled = await extract(multiLookupFont, {
        ...options,
        characters: "AVb",
        donor: { input: damaged, axes },
      });
      for (const result of [primary, filled]) {
        expect.assert(result.ttf);
        expect(advance(result.ttf, "A")).toBe(700);
        expect(advance(result.ttf, "b")).toBe(600);
        expect(result.report.tables?.output.STAT).toBeUndefined();
      }
    },
  );

  it("preserves STAT 1.0 from the primary and ignores the donor's style records", async () => {
    const { mergeFonts } = await importFontext();
    const { original, stat, input } = legacyStat();
    const merged = await mergeFonts(input, multiLookupFont);
    expect(requiredSfntTable(merged, "STAT")).toEqual(stat);
    const reused = await extract(merged, { ...options, characters: "Ab" });
    const filled = await extract(input, {
      ...options,
      characters: "Ab",
      donor: { input: multiLookupFont },
    });
    for (const { ttf, report } of [reused, filled]) {
      expect.assert(ttf);
      expect(report?.tables?.input.STAT).toBe(stat.length);
      expect(requiredSfntTable(ttf, "STAT")).toEqual(original);
      expect(new hb.Face(new hb.Blob(ttf), 0).getName(259, "en")).toBe("Bold");
    }
    const primary = await extract(input, {
      ...options,
      characters: "Ab",
      axes: { wght: 900, "*": "default" as const },
      donor: { input: multiLookupFont },
    });
    expect.assert(primary.ttf);
    expect(advance(primary.ttf, "A")).toBe(700);
    const pinned = await extract(multiLookupFont, {
      ...options,
      characters: "Ab",
      donor: { input, axes: { wght: 900, "*": "default" as const } },
    });
    expect.assert(pinned.ttf);
    expect(advance(pinned.ttf, "A")).toBe(700);
    const donor = withTable(input, "fvar", null);
    const staticFont = withTable(donor, "gvar", null);
    const combined = await mergeFonts(multiLookupFont, staticFont);
    expect(FontIo.readSfntOtf(combined).tables.has("STAT")).toBe(false);
  });
});
