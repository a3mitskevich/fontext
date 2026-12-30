import { readFile } from "node:fs/promises";
import { glob } from "tinyglobby";
import { isCacheFile } from "./cache-dir";
import type { IconOption } from "./types";
import { scanIcons } from "./scan";

export async function sourceFiles(patterns: string[], cwd: string) {
  if (
    !Array.isArray(patterns) ||
    patterns.length === 0 ||
    patterns.some((pattern) => typeof pattern !== "string" || !pattern.trim())
  ) {
    throw new TypeError("scan must be a non-empty array of file patterns");
  }
  const files = await glob(patterns, {
    cwd,
    absolute: true,
    ignore: ["**/node_modules/**", "**/.git/**"],
    followSymbolicLinks: false,
  });
  // An absolute ignore pattern can change the root tinyglobby walks.
  return files.filter((file) => !isCacheFile(file)).toSorted();
}

/** CLI and Vite share the same glob semantics and explicit additions for dynamic names. */
export async function scanFiles(
  input: Buffer,
  option: IconOption,
  patterns: string[],
  cwd: string,
) {
  const files = await sourceFiles(patterns, cwd);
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
