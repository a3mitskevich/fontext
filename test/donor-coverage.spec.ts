import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import type { CoverageReport, FontTransform, SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { advance } from "./merge-shaping";
import { extract, multiLookupFont, scriptsFont, variableFont } from "./setup";

const options: SubsetOption = {
  engine: "subset",
  fontName: "Labels",
  formats: ["ttf"],
  coverage: true,
};

const replaceAt =
  (script?: string): FontTransform =>
  (bytes, context) =>
    context?.script === script ? variableFont : bytes;
const translate = Ot.Glyph.Transform2X3.Translate;
const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));

function currencyFont() {
  const font = decode(scriptsFont);
  const { cmap } = font;
  const euro = cmap?.unicode.get(0x03_a9);
  const yen = cmap?.unicode.get(0x04_14);
  expect.assert(cmap && euro && yen);
  cmap.unicode.set(0x20_ac, euro);
  cmap.unicode.set(0xa5, yen);
  cmap.unicode.set(0x2_00_00, euro);
  return encode(font);
}

describe("subset coverage", () => {
  const input = currencyFont();

  it("reports each requested code point once across all scripts, ranges and ligature inputs", async () => {
    const result = await extract(variableFont, {
      ...options,
      characters: "AΩ1AЖЖ\n\u200d",
      unicodeRanges: ["U+0031", "U+0414-0416", "U+20000"],
      ligatures: ["fi", "fi"],
      donor: { input, characters: "A1ΩДЖ\u{20000}Ω" },
      ignoreControls: true,
      axes: { wght: 700, "*": "default" },
      split: "scripts" as const,
    });
    const expected: CoverageReport = {
      fromPrimary: [65, 102, 105],
      fromDonor: [0x03_a9, 49, 0x04_14, 0x2_00_00],
      missing: [0x04_16],
      excluded: [0x04_15],
    };
    expect(result.report.coverage).toEqual(expected);
    expect(result.warnings).toEqual([
      { code: "missing-characters", message: expect.stringContaining("U+0416") },
    ]);
    expect.assert(result.ttf);
    expect.assert(result.chunks);
    expect(advance(result.ttf, "A")).toBe(660);
    expect(result.chunks.map(({ script }) => script)).toEqual([
      "latin",
      "greek",
      "cyrillic",
      "han",
    ]);
    for (const chunk of result.chunks) {
      expect(chunk.report).not.toHaveProperty("coverage");
      expect(chunk.codePoints).toContain(49);
    }
  });

  it("keeps the original bytes with reporting enabled and lets labels omit an optional currency", async () => {
    const selection = { ...options, characters: "A€¥", donor: { input } };
    const full = await extract(variableFont, selection);
    const plain = await extract(variableFont, { ...selection, coverage: undefined });
    expect(plain.report).not.toHaveProperty("coverage");
    expect(full.ttf).toStrictEqual(plain.ttf);
    expect(full.report.coverage?.fromDonor).toEqual([0x20_ac, 0xa5]);
    const restricted = await extract(variableFont, {
      ...selection,
      donor: { input, characters: "€Ω" },
    });
    expect(restricted.report.coverage).toEqual({
      fromPrimary: [65],
      fromDonor: [0x20_ac],
      missing: [],
      excluded: [0xa5],
    });
    expect(restricted.warnings).toEqual([]);
    expect.assert(restricted.ttf);
    const font = await openFont(restricted.ttf);
    expect(font.codePoints).toEqual([65, 0x20_ac]);
  });

  it.each(["", "A", "A\n"])(
    "skips an unreadable donor when %j permits no gaps",
    async (characters) => {
      const selection = { ...options, characters: "AΩ\n", ignoreControls: true };
      const plain = await extract(variableFont, selection);
      expect(plain.report.coverage).toEqual({
        fromPrimary: [65],
        fromDonor: [],
        missing: [0x03_a9],
        excluded: [],
      });
      const result = await extract(variableFont, {
        ...selection,
        donor: { input: Buffer.alloc(0), characters },
      });
      expect(result.ttf).toStrictEqual(plain.ttf);
      expect(result.report.coverage).toEqual({
        fromPrimary: [65],
        fromDonor: [],
        missing: [],
        excluded: [0x03_a9],
      });
    },
  );

  it("counts unmapped controls unless ignored and includes gaps past the warning limit", async () => {
    const { report } = await extract(variableFont, {
      ...options,
      characters: "A\n\u200d",
      unicodeRanges: ["U+10000-1FFFF", "U+1FFFF"],
    });
    const missing = report.coverage?.missing;
    expect(missing?.length).toBe(65_538);
    expect(missing?.slice(0, 3)).toEqual([10, 0x20_0d, 0x1_00_00]);
    expect(missing?.at(-1)).toBe(0x1_ff_ff);
  });

  it("allows donor letters individually for a ligature", async () => {
    const selection = { ...options, ligatures: ["fi"], unicodeRanges: ["U+0066"] };
    const { ttf } = await extract(scriptsFont, { ...options, characters: "A" });
    expect.assert(ttf);
    const result = await extract(ttf, {
      ...selection,
      donor: { input: scriptsFont, characters: "f" },
    });
    expect(result.report.coverage).toEqual({
      fromPrimary: [],
      fromDonor: [102],
      missing: [],
      excluded: [105],
    });
    expect.assert(result.ttf);
    const font = await openFont(result.ttf);
    expect(font.codePoints).toEqual([102]);
    const complete = await extract(ttf, {
      ...selection,
      donor: { input: scriptsFont, characters: "if" },
    });
    expect.assert(complete.ttf);
    const both = await openFont(complete.ttf);
    expect(both.shape("fi")).toHaveLength(1);
  });

  it.each([undefined, "greek"])("rejects loss in the %s transform", async (script) => {
    await expect(
      extract(variableFont, {
        ...options,
        characters: "AΩД",
        donor: { input, characters: "Ω" },
        split: "scripts" as const,
        transform: replaceAt(script),
      }),
    ).rejects.toThrow("lost U+3A9");
  });

  it("checks primary-only coverage after a transform when requested", async () => {
    await expect(
      extract(scriptsFont, {
        ...options,
        characters: "Ω",
        transform: () => variableFont,
      }),
    ).rejects.toThrow("lost U+3A9");
  });

  it("detects an excluded mapping introduced by a transform without reporting enabled", async () => {
    await expect(
      extract(variableFont, {
        ...options,
        coverage: false,
        characters: "AΩ",
        donor: { input, characters: "" },
        transform: () => input,
      }),
    ).rejects.toThrow("added excluded U+3A9");
  });

  it("validates the options even if all characters are covered", async () => {
    const selection = { ...options, characters: "A" };
    await expect(
      extract(variableFont, {
        ...selection,
        donor: { input, characters: null },
      } as unknown as SubsetOption),
    ).rejects.toThrow("donor.characters must be a string");
    await expect(
      extract(variableFont, {
        ...selection,
        coverage: "true",
      } as unknown as SubsetOption),
    ).rejects.toThrow("coverage must be a boolean");
    await expect(
      extract(variableFont, {
        ...selection,
        engine: "convert",
      }),
    ).rejects.toThrow("coverage is only available in the subset engine");
  });
});

