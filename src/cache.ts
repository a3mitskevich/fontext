import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { types } from "node:util";
import { deserialize, serialize } from "node:v8";
import { cachePaths } from "./cache-dir";
import extract from "./extract";
import { findMissingCodePoints } from "./glyphs";
import { toBuffer } from "./input";
import { mergeFonts } from "./merge";
import { type ExtractedResult, type FontInput, Format } from "./types";

declare const FONTEXT_CACHE_REVISION: string;
// oxlint-disable-next-line unicorn/no-typeof-undefined -- only defined in a tsdown build
const revision = typeof FONTEXT_CACHE_REVISION === "undefined" ? "source" : FONTEXT_CACHE_REVISION;

// These two codecs can change independently of the installed fontext build.
async function runtimeKey() {
  const require = createRequire(import.meta.url);
  const hb = path.dirname(require.resolve("harfbuzzjs/dist/harfbuzz.wasm"));
  const [harfbuzz, woff2] = await Promise.all([
    readFile(path.resolve(hb, "../package.json")),
    readFile(require.resolve("wawoff2/package.json")),
  ]);
  return createHash("sha256")
    .update(revision)
    .update(process.version)
    .update(harfbuzz)
    .update(woff2)
    .digest();
}
// Keep only the digest. A settled promise can retain the first request's async context.
let runtime: Buffer | undefined;

// A fresh view makes the key independent of shared references and unrelated backing bytes.
const bytesOf = (input: unknown) => toBuffer(input as FontInput).subarray();

// Only plain data can be replayed. Skip getters, inherited options and transform callbacks.
function plain(value: unknown, topLevel = false): unknown {
  if (typeof value === "string") {
    // V8 can serialize equal strings differently after slicing a two-byte string.
    // Round-trip the code units, including any unpaired surrogates.
    return Buffer.from(value, "utf16le").toString("utf16le");
  }
  if (typeof value === "function" || types.isProxy(value)) {
    throw new TypeError("Uncacheable option");
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  const array = Array.isArray(value);
  if (
    Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype) ||
    Object.getOwnPropertySymbols(value).length > 0
  ) {
    throw new TypeError("Expected plain options");
  }
  const read = (key: string) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) {
      throw new TypeError("Expected data properties");
    }
    return key === "input" ? bytesOf(descriptor.value) : plain(descriptor.value);
  };
  const keys = Object.getOwnPropertyNames(value);
  if (array) {
    if (keys.length !== value.length + 1) {
      throw new TypeError("Expected a dense array");
    }
    return Array.from({ length: value.length }, (_, i) => read(String(i)));
  }
  // Preserve order inside axes and selection arrays.
  if (topLevel) {
    keys.sort();
  }
  return Object.fromEntries(keys.map((key) => [key, read(key)]));
}

const checksum = (key: string, data: Buffer) =>
  createHash("sha256").update(key).update(data).digest();

// V8 decodes buffers as views of the whole record.
// Detach each format so a small chunk cannot pin all other files and metadata.
function unpack(data: Buffer) {
  const result: ExtractedResult | Buffer | number[] = deserialize(data);
  if (Buffer.isBuffer(result) || Array.isArray(result)) {
    return result;
  }
  for (const font of [result, ...(result.chunks ?? [])]) {
    for (const format of Object.values(Format)) {
      const bytes = font[format];
      if (bytes) {
        font[format] = Buffer.from(bytes);
      }
    }
  }
  return result;
}

async function readEntry(file: string, key: string) {
  try {
    const entry = await readFile(file);
    const data = entry.subarray(32);
    if (checksum(key, data).equals(entry.subarray(0, 32))) {
      return unpack(data);
    }
  } catch {
    // Missing, unreadable and incompatible entries are all misses.
  }
}

async function writeEntry(file: string, key: string, value: unknown) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const data = serialize(value);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(temp, [checksum(key, data), data], { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  } catch (error) {
    // A failed write must not turn a successful operation into a failure.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      await unlink(temp).catch(() => {});
    }
  }
}

export interface FontCache {
  extract: typeof extract;
  mergeFonts: typeof mergeFonts;
  findMissingCodePoints: typeof findMissingCodePoints;
}

/** Reuse successful operations in a trusted local directory across Node processes. */
export function createFontCache(directory: string): FontCache {
  const { entries } = cachePaths(directory);

  function cached<Args extends unknown[], Result>(
    operation: keyof FontCache,
    run: (...args: Args) => Promise<Result>,
  ) {
    async function lookup(snapshot: Buffer): Promise<Result> {
      let key: string;
      try {
        runtime ??= await runtimeKey();
        key = createHash("sha256").update(runtime).update(operation).update(snapshot).digest("hex");
      } catch {
        return run(...(deserialize(snapshot) as Args));
      }
      const file = path.join(entries, key);
      const hit = await readEntry(file, key);
      if (hit !== undefined) {
        return hit as Result;
      }
      const result = await run(...(deserialize(snapshot) as Args));
      await writeEntry(file, key, result);
      return result;
    }

    return (...args: Args) => {
      // Snapshot synchronously, then release the caller's views and their backing stores.
      try {
        const inputs = args.map((arg, i) =>
          i === 0 || operation === "mergeFonts" ? bytesOf(arg) : plain(arg, true),
        );
        return lookup(serialize(inputs));
      } catch {
        return run(...args);
      }
    };
  }

  return {
    extract: cached("extract", extract),
    mergeFonts: cached("mergeFonts", mergeFonts),
    findMissingCodePoints: cached("findMissingCodePoints", findMissingCodePoints),
  };
}
