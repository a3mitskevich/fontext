import { describe, expect, it, vi } from "vitest";
import type { FontTransform, SubsetOption } from "../src";
import { openFont } from "../src/font/font";
import { readHhea, withRecordPastEnd } from "./ttf-utils";
import {
  extract,
  importFontext,
  multiLookupFont,
  scriptsFont,
  variableFont,
  woff2OriginalFont,
} from "./setup";

const options: SubsetOption = {
  fontName: "Labels",
  engine: "subset",
  formats: ["ttf"],
  characters: "AΩД",
  donor: { input: scriptsFont },
};

const replaceAt =
  (script: string | undefined, replacement: Buffer): FontTransform =>
  (bytes, context) =>
    context?.script === script ? replacement : bytes;

describe("subset donor", () => {
  it("warns once about an unreadable primary kern record and still fills the gaps", async () => {
    const primary = withRecordPastEnd(scriptsFont, "kern");
    const selection = {
      ...options,
      characters: "AVb",
      donor: { input: multiLookupFont },
      split: "scripts",
    } satisfies SubsetOption;
    const kept = await extract(primary, selection);
    const font = await openFont(kept.ttf as Buffer);
    expect(font.codePoints).toEqual([0x41, 0x56, 0x62]);
    expect(kept.warnings).toEqual([
      { code: "legacy-kern", message: expect.stringContaining("Malformed font") },
    ]);
    expect(kept.chunks?.flatMap((chunk) => chunk.warnings)).toEqual([]);
    const dropped = await extract(primary, { ...selection, dropTables: ["kern"] });
    expect(dropped.warnings).toEqual([]);
  });

  it("reuses a primary subset with an empty cmap and keeps its metrics", async () => {
    const empty = await extract(scriptsFont, { ...options, characters: "Z", donor: undefined });
    const primary = empty.ttf as Buffer;
    const result = await extract(primary, {
      ...options,
      characters: "b",
      donor: { input: multiLookupFont },
    });
    const font = await openFont(result.ttf as Buffer);
    expect(font.codePoints).toEqual([0x62]);
    expect(readHhea(result.ttf as Buffer)).toEqual(readHhea(primary));
    expect(result.warnings).toEqual([]);
  });

  it("does not read an unused donor and returns identical output, including script chunks", async () => {
    const selection = {
      ...options,
      characters: "AV\n\u200d",
      ignoreControls: true,
      split: "scripts",
      donor: undefined,
    } as const;
    const plain = await extract(variableFont, selection);
    const covered = await extract(variableFont, {
      ...selection,
      donor: { input: Buffer.alloc(0) },
    });
    expect(covered).toStrictEqual(plain);
  });

  it("reports characters missing from both fonts only once, including when neither can help", async () => {
    const missing = await extract(variableFont, { ...options, characters: "AЖЖ" });
    const partial = await extract(variableFont, {
      ...options,
      characters: "AΩЖЖ",
      split: "scripts",
    } satisfies SubsetOption);
    expect(missing.warnings).toEqual([
      { code: "missing-characters", message: expect.stringContaining("U+0416") },
    ]);
    expect(partial.warnings).toEqual(missing.warnings);
    expect(partial.chunks?.map(({ script }) => script)).toEqual(["latin", "greek"]);
    expect(partial.chunks?.flatMap(({ warnings }) => warnings)).toEqual([]);
  });

  it("keeps the input gap and warning when a transform adds the missing mapping", async () => {
    const result = await extract(multiLookupFont, {
      ...options,
      characters: "aΩ",
      donor: undefined,
      coverage: true,
      transform: () => scriptsFont,
    });
    expect(result.meta.map(({ name }) => name)).toContain("Ω");
    expect(result.report.coverage?.missing).toEqual([0x03_a9]);
    expect(result.warnings).toEqual([
      { code: "missing-characters", message: expect.stringContaining("U+03A9") },
    ]);
  });

  it("reports a lost primary mapping before an earlier donor character", async () => {
    await expect(
      extract(variableFont, {
        ...options,
        characters: "ΩAV",
        transform: () => multiLookupFont,
      }),
    ).rejects.toThrow("lost U+41");
  });

  it("uses the donor for ranges and ligature inputs and checks the requested layout features", async () => {
    const selection = {
      ...options,
      characters: undefined,
      unicodeRanges: ["U+03A9"],
      ligatures: ["fi"],
    };
    const primary = await extract(scriptsFont, { ...options, donor: undefined, characters: "A" });
    const { ttf } = await extract(primary.ttf as Buffer, selection);
    const output = await openFont(ttf as Buffer);
    expect(output.codePoints).toEqual([0x66, 0x69, 0x03_a9]);
    expect(output.shape("fi")).toHaveLength(1);
    await expect(
      extract(primary.ttf as Buffer, { ...selection, layoutFeatures: [] }),
    ).rejects.toThrow("liga");
  });

  it("pins the donor independently and keeps the primary's version of a shared glyph", async () => {
    const result = await extract(multiLookupFont, {
      ...options,
      characters: "aA",
      donor: { input: variableFont, axes: { wght: 700, "*": "default" } },
    } satisfies SubsetOption);
    const font = await openFont(result.ttf as Buffer);
    const source = await openFont(multiLookupFont);
    const upper = Number(font.glyphForCodePoint(0x41));
    const lower = Number(font.glyphForCodePoint(0x61));
    const original = Number(source.glyphForCodePoint(0x61));
    expect(font.advanceWidth(upper)).toBe(660);
    expect(font.svgPath(lower)).toEqual(source.svgPath(original));
    expect(font.axes).toEqual([]);
    expect(result.report.axes).toBeUndefined();
    expect(result.report.originalSize).toBe(multiLookupFont.length);
  });

  it("keeps ligatures from the pinned donor in the matching script chunk", async () => {
    const greek = await extract(scriptsFont, { ...options, donor: undefined, characters: "Ω" });
    const result = await extract(greek.ttf as Buffer, {
      ...options,
      characters: "Ω",
      ligatures: ["fi"],
      donor: { input: variableFont, axes: { wght: 700, "*": "default" } },
      split: "scripts",
    } satisfies SubsetOption);
    const latin = result.chunks?.find(({ script }) => script === "latin");
    for (const bytes of [result.ttf, latin?.ttf]) {
      const font = await openFont(bytes as Buffer);
      expect(font.shape("fi")).toHaveLength(1);
      expect(font.axes).toEqual([]);
    }
  });

  it("checks explicitly requested ligatures after a transform that keeps all letters", async () => {
    const plain = await extract(scriptsFont, {
      ...options,
      donor: undefined,
      characters: "fiΩ",
      dropTables: ["GSUB"],
    });
    const transformed = {
      ...options,
      characters: "Ω",
      ligatures: ["fi"],
      transform: () => plain.ttf as Buffer,
    };
    await expect(extract(variableFont, transformed)).rejects.toThrow('ligature "fi"');
    const greek = await extract(scriptsFont, { ...options, donor: undefined, characters: "Ω" });
    await expect(extract(greek.ttf as Buffer, transformed)).rejects.toThrow('ligature "fi"');
  });

  it("keeps the primary axes and common glyphs in each chunk and transforms every output once", async () => {
    const { findMissingCodePoints } = await importFontext();
    const transform = vi.fn<FontTransform>((bytes) => bytes);
    const result = await extract(variableFont, {
      ...options,
      characters: "AΩД1",
      split: "scripts",
      formats: ["ttf", "woff2"],
      transform,
      axes: { wght: 700 },
    } satisfies SubsetOption);
    expect(transform.mock.calls.map(([, context]) => context?.script)).toEqual([
      undefined,
      "latin",
      "greek",
      "cyrillic",
    ]);
    expect(result.report.axes?.pinned).toEqual({ wght: 700 });
    expect(result.report.axes?.variable.map(({ tag }) => tag)).toEqual(["wdth"]);
    expect(result.warnings.map(({ code }) => code)).toEqual(["unpinned-axes"]);
    expect(result.chunks?.map(({ codePoints }) => codePoints)).toEqual([
      [0x31, 0x41],
      [0x31, 0x03_a9],
      [0x31, 0x04_14],
    ]);
    await expect(findMissingCodePoints(result.woff2 as Buffer, "AΩД1")).resolves.toEqual([]);
  });

  it.each([undefined, "latin", "greek", "cyrillic"])(
    "rejects glyph loss in the %s transform",
    async (script) => {
      const other = await extract(scriptsFont, { ...options, donor: undefined, characters: " " });
      await expect(
        extract(variableFont, {
          ...options,
          split: "scripts",
          transform: replaceAt(script, other.ttf as Buffer),
        } satisfies SubsetOption),
      ).rejects.toThrow("The subset lost U+");
    },
  );

  it("rejects unpinned variable donors, invalid options and unsupported font formats", async () => {
    await expect(
      extract(multiLookupFont, { ...options, donor: { input: variableFont, axes: { wght: 700 } } }),
    ).rejects.toThrow("Pin all donor axes");
    await expect(
      extract(variableFont, { ...options, donor: { input: woff2OriginalFont } }),
    ).rejects.toThrow("donor font");
    await expect(extract(scriptsFont, { ...options, donor: {} } as SubsetOption)).rejects.toThrow(
      "donor.input",
    );
    await expect(extract(scriptsFont, { ...options, engine: "convert" })).rejects.toThrow(
      "subset engine",
    );
  });
});