describe("donor dependencies", () => {
  it("keeps a composite outline without exposing its excluded component", async () => {
    const font = decode(scriptsFont);
    const base = font.cmap?.unicode.get(0x03_a9);
    const composite = font.cmap?.unicode.get(0x04_14);
    expect.assert(base);
    expect.assert(composite);
    composite.geometry = new Ot.Glyph.TtReference(base, translate(0, 0));
    const input = encode(font);
    const result = await extract(variableFont, {
      ...options,
      characters: "AΩД",
      donor: { input, characters: "Д" },
    });
    expect.assert(result.ttf);
    const output = await openFont(result.ttf);
    expect(output.codePoints).toEqual([65, 0x04_14]);
    const before = await openFont(input);
    const glyph = output.glyphForCodePoint(0x04_14);
    const original = before.glyphForCodePoint(0x04_14);
    expect.assert(glyph);
    expect.assert(original);
    expect(output.svgPath(glyph)).toEqual(before.svgPath(original));
  });

  it("keeps a variation sequence without importing a blocked nominal selector", async () => {
    const font = decode(scriptsFont);
    const { cmap } = font;
    const glyph = cmap?.unicode.get(0x04_14);
    const selector = cmap?.unicode.get(0x56);
    expect.assert(cmap);
    expect.assert(glyph);
    expect.assert(selector);
    cmap.unicode.set(0xe_01_00, selector);
    cmap.vs.set(0x03_a9, 0xe_01_00, glyph);
    const result = await extract(variableFont, {
      ...options,
      characters: "AΩ\u{E0100}",
      donor: { input: encode(font), characters: "Ω" },
      split: "scripts" as const,
    });
    expect(result.report.coverage?.excluded).toEqual([0xe_01_00]);
    for (const data of [result.ttf, result.chunks?.find(({ script }) => script === "greek")?.ttf]) {
      expect.assert(data);
      const output = await openFont(data);
      expect(output.glyphForCodePoint(0xe_01_00)).toBeUndefined();
      expect(output.variationGlyph(0x03_a9, 0xe_01_00)).toBeDefined();
    }
  });

  it("retains normalization steps unless the request explicitly excludes that mapping", async () => {
    const font = decode(scriptsFont);
    const { cmap } = font;
    const target = cmap?.unicode.get(0x03_a9);
    expect.assert(cmap);
    expect.assert(target);
    cmap.unicode.set(0xc1, target);
    const text = "A\u0301";
    const selection = {
      ...options,
      ligatures: [text],
      donor: { input: encode(font), characters: text },
    };
    const result = await extract(multiLookupFont, selection);
    expect(result.report.coverage).toEqual({
      fromPrimary: [],
      fromDonor: [65, 0x03_01],
      missing: [],
      excluded: [],
    });
    expect.assert(result.ttf);
    const composed = await openFont(result.ttf);
    expect(composed.shape(text)).toHaveLength(1);
    expect(composed.codePoints).toEqual([65, 0xc1, 0x03_01]);
    const restricted = await extract(multiLookupFont, { ...selection, characters: "Á" });
    expect(restricted.report.coverage?.excluded).toEqual([0xc1]);
    expect.assert(restricted.ttf);
    const blocked = await openFont(restricted.ttf);
    expect(blocked.codePoints).toEqual([65, 0x03_01]);
  });
});
