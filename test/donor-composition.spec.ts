import { FontIo, Ot } from "ot-builder";
import { describe, expect, it, test } from "vitest";
import type { FontTransform, SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { extract, multiLookupFont, scriptsFont, variableFont } from "./setup";

const options: SubsetOption = {
  engine: "subset",
  fontName: "Composition",
  formats: ["ttf"],
  split: "scripts",
  coverage: true,
};

const decode = (input: Buffer) =>
  FontIo.readFont(FontIo.readSfntOtf(input), Ot.ListGlyphStoreFactory);
const encode = (font: Ot.Font) => FontIo.writeSfntOtf(FontIo.writeFont(font));

/** The final composition bypasses an optional ccmp lookup for the previous step. */
function accentFont(base: "A" | "Å", fallback: boolean) {
  const font = decode(scriptsFont);
  const { cmap, gsub } = font;
  const a = cmap?.unicode.get(65);
  const ring = cmap?.unicode.get(0x56);
  const intermediate = cmap?.unicode.get(0x61);
  const mark = cmap?.unicode.get(0x03_01);
  const composed = cmap?.unicode.get(0x03_a9);
  const lookup = gsub?.lookups[0];
  expect.assert(a && ring && intermediate && mark && composed && cmap && gsub);
  expect.assert(lookup?.type === Ot.Gsub.LookupType.Ligature);
  cmap.unicode.clear();
  cmap.unicode.set(65, a);
  cmap.unicode.set(0x03_01, mark);
  if (base === "Å") {
    cmap.unicode.set(0x03_0a, ring);
    cmap.unicode.set(0xc5, intermediate);
    cmap.unicode.set(0x01_fa, composed);
  } else {
    cmap.unicode.set(0xc1, composed);
  }
  if (fallback) {
    gsub.features[0].tag = "ccmp";
    lookup.mapping = [{ from: [base === "Å" ? intermediate : a, mark], to: composed }];
  }
  return encode(font);
}

function incompleteAccent(...removed: number[]) {
  const font = decode(accentFont("Å", false));
  for (const cp of removed) {
    font.cmap?.unicode.delete(cp);
  }
  return encode(font);
}

const dropSubstitutions =
  (script?: string): FontTransform =>
  (bytes, context) => {
    if (context?.script !== script) {
      return bytes;
    }
    const font = decode(Buffer.from(bytes));
    font.gsub = null;
    return encode(font);
  };

test("checks primary ligatures without a merge when coverage or an empty filter is set", async () => {
  const donor = { input: Buffer.alloc(0) };
  const selection = {
    ...options,
    ligatures: ["fi"],
    transform: dropSubstitutions(),
    coverage: false,
    donor,
  };
  await expect(extract(scriptsFont, selection)).resolves.toHaveProperty("ttf");
  await expect(extract(scriptsFont, { ...selection, coverage: true })).rejects.toThrow(
    'lost the requested ligature "fi"',
  );
  await expect(
    extract(scriptsFont, { ...selection, donor: { ...donor, characters: "" } }),
  ).rejects.toThrow('lost the requested ligature "fi"');
});

describe("composition with an excluded or missing final mapping", () => {
  const text = "A\u030a\u0301";

  it.each([
    [false, 2],
    [true, 1],
  ] as const)("preserves the intermediate Å with ccmp = %s", async (fallback, length) => {
    const result = await extract(multiLookupFont, {
      ...options,
      characters: "Ǻ",
      ligatures: [text],
      donor: { input: accentFont("Å", fallback), characters: text },
    });
    expect(result.report.coverage).toEqual({
      fromPrimary: [],
      fromDonor: [65, 0x03_0a, 0x03_01],
      excluded: [0x01_fa],
      missing: [],
    });
    for (const data of [result.ttf, result.chunks?.[0].ttf]) {
      expect.assert(data);
      const output = await openFont(data);
      expect(output.codePoints).toEqual([65, 0xc5, 0x03_01, 0x03_0a]);
      expect(output.shape(text)).toHaveLength(length);
    }
  });

  async function checkPartial(bytes: Uint8Array | undefined, points: number[]) {
    expect.assert(bytes);
    const output = await openFont(bytes);
    expect(output.codePoints).toEqual(points);
    expect(output.shape(text).map(({ id }) => id)).toEqual([
      output.glyphForCodePoint(0xc5),
      output.glyphForCodePoint(0x03_01),
    ]);
  }

  const partial = {
    fromPrimary: [],
    fromDonor: [65, 0x03_01],
    excluded: [0x01_fa, 0x03_0a],
    missing: [],
  };

  it.each([
    [true, partial],
    [false, undefined],
  ] as const)(
    "keeps Å when the ring and Ǻ are excluded with coverage = %s",
    async (coverage, expected) => {
      const result = await extract(multiLookupFont, {
        ...options,
        coverage,
        characters: "Ǻ",
        ligatures: [text],
        donor: { input: accentFont("Å", false), characters: "A\u0301" },
      });
      expect(result.report.coverage).toEqual(expected);
      for (const data of [result.ttf, result.chunks?.[0].ttf]) {
        await checkPartial(data, [65, 0xc5, 0x03_01]);
      }
    },
  );

  it("keeps Å with an explicit filter even when it excludes no requested code points", async () => {
    const result = await extract(multiLookupFont, {
      ...options,
      characters: "Ǻb",
      ligatures: [text],
      donor: { input: incompleteAccent(0x03_0a, 0x01_fa), characters: `${text}Ǻb` },
    });
    expect(result.report.coverage).toEqual({
      fromPrimary: [98],
      fromDonor: [65, 0x03_01],
      missing: [0x01_fa, 0x03_0a],
      excluded: [],
    });
    for (const data of [result.ttf, result.chunks?.[0].ttf]) {
      await checkPartial(data, [65, 98, 0xc5, 0x03_01]);
    }
  });

  const missingRing = { ...partial, excluded: [0x01_fa], missing: [0x03_0a] };

  it.each([
    [true, missingRing],
    [false, undefined],
  ] as const)(
    "keeps Å for a missing ring whether or not the donor maps excluded Ǻ with coverage = %s",
    async (coverage, expected) => {
      for (const input of [incompleteAccent(0x03_0a), incompleteAccent(0x03_0a, 0x01_fa)]) {
        const result = await extract(multiLookupFont, {
          ...options,
          coverage,
          characters: "Ǻ",
          ligatures: [text],
          donor: { input, characters: text },
        });
        expect(result.report.coverage).toEqual(expected);
        for (const data of [result.ttf, result.chunks?.[0].ttf]) {
          await checkPartial(data, [65, 0xc5, 0x03_01]);
        }
      }
    },
  );

  it.each([
    ["b", partial],
    ["b\u030a", missingRing],
  ] as const)(
    "keeps a partial primary composition when merging an unrelated letter from %j",
    async (characters, gaps) => {
      const result = await extract(incompleteAccent(0x03_0a, 0x01_fa), {
        ...options,
        characters: "Ǻb",
        ligatures: [text],
        donor: { input: multiLookupFont, characters },
      });
      expect(result.report.coverage).toEqual({
        ...gaps,
        fromPrimary: [65, 0x03_01],
        fromDonor: [98],
      });
      for (const data of [result.ttf, result.chunks?.[0].ttf]) {
        await checkPartial(data, [65, 98, 0xc5, 0x03_01]);
      }
    },
  );

  it.each([undefined, "latin"])("detects loss of a fallback ligature in %s", async (script) => {
    const selection = {
      ...options,
      characters: "Á",
      ligatures: ["A\u0301"],
      donor: { input: accentFont("A", true), characters: "A\u0301" },
    };
    const result = await extract(multiLookupFont, selection);
    for (const data of [result.ttf, result.chunks?.[0].ttf]) {
      expect.assert(data);
      const font = await openFont(data);
      expect(font.codePoints).toEqual([65, 0x03_01]);
      expect(font.shape("A\u0301")).toHaveLength(1);
    }
    await expect(
      extract(multiLookupFont, {
        ...selection,
        transform: dropSubstitutions(script),
      }),
    ).rejects.toThrow("lost the requested ligature");
  });
});

describe("ignored controls", () => {
  it.each(["", "\n\u200d"])(
    "allows a transform to map ignored controls with %j",
    async (characters) => {
      const font = decode(scriptsFont);
      const a = font.cmap?.unicode.get(65);
      expect.assert(a);
      font.cmap?.unicode.set(10, a);
      font.cmap?.unicode.set(0x20_0d, a);
      const result = await extract(variableFont, {
        ...options,
        characters: "A\n\u200d",
        ignoreControls: true,
        donor: { input: Buffer.alloc(0), characters },
        transform: () => encode(font),
      });
      expect(result.report.coverage).toEqual({
        fromPrimary: [65],
        fromDonor: [],
        excluded: [],
        missing: [],
      });
    },
  );
});
