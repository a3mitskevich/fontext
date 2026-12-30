// One scenario per process, including a fresh process for a populated disk cache.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fingerprint, MiB } from "./bench-report.mjs";

const [name, mode, directory] = process.argv.slice(2);
const { file, text, donor, options, repeats } = JSON.parse(readFileSync(0, "utf8"));
const input = readFileSync(join("assets", file));
const second = donor && readFileSync(join("assets", donor));
if (name === "donor") {
  options.donor = { input: second };
}

// Observe only public Memory exports. Don't keep an instance alive just to measure it.
const memories = [];
for (const key of ["instantiate", "instantiateStreaming"]) {
  const instantiate = WebAssembly[key];
  WebAssembly[key] = async (...args) => {
    const result = await instantiate(...args);
    for (const value of Object.values((result.instance ?? result).exports)) {
      if (value instanceof WebAssembly.Memory) {
        memories.push(new WeakRef(value));
      }
    }
    return result;
  };
}

function snapshot() {
  const { heapUsed, external } = process.memoryUsage();
  const live = new Set(memories.map((ref) => ref.deref()).filter(Boolean));
  const wasmBytes = [...live].reduce((sum, memory) => sum + memory.buffer.byteLength, 0);
  return { heapUsed, external, wasmBytes: live.size > 0 ? wasmBytes : null };
}

function summarize(value) {
  if (name === "missing") {
    assert.deepEqual(value, [0x4f_a1, 0x68_3c]);
    return { missing: value };
  }
  if (name === "merge") {
    return { files: { "merged.ttf": fingerprint(value) } };
  }
  const files = {};
  if (name === "donor") {
    assert.deepEqual(value.report.coverage.fromDonor, [0x3_a9, 0x4_14]);
    assert.deepEqual(
      value.chunks.map((part) => part.script),
      ["latin", "greek", "cyrillic"],
    );
  }
  for (const part of [value, ...(value.chunks ?? [])]) {
    for (const format of options.formats) {
      files[`${part.script ?? "all"}.${format}`] = fingerprint(part[format]);
    }
  }
  return { files, coverage: value.report.coverage };
}

const start = performance.now();
const module = await import(mode === "off" ? "fontext" : "fontext/cache");
const api = mode === "off" ? module : module.createFontCache(directory);
const run = {
  missing: () => api.findMissingCodePoints(input, text),
  subset: () => api.extract(input, options),
  donor: () => api.extract(input, options),
  merge: () => api.mergeFonts(input, second),
}[name];
const row = { pid: process.pid, loadMs: performance.now() - start, before: snapshot() };
const times = [];
const count = mode === "empty" ? 0 : repeats;

// Keep the loop synchronous between API promises, including validation and memory checks.
for (let i = 0; i <= count; i++) {
  if (i % (name === "missing" ? 10 : 1) === 0) {
    const available = process.availableMemory();
    if (
      process.resourceUsage().maxRSS >= 512 * 1024 ||
      snapshot().wasmBytes >= 512 * MiB ||
      (available > 0 && available < 256 * MiB)
    ) {
      row.stopped = "memory guard";
      break;
    }
  }
  const begin = performance.now();
  const value = await run();
  const ms = performance.now() - begin;
  const result = summarize(value);
  if (i === 0) {
    row.firstMs = ms;
    row.first = snapshot();
    row.result = result;
  } else {
    assert.deepEqual(result, row.result, `${name} output changed on repeat ${i}`);
    times.push(ms);
  }
}
row.end = snapshot();
row.maxRssBytes = process.resourceUsage().maxRSS * 1024;
row.repeats = times.length;
row.totalRepeatMs = times.reduce((sum, ms) => sum + ms, 0);
times.sort((a, b) => a - b);
const mid = Math.floor(times.length / 2);
row.medianMs = times.length === 0 ? null : (times[mid] + times[times.length - 1 - mid]) / 2;
console.log(JSON.stringify(row));
