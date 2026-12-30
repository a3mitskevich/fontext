import { readFile } from "node:fs/promises";
import { convertPathToPattern, glob } from "tinyglobby";
import type { IconOption } from "./types";
import { scanIcons } from "./scan";

export async function sourceFiles(patterns: string[], cwd: string, exclude?: string) {
  if (
    !Array.isArray(patterns) ||
    patterns.length === 0 ||
    patterns.some((pattern) => typeof pattern !== "string" || !pattern.trim())
  ) {
    throw new TypeError("scan must be a non-empty array of file patterns");
  }
  const ignore = ["**/node_modules/**", "**/.git/**"];
  if (exclude) {
    ignore.push(`${convertPathToPattern(exclude)}/**`);
  }
  const files = await glob(patterns, {
    cwd,
    absolute: true,
    ignore,
    followSymbolicLinks: false,
  });
  return files.toSorted();
}

/** CLI and Vite share the same glob semantics and explicit additions for dynamic names. */
export async function scanFiles(
  input: Buffer,
  option: IconOption,
  patterns: string[],
  cwd: string,
  exclude?: string,
) {
  const files = await sourceFiles(patterns, cwd, exclude);
  const texts = await Promise.all(files.map((file) => readFile(file, "utf8")));
  const found = await scanIcons(input, texts);
  const ligatures = [...new Set([...(option.ligatures ?? []), ...found.ligatures])];
  const unicodeRanges = [...new Set([...(option.unicodeRanges ?? []), ...found.unicodeRanges])];
  if (ligatures.length === 0 && unicodeRanges.length === 0 && !option.raws?.length) {
    throw new Error(
      `No icons found in ${files.length} source files. Check scan patterns or add explicit ligatures`,
    );
  }
  return { files, option: { ...option, ligatures, unicodeRanges } };
}
