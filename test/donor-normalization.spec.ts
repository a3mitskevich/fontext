import { FontIo, Ot } from "ot-builder";
import { describe, expect, it } from "vitest";
import type { SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { extract, multiLookupFont, scriptsFont } from "./setup";

const options: SubsetOption = { engine: "subset", formats: ["ttf"], fontName: "Normalization" };
const acute = 0x03_01;
const composed = 0x00_c1;

/** The source can shape the ligature without mapping all of its literal characters. */
function accentFont(mode: "missing mark" | "composed only" | "decomposed only") {
  const font = FontIo.readFont(FontIo.readSfntOtf(scriptsFont), Ot.ListGlyphStoreFactory);
  const { cmap, gsub } = font;
  const a = cmap?.unicode.get(65);
  const mark = cmap?.unicode.get(acute);
  const target = cmap?.unicode.get(0x03_a9);
  const liga = gsub?.lookups[0];
  expect.assert(cmap && a && mark && target && gsub && liga?.type === Ot.Gsub.LookupType.Ligature);
  target.horizontal = { start: 0, end: 910 };
  cmap.unicode.clear();
  if (mode !== "composed only") {
    cmap.unicode.set(65, a);
  }
  if (mode === "decomposed only") {
    cmap.unicode.set(acute, mark);
    gsub.features[0].tag = "ccmp";
    liga.mapping = [{ from: [a, mark], to: target }];
  } else {
    cmap.unicode.set(composed, target);
  }
  return FontIo.writeSfntOtf(FontIo.writeFont(font));
}

describe("ligatures formed through Unicode normalization", () => {
  it.each([
    ["missing mark", "A\u0301", [65, composed]],
    ["composed only", "A\u0301", [composed]],
    ["decomposed only", "Á", [65, acute]],
  ] as const)("keeps a %s mapping in either input", async (mode, text, points) => {
    const accent = accentFont(mode);
    const selection = { ...options, ligatures: [text] };
    const reference = await extract(accent, selection);
    expect.assert(reference.ttf);
    const original = await openFont(reference.ttf);
    expect(original.codePoints).toEqual(points);
    const [{ id }] = original.shape(text);
    expect(original.advanceWidth(id)).toBe(910);
    for (const [first, input] of [
      [accent, multiLookupFont],
      [multiLookupFont, accent],
    ]) {
      const result = await extract(first, {
        ...selection,
        characters: "b",
        donor: { input },
        split: "scripts",
      } satisfies SubsetOption);
      for (const data of [result.ttf, result.chunks?.[0].ttf]) {
        expect.assert(data);
        const output = await openFont(data);
        expect(output.codePoints).toEqual([...points, 98].toSorted((a, b) => a - b));
        const glyphs = output.shape(text);
        expect(glyphs).toHaveLength(1);
        expect(output.advanceWidth(glyphs[0].id)).toBe(910);
        expect(output.svgPath(glyphs[0].id)).toBe(original.svgPath(id));
      }
    }
  });

  it("does not require a donor substitution across the primary's A and a donor mark", async () => {
    const { ttf } = await extract(scriptsFont, { ...options, characters: "A" });
    expect.assert(ttf);
    const selection = { ...options, ligatures: ["Á"] };
    const result = await extract(ttf, {
      ...selection,
      donor: { input: accentFont("decomposed only") },
    });
    expect(result).toStrictEqual(await extract(ttf, selection));
  });

  it("detects removal of a composed glyph when all nominal inputs survive", async () => {
    const { ttf } = await extract(scriptsFont, { ...options, characters: "A" });
    expect.assert(ttf);
    const selection = { ...options, characters: "b", donor: { input: multiLookupFont } };
    const plain = await extract(ttf, { ...selection, characters: "Ab" });
    expect.assert(plain.ttf);
    const replacement = plain.ttf;
    await expect(
      extract(accentFont("missing mark"), {
        ...selection,
        ligatures: ["A\u0301"],
        transform: () => replacement,
      }),
    ).rejects.toThrow("lost the requested ligature");
  });
});
