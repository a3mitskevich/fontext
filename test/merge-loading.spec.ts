import { afterEach, expect, test, vi } from "vitest";
import { extract, mergeFonts, type SubsetOption } from "../src";
import * as core from "../src/core";
import * as instance from "../src/engines/instance";
import { loadSource } from "../src/engines/source";
import * as font from "../src/font/font";
import * as woff2 from "../src/woff2";
import { multiLookupFont, scriptsFont, variableFont, woff2OriginalFont } from "./setup";
import { withRecordPastEnd } from "./ttf-utils";

// Observe evaluation, even if none of the writer's functions get called.
const writer = vi.hoisted(() => ({ loaded: false }));
vi.mock(import("../src/merge-cmap"), (importOriginal) => {
  writer.loaded = true;
  return importOriginal();
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("reuses unmodified sfnt bytes when no instance is requested", async () => {
  for (const input of [scriptsFont, variableFont]) {
    const { content } = await loadSource(input, {});
    expect(content.buffer).toBe(input.buffer);
    expect(content.byteOffset).toBe(input.byteOffset);
    expect(content.length).toBe(input.length);
  }
});

const subset = { engine: "subset", fontName: "Subset", formats: ["ttf"] } satisfies SubsetOption;
const unreadable = { input: Buffer.alloc(0) };

test.each([false, true])("checks each primary gap once with coverage = %s", async (coverage) => {
  const check = vi.spyOn(core, "isControlOrIgnorable");
  await extract(variableFont, {
    ...subset,
    unicodeRanges: ["U+0041-0043", "U+000A", "U+FE0F"],
    donor: { ...unreadable, characters: "\n" },
    ignoreControls: true,
    coverage,
  });
  expect(check.mock.calls.map(([cp]) => cp)).toEqual([0x42, 0x43, 10, 0xfe_0f]);
});

test.each([
  ["coverage alone", { coverage: true }],
  ["a fully covered request", { donor: unreadable }],
  ["an excluded gap", { characters: "abcΩ", donor: { ...unreadable, characters: "" } }],
] as const)("decodes the WOFF2 primary once for %s", async (_, options) => {
  const decode = vi.spyOn(woff2, "decodeWoff2");
  const result = await extract(woff2OriginalFont, { ...subset, characters: "abc", ...options });
  expect(decode).toHaveBeenCalledExactlyOnceWith(woff2OriginalFont);
  expect(result.report.originalSize).toBe(woff2OriginalFont.length);
  expect(result.warnings).toEqual([]);
});

test("still rejects a compressed primary when a donor contributes", async () => {
  await expect(
    extract(woff2OriginalFont, { ...subset, characters: "aΩ", donor: { input: scriptsFont } }),
  ).rejects.toThrow("primary font must be a single uncompressed TrueType");
});

test("reports coverage from the original cmap even if the instance maps another glyph", async () => {
  // Only the stand-in instance maps b.
  vi.spyOn(instance, "instanceFont").mockResolvedValueOnce(multiLookupFont);
  const result = await extract(variableFont, {
    ...subset,
    characters: "b",
    axes: { "*": "default" },
    coverage: true,
  });
  expect(result.report.coverage?.missing).toEqual([0x62]);
  expect(result.meta.map(({ name }) => name)).toContain("b");
});

test("opens both inputs once and checks donor axes even when the donor lacks the glyph", async () => {
  const open = vi.spyOn(font, "openFont");
  await expect(
    extract(multiLookupFont, { ...subset, characters: "b?", donor: { input: variableFont } }),
  ).rejects.toThrow("Pin all donor axes");
  expect(open).toHaveBeenCalledTimes(2);
});

test("loads the merge writer only when a donor actually contributes glyphs", async () => {
  const options = {
    ...subset,
    characters: "AV",
    axes: { wght: 700, "*": "default" },
  } satisfies SubsetOption;
  const donor = { input: multiLookupFont };
  const plain = await extract(variableFont, options);
  const covered = await extract(variableFont, { ...options, donor });
  expect(covered).toStrictEqual(plain);
  const missing = await extract(variableFont, { ...options, characters: "A?", donor });
  expect(missing.warnings.map(({ code }) => code)).toEqual(["missing-characters"]);
  const broken = withRecordPastEnd(variableFont, "glyf");
  await expect(extract(broken, options)).rejects.toThrow("Malformed glyf table");
  await expect(mergeFonts(broken, scriptsFont)).rejects.toThrow("Malformed glyf table");
  expect(writer.loaded).toBe(false);

  const filled = await extract(variableFont, { ...options, characters: "Ab", donor });
  expect(filled.warnings).toEqual([]);
  expect(writer.loaded).toBe(true);
});
