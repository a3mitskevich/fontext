import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, expect, test } from "vitest";
import { multiLookupFont, scriptsFont, ttfOriginalFont } from "./setup";

const cli = path.resolve(import.meta.dirname, "../dist/cli.js");
let cwd: string;
const file = (name: string) => path.join(cwd, name);
const args = ["-i", "font.ttf", "--engine", "subset", "-n", "Pair", "-c", "AΩ", "-f", "woff2"];
const run = (flags: string[], nodeFlags: string[] = [], env: NodeJS.ProcessEnv = process.env) =>
  execFileSync(process.execPath, [...nodeFlags, cli, "--json", ...flags], {
    cwd,
    encoding: "utf8",
    env,
  });

beforeEach(() => {
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), "fontext-cli-cache-"));
  fs.writeFileSync(file("font.ttf"), scriptsFont);
});

afterEach(() => {
  fs.rmSync(cwd, { recursive: true, force: true });
});

const expectCacheHelp = (help: string) => {
  const plainHelp = stripVTControlCharacters(help);
  expect(plainHelp).toContain("--cache ");
  expect(plainHelp).toContain("--cache-dir <dir>");
  expect(plainHelp).toContain("--no-cache");
  expect(plainHelp).toContain("cacheDir");
  expect(plainHelp).toContain("fontext-v1");
};

test("documents the opt-in flags and cleanup in colored --help", () => {
  const help = run(["--help"], [], { ...process.env, FORCE_COLOR: "1", NO_COLOR: "" });
  expect(stripVTControlCharacters(help)).not.toBe(help);
  expectCacheHelp(help);
});

test("documents the opt-in flags and cleanup in plain --help", () => {
  const help = run(["--help"], [], { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" });
  expect(stripVTControlCharacters(help)).toBe(help);
  expectCacheHelp(help);
});

test("reuses another process's result without running HarfBuzz or WOFF2 and recreates outputs", () => {
  const ordinary = run(args);
  expect(fs.readdirSync(cwd).toSorted()).toEqual(["Pair.woff2", "font.ttf"]);
  const expected = fs.readFileSync(file("Pair.woff2"));
  expect(run([...args, "--cache"])).toEqual(ordinary);
  fs.renameSync(file("font.ttf"), file("renamed.ttf"));
  fs.unlinkSync(file("Pair.woff2"));
  const renamed = ["-i", "renamed.ttf", ...args.slice(2), "--cache-dir", ".cache"];
  expect(run(renamed, ["--import=data:text/javascript,globalThis.WebAssembly=undefined"])).toEqual(
    ordinary,
  );
  expect(fs.readFileSync(file("Pair.woff2"))).toStrictEqual(expected);
  fs.writeFileSync(file("renamed.ttf"), multiLookupFont);
  expect(run(renamed)).not.toEqual(ordinary);
  expect(fs.readFileSync(file("Pair.woff2"))).not.toStrictEqual(expected);
  expect(fs.readdirSync(file(".cache/fontext-v1"))).toHaveLength(2);
});

test("shares the chosen directory across batch jobs and bypasses it for dry runs and --no-cache", () => {
  const config = {
    input: "font.ttf",
    engine: "subset",
    formats: ["ttf"],
    cacheDir: "shared",
    batch: [
      { fontName: "latin", characters: "A" },
      { fontName: "greek", characters: "Ω" },
    ],
  };
  fs.writeFileSync(file(".fontextrc.json"), JSON.stringify(config));
  const preview = run(["--dry-run"]);
  expect(fs.existsSync(file("latin.ttf"))).toBe(false);
  expect(fs.existsSync(file("shared"))).toBe(false);
  expect(run(["--no-cache"])).toEqual(preview);
  expect(fs.existsSync(file("shared"))).toBe(false);
  expect(run(["--cache-dir", "custom"])).toEqual(preview);
  expect(fs.readdirSync(file("custom/fontext-v1"))).toHaveLength(2);
  expect(run([])).toEqual(preview);
  expect(fs.readdirSync(file("shared/fontext-v1"))).toHaveLength(2);
});

test("a cache path cannot change which sources a glob matches", () => {
  fs.writeFileSync(file("font.ttf"), ttfOriginalFont);
  fs.mkdirSync(file("src"));
  fs.writeFileSync(file("src/a.html"), '"home"');
  const scan = [
    "-i",
    "font.ttf",
    "-n",
    "UI",
    "--scan",
    "src/**/*.html",
    "-f",
    "woff2",
    "-l",
    "add",
  ];
  const ordinary = run(scan);
  for (const flags of [[], ["--no-cache"], ["--dry-run"]]) {
    expect(run([...scan, "--cache-dir", "!cache", ...flags])).toEqual(ordinary);
  }
});

test("rescans each batch job and regenerates assets on a hit", () => {
  fs.writeFileSync(file("icons.ttf"), ttfOriginalFont);
  fs.writeFileSync(
    file(".fontextrc.json"),
    JSON.stringify({
      input: "icons.ttf",
      formats: ["ttf", "svg"],
      css: true,
      cacheDir: "src",
      batch: [
        { fontName: "all", scan: ["src/**/*"] },
        { fontName: "fixed", ligatures: ["search"] },
      ],
    }),
  );
  fs.mkdirSync(file("src"));
  fs.writeFileSync(file("src/view.html"), '"home"');
  const initial = run([]);
  fs.unlinkSync(file("all.css"));
  fs.writeFileSync(file("src/view.html"), '<i class="icon-home"></i>');
  expect(run(["--cache"])).toEqual(initial);
  expect(fs.readFileSync(file("all.css"), "utf8")).toContain(".icon-home");
  expect(fs.readdirSync(file("src/fontext-v1"))).toHaveLength(2);
  fs.writeFileSync(file("src/view.html"), '"add"');
  const changed = run([]);
  expect(changed).not.toEqual(initial);
  const css = fs.readFileSync(file("all.css"), "utf8");
  expect(css).toContain(".icon-add");
  expect(css).not.toContain(".icon-home");
  expect(fs.readdirSync(file("src/fontext-v1"))).toHaveLength(3);
  fs.symlinkSync(file("src"), file("alias"), "junction");
  expect(run(["--cache-dir", "alias"])).toEqual(changed);
  expect(run(["--cache-dir", file("other")])).toEqual(changed);
  expect(run(["--no-cache"])).toEqual(changed);
});
