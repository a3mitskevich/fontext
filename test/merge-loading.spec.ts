import { expect, test, vi } from "vitest";
import { extract, mergeFonts, type SubsetOption } from "../src";
import { loadSource } from "../src/engines/source";
import { multiLookupFont, scriptsFont, variableFont } from "./setup";
import { withRecordPastEnd } from "./ttf-utils";

// Observe evaluation, even if none of the writer's functions get called.
const writer = vi.hoisted(() => ({ loaded: false }));
vi.mock(import("../src/merge-cmap"), (importOriginal) => {
  writer.loaded = true;
  return importOriginal();
});

test("reuses unmodified sfnt bytes when no instance is requested", async () => {
  for (const input of [scriptsFont, variableFont]) {
    const { content } = await loadSource(input, {});
    expect(content.buffer).toBe(input.buffer);
    expect(content.byteOffset).toBe(input.byteOffset);
    expect(content.length).toBe(input.length);
  }
});

test("loads the merge writer only when a donor actually contributes glyphs", async () => {
  const options = {
    engine: "subset",
    fontName: "Subset",
    formats: ["ttf"],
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
