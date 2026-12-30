import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as hb from "harfbuzzjs";
import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import { decompress } from "wawoff2";
import type { SubsetOption } from "../src";
import { requiredSfntTable, withTable } from "../src/font/sfnt";
import { withRtlPairs } from "./merge-fixtures";
import { extract, scriptsFont } from "./setup";
import { readKernPairs } from "./ttf-utils";

const directory = join(import.meta.dirname, "../assets/corpus");
const read = (file: string) => readFileSync(join(directory, file));
const plex = read("IBMPlexSans-Regular.ttf");
const rubik = read("Rubik-Kerning.ttf");
const mono = read("JetBrainsMono-Regular.ttf");

function open(bytes: Uint8Array) {
  return new hb.Font(new hb.Face(new hb.Blob(bytes)));
}

// GIDs are local to each font. These subsets preserve units per em, the two merge inputs use
// 1000 and the variable instance is at a design-space corner with integral points.
function shape(font: hb.Font, text: string, disable?: string) {
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer, disable ? [new hb.Feature(disable, 0)] : []);
  const glyphs = buffer.getGlyphInfosAndPositions();
  expect(glyphs.length).toBeGreaterThan(0);
  return glyphs.map(({ codepoint, cluster, xAdvance, yAdvance, xOffset, yOffset }) => {
    expect(codepoint, `.notdef at cluster ${cluster} of ${text}`).not.toBe(0);
    return {
      upem: font.face.upem,
      cluster,
      xAdvance,
      yAdvance,
      xOffset,
      yOffset,
      path: font.glyphToPath(codepoint),
    };
  });
}

function width(face: hb.Font, text: string, disable?: string) {
  return shape(face, text, disable).reduce((sum, g) => sum + (g.xAdvance ?? 0), 0);
}

async function subset(bytes: Buffer, characters: string, options: Partial<SubsetOption> = {}) {
  const { ttf } = await extract(bytes, {
    fontName: "Sample",
    engine: "subset",
    formats: ["ttf"],
    characters,
    ...options,
  });
  expect.assert(ttf);
  return open(ttf);
}

