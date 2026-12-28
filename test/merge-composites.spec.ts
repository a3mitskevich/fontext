import * as hb from "harfbuzzjs";
import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import { extract, importFontext, scriptsFont, variableFont } from "./setup";

const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));
const translate = Ot.Glyph.Transform2X3.Translate;
const translated = (glyph: Ot.Glyph, x: number) => new Ot.Glyph.TtReference(glyph, translate(x, 0));

function fixture() {
  const font = decode(scriptsFont);
  const base = font.cmap?.unicode.get(0x03_a9);
  const composite = font.cmap?.unicode.get(0x04_14);
  const nested = font.cmap?.unicode.get(0x04_10);
  expect.assert(base && composite && nested);
  return { font, base, composite, nested };
}

async function outputs(input: Buffer, primary = variableFont) {
  const { mergeFonts } = await importFontext();
  const filled = await extract(primary, {
    engine: "subset",
    fontName: "Composites",
    formats: ["ttf"],
    characters: "AΩДА",
    donor: { input },
    split: "scripts",
  });
  const cyrillic = filled.chunks?.find(({ script }) => script === "cyrillic");
  expect.assert(filled.ttf && cyrillic?.ttf);
  return [await mergeFonts(primary, input), filled.ttf, cyrillic.ttf];
}

function drawing(input: Buffer, cp: number) {
  const font = new hb.Font(new hb.Face(new hb.Blob(input), 0));
  const id = font.nominalGlyph(cp);
  expect.assert(id);
  return {
    path: font.glyphToJson(id),
    advance: font.glyphHAdvance(id),
    bounds: font.glyphExtents(id),
  };
}

describe("static composites in a variable primary", () => {
  it.each([0, 30])("follows USE_MY_METRICS through nested components at origin %i", async (x) => {
    const { font, base, composite, nested } = fixture();
    base.horizontal = { start: x, end: x + 600 };
    for (const [glyph, component, origin] of [
      [composite, base, 140],
      [nested, composite, 70],
    ] as const) {
      glyph.horizontal = { start: origin, end: origin + 600 };
      const ref = translated(component, 0);
      ref.useMyMetrics = true;
      glyph.geometry = new Ot.Glyph.GeometryList([translated(base, 100), ref]);
    }
    const input = encode(font);
    const results = await outputs(input);
    for (const cp of [0x04_14, 0x04_10]) {
      const before = drawing(input, cp);
      expect(before.path[0].values[0]).toBe(260 - x);
      for (const result of results) {
        // The variable glyph's bearing must match the left edge of the translated outline.
        expect(drawing(result, cp)).toEqual({
          ...before,
          bounds: { ...before.bounds, xBearing: 160 - x },
        });
      }
    }
  });

  it("keeps the bounds of a point-matched component aligned with its ink", async () => {
    const { font, base, composite } = fixture();
    // Two 280-unit boxes touch at the bottom right and bottom left corners.
    const right = translated(base, 280);
    right.pointAttachment = { outer: { pointIndex: 3 }, inner: { pointIndex: 0 } };
    composite.geometry = new Ot.Glyph.GeometryList([translated(base, 0), right]);
    composite.horizontal = { start: 150, end: 750 };
    const input = encode(font);
    const before = drawing(input, 0x04_14);
    expect(before.bounds).toMatchObject({ xBearing: 10, width: 560 });
    for (const result of await outputs(input)) {
      expect(drawing(result, 0x04_14)).toEqual(before);
    }
  });
});

function scaledFixture(upem: number, xMax: number, offset: number) {
  const primary = decode(variableFont);
  primary.head.unitsPerEm = upem;
  const { font, base, composite } = fixture();
  const box = base.geometry;
  expect.assert(box?.type === Ot.Glyph.GeometryType.ContourSet);
  const contour = box.contours[0];
  for (const index of [2, 3]) {
    contour[index] = { ...contour[index], x: xMax };
  }
  composite.geometry = new Ot.Glyph.GeometryList([translated(base, offset)]);
  const input = encode(font);
  const first = encode(primary);
  return {
    first,
    input,
    fill: () =>
      extract(first, {
        engine: "subset",
        fontName: "Rounded",
        formats: ["ttf"],
        characters: "AД",
        donor: { input },
      }),
  };
}

describe("scaled composite bounds", () => {
  it("recalculates point attachments after rounding and scales the advance independently", async () => {
    const primary = decode(variableFont);
    primary.head.unitsPerEm = 1500;
    const { font, base, composite } = fixture();
    const box = base.geometry;
    expect.assert(box?.type === Ot.Glyph.GeometryType.ContourSet);
    const contour = box.contours[0];
    for (const index of [0, 1]) {
      contour[index] = { ...contour[index], x: 161 };
    }
    const right = translated(base, 279);
    right.pointAttachment = { outer: { pointIndex: 3 }, inner: { pointIndex: 0 } };
    composite.geometry = new Ot.Glyph.GeometryList([translated(base, 0), right]);
    composite.horizontal = { start: 1, end: 602 };
    for (const data of await outputs(encode(font), encode(primary))) {
      const { bounds, advance } = drawing(data, 0x04_14);
      // Each box spans 242..660 before the origin shift. The second follows the rounded first.
      expect(bounds).toMatchObject({ xBearing: 240, width: 836 });
      expect(advance).toBe(902);
    }
  });

  it("uses the serialized points and offsets for the box and side bearing", async () => {
    const { mergeFonts } = await importFontext();
    const { first, input, fill } = scaledFixture(1500, 441, 101);
    const { ttf } = await fill();
    expect.assert(ttf);
    for (const result of [await mergeFonts(first, input), ttf]) {
      const { path, bounds } = drawing(result, 0x04_14);
      // Round the right edge (661.5) and the component offset (151.5) separately.
      expect(path[2].values[0]).toBe(814);
      expect(bounds).toMatchObject({ xBearing: 392, width: 422 });
    }
  });

  it("rejects a composite that exceeds int16 only after rounding", async () => {
    const { mergeFonts } = await importFontext();
    // At 4681 UPM the right edge is 7021.5 + 25745.5, serialized as 7022 + 25746.
    const { first, input, fill } = scaledFixture(4681, 1500, 5500);
    await expect(mergeFonts(first, input)).rejects.toThrow("outline bounds");
    await expect(fill()).rejects.toThrow("outline bounds");
  });
});
