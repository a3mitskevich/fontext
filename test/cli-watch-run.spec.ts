import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli-run";
import { watchInputs } from "../src/cli-watch";

vi.mock(import("../src/cli-watch"));
const input = path.resolve(import.meta.dirname, "../assets/font.ttf");
let dir: string;
const file = (name: string) => path.join(dir, name);
const watch = (...args: string[]) =>
  main(["-i", input, "-n", "icons", "-o", dir, "-f", "ttf", "--scan", "*.txt", "--watch", ...args]);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fontext-watch-run-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  fs.writeFileSync(file("view.txt"), '"home"');
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true });
});

describe("watch command", () => {
  it("watches the font and scanned files and reports the new selection as JSON", async () => {
    const key = file(`fontext-v1/${"a".repeat(64)}`);
    fs.mkdirSync(file("fontext-v1"));
    fs.writeFileSync(key, '"search"');
    fs.writeFileSync(`${key}.html`, '"home"');
    await watch("--json", "--cache-dir", "!cache", "--scan", "fontext-v1/*");
    const [paths, run] = vi.mocked(watchInputs).mock.calls[0];
    expect(paths).toStrictEqual([input, `${key}.html`, file("view.txt")]);
    fs.writeFileSync(file("view.txt"), '"home" "add"');
    await run();
    fs.writeFileSync(file("view.txt"), '"home"');
    await run();
    const counts = vi.mocked(console.log).mock.calls.map(([json]) => JSON.parse(json).glyphs);
    expect(counts).toStrictEqual([1, 2, 1]);
    expect(fs.readdirSync(file("!cache/fontext-v1"))).toHaveLength(2);
  });

  it("announces each rebuild and reports errors in text mode", async () => {
    await watch();
    const [, run, fail] = vi.mocked(watchInputs).mock.calls[0];
    fail(new Error("Cannot read font"));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("Cannot read font"));
    await run();
    const output = vi.mocked(console.log).mock.calls.flat().join("\n");
    expect(output.split("Watching ")).toHaveLength(3);
  });

  it("writes the updated font quietly in silent mode", async () => {
    await watch("--silent");
    const [, run] = vi.mocked(watchInputs).mock.calls[0];
    const before = fs.readFileSync(file("icons.ttf"));
    fs.writeFileSync(file("view.txt"), '"add"');
    await run();
    expect(fs.readFileSync(file("icons.ttf"))).not.toStrictEqual(before);
    expect(console.log).not.toHaveBeenCalled();
  });
});
