import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, release, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkResults, fingerprint, MiB, modes } from "./bench-report.mjs";

const { values } = parseArgs({
  options: { output: { type: "string" }, compare: { type: "string" } },
});
if (values.output && values.compare && resolve(values.output) === resolve(values.compare)) {
  throw new Error("Choose a different output file to preserve the baseline");
}
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const baseline = values.compare && readJson(values.compare);
const plex = "corpus/IBMPlexSans-Regular.ttf";
const scenarios = {
  missing: { file: plex, text: "ABЖИ価格€123", repeats: 1000 },
  subset: {
    file: plex,
    options: {
      engine: "subset",
      fontName: "Text",
      characters: "0123456789ABCDEFЖЁ®",
      formats: ["ttf"],
      coverage: true,
    },
    repeats: 30,
  },
  donor: {
    file: "font-variable.ttf",
    donor: "font-scripts.ttf",
    options: {
      engine: "subset",
      fontName: "Donor",
      characters: "AVfiΩД?",
      formats: ["ttf", "woff2"],
      coverage: true,
      axes: { wght: 700, "*": "default" },
      split: "scripts",
    },
    repeats: 15,
  },
  merge: { file: plex, donor: "corpus/JetBrainsMono-Regular.ttf", repeats: 3 },
};

const files = new Set(
  Object.values(scenarios).flatMap(({ file, donor }) => (donor ? [file, donor] : [file])),
);
const require = createRequire(import.meta.resolve("fontext"));
const manifest = require("fontext/package.json");
// HarfBuzz exports the Wasm files in dist but not its package.json.
const hbDist = dirname(require.resolve("harfbuzzjs/dist/harfbuzz-subset.wasm"));
const report = {
  schema: 1,
  baseline: baseline && { revision: baseline.revision, date: baseline.date },
  date: new Date().toISOString(),
  revision: spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout?.trim() || null,
  environment: {
    platform: process.platform,
    release: release(),
    arch: process.arch,
    cpu: cpus()[0]?.model ?? null,
    node: process.version,
    v8: process.versions.v8,
  },
  versions: {
    fontext: manifest.version,
    harfbuzzjs: readJson(join(hbDist, "../package.json")).version,
    "ot-builder": require("ot-builder/package.json").version,
    wawoff2: require("wawoff2/package.json").version,
  },
  cache: Object.hasOwn(manifest.exports, "./cache") ? "available" : "unavailable",
  inputs: {
    scenarios,
    fonts: Object.fromEntries(
      [...files].map((file) => [file, fingerprint(readFileSync(join("assets", file)))]),
    ),
  },
  runs: {},
};

function cacheBytes(directory) {
  const entries = readdirSync(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0);
}

function run(directory) {
  for (const [name, scenario] of Object.entries(scenarios)) {
    const cache = join(directory, name);
    for (const mode of modes(report.cache)) {
      const row = JSON.parse(
        execFileSync(
          process.execPath,
          [join(import.meta.dirname, "bench-case.mjs"), name, mode, cache],
          { input: JSON.stringify(scenario), encoding: "utf8", timeout: 120_000 },
        ),
      );
      report.runs[`${name}/${mode}`] = row;
      if (row.stopped) {
        return;
      }
      row.cacheBytes = mode === "off" ? 0 : cacheBytes(cache);
      if (mode === "empty" && row.cacheBytes === 0) {
        throw new Error(`${name} did not populate the cache`);
      }
    }
  }
}

console.log("fontext/cache", report.cache);
const directory = mkdtempSync(join(tmpdir(), "fontext-bench-"));
try {
  run(directory);
} finally {
  rmSync(directory, { recursive: true, force: true });
}

report.checks = checkResults(report, baseline);
if (values.output) {
  writeFileSync(values.output, `${JSON.stringify(report, null, 2)}\n`);
}
console.table(
  Object.entries(report.runs).map(([name, row]) => ({
    name,
    firstMs: row.firstMs?.toFixed(3) ?? "-",
    repeats: row.repeats,
    medianMs: row.medianMs?.toFixed(3) ?? "-",
    maxRssMiB: (row.maxRssBytes / MiB).toFixed(1),
    wasmMiB: row.end.wasmBytes === null ? "-" : (row.end.wasmBytes / MiB).toFixed(1),
    bytes: Object.values(row.result?.files ?? {}).reduce((sum, file) => sum + file.bytes, 0),
  })),
);
if (baseline && report.checks.failures.length === 0) {
  console.log("Outputs match the baseline.");
}
for (const message of report.checks.warnings) {
  console.warn("[warn]", message);
}
for (const message of report.checks.failures) {
  console.error("[fail]", message);
  process.exitCode = 1;
}
