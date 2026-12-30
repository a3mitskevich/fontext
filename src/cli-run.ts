import { readFile } from "node:fs/promises";
import extract from "./extract";
import { cachePaths } from "./cache-dir";
import { parseFlags } from "./cli-args";
import { findConfig, resolveEntry, type Job } from "./cli-config";
import { printHelp, printVersion } from "./cli-help";
import { runInit } from "./cli-init";
import {
  createSpinner,
  printWarning,
  printError,
  writeOutput,
  c,
  type OutputMode,
} from "./cli-output";
import { watchInputs } from "./cli-watch";
import { scanFiles } from "./scan-files";

async function runOne(job: Job, mode: OutputMode, run: typeof extract, entries?: string) {
  const content = await readFile(job.inputPath);
  const spinner =
    mode.isJson || mode.isSilent ? undefined : createSpinner(`Extracting ${job.fontName}...`);
  try {
    const { extractOpts, scan } = job;
    const scanned =
      scan && (!extractOpts.engine || extractOpts.engine === "icon")
        ? await scanFiles(content, extractOpts, scan, process.cwd(), entries)
        : undefined;
    const result = await run(content, scanned?.option ?? extractOpts);
    return { result, inputs: [job.inputPath, ...(scanned?.files ?? [])] };
  } finally {
    spinner?.stop();
  }
}

export async function main(args: string[]) {
  const values = parseFlags(args);
  if (values.help) {
    printHelp();
    return;
  }
  if (values.version) {
    printVersion();
    return;
  }
  if (values.init) {
    await runInit();
    return;
  }

  const config = findConfig();
  const isJson = values.json;
  const silent = values.silent || config?.silent || false;
  const isDryRun = values["dry-run"] || config?.dryRun || false;
  const mode = { isJson, isSilent: silent && !isJson, isDryRun };
  if (silent && isJson) {
    printWarning("--silent ignored, --json takes priority");
  }
  if (isDryRun && values.watch) {
    printWarning("--watch ignored, --dry-run takes priority");
  }

  const batch = config?.batch?.length && !values.input ? config.batch : undefined;
  const jobs = batch
    ? batch.map((entry) => resolveEntry({ ...config, ...entry }, values, false))
    : [resolveEntry(config ?? {}, values)];
  const cacheDir = values["cache-dir"] ?? config?.cacheDir ?? (values.cache ? ".cache" : undefined);
  const paths = cacheDir === undefined ? undefined : cachePaths(cacheDir);
  let run = extract;
  if (!isDryRun && values.cache !== false && paths) {
    const { createFontCache } = await import("./cache");
    run = createFontCache(paths.parent).extract;
  }
  const summaries = [];
  for (const job of jobs) {
    const { result, inputs } = await runOne(job, mode, run, paths?.entries);
    summaries.push(writeOutput(job, result, mode));
    if (!batch && values.watch && !isDryRun) {
      const announce = () => {
        if (!isJson && !mode.isSilent) {
          console.log(`  ${c.dim}Watching ${job.inputPath} for changes...${c.reset}`);
        }
      };
      watchInputs(
        inputs,
        async () => {
          const next = await runOne(job, mode, run, paths?.entries);
          const summary = writeOutput(job, next.result, mode);
          if (isJson) {
            console.log(JSON.stringify(summary));
          }
          announce();
        },
        (error) => printError(error.message),
      );
      announce();
    }
  }
  if (isJson) {
    console.log(JSON.stringify(summaries.length === 1 ? summaries[0] : summaries, null, 2));
  }
}
