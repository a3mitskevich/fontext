import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import type { SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { scalePositioning } from "../src/merge-positioning";
import { withGposKern } from "./merge-fixtures";
import { advance } from "./merge-shaping";
import { extract, importFontext, multiLookupFont, scriptsFont } from "./setup";

const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));

describe("donor positioning", () => {
  const options: SubsetOption = { engine: "subset", formats: ["ttf"], fontName: "Kerning" };

  it("keeps both fonts' kerning without adding GDEF to a mark-free subset", async () => {
    const { mergeFonts } = await importFontext();
    const { ttf } = await extract(scriptsFont, { ...options, characters: "AV" });
    expect.assert(ttf);
    const input = withGposKern(multiLookupFont);
    const filled = await extract(ttf, {
      ...options,
      characters: "AVbc",
      preset: "outline-render",
      donor: { input },
    });
    expect.assert(filled.ttf);
    for (const data of [await mergeFonts(ttf, input), filled.ttf]) {
      expect(FontIo.readSfntOtf(data).tables.has("GDEF")).toBe(false);
      expect(advance(data, "AV")).toBe(1120);
      expect(advance(data, "bc")).toBe(1150);
    }
  });

  it("kerns across a mark reachable only through a donor variation sequence", async () => {
    const { mergeFonts } = await importFontext();
    const { ttf } = await extract(scriptsFont, { ...options, characters: "AV" });
    expect.assert(ttf);
    const donor = decode(withGposKern(multiLookupFont));
    expect.assert(donor.cmap);
    const mark = donor.cmap.unicode.get(100);
    expect.assert(mark);
    donor.cmap.unicode.delete(100);
    donor.cmap.vs.set(0x03_01, 0xfe_00, mark);
    donor.gsub = null;
    const merged = await mergeFonts(ttf, encode(donor));
    const font = await openFont(merged);
    const variant = font.variationGlyph(0x03_01, 0xfe_00);
    expect.assert(variant);
    const text = "A\u0301\ufe00V";
    expect(font.shape(text)[1].id).toBe(variant);
    expect(advance(merged, text)).toBe(1120);
  });

  it("scales every mark class even when there are fewer ligature components", async () => {
    const { mergeFonts } = await importFontext();
    const first = decode(multiLookupFont);
    first.head.unitsPerEm = 2000;
    const second = decode(scriptsFont);
    const order = second.glyphs.decideOrder();
    const marks = new Ot.Gpos.MarkToLigature();
    for (const [i, id] of [6, 7, 12].entries()) {
      const markAnchors: Ot.Gpos.MarkRecord["markAnchors"] = [];
      markAnchors[i] = { x: 0, y: 0 };
      marks.marks.set(order.at(id), { markAnchors });
    }
    marks.bases.set(order.at(10), {
      baseAnchors: [
        [20, 40, 60].map((x) => ({ x, y: 12 })),
        [80, 100, 120].map((x) => ({ x, y: 24 })),
      ],
    });
    const feature = { tag: "mark", lookups: [marks] };
    const language = { requiredFeature: null, features: [feature] };
    second.gpos = new Ot.Gpos.Table(
      new Map([["DFLT", { defaultLanguage: language, languages: new Map() }]]),
      [feature],
      [marks],
    );
    const merged = decode(await mergeFonts(encode(first), encode(second)));
    const lookup = merged.gpos?.lookups[0];
    expect.assert(lookup?.type === Ot.Gpos.LookupType.MarkToLigature);
    const [record] = lookup.bases.values();
    expect(record.baseAnchors.map((component) => component.map((a) => a?.x))).toEqual([
      [40, 80, 120],
      [160, 200, 240],
    ]);
  });

  it("scales placement, cursive and mark coordinates while preserving device and point references", () => {
    const glyph = new Ot.Glyph();
    const point = { x: 40, y: -5, attachToPoint: { pointIndex: 1 } };
    const single = new Ot.Gpos.Single();
    single.adjustments.set(glyph, { ...Ot.Gpos.ZeroAdjustment, dY: 10, dYDevice: [0, 1] });
    const cursive = new Ot.Gpos.Cursive();
    cursive.attachments.set(glyph, { entry: point, exit: null });
    const base = new Ot.Gpos.MarkToBase();
    const mark = new Ot.Gpos.MarkToMark();
    base.marks.set(glyph, { markAnchors: [point] });
    base.bases.set(glyph, { baseAnchors: [point] });
    mark.marks.set(glyph, { markAnchors: [point] });
    mark.baseMarks.set(glyph, { baseAnchors: [point] });
    const table = new Ot.Gpos.Table();
    table.lookups.push(single, cursive, base, mark);
    scalePositioning(table, (value) => Ot.Var.Ops.scale(2, value), Ot);
    const scaled = { ...point, x: 80, y: -10 };
    expect(single.adjustments.get(glyph)).toMatchObject({ dY: 20, dYDevice: [0, 1] });
    expect(cursive.attachments.get(glyph)).toEqual({ entry: scaled, exit: null });
    expect(base.marks.get(glyph)?.markAnchors).toEqual([scaled]);
    expect(base.bases.get(glyph)?.baseAnchors).toEqual([scaled]);
    expect(mark.marks.get(glyph)?.markAnchors).toEqual([scaled]);
    expect(mark.baseMarks.get(glyph)?.baseAnchors).toEqual([scaled]);
  });
});
