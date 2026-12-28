import * as hb from "harfbuzzjs";
import { FontIo, Ot, Sigma } from "ot-builder";
import { describe, expect, it, vi } from "vitest";
import type { SubsetOption } from "../src";
import { readNameTable, writeNameTable } from "../src/font/name";
import { requiredSfntTable, withTable } from "../src/font/sfnt";
import { extract, importFontext, multiLookupFont, scriptsFont, variableFont } from "./setup";

const face = (input: Buffer) => new hb.Face(new hb.Blob(input), 0);
const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));

/** Format 1 assigns names by position in the standard Macintosh glyph order. */
function macintoshFont() {
  const font = decode(scriptsFont);
  const glyphs = [...font.glyphs.decideOrder()];
  while (glyphs.length < 258) {
    glyphs.push(new Ot.Glyph());
  }
  // Move A and V from the scripts fixture to their standard indices.
  for (const [from, to] of [
    [6, 36],
    [7, 57],
  ]) {
    [glyphs[from], glyphs[to]] = [glyphs[to], glyphs[from]];
  }
  font.glyphs = Ot.ListGlyphStoreFactory.createStoreFromList(glyphs);
  font.post = new Ot.Post.Table(1, 0);
  return font;
}

describe("merged glyph names", () => {
  const mac = encode(macintoshFont());

  it.each([
    ["primary", mac, multiLookupFont],
    ["donor", multiLookupFont, mac],
  ] as const)("keeps implicit post names when renumbering the %s", async (_, first, second) => {
    const result = await extract(first, {
      engine: "subset",
      fontName: "Names",
      formats: ["ttf"],
      characters: "AVbΩ",
      donor: { input: second },
      glyphNames: true,
      split: "scripts",
    });
    const latin = result.chunks?.find(({ script }) => script === "latin");
    for (const bytes of [mac, result.ttf, latin?.ttf]) {
      expect.assert(bytes);
      const font = new hb.Font(face(bytes));
      for (const char of ["A", "V"]) {
        const id = font.nominalGlyph(Number(char.codePointAt(0)));
        expect.assert(id);
        expect(font.glyphName(id)).toBe(char);
      }
    }
    expect(requiredSfntTable(mac, "post")).toHaveLength(32);
  });

  it("keeps the original post size in the report and skips an unused donor", async () => {
    const options = {
      engine: "subset",
      fontName: "Names",
      formats: ["ttf"],
      characters: "AV",
      glyphNames: true,
    } satisfies SubsetOption;
    const plain = await extract(mac, options);
    const covered = await extract(mac, { ...options, donor: { input: Buffer.alloc(0) } });
    expect(covered).toStrictEqual(plain);
    expect(plain.report.tables?.input.post).toBe(32);
    expect.assert(plain.ttf);
    const font = new hb.Font(face(plain.ttf));
    expect(font.glyphName(1)).toBe("A");
    expect(font.glyphName(2)).toBe("V");
  });

  it("resolves repeated post names once across both stores", async () => {
    const { mergeFonts } = await importFontext();
    const source = macintoshFont();
    source.post = new Ot.Post.Table(2, 0);
    for (const glyph of source.glyphs.decideOrder()) {
      glyph.name = "shared";
    }
    const input = encode(source);
    // The standard namer restarts its suffix search at 2 for each collision.
    const generate = vi.spyOn(Ot.StandardGlyphNamer.prototype, "nameGlyph");
    try {
      const merged = new hb.Font(face(await mergeFonts(input, input)));
      expect(merged.glyphName(1)).toBe("shared");
      expect(merged.glyphName(257)).toBe("shared.257");
      expect(merged.glyphName(259)).toBe("shared.258");
      expect(merged.glyphName(515)).toBe("shared.514");
      expect(generate.mock.calls.length).toBeLessThanOrEqual(2);
    } finally {
      generate.mockRestore();
    }
  });
});

async function fill(first: Buffer, input: Buffer) {
  const { ttf } = await extract(first, {
    engine: "subset",
    fontName: "Labels",
    formats: ["ttf"],
    characters: "Afib",
    nameIds: [1, 2, 4, 6, 256],
    donor: { input },
  });
  expect.assert(ttf);
  return ttf;
}

function namedFeature() {
  const font = decode(scriptsFont);
  const feature = font.gsub?.features[0];
  expect.assert(feature && font.name);
  feature.tag = "ss01";
  feature.params = Sigma.DependentPair.create(Ot.GsubGpos.FeatureParams.TID_StylisticSet, {
    uiNameID: 256,
  });
  font.name.records.push({
    platformID: 3,
    encodingID: 1,
    languageID: 0x4_09,
    nameID: 256,
    value: "Joined letters",
  });
  return encode(font);
}

function labels(font: hb.Face) {
  const tags = font.getTableFeatureTags("GSUB");
  expect(tags).toContain("ss01");
  return tags.flatMap((tag, i) =>
    tag === "ss01" ? [font.getFeatureNameIds("GSUB", i)?.uiLabelNameId] : [],
  );
}

describe("merged name records", () => {
  it("preserves UTF-16BE family and style names under Windows encoding 10", async () => {
    const { mergeFonts } = await importFontext();
    const name = readNameTable(requiredSfntTable(scriptsFont, "name"));
    const records = name.records
      .filter(({ platformId }) => platformId === 3)
      .map(({ platformId, languageId, nameId, data }) => ({
        platformId,
        encodingId: 10,
        languageId,
        nameId,
        data,
      }));
    const first = Buffer.from(withTable(scriptsFont, "name", writeNameTable({ ...name, records })));
    const merged = await mergeFonts(first, multiLookupFont);
    for (const data of [first, merged, await fill(first, multiLookupFont)]) {
      expect(face(data).getName(1, "en")).toBe("Fontext Scripts");
      expect(face(data).getName(2, "en")).toBe("Regular");
    }
    expect(requiredSfntTable(merged, "name")).toEqual(requiredSfntTable(first, "name"));
  });

  it("keeps the primary feature label when both fonts supply GSUB", async () => {
    const { mergeFonts } = await importFontext();
    const first = namedFeature();
    for (const data of [
      first,
      await mergeFonts(first, multiLookupFont),
      await fill(first, multiLookupFont),
    ]) {
      const font = face(data);
      expect(new Set(labels(font))).toEqual(new Set([256]));
      expect(font.getName(256, "en")).toBe("Joined letters");
    }
  });

  it("does not label a donor feature with the primary's axis name", async () => {
    const { mergeFonts } = await importFontext();
    const first = decode(variableFont);
    first.gsub = null;
    const font = face(await mergeFonts(encode(first), namedFeature()));
    expect(font.getName(256, "en")).toBe("Weight");
    expect(labels(font)).toEqual([undefined]);
  });
});
