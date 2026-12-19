import fs from "node:fs";
import path from "node:path";
import { chunkOutputs, chunkSummary, fileSummary, outputFiles } from "./cli-split";
import type { AxesReport, ExtractedResult } from "./types";
import type { Job } from "./cli-config";
import { generateAssets } from "./assets";
const useColor = !process.env.NO_COLOR && process.stdout.isTTY !== false;

export const c = {
  reset: useColor ? "\x1b[0m" : "",
  bold: useColor ? "\x1b[1m" : "",
  dim: useColor ? "\x1b[2m" : "",
  red: useColor ? "\x1b[31m" : "",
  green: useColor ? "\x1b[32m" : "",
  yellow: useColor ? "\x1b[33m" : "",
  cyan: useColor ? "\x1b[36m" : "",
  magenta: useColor ? "\x1b[35m" : "",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

function savingColor(saving: number): string {
  if (saving >= 90) {
    return c.green;
  }
  if (saving >= 50) {
    return c.yellow;
  }
  return c.red;
}

/** "wght=700 pinned, opsz 14-32 variable": the axes report in one line. */
function describeAxes({ pinned, variable }: AxesReport): string {
  return [
    ...Object.entries(pinned).map(([tag, value]) => `${tag}=${value} pinned`),
    ...variable.map(({ tag, min, max }) => `${tag} ${min}-${max} variable`),
  ].join(", ");
}

const SAVING_BAR_WIDTH = 20;

// An output larger than the input has a negative saving and gets an empty bar
function savingBar(saving: number): string {
  const share = Math.round((saving / 100) * SAVING_BAR_WIDTH);
  const filled = Math.min(Math.max(share, 0), SAVING_BAR_WIDTH);
  const empty = SAVING_BAR_WIDTH - filled;
  const color = savingColor(saving);
  return `${color}${"█".repeat(filled)}${c.dim}${"░".repeat(empty)}${c.reset}`;
}

export function printError(msg: string): void {
  console.error(`${c.red}${c.bold}error${c.reset}${c.red}: ${msg}${c.reset}`);
}

export function printWarning(msg: string): void {
  console.warn(`${c.yellow}${c.bold}warning${c.reset}${c.yellow}: ${msg}${c.reset}`);
}

export function createSpinner(text: string): { stop: () => void } {
  if (!useColor || !process.stderr.isTTY) {
    return { stop: () => {} };
  }
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let i = 0;
  const interval = setInterval(() => {
    process.stderr.write(
      `\r${c.cyan}${frames[i++ % frames.length]}${c.reset} ${c.dim}${text}${c.reset}`,
    );
  }, 80);
  return {
    stop: () => {
      clearInterval(interval);
      process.stderr.write("\r\x1b[K");
    },
  };
}

export interface OutputMode {
  isJson: boolean;
  isSilent: boolean;
  isDryRun: boolean;
}

export function writeOutput(
  { outputDir, fontName, assets }: Job,
  result: ExtractedResult,
  { isJson, isSilent, isDryRun }: OutputMode,
) {
  const generated =
    assets.css || assets.scss || assets.sprite || assets.glyphs || assets.types
      ? generateAssets(result, assets)
      : {};
  const extra = Object.entries(generated).map(([name, data]) => ({
    path: path.join(outputDir, name),
    size: Buffer.byteLength(data),
    data,
  }));
  if (!isDryRun) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const fontFiles = outputFiles(result, outputDir, fontName);
  const chunks = chunkOutputs(result, outputDir, fontName);
  const files = [...fontFiles, ...chunks.flatMap((chunk) => chunk.files)];
  if (!isDryRun) {
    for (const file of extra) {
      fs.mkdirSync(path.dirname(file.path), { recursive: true });
      fs.writeFileSync(file.path, file.data);
    }
    for (const file of files) {
      fs.writeFileSync(file.path, file.buffer);
    }
  }

  if (isJson) {
    return {
      ...(extra.length > 0
        ? { assets: extra.map(({ path: filePath, size }) => ({ path: filePath, size })) }
        : {}),
      fontName,
      glyphs: result.meta.length,
      originalSize: result.report.originalSize,
      ...(result.report.tables ? { tables: result.report.tables } : {}),
      ...(result.report.axes ? { axes: result.report.axes } : {}),
      files: fontFiles.map((file) => fileSummary(file)),
      meta: result.meta.map(({ name, unicode }) => ({ name, unicode })),
      warnings: result.warnings,
      ...(result.chunks ? { chunks: chunks.map((chunk) => chunkSummary(chunk)) } : {}),
    };
  }

  if (isSilent) {
    return;
  }

  console.log();
  console.log(
    `  ${c.bold}${fontName}${c.reset}  ${c.dim}${result.meta.length} glyph(s) extracted from ${formatBytes(result.report.originalSize)}${c.reset}`,
  );
  console.log();

  const maxPathLen = Math.max(...files.map((f) => f.path.length));
  const maxSizeLen = Math.max(...files.map((f) => formatBytes(f.size).length));

  for (const { path: filePath, size, saving } of files) {
    const paddedPath = filePath.padEnd(maxPathLen);
    const paddedSize = formatBytes(size).padStart(maxSizeLen);
    console.log(
      `  ${c.green}✓${c.reset} ${c.cyan}${paddedPath}${c.reset}  ${c.dim}${paddedSize}${c.reset}  ${savingBar(saving)} ${savingColor(saving)}${saving}%${c.reset}`,
    );
  }

  for (const file of extra) {
    console.log(`  ${c.green}✓${c.reset} ${file.path}  ${formatBytes(file.size)}`);
  }
  const dropped = result.report.tables?.dropped ?? [];
  if (dropped.length > 0) {
    console.log(`  ${c.dim}dropped tables: ${dropped.join(", ")}${c.reset}`);
  }
  const { axes } = result.report;
  if (axes) {
    console.log(`  ${c.dim}axes: ${describeAxes(axes)}${c.reset}`);
  }

  console.log();
  for (const { message } of result.warnings) {
    printWarning(`${fontName}: ${message}`);
  }
  for (const { script, warnings } of chunks) {
    for (const { message } of warnings) {
      printWarning(`${fontName}.${script}: ${message}`);
    }
  }
}