describe("open font corpus", () => {
  it("matches the pinned fonts and license notices", () => {
    const files = readdirSync(directory).filter((file) => /\.(?:otf|ttf|txt)$/u.test(file));
    const sums = files.map(
      (file) => `${createHash("sha256").update(read(file)).digest("hex")}  ${file}`,
    );
    expect(sums.toSorted()).toEqual(read("SHA256SUMS").toString().trim().split("\n").toSorted());
  });

  it("pins the primary and donor pairs used by the browser kerning checks", () => {
    const primary = open(rubik);
    const donor = open(plex);
    expect([primary.face.upem, donor.face.upem]).toEqual([1000, 1000]);
    // This HarfBuzz build ignores legacy kern. Read its visual-order pairs directly.
    const codes = [...primary.face.collectUnicodes()];
    expect(String.fromCodePoint(...codes)).toBe("AVWבל");
    const glyphs = new Map(codes.map((cp) => [primary.nominalGlyph(cp), String.fromCodePoint(cp)]));
    expect(
      readKernPairs(rubik).map(([l, r, value]) => [glyphs.get(l), glyphs.get(r), value]),
    ).toEqual([
      ["A", "V", -47],
      ["A", "W", -34],
      ["V", "A", -47],
      ["W", "A", -34],
      ["ל", "ב", -34],
    ]);
    // Rubik has a Hebrew pair in DFLT but no dedicated hebr script.
    const font = FontIo.readFont(FontIo.readSfntOtf(rubik), Ot.ListGlyphStoreFactory);
    const lamed = font.cmap?.unicode.get(0x05_dc);
    const bet = font.cmap?.unicode.get(0x05_d1);
    expect.assert(font.gpos);
    const rtl = font.gpos.lookups[1];
    expect.assert(lamed);
    expect.assert(bet);
    expect.assert(rtl.type === Ot.Gpos.LookupType.Pair);
    expect([...font.gpos.scripts.keys()]).toEqual(["DFLT"]);
    expect(rtl.adjustments.get(lamed, bet)?.[0]).toMatchObject({ dWidth: -34, dX: -34 });

    expect(readKernPairs(plex)).toEqual([]);
    for (const [face, text, plain, adjustment] of [
      [primary, "AV", 1327, -47],
      [primary, "AW", 1472, -34],
      [donor, "To", 1132, -65],
      [donor, "oT", 1132, -70],
      [donor, "T\u0301o", 1132, -65],
      [donor, "ГА", 1140, -83],
    ] as const) {
      expect(width(face, text, "kern")).toBe(plain);
      expect(width(face, text)).toBe(plain + adjustment);
    }
  });

  it("does not activate Hebrew kern pairs when a merge drops the primary kerx table", async () => {
    // AAT kerx version 2, one horizontal format 0 subtable with AV at -47.
    const kerx = Buffer.alloc(42);
    [0x2_00_00, 1, 34, 0, 0, 1, 6, 0, 0].forEach((word, i) => kerx.writeUInt32BE(word, 4 * i));
    kerx.writeUInt16BE(1, 36);
    kerx.writeUInt16BE(2, 38);
    kerx.writeInt16BE(-47, 40);
    const { ttf, warnings } = await extract(withTable(rubik, "kerx", kerx), {
      fontName: "Sample",
      engine: "subset",
      formats: ["ttf"],
      characters: "בלAVTo",
      donor: { input: plex },
    });
    expect.assert(ttf);
    expect(readKernPairs(ttf)).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("rejects a primary kern pair whose invalid glyph ID becomes valid in the donor", async () => {
    const kern = Buffer.from(requiredSfntTable(rubik, "kern"));
    // Rubik has six glyphs. After merging, glyph 7 is the donor's alef.
    kern.writeUInt16BE(7, 42);
    const { ttf, warnings } = await extract(withTable(rubik, "kern", kern), {
      fontName: "Sample",
      engine: "subset",
      formats: ["ttf"],
      characters: "AVבא",
      donor: { input: withRtlPairs(scriptsFont) },
    });
    expect.assert(ttf);
    expect(readKernPairs(ttf)).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("preserves Source Sans 3 cubic outlines and ff through WOFF2 and back", async () => {
    const input = read("SourceSans3-Regular.otf");
    const text = "office";
    const source = open(input);
    const expected = shape(source, text);
    expect(expected.length).toBeLessThan(shape(source, text, "liga").length);
    expect(expected.some(({ path }) => path.includes("C"))).toBe(true);
    const { woff2 } = await extract(input, {
      fontName: "Sample",
      engine: "subset",
      characters: text,
      formats: ["woff2"],
      desubroutinize: true,
    });
    expect.assert(woff2);
    const decoded = await decompress(woff2);
    expect(shape(open(decoded), text)).toEqual(expected);
    const { ttf } = await extract(woff2, {
      fontName: "Sample",
      engine: "convert",
      formats: ["ttf"],
    });
    expect.assert(ttf);
    expect(shape(open(ttf), text)).toEqual(expected);
  });

  it("keeps IBM Plex Sans kerning, currencies and explicitly requested Cyrillic composition", async () => {
    const text = "AV И\u0306ога Ёж ₽ €";
    const source = open(plex);
    expect(shape(source, "AV")).not.toEqual(shape(source, "AV", "kern"));
    expect(shape(source, "И\u0306")).toEqual(shape(source, "Й"));
    const output = await subset(plex, text, { ligatures: ["И\u0306"] });
    expect(shape(output, text)).toEqual(shape(source, text));
  });

  it("keeps Scheherazade New right-to-left ligatures and vowel mark offsets", async () => {
    const input = read("ScheherazadeNew-Regular.ttf");
    const text = "السَّلَامُ";
    const source = open(input);
    const expected = shape(source, text);
    expect(expected.at(-1)?.cluster).toBe(0);
    expect(expected[0].cluster).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(shape(source, text, "liga").length);
    expect(expected.map((g) => g.yOffset)).not.toEqual(
      shape(source, text, "mark").map((g) => g.yOffset),
    );
    expect(shape(await subset(input, text), text)).toEqual(expected);
  });

  it("pins both Noto Sans Devanagari axes with conjuncts and below-base positioning", async () => {
    const input = read("NotoSansDevanagari[wdth,wght].ttf");
    const text = "कृषि क्षेत्र";
    const axes = { wght: 900, wdth: 62.5 };
    const source = open(input);
    source.setVariations(Object.entries(axes).map(([tag, value]) => new hb.Variation(tag, value)));
    const expected = shape(source, text);
    expect(expected).not.toEqual(shape(open(input), text));
    expect(expected.length).toBeLessThan(shape(source, text, "akhn").length);
    expect(expected.map((g) => g.xOffset)).not.toEqual(
      shape(source, text, "blwm").map((g) => g.xOffset),
    );
    const output = await subset(input, text, { axes });
    expect(output.face.getAxisInfos()).toEqual({});
    expect(shape(output, text)).toEqual(expected);
  });

  it("detects lost contextual forms even when JetBrains Mono advances and clusters match", async () => {
    const text = "x != y => z";
    const source = open(mono);
    const expected = shape(source, text);
    expect(shape(await subset(mono, text), text)).toEqual(expected);
    // Negative control. Dropping GSUB leaves one cell per character but changes the ink.
    const plain = shape(await subset(mono, text, { dropTables: ["GSUB"] }), text);
    expect(plain).toEqual(shape(source, text, "calt"));
    expect(plain.map(({ cluster, xAdvance }) => [cluster, xAdvance])).toEqual(
      expected.map(({ cluster, xAdvance }) => [cluster, xAdvance]),
    );
    expect(plain.map((g) => g.path)).not.toEqual(expected.map((g) => g.path));
  });

  it("fills the missing rupee from IBM Plex Sans while keeping the JetBrains Mono euro", async () => {
    const primary = open(mono);
    const donor = open(plex);
    expect(primary.nominalGlyph(0x20_b9)).toBeUndefined();
    const euro = shape(primary, "€");
    expect(euro).not.toEqual(shape(donor, "€"));
    const output = await subset(mono, "€₹", { donor: { input: plex } });
    expect(shape(output, "€₹")).toEqual([euro[0], shape(donor, "€₹")[1]]);
  });
});
