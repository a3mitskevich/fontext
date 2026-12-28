import * as hb from "harfbuzzjs";
import { FontIo, Ot, Sigma } from "ot-builder";
import { describe, expect, it } from "vitest";
import { readNameTable, writeNameTable } from "../src/font/name";
import { requiredSfntTable, withTable } from "../src/font/sfnt";
import { extract, importFontext, multiLookupFont, scriptsFont, variableFont } from "./setup";

const face = (input: Buffer) => new hb.Face(new hb.Blob(input), 0);
const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));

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
