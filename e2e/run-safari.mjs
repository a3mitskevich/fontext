/** Start a fresh report before building, including when the build or driver fails. */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const path = "test-results/safari.json";
const report = {
  runner: "safaridriver",
  startedAt: new Date().toISOString(),
  status: "running",
  revision: null,
  macOS: null,
  safari: null,
  selected: [],
  cases: [],
};
const save = () => writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
mkdirSync("test-results", { recursive: true });
save();
process.exitCode = 1;

function version(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 5000 });
  return result.status === 0 ? result.stdout.trim() : null;
}

let stage = "Building browser checks failed";
try {
  report.revision = version("git", ["rev-parse", "HEAD"]);
  if (process.platform === "darwin") {
    report.macOS = version("/usr/bin/sw_vers", ["-productVersion"]);
  }
  console.log("Building the browser checks…");
  const build = spawnSync("npm", ["run", "e2e:build"], { encoding: "utf8" });
  if (build.status !== 0) {
    console.error(build.stdout, build.stderr);
    throw new Error(stage);
  }

  stage = "Cannot read the generated browser cases";
  const { selectCases } = await import("./manifest.ts");
  const manifest = JSON.parse(readFileSync("e2e/.output/generated/manifest.json", "utf8"));
  stage = "Unknown, duplicate or empty case selection. See e2e/.output/generated/manifest.json";
  report.selected = selectCases(manifest.cases, process.argv.slice(2)).map(({ id }) => id);
  save();
  stage = "Safari checks require macOS and the installed safaridriver";
  if (process.platform !== "darwin" || !report.macOS) {
    throw new Error(stage);
  }
  stage = "Cannot verify the Git revision of this build";
  if (!report.revision || report.revision !== manifest.revision) {
    throw new Error(stage);
  }

  stage = "Cannot start the local browser checks";
  const { runSafari } = await import("./safari.mjs");
  await runSafari(report, save);
} catch {
  report.error ??= stage;
  console.error(report.error);
} finally {
  const passed = report.cases.filter((item) => item.checks.every((check) => check.passed)).length;
  const complete = passed > 0 && passed === report.selected.length;
  report.status = !report.error && complete ? "passed" : "failed";
  report.finishedAt = new Date().toISOString();
  save();
  console.log(
    `Safari ${report.safari ?? "(no session)"} ${report.status}. ${passed}/${report.selected.length} cases passed. Report: ${path}`,
  );
  process.exitCode = report.status === "passed" ? 0 : 1;
}
