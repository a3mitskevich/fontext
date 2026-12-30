import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import type { FontTransform, SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { extract, multiLookupFont, scriptsFont } from "./setup";

const HEART = 0x27_64;
const VS16 = 0xfe_0f;
const ZWJ = 0x20_0d;
const FIRE = 0x1_f5_25;
const text = String.fromCodePoint(HEART, VS16);
const joined = `${text}\u200d🔥`;
const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));

/** Reuse fi so the base and the ligature have identical advances. */
function heartFont(mode: "liga" | "format 14") {
  const font = decode(scriptsFont);
  const { cmap } = font;
  const base = cmap?.unicode.get(102);
  const selector = cmap?.unicode.get(105);
  expect.assert(cmap && base && selector);
  // Without a space glyph HarfBuzz drops an unused selector from the output entirely.
  cmap.unicode.delete(32);
  cmap.unicode.delete(102);
  cmap.unicode.delete(105);
  cmap.unicode.set(HEART, base);
  if (mode === "liga") {
    cmap.unicode.set(VS16, selector);
  } else {
    cmap.vs.set(HEART, VS16, selector);
  }
  return encode(font);
}

const dropGsub =
  (part = "whole"): FontTransform =>
  (bytes, context) => {
    if ((context?.script ?? "whole") !== part) {
      return bytes;
    }
    const raw = FontIo.readSfntOtf(Buffer.from(bytes));
    raw.tables.delete("GSUB");
    return FontIo.writeSfntOtf(raw);
  };

const heart = heartFont("liga");

/** The rule consumes the selector and skips the joiner. */
function joinedFont(mapJoiner = false) {
  const font = decode(heart);
  const fire = font.cmap?.unicode.get(65);
  const joiner = font.cmap?.unicode.get(86);
  const lookup = font.gsub?.lookups[0];
  expect.assert(font.cmap && fire && lookup?.type === Ot.Gsub.LookupType.Ligature);
  expect.assert(joiner);
  font.cmap.unicode.delete(65);
  font.cmap.unicode.set(FIRE, fire);
  if (mapJoiner) {
    font.cmap.unicode.set(ZWJ, joiner);
  }
  const { from, to } = lookup.mapping[0];
  lookup.mapping = [{ from: [...from, fire], to }];
  return encode(font);
}

const options: SubsetOption = {
  engine: "subset",
  fontName: "Selectors",
  formats: ["ttf"],
  ligatures: [text],
  layoutFeatures: ["liga"],
};
const merged: SubsetOption = {
  ...options,
  characters: "bΩ",
  donor: { input: heart, characters: `Ω${text}` },
  split: "scripts",
  coverage: true,
};

describe("requested selector ligatures after a transform", () => {
  it.each(["whole", "latin", "greek"])(
    "rejects a fallback to the base when only the %s transform removes GSUB",
    async (script) => {
      await expect(
        extract(multiLookupFont, { ...merged, transform: dropGsub(script) }),
      ).rejects.toThrow(`lost the requested ligature "${text}"`);
    },
  );

  it("checks a primary ligature without a donor or coverage report", async () => {
    await expect(extract(heart, { ...options, transform: dropGsub() })).rejects.toThrow(
      "lost the requested ligature",
    );
  });

  it("detects an inactive substitution even when the transform keeps GSUB", async () => {
    await expect(
      extract(multiLookupFont, {
        ...options,
        characters: "b",
        donor: { input: heart },
        transform(bytes) {
          const font = decode(Buffer.from(bytes));
          expect.assert(font.gsub);
          font.gsub.features[0].tag = "dlig";
          return encode(font);
        },
      }),
    ).rejects.toThrow("lost the requested ligature");
  });

  it("accepts a nominal selector that the source already ignored", async () => {
    const font = decode(heart);
    font.gsub = null;
    const { ttf } = await extract(encode(font), {
      ...options,
      coverage: true,
      transform: dropGsub(),
    });
    expect.assert(ttf);
    const output = await openFont(ttf);
    expect(output.glyphForCodePoint(VS16)).toBeDefined();
    expect(output.shape(text)).toEqual([{ id: output.glyphForCodePoint(HEART), text }]);
  });

  it("keeps checking a nominal selector mapped by the primary with ignoreControls", async () => {
    await expect(
      extract(heart, { ...options, coverage: true, ignoreControls: true, transform: dropGsub() }),
    ).rejects.toThrow("lost the requested ligature");
  });

  it("skips an ignored donor selector even when explicitly allowed", async () => {
    const result = await extract(multiLookupFont, {
      ...merged,
      ignoreControls: true,
      transform: dropGsub(),
    });
    expect(result.report.coverage).toEqual({
      fromPrimary: [98],
      fromDonor: [0x03_a9, HEART],
      missing: [],
      excluded: [],
    });
    expect.assert(result.chunks);
    expect(result.chunks.map(({ script }) => script)).toEqual(["latin", "greek"]);
    for (const { ttf } of [result, ...result.chunks]) {
      expect.assert(ttf);
      const font = await openFont(ttf);
      expect(font.glyphForCodePoint(VS16)).toBeUndefined();
      expect(font.shape(text)).toEqual([{ id: font.glyphForCodePoint(HEART), text }]);
    }
  });

  it("accepts a format 14 variant without a nominal selector or GSUB", async () => {
    const result = await extract(multiLookupFont, {
      ...merged,
      donor: { input: heartFont("format 14") },
      ignoreControls: true,
      transform: dropGsub(),
    });
    expect.assert(result.chunks);
    for (const { ttf } of [result, ...result.chunks]) {
      expect.assert(ttf);
      const font = await openFont(ttf);
      expect(font.glyphForCodePoint(VS16)).toBeUndefined();
      const variant = font.variationGlyph(HEART, VS16);
      expect(variant).not.toBe(font.glyphForCodePoint(HEART));
      expect(font.shape(text)).toEqual([{ id: variant, text }]);
    }
  });

  it("allows the transform to renumber the ligature and change its metrics", async () => {
    const control = await extract(multiLookupFont, merged);
    expect.assert(control.ttf);
    const before = await openFont(control.ttf);
    const [original] = before.shape(text);
    expect(original.id).not.toBe(before.glyphForCodePoint(HEART));
    expect(before.advanceWidth(original.id)).toBe(600);
    const { ttf } = await extract(multiLookupFont, {
      ...merged,
      transform(bytes) {
        const font = decode(Buffer.from(bytes));
        const lookup = font.gsub?.lookups[0];
        expect.assert(lookup?.type === Ot.Gsub.LookupType.Ligature);
        const { from, to } = lookup.mapping[0];
        const glyphs = [...font.glyphs.decideOrder()];
        const base = glyphs.indexOf(from[0]);
        const target = glyphs.indexOf(to);
        [glyphs[base], glyphs[target]] = [to, from[0]];
        font.glyphs = Ot.ListGlyphStoreFactory.createStoreFromList(glyphs);
        to.horizontal = { start: 0, end: 910 };
        return encode(font);
      },
    });
    expect.assert(ttf);
    const font = await openFont(ttf);
    const [glyph] = font.shape(text);
    expect(glyph.id).toBe(before.glyphForCodePoint(HEART));
    expect(glyph.id).not.toBe(font.glyphForCodePoint(HEART));
    expect(font.svgPath(glyph.id)).toBe(before.svgPath(original.id));
    expect(font.advanceWidth(glyph.id)).toBe(910);
  });
});

