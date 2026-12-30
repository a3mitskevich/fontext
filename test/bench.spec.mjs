import { expect, test } from "vitest";
import { checkResults, fingerprint, MiB } from "../scripts/bench-report.mjs";

const row = {
  result: { files: { ttf: fingerprint(Buffer.from("abc")) } },
  repeats: 3,
  firstMs: 20,
  medianMs: 1,
  maxRssBytes: 100 * MiB,
  end: { wasmBytes: null },
};
const baseline = {
  schema: 1,
  environment: { node: "v24" },
  inputs: { scenarios: { subset: { repeats: 3, file: "a.ttf" } } },
  cache: "unavailable",
  runs: { "subset/off": row },
};

test("detects different bytes of the same length even across environments", () => {
  const report = structuredClone(baseline);
  report.environment.node = "v22";
  report.runs["subset/off"].result.files.ttf = fingerprint(Buffer.from("abd"));
  const checks = checkResults(report, baseline);
  expect(checks.failures).toEqual(["subset/off output differs from baseline"]);
  expect(checks.deltas).toEqual({});
});

test("rejects changed inputs and partial runs", () => {
  const report = structuredClone(baseline);
  report.inputs.scenarios.subset.file = "b.ttf";
  expect(checkResults(report, baseline).failures).toHaveLength(1);
  report.runs["subset/off"].repeats = 2;
  expect(checkResults(report).failures).toHaveLength(1);
});

test("warns only above both noise floors and never fails on timing or memory", () => {
  const report = structuredClone(baseline);
  Object.assign(report.runs["subset/off"], { firstMs: 25, medianMs: 2, maxRssBytes: 126 * MiB });
  const checks = checkResults(report, baseline);
  expect(checks.failures).toEqual([]);
  expect(checks.warnings).toHaveLength(2);
  expect(checks.deltas["subset/off"].maxRssBytes).toBe(26 * MiB);
});

test("checks both cache modes against uncached output even without a cached baseline", () => {
  const report = structuredClone(baseline);
  report.cache = "available";
  report.runs["subset/empty"] = { ...row, repeats: 0 };
  report.runs["subset/warm"] = { ...row, result: { files: {} } };
  expect(checkResults(report, baseline).failures).toEqual([
    "subset/warm differs from uncached output",
  ]);
});
