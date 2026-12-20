import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli-run";

let dir: string;
const configPath = () => path.join(dir, ".fontextrc.json");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fontext-init-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true });
});

async function init(answers: string[]) {
  const input = new PassThrough();
  const rl = readline.createInterface({ input, terminal: false });
  vi.spyOn(readline, "createInterface").mockReturnValueOnce(rl);
  const closed = vi.fn<() => void>();
  rl.on("close", closed);
  const result = main(["--init"]);
  input.write(`${answers.join("\n")}\n`);
  await result;
  expect(closed).toHaveBeenCalledWith();
  return JSON.parse(fs.readFileSync(configPath(), "utf8"));
}

describe("interactive config", () => {
  it("uses the input basename and icon defaults with queued answers", async () => {
    await expect(init(["fonts/brand.ttf", "", "", ""])).resolves.toStrictEqual({
      input: "fonts/brand.ttf",
      fontName: "brand",
      engine: "icon",
      formats: ["woff2", "ttf"],
      ligatures: ["home", "search"],
    });
  });

  it("keeps an existing config by default", async () => {
    fs.writeFileSync(configPath(), '{"fontName":"original"}');
    await expect(init([""])).resolves.toStrictEqual({ fontName: "original" });
  });

  it("replaces a config on confirmation and trims a list of formats", async () => {
    fs.writeFileSync(configPath(), "{}");
    await expect(init(["Y", "", "text", "2", "3", "ttf, woff"])).resolves.toStrictEqual({
      input: "font.woff2",
      fontName: "text",
      engine: "subset",
      formats: ["ttf", "woff"],
      characters: "ABCabc0123",
    });
  });

  it("omits glyph selection for conversion and supports all formats", async () => {
    await expect(init(["", "", "3", "2"])).resolves.toStrictEqual({
      input: "font.woff2",
      fontName: "font",
      engine: "convert",
      formats: ["ttf", "eot", "woff", "woff2", "svg"],
    });
  });
});