describe("selector consumption and visible ligatures", () => {
  const selection = {
    ...merged,
    donor: { input: joinedFont() },
    ligatures: [joined],
  };

  it.each(["whole", "latin", "greek"])(
    "rejects a lost ligature across an unencoded joiner in %s",
    async (part) => {
      await expect(
        extract(multiLookupFont, { ...selection, transform: dropGsub(part) }),
      ).rejects.toThrow(`lost the requested ligature "${joined}"`);
    },
  );

  it.each([
    ["bΩ", 1],
    ["bΩ ", 2],
  ] as const)(
    "keeps the substitution across a joiner with %j and rejects dropping GSUB",
    async (characters, length) => {
      const request = { ...selection, characters };
      const result = await extract(multiLookupFont, { ...request, transform: (bytes) => bytes });
      expect.assert(result.chunks);
      for (const { ttf } of [result, ...result.chunks]) {
        expect.assert(ttf);
        const font = await openFont(ttf);
        expect(font.glyphForCodePoint(ZWJ)).toBeUndefined();
        const glyphs = font.shape(joined);
        expect(glyphs).toHaveLength(length);
        const [glyph] = glyphs;
        expect(glyph.id).toBeGreaterThan(0);
        expect(glyph.id).not.toBe(font.glyphForCodePoint(HEART));
        expect(glyph.id).not.toBe(font.glyphForCodePoint(FIRE));
      }
      await expect(
        extract(multiLookupFont, {
          ...request,
          dropTables: ["GSUB"],
          transform() {
            throw new Error("GSUB loss must be diagnosed before the transform");
          },
        }),
      ).rejects.toThrow("Cannot drop GSUB");
    },
  );

  it("rejects consuming the joiner instead of the selector even when glyph counts match", async () => {
    await expect(
      extract(multiLookupFont, {
        ...selection,
        donor: { input: joinedFont(true) },
        async transform(bytes) {
          const font = decode(Buffer.from(bytes));
          const lookup = font.gsub?.lookups[0];
          const joiner = font.cmap?.unicode.get(ZWJ);
          expect.assert(joiner);
          expect.assert(lookup?.type === Ot.Gsub.LookupType.Ligature);
          const { from, to } = lookup.mapping[0];
          lookup.mapping = [{ from: [from[0], joiner, from[2]], to }];
          const output = encode(font);
          const transformed = await openFont(output);
          expect(transformed.shape(joined)).toHaveLength(1);
          return output;
        },
      }),
    ).rejects.toThrow("lost the requested ligature");
  });

  it.each([{ dropTables: [] }, { dropTables: ["GSUB"] }])(
    "accepts a space placeholder for an already unused selector with %j",
    async ({ dropTables }) => {
      const donor = decode(heart);
      donor.gsub = null;
      const result = await extract(multiLookupFont, {
        ...merged,
        donor: { input: encode(donor) },
        characters: " ",
        dropTables,
      });
      expect.assert(result.chunks);
      for (const { ttf } of [result, ...result.chunks]) {
        expect.assert(ttf);
        const font = await openFont(ttf);
        expect(font.shape(text).map(({ id }) => id)).toEqual([
          font.glyphForCodePoint(HEART),
          font.glyphForCodePoint(32),
        ]);
      }
    },
  );
});
