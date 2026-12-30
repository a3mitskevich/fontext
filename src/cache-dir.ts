import path from "node:path";

const SUBDIRECTORY = "fontext-v1";
// Published SHA-256 keys and in-progress writes with a random UUID.
const ENTRY = /^[\da-f]{64}(?:\.[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.tmp)?$/u;

/** A scan can encounter previous caches, another plugin's cache or a directory alias. */
export function isCacheFile(file: string) {
  return ENTRY.test(path.basename(file)) && path.basename(path.dirname(file)) === SUBDIRECTORY;
}

export function cachePaths(directory: string, cwd = process.cwd()) {
  if (typeof directory !== "string" || !directory.trim()) {
    throw new TypeError("cacheDir must be a non-empty path");
  }
  const parent = path.resolve(cwd, directory);
  return { parent, entries: path.join(parent, SUBDIRECTORY) };
}
