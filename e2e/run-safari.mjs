/** Start a fresh report before building, including when the build or driver fails. */
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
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

// The npm script uses exec so that signals forwarded by npm reach this process.
const controller = new AbortController();
const interrupt = () => {
  report.error = "Safari run interrupted";
  controller.abort();
};
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);

async function buildPage() {
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
  // Give the build its own process group so cancellation also stops nested npm scripts.
  const child = spawn("npm", ["run", "e2e:build"], { detached: true });
  let output = "";
  const capture = (chunk) => {
    output += chunk;
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  const stop = () => {
    if (child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // The build may have already finished.
      }
    }
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    const [code] = await once(child, "close");
    if (code !== 0 || signal.aborted) {
      console.error(output);
      throw new Error("Building browser checks failed or timed out");
    }
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

function version(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 5000 });
  return result.status === 0 ? result.stdout.trim() : null;
}

let stage = "Building browser checks failed or timed out";
try {
  report.revision = version("git", ["rev-parse", "HEAD"]);
  if (process.platform === "darwin") {
    report.macOS = version("/usr/bin/sw_vers", ["-productVersion"]);
  }
  console.log("Building the browser checks…");
  await buildPage();

  stage = "Cannot read the generated browser cases";
  const { safariCases, runSafari } = await import("./safari.mjs");
  const manifest = JSON.parse(readFileSync("e2e/.output/generated/manifest.json", "utf8"));
  stage = "Unknown, duplicate or empty case selection. See e2e/.output/generated/manifest.json";
  const { cases, selected } = safariCases(manifest, process.argv.slice(2));
  report.selected = selected;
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
  controller.signal.throwIfAborted();
  await runSafari({ cases, report, save }, controller.signal);
} catch {
  report.error ??= stage;
  console.error(report.error);
} finally {
  process.off("SIGINT", interrupt);
  process.off("SIGTERM", interrupt);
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
