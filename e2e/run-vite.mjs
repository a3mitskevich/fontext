/** Check actual style replacement in a Vite client without reloading the document. */
import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import fontext from "../dist/vite.js";

const root = await mkdtemp(path.join(os.tmpdir(), "fontext-vite-"));
const file = (name) => path.join(root, name);
const input = "icons.ttf";
const replaceFont = (name) => copyFile(new URL(`../assets/${name}`, import.meta.url), file(input));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
let server;
try {
  await replaceFont("font.ttf");
  await writeFile(file("names.txt"), '"home"');
  await writeFile(
    file("index.html"),
    '<i class="icon-home"></i><script type="module" src="/main.js"></script>',
  );
  await writeFile(file("main.js"), 'import "virtual:fontext.css";');
  server = await createServer({
    root,
    configFile: false,
    server: { host: "127.0.0.1", port: 0 },
    plugins: [fontext({ input, fontName: "Icons", scan: ["*.txt"] })],
  });
  await server.listen();
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.error(error));
  await page.goto(server.resolvedUrls.local[0]);
  const check = async (name) => {
    await page.waitForFunction(
      (icon) => {
        const element = document.querySelector("i");
        element.className = `icon-${icon}`;
        return getComputedStyle(element, "::before").content !== "none";
      },
      name,
      { timeout: 10_000 },
    );
    const loaded = await page.evaluate(async () => {
      const content = getComputedStyle(document.querySelector("i"), "::before").content;
      const faces = await document.fonts.load('48px "Icons"', content.slice(1, -1));
      return faces.length;
    });
    assert.equal(loaded, 1);
  };
  await check("home");
  await page.evaluate(() => {
    document.body.dataset.original = "yes";
  });
  await writeFile(file("names.txt"), '"search"');
  await check("search");
  await writeFile(file("extra.txt"), '"archive"');
  await check("archive");
  await rm(file("extra.txt"));
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector("i"), "::before").content === "none",
  );
  // Only the CFF source maps this ligature.
  await writeFile(file("names.txt"), '"search" "fi"');
  await check("search");
  await replaceFont("font-cff-features.otf");
  await check("fi");
  assert.equal(await page.locator("body").getAttribute("data-original"), "yes");
  console.log("Vite HMR passed", browser.version());
} finally {
  await browser.close();
  await server?.close();
  await rm(root, { recursive: true });
}
