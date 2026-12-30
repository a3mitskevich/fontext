import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type * as api from "../src/cache";
import type { ConvertOption, SubsetOption } from "../src";
import {
  extract,
  importFontext,
  multiLookupFont,
  scriptsFont,
  textFont,
  variableFont,
} from "./setup";

const DIST = "../dist/cache.js";
const load = (): Promise<typeof api> =>
  process.env.TEST_TARGET === "dist" ? import(DIST) : import("../src/cache");

let dir: string;
let cache: api.FontCache;
const entries = () => {
  const root = path.join(dir, "fontext-v1");
  return fs.readdirSync(root).map((file) => path.join(root, file));
};

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fontext-cache-"));
  const { createFontCache } = await load();
  cache = createFontCache(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const options: SubsetOption = {
  engine: "subset",
  fontName: "Labels",
  characters: "AΩ?",
  formats: ["ttf", "woff2"],
  split: "scripts",
  coverage: true,
  axes: { wght: 700, "*": "default" },
  donor: { input: scriptsFont, characters: "Ω?" },
};

test("round trips all output buffers, chunks, warnings and coverage with no shared state", async () => {
  const expected = await extract(variableFont, options);
  const bytes = Buffer.concat([Buffer.of(1), variableFont, Buffer.of(2)]);
  const view = bytes.subarray(1, -1);
  const first = await cache.extract(view, options);
  expect(first).toStrictEqual(expected);
  first.ttf?.fill(0);
  first.warnings.length = 0;
  bytes[0] = 3;
  const { createFontCache } = await load();
  const next = await createFontCache(dir).extract(new Uint8Array(view).buffer, {
    donor: options.donor,
    ...options,
  });
  expect(entries()).toHaveLength(1);
  expect(next).toStrictEqual(expected);
  expect(Buffer.isBuffer(next.ttf)).toBe(true);
  expect(next.chunks?.map((part) => Buffer.isBuffer(part.woff2))).toEqual([true, true]);
  expect(next.report.coverage?.fromDonor).toEqual([0x03_a9]);
  expect(next.warnings).toMatchObject([{ code: "missing-characters" }]);
  next.chunks?.[0].woff2?.fill(0);
  await expect(cache.extract(view, options)).resolves.toStrictEqual(expected);
  expect(entries()).toHaveLength(1);
});

test("keeping one decoded chunk releases the rest of a large entry", async () => {
  const convert: ConvertOption = {
    fontName: "Large",
    engine: "convert",
    split: "scripts",
    formats: ["ttf", "woff"],
  };
  const first = await cache.extract(textFont, convert);
  const [entry] = entries();
  const hit = await cache.extract(textFont, convert);
  const part = hit.chunks?.[0].woff;
  expect.assert(part);
  expect(part).toStrictEqual(first.chunks?.[0].woff);
  expect(part.buffer.byteLength).toBeLessThan(fs.statSync(entry).size);
  expect(part.buffer).not.toBe(hit.ttf?.buffer);
});

test("changes the key for donor bytes, selection, axes and output options", async () => {
  const variants: SubsetOption[] = [
    options,
    { ...options, donor: { input: multiLookupFont, characters: "Ω?" } },
    { ...options, donor: { input: scriptsFont, characters: "" } },
    { ...options, axes: { wght: 400, "*": "default" } },
    { ...options, preset: "geometry", formats: ["ttf"] },
    { ...options, coverage: false },
  ];
  for (const option of variants) {
    await expect(cache.extract(variableFont, option)).resolves.toStrictEqual(
      await extract(variableFont, option),
    );
  }
  expect(entries()).toHaveLength(variants.length);
});

test("uses a snapshot if buffers and options are reused during a lookup", async () => {
  const font = Buffer.from(variableFont);
  const donor = Buffer.from(scriptsFont);
  const mutable = {
    ...options,
    formats: options.formats?.slice(),
    axes: { ...options.axes },
    donor: { input: donor, characters: "Ω?" },
  };
  const pending = cache.extract(font, mutable);
  font.fill(0);
  donor.fill(0);
  mutable.characters = "?";
  mutable.donor.characters = "";
  mutable.formats?.pop();
  mutable.axes.wght = 400;
  const expected = await extract(variableFont, options);
  await expect(pending).resolves.toStrictEqual(expected);
  await expect(cache.extract(variableFont, options)).resolves.toStrictEqual(expected);
  expect(entries()).toHaveLength(1);
});

test("separates ordered merge inputs and returns a fresh Buffer on hit", async () => {
  const { mergeFonts } = await importFontext();
  const expected = await mergeFonts(multiLookupFont, scriptsFont);
  const first = await cache.mergeFonts(multiLookupFont, scriptsFont);
  expect(first).toStrictEqual(expected);
  first.fill(0);
  await expect(cache.mergeFonts(multiLookupFont, scriptsFont)).resolves.toStrictEqual(expected);
  const reverse = await cache.mergeFonts(scriptsFont, multiLookupFont);
  expect(reverse).toStrictEqual(await mergeFonts(scriptsFont, multiLookupFont));
  expect(reverse).not.toStrictEqual(expected);
  expect(entries()).toHaveLength(2);
});

test("the same bytes share a key whether inputs alias each other or not", async () => {
  const first = await cache.mergeFonts(scriptsFont, scriptsFont);
  const hit = await cache.mergeFonts(scriptsFont, new Uint8Array(scriptsFont));
  expect(hit).toStrictEqual(first);
  expect(entries()).toHaveLength(1);
});

test("keys missing characters by text, options and font content", async () => {
  const { findMissingCodePoints } = cache;
  await expect(findMissingCodePoints(scriptsFont, "Ω\n")).resolves.toEqual([10]);
  await expect(
    findMissingCodePoints(scriptsFont, "Ω\n", { ignoreControls: true }),
  ).resolves.toEqual([]);
  await expect(findMissingCodePoints(scriptsFont, "Ω")).resolves.toEqual([]);
  await expect(findMissingCodePoints(variableFont, "Ω")).resolves.toEqual([0x03_a9]);
  expect(entries()).toHaveLength(4);
});

test("equal strings share a key without replacing unmatched UTF-16 surrogates", async () => {
  const text = "ABCDEFGHIJKLMNO0123456789ABCDEFGHIJKLMNO";
  await cache.findMissingCodePoints(scriptsFont, text);
  await cache.findMissingCodePoints(scriptsFont, `Ω${text}`.slice(1));
  expect(entries()).toHaveLength(1);
  await cache.findMissingCodePoints(scriptsFont, "\ud800");
  await cache.findMissingCodePoints(scriptsFont, "\ufffd");
  expect(entries()).toHaveLength(3);
});

test("skips transforms, custom options and failed calls, including a removed option", async () => {
  const { createFontCache } = await load();
  expect(() => createFontCache(" ")).toThrow("cacheDir");
  const transform = vi.fn<(bytes: Uint8Array) => Uint8Array>((bytes) => bytes);
  const base = { ...options, split: undefined, formats: ["ttf" as const] };
  await cache.extract(variableFont, { ...base, transform });
  await cache.extract(variableFont, { ...base, transform });
  await cache.extract(variableFont, Object.create({ ...base, transform }));
  await cache.extract(
    variableFont,
    Object.defineProperty({ ...base }, "transform", { value: transform }),
  );
  expect(transform).toHaveBeenCalledTimes(4);
  await expect(cache.extract(Buffer.of(0), base)).rejects.toThrow("too short");
  expect(fs.readdirSync(dir)).toEqual([]);
  await cache.extract(variableFont, base);
  await expect(
    cache.extract(variableFont, {
      ...base,
      transform() {
        throw new Error("hook failed");
      },
    }),
  ).rejects.toThrow("hook failed");
  const removed = { ...base, target: undefined };
  await expect(cache.extract(variableFont, removed)).rejects.toThrow("target was replaced");
  await expect(
    cache.extract(
      variableFont,
      Object.defineProperty({ ...base }, "withWhitespace", { value: false }),
    ),
  ).rejects.toThrow("withWhitespace was removed");
  await expect(
    cache.extract(variableFont, { ...base, axes: { wght: Number.NaN } }),
  ).rejects.toThrow("NaN");
  expect(entries()).toHaveLength(1);
});

test("recovers from swapped and truncated entries and unavailable storage", async () => {
  const { findMissingCodePoints } = cache;
  await findMissingCodePoints(scriptsFont, "Ω");
  const [first] = entries();
  await findMissingCodePoints(scriptsFont, "?");
  const second = entries().find((file) => file !== first);
  expect.assert(second);
  fs.copyFileSync(second, first);
  fs.truncateSync(second, 4);
  await expect(findMissingCodePoints(scriptsFont, "Ω")).resolves.toEqual([]);
  await expect(findMissingCodePoints(scriptsFont, "?")).resolves.toEqual([63]);
  expect(fs.readFileSync(first)).not.toStrictEqual(fs.readFileSync(second));
  expect(fs.statSync(second).size).toBeGreaterThan(32);
  const { createFontCache } = await load();
  await expect(createFontCache(first).findMissingCodePoints(scriptsFont, "Ω")).resolves.toEqual([]);
});

test("a failed rename cleans up only its own temporary file", async () => {
  const { findMissingCodePoints } = cache;
  await findMissingCodePoints(scriptsFont, "?");
  const [file] = entries();
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  fs.writeFileSync(`${file}.other.tmp`, "another writer");
  await expect(findMissingCodePoints(scriptsFont, "?")).resolves.toEqual([63]);
  expect(entries().toSorted()).toEqual([file, `${file}.other.tmp`]);
});

test("concurrent writers publish one complete entry", async () => {
  const calls = Array.from({ length: 5 }, () => cache.extract(variableFont, options));
  const results = await Promise.all(calls);
  expect(entries()).toHaveLength(1);
  for (const result of results) {
    expect(result).toStrictEqual(results[0]);
  }
  await expect(cache.extract(variableFont, options)).resolves.toStrictEqual(results[0]);
});
