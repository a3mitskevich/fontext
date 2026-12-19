import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseFlags } from "../src/cli-args";
import { findConfig, resolveEntry } from "../src/cli-config";
import { main } from "../src/cli-run";
import { watchInputs } from "../src/cli-watch";
import { scanFiles } from "../src/scan-files";
import { extract, ttfOriginalFont } from "./setup";

const input = path.resolve(import.meta.dirname, "../assets/font.ttf");
const fontName = "icons";
const icons = { input, fontName, ligatures: ["home"] };
const logOutput = () => vi.spyOn(console, "log").mockImplementation(() => {});
let dir: string;
const file = (name: string) => path.join(dir, name);
const config = (data: unknown) => fs.writeFileSync(file(".fontextrc.json"), JSON.stringify(data));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fontext-modules-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true });
});

describe("CLI modules", () => {
  it("finds config up the tree and applies flags only to a single job", () => {
    config(icons);
    expect(findConfig(file("nested"))).toStrictEqual(icons);
    const flags = parseFlags([
      "-l",
      "search,add",
      "-u",
      "U+E88A",
      "-r",
      "x,y",
      "--preserve-metrics",
      "--scan",
      "*.ts",
      "--scan",
      "*.html",
      "--css",
    ]);
    const job = resolveEntry(icons, flags);
    expect(job.extractOpts).toMatchObject({
      ligatures: ["search", "add"],
      unicodeRanges: ["U+E88A"],
      raws: ["x", "y"],
      preserveMetrics: true,
    });
    expect(job.scan).toStrictEqual(["*.ts", "*.html"]);
    expect(job.assets.css).toBe(true);
    expect(resolveEntry(icons, flags, false).extractOpts).toMatchObject({ ligatures: ["home"] });
  });

  it.each([
    [{}, "input is required"],
    [{ input }, "fontName is required"],
    [{ input, fontName }, "at least one"],
    [{ ...icons, engine: "convert", scan: ["*.txt"] }, "icon engine"],
    [{ ...icons, input: "missing.ttf" }, "file not found"],
    [{ ...icons, css: "yes" }, "css must be a boolean"],
    [{ ...icons, target: "web" }, "target was replaced"],
    [{ ...icons, withWhitespace: true }, "withWhitespace was removed"],
  ] as const)("validates %j", (entry, message) => {
    expect(() => resolveEntry(entry as typeof icons, parseFlags([]))).toThrow(message);
  });

  it("reports all sidecars before writing them and retains explicit dynamic names", async () => {
    fs.writeFileSync(file("src.txt"), '"search" "search"');
    fs.writeFileSync(file("view.html"), "<i>add</i>");
    const args = [
      "-i",
      input,
      "-o",
      file("out"),
      "-n",
      fontName,
      "-l",
      "home",
      "--preserve-metrics",
      "--scan",
      "*.txt",
      "--scan",
      "*.html",
      "-f",
      "woff2",
      "--css",
      "--scss",
      "--types",
      "--sprite",
      "--glyphs",
      "--json",
    ];
    const log = logOutput();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await main([...args, "--dry-run", "--watch", "--silent"]);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(fs.existsSync(file("out"))).toBe(false);
    await main(args);
    expect(log.mock.calls[0]).toStrictEqual(log.mock.calls[1]);
    const report = JSON.parse(log.mock.calls[1][0]);
    expect(report.assets).toHaveLength(7);
    expect(report.glyphs).toBe(3);
    for (const asset of report.assets) {
      expect(fs.statSync(asset.path).size).toBe(asset.size);
    }
    expect(fs.readFileSync(file("out/icons.css"), "utf8")).toContain(".icon-home");
    const result = await extract(ttfOriginalFont, {
      fontName,
      ligatures: ["home", "add", "search"],
      formats: ["woff2"],
      preserveMetrics: true,
    });
    expect(fs.readFileSync(file("out/icons.woff2"))).toStrictEqual(result.woff2);
  });

  it("combines batch defaults, scans, and script chunks", async () => {
    config({
      output: dir,
      formats: ["woff2"],
      css: true,
      batch: [
        { input, fontName, scan: ["*.txt"], preserveMetrics: true },
        {
          input: path.join(path.dirname(input), "font-scripts.ttf"),
          engine: "subset",
          fontName: "text",
          characters: "AV1ΩД",
          split: "scripts",
        },
      ],
    });
    fs.writeFileSync(file("src.txt"), '"home"');
    const log = logOutput();
    await main(["-j"]);
    const reports = JSON.parse(log.mock.calls[0][0]);
    expect(reports[0].glyphs).toBe(1);
    expect(reports[1].chunks).toHaveLength(3);
    expect(fs.readFileSync(file("text.css"), "utf8")).toContain("text.greek.woff2");
  });

  it("reports axes, assets and help in plain text", async () => {
    const log = logOutput();
    await main([
      "-i",
      path.join(path.dirname(input), "font-variable.ttf"),
      "-n",
      "test",
      "--engine",
      "subset",
      "-c",
      "AV",
      "--axes",
      "wght=700",
      "--css",
      "--dry-run",
    ]);
    await main(["--help"]);
    await main(["--version"]);
    const text = log.mock.calls.flat().join("\n");
    expect(text).toContain("wght=700 pinned");
    expect(text).toContain("test.css");
    expect(text).toContain("--preserve-metrics");
  });

  it("rejects empty patterns and an empty selection", async () => {
    await expect(scanFiles(ttfOriginalFont, { fontName }, [], dir)).rejects.toThrow("non-empty");
    await expect(scanFiles(ttfOriginalFont, { fontName }, ["*.txt"], dir)).rejects.toThrow(
      "No icons found",
    );
    const selection = await scanFiles(ttfOriginalFont, icons, ["*.txt"], dir);
    expect(selection.option.ligatures).toStrictEqual(["home"]);
  });

  it("recovers after a failed rebuild and survives atomic saves", async () => {
    const pathToSource = file("source.txt");
    fs.writeFileSync(pathToSource, "one");
    const run = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("broken"))
      .mockResolvedValue();
    const report = vi.fn<(error: Error) => void>();
    const close = watchInputs([pathToSource], run, report);
    try {
      fs.writeFileSync(pathToSource, "two");
      await vi.waitFor(() => expect(report).toHaveBeenCalledWith(new Error("broken")), {
        timeout: 5000,
      });
      fs.writeFileSync(file("tmp"), "three");
      fs.renameSync(file("tmp"), pathToSource);
      await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2), { timeout: 5000 });
    } finally {
      close();
    }
  });
});
