import { afterEach, expect, test, vi } from "vitest";
import { extract, type SubsetOption } from "../src";
import * as font from "../src/font/font";
import * as merge from "../src/merge";
import { multiLookupFont, scriptsFont } from "./setup";

const subset = { engine: "subset", fontName: "Subset", formats: ["ttf"] } satisfies SubsetOption;

afterEach(() => {
  vi.restoreAllMocks();
});

test.each([undefined, "scripts"] as const)(
  "reuses the checked merge for missing characters with split = %s",
  async (split) => {
    const combine = vi.spyOn(merge, "mergeWithDiagnostics");
    const open = vi.spyOn(font, "openFont");
    const nominal = vi.spyOn(font, "openNominalFont");
    const result = await extract(multiLookupFont, {
      ...subset,
      characters: "bΩ?",
      donor: { input: scriptsFont },
      split,
    });
    expect(result.warnings).toEqual([
      { code: "missing-characters", message: expect.stringContaining("U+003F") },
    ]);
    const { content } = await combine.mock.results[0].value;
    expect(open.mock.calls.filter(([bytes]) => bytes === content)).toHaveLength(1);
    expect(nominal).not.toHaveBeenCalledWith(content);
  },
);

test("uses the split source for warnings even if a transform fills the gap", async () => {
  const nominal = vi.spyOn(font, "openNominalFont");
  const result = await extract(multiLookupFont, {
    ...subset,
    characters: "aΩ",
    coverage: true,
    split: "scripts" as const,
    transform: () => scriptsFont,
  });
  expect(result.chunks?.map(({ script }) => script)).toEqual(["latin"]);
  expect(result.warnings).toEqual([
    { code: "missing-characters", message: expect.stringContaining("U+03A9") },
  ]);
  expect(nominal).not.toHaveBeenCalled();
});
