import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";

export const MiB = 1024 ** 2;
export const modes = (cache) => (cache === "available" ? ["off", "empty", "warm"] : ["off"]);

export function fingerprint(buffer) {
  assert.ok(Buffer.isBuffer(buffer) && buffer.length > 0, "Expected a non-empty font buffer");
  return { bytes: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex") };
}

function compareMetrics(key, previous, row, { deltas, warnings }) {
  const changes = {};
  deltas[key] = changes;
  for (const [field, floor] of [
    ["firstMs", 5],
    ["totalRepeatMs", 5],
    ["medianMs", 0.02],
    ["maxRssBytes", 16 * MiB],
    ["heapUsed", 16 * MiB],
    ["external", 16 * MiB],
    ["wasmBytes", 16 * MiB],
  ]) {
    const before = previous[field] ?? previous.end?.[field];
    const after = row[field] ?? row.end[field];
    if (typeof before === "number" && typeof after === "number") {
      const delta = after - before;
      changes[field] = delta;
      if (delta > Math.max(floor, before * 0.25)) {
        warnings.push(`${key} ${field} grew from ${before} to ${after}`);
      }
    }
  }
}

export function checkResults(report, baseline) {
  const failures = [];
  const warnings = [];
  const checks = { failures, warnings, deltas: {} };
  if (
    baseline !== undefined &&
    (baseline?.schema !== report.schema || !equal(report.inputs, baseline.inputs))
  ) {
    failures.push("Incompatible baseline schema, inputs or repeat counts");
    return checks;
  }
  const sameHost = baseline && equal(report.environment, baseline.environment);
  if (baseline && !sameHost) {
    warnings.push("Environment changed. Comparing outputs only");
  }
  if (baseline && baseline.cache !== report.cache) {
    warnings.push("Cache availability changed. Comparing uncached runs only");
  }

  for (const [name, scenario] of Object.entries(report.inputs.scenarios)) {
    const off = report.runs[`${name}/off`];
    for (const mode of modes(report.cache)) {
      const key = `${name}/${mode}`;
      const row = report.runs[key];
      const repeats = mode === "empty" ? 0 : scenario.repeats;
      if (!row?.result || row.stopped || row.repeats !== repeats) {
        failures.push(`${key} incomplete (${row?.stopped ?? "missing samples"})`);
      } else if (!equal(row.result, off?.result)) {
        failures.push(`${key} differs from uncached output`);
      } else if (baseline && (mode === "off" || baseline.cache === report.cache)) {
        const previous = baseline.runs?.[key];
        if (!previous?.result || previous.stopped || previous.repeats !== repeats) {
          failures.push(`${key} incomplete in baseline`);
        } else if (!equal(row.result, previous.result)) {
          failures.push(`${key} output differs from baseline`);
        } else if (sameHost) {
          compareMetrics(key, previous, row, checks);
        }
      }
    }
  }
  return checks;
}
