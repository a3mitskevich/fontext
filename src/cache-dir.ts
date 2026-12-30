import path from "node:path";

/** Only this subdirectory belongs to fontext. Keep it out of source scans and watch lists. */
export function cachePaths(directory: string, cwd = process.cwd()) {
  if (typeof directory !== "string" || !directory.trim()) {
    throw new TypeError("cacheDir must be a non-empty path");
  }
  const parent = path.resolve(cwd, directory);
  return { parent, entries: path.join(parent, "fontext-v1") };
}
