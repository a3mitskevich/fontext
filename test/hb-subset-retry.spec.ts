import { readFile } from "node:fs/promises";
import { expect, test, vi } from "vitest";
import { hbSubset } from "../src/engines/hb-subset";
import { requiredSfntTable } from "../src/font/sfnt";
import { glyphCount } from "../src/font/tables";
import { multiLookupFont } from "./setup";

vi.mock(import("node:fs/promises"), { spy: true });

const subset = () => hbSubset(multiLookupFont, { unicodes: [0x61] });

test("should retry loading HarfBuzz after a failed read shared by concurrent calls", async () => {
  const failure = new Error("Cannot read the subset module");
  vi.mocked(readFile).mockRejectedValueOnce(failure);

  const results = await Promise.allSettled([subset(), subset()]);
  expect(results).toStrictEqual([
    { status: "rejected", reason: failure },
    { status: "rejected", reason: failure },
  ]);

  const [font, concurrent] = await Promise.all([subset(), subset()]);
  expect(glyphCount(requiredSfntTable(font, "maxp"))).toBe(2);
  expect(concurrent).toEqual(font);
  await expect(subset()).resolves.toEqual(font);
  expect(readFile).toHaveBeenCalledTimes(2);
});
