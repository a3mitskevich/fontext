import * as hb from "harfbuzzjs";
import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import { extract, importFontext, multiLookupFont, scriptsFont } from "./setup";

const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));

function positions(bytes: Buffer, text: string) {
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  const font = new hb.Font(new hb.Face(new hb.Blob(bytes), 0));
  hb.shape(font, buffer);
  return buffer.getGlyphInfosAndPositions().map(({ xAdvance, xOffset }) => [xAdvance, xOffset]);
}

function mapped(font: Ot.Font, cp: number) {
  const glyph = font.cmap?.unicode.get(cp);
  expect.assert(glyph);
  return glyph;
}

async function combined(input: Buffer, text: string) {
  const { mergeFonts } = await importFontext();
  const font = decode(multiLookupFont);
  const b = mapped(font, 98);
  font.cmap?.unicode.clear();
  font.cmap?.unicode.set(98, b);
  font.gdef = new Ot.Gdef.Table();
  font.gdef.glyphClassDef = new Map([[b, Ot.Gdef.GlyphClass.Base]]);
  const other = encode(font);
  const data = [];
  for (const [first, second] of [
    [input, other],
    [other, input],
  ]) {
    const { ttf } = await extract(first, {
      engine: "subset",
      fontName: "Classes",
      formats: ["ttf"],
      characters: `${text}b`,
      donor: { input: second },
    });
    expect.assert(ttf);
    data.push(await mergeFonts(first, second), ttf);
  }
  return data;
}

type Substitution = "Single" | "Multiple" | "Alternate" | "ReverseSub" | "Ligature";

function substitutedMark(kind: Substitution) {
  const font = decode(scriptsFont);
  const mark = mapped(font, 0x03_01);
  const alternate = mapped(font, 0x03_a9);
  font.cmap?.unicode.delete(0x03_a9);
  alternate.horizontal = { start: 0, end: 320 };
  const lookup = new Ot.Gsub[kind]();
  if (lookup.type === Ot.Gsub.LookupType.Single) {
    lookup.mapping.set(mark, alternate);
  } else if (lookup.type === Ot.Gsub.LookupType.Reverse) {
    lookup.rules.push({
      match: [new Set([mapped(font, 65)]), new Set([mark])],
      doSubAt: 1,
      replacement: new Map([[mark, alternate]]),
    });
  } else if (lookup.type === Ot.Gsub.LookupType.Ligature) {
    lookup.mapping.push({ from: [mark, mark], to: alternate });
  } else {
    lookup.mapping.set(mark, [alternate, alternate]);
  }
  const feature = { tag: "ccmp", lookups: [lookup] };
  const language = { requiredFeature: null, features: [feature] };
  font.gsub = new Ot.Gsub.Table(
    new Map([["DFLT", { defaultLanguage: language, languages: new Map() }]]),
    [feature],
    [lookup],
  );
  return encode(font);
}

function filteredLigature(flag: number, components: number[]) {
  const font = decode(scriptsFont);
  const liga = font.gsub?.lookups[0];
  expect.assert(font.gsub && liga?.type === Ot.Gsub.LookupType.Ligature);
  const replace = new Ot.Gsub.Single();
  const substitute = mapped(font, 65);
  const to = liga.mapping[0].to;
  liga.mapping = [{ from: components.map((cp) => mapped(font, cp)), to }];
  substitute.horizontal = { start: 0, end: 800 };
  replace.mapping.set(to, substitute);
  font.gsub.lookups.push(replace);
  font.gsub.features[0].lookups.push(replace);
  // The writer cannot infer the flag from an ignored glyph set without GDEF.
  const raw = FontIo.writeFont(font);
  const gsub = raw.tables.get("GSUB");
  expect.assert(gsub);
  const list = gsub.readUInt16BE(8);
  gsub.writeUInt16BE(flag, list + gsub.readUInt16BE(list + 4) + 2);
  return FontIo.writeSfntOtf(raw);
}

describe("inferred classes of GSUB targets", () => {
  it.each([
    ["Single", "A\u0301", 1],
    ["Multiple", "A\u0301", 2],
    ["Alternate", "A\u0301", 1],
    ["ReverseSub", "A\u0301", 1],
    ["Ligature", "A\u0301\u0301", 1],
  ] as const)(
    "keeps the zero advance of a mark after %s substitution",
    async (kind, text, count) => {
      const input = substitutedMark(kind);
      const reference = positions(input, text);
      expect(reference).toEqual([[600, 0], ...Array.from({ length: count }, () => [0, -320])]);
      for (const data of await combined(input, text)) {
        expect(positions(data, text)).toEqual(reference);
      }
    },
  );

  it("keeps IgnoreLigatures when GSUB creates a ligature without GDEF", async () => {
    const input = filteredLigature(4, [102, 105]);
    for (const data of [input, ...(await combined(input, "fi"))]) {
      expect(positions(data, "fi")).toEqual([[600, 0]]);
    }
  });

  it("keeps a base combined with an accent subject to IgnoreBaseGlyphs", async () => {
    const input = filteredLigature(2, [65, 0x03_01]);
    for (const data of [input, ...(await combined(input, "A\u0301"))]) {
      expect(positions(data, "A\u0301")).toEqual([[600, 0]]);
    }
  });
});
