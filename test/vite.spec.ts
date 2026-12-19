import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { build } from "vite";
import { expect, test } from "vitest";
import type * as plugin from "../src/vite";
import { ttfOriginalFont } from "./setup";

const DIST = "../dist/vite.js";
const load = (): Promise<typeof plugin> =>
  process.env.TEST_TARGET === "dist" ? import(DIST) : import("../src/vite");

test("builds a virtual stylesheet with hashed, base-relative Vite assets", async () => {
  const { default: fontext } = await load();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fontext-build-"));
  const file = (name: string) => path.join(root, name);
  try {
    fs.writeFileSync(file("index.html"), '<script type="module" src="/main.js"></script>');
    fs.writeFileSync(file("main.js"), 'import "virtual:my-icons.css"');
    fs.writeFileSync(file("names.txt"), '"home"');
    fs.writeFileSync(file("source.ttf"), ttfOriginalFont);
    await build({
      root,
      base: "/docs/",
      configFile: false,
      logLevel: "silent",
      plugins: [
        fontext({
          input: "source.ttf",
          fontName: "Icons",
          moduleId: "virtual:my-icons.css",
          scan: ["*.txt"],
          ligatures: ["add"],
        }),
      ],
    });
    const assets = file("dist/assets");
    const files = fs.readdirSync(assets);
    const fonts = files.filter((name) => name.endsWith(".woff2"));
    expect(fonts).toHaveLength(1);
    expect(fonts[0]).toMatch(/^Icons-[-\w]+\.woff2$/u);
    const css = files.filter((name) => name.endsWith(".css"));
    expect(css).toHaveLength(1);
    const content = fs.readFileSync(path.join(assets, css[0]), "utf8");
    expect(content).toContain(`/docs/assets/${fonts[0]}`);
    expect(content).toContain(".icon-home");
    expect(content).toContain(".icon-add");
    expect(content).not.toContain("__VITE_ASSET__");
    const bytes = fs.readFileSync(path.join(assets, fonts[0]));
    expect(bytes.toString("ascii", 0, 4)).toBe("wOF2");
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});

test("requires a CSS module", async () => {
  const { fontext } = await load();
  expect(() =>
    fontext({ input: "font.ttf", fontName: "icons", moduleId: "virtual:icons" }),
  ).toThrow("must end in .css");
});
