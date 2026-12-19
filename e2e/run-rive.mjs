/** Compare WebGL2 frames from the real Rive runtime. Only the pinned upstream scene is fetched. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import extract from "../dist/index.js";
import { buildVariableFont } from "../scripts/make-variable-fixture.mjs";

const sceneUrl =
  "https://raw.githubusercontent.com/rive-app/rive-wasm/7801e6a38e0c5ad1ebd8671cb2d8491fca29200e/js/test/assets/fallback_fonts_test.riv";
async function fetchScene() {
  const response = await fetch(sceneUrl);
  if (!response.ok) {
    throw new Error(`Scene download failed (${response.status})`);
  }
  return Buffer.from(await response.arrayBuffer());
}
const sceneBytes = process.env.RIVE_SCENE
  ? await readFile(process.env.RIVE_SCENE)
  : await fetchScene();
assert.equal(
  createHash("sha256").update(sceneBytes).digest("hex"),
  "a0a8f2b6aeabb2918610f6f48fc1fa8c101bb37517848e8b117215da6c67a5e6",
);
const file = (name) => readFile(new URL(`../assets/${name}`, import.meta.url));
const options = { fontName: "test", engine: "subset", preset: "outline-render", formats: ["ttf"] };
const location = { wght: 700, wdth: 75 };
const pinned = await extract(await file("font-variable.ttf"), {
  ...options,
  characters: "AVa",
  axes: location,
});
const scripts = await extract(await file("font-scripts.ttf"), {
  ...options,
  characters: "AΩД",
  split: "scripts",
});
const fallbackFonts = scripts.chunks.map(({ script, codePoints, ttf }) => ({
  script,
  codePoints,
  bytes: [...ttf],
}));
const primary = scripts.chunks.find(({ script }) => script === "latin").ttf;
const blank = await extract(await file("font-scripts.ttf"), {
  ...options,
  characters: "A",
  notdefOutline: false,
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.error(error));

  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/rive.wasm") {
      return route.fulfill({
        path: fileURLToPath(import.meta.resolve("@rive-app/webgl2/rive.wasm")),
        contentType: "application/wasm",
      });
    }
    return route.fulfill({ contentType: "text/html", body: "<body></body>" });
  });
  await page.goto("http://localhost/");
  await page.addScriptTag({ path: fileURLToPath(import.meta.resolve("@rive-app/webgl2")) });
  const result = await page.evaluate(
    async ({ scene, fonts, chunks }) => {
      const { Rive, RuntimeLoader, RiveFont, decodeFont } = globalThis.rive;
      RuntimeLoader.setWasmUrl("http://localhost/rive.wasm");
      RuntimeLoader.setWasmFallbackUrl(null);
      const fallbacks = await Promise.all(
        chunks.map(async ({ script, codePoints, bytes }) => ({
          script,
          codePoints: new Set(codePoints),
          font: await decodeFont(new Uint8Array(bytes)),
        })),
      );
      const calls = [];
      async function render(key, text, fallback = false) {
        RiveFont.setFallbackFontCallback(
          fallback
            ? (point) => {
                const matches = fallbacks.filter(({ codePoints }) => codePoints.has(point));
                if (matches.length > 0) {
                  calls.push([point, matches.map(({ script }) => script)]);
                }
                return matches.map(({ font }) => font);
              }
            : null,
        );
        const canvas = document.createElement("canvas");
        canvas.width = 1024;
        canvas.height = 768;
        document.body.append(canvas);
        let loaded = false;
        const view = await new Promise((resolve, reject) => {
          const instance = new Rive({
            canvas,
            buffer: new Uint8Array(scene).buffer,
            autoplay: false,
            autoBind: false,
            useOffscreenRenderer: true,
            assetLoader(asset) {
              if (!asset.isFont) {
                return false;
              }
              asset.decode(new Uint8Array(fonts[key]));
              loaded = true;
              return true;
            },
            onLoad: () => resolve(instance),
            onLoadError: () => reject(new Error("Cannot load the Rive scene")),
          });
          setTimeout(() => reject(new Error("Rive load timed out")), 10_000);
        });
        try {
          if (!loaded) {
            throw new Error("Missing font asset");
          }
          const model = view.defaultViewModel().defaultInstance();
          view.bindViewModelInstance(model);
          model.string("text").value = text;
          for (let i = 0; i < 3; i++) {
            view.drawFrame();
            await new Promise((resolve) => {
              requestAnimationFrame(resolve);
            });
          }
          const copy = document.createElement("canvas");
          copy.width = canvas.width;
          copy.height = canvas.height;
          const ctx = copy.getContext("2d");
          ctx.drawImage(canvas, 0, 0);
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          return pixels;
        } finally {
          view.cleanup();
          canvas.remove();
          RiveFont.setFallbackFontCallback(null);
        }
      }
      const reference = await render("reference", "AVa");
      const instance = await render("pinned", "AVa");
      const regular = await render("regular", "AVa");
      const full = await render("full", "AΩД");
      const split = await render("primary", "AΩД", true);
      const missing = await render("primary", "AΩД");
      const empty = await render("blank", "AΩД");
      for (const { font } of fallbacks) {
        font.unref();
      }
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- evaluated in the browser
      const diff = (a, b) => a.reduce((sum, v, i) => sum + Number(v !== b[i]), 0);
      return {
        calls,
        matches: diff(instance, reference),
        changed: diff(regular, reference),
        fallback: diff(full, split),
        missing: diff(missing, split),
        box: diff(missing, empty),
      };
    },
    {
      scene: [...sceneBytes],
      chunks: fallbackFonts,
      fonts: {
        reference: [...buildVariableFont({ location })],
        pinned: [...pinned.ttf],
        regular: [...buildVariableFont({ location: { wght: 400, wdth: 100 } })],
        full: [...scripts.ttf],
        primary: [...primary],
        blank: [...blank.ttf],
      },
    },
  );
  console.log("Rive WebGL2", browser.version(), result);
  for (const [text, script] of [
    ["Ω", "greek"],
    ["Д", "cyrillic"],
  ]) {
    assert.ok(
      result.calls.some(
        ([point, selected]) => point === text.codePointAt(0) && selected.includes(script),
      ),
    );
  }
  assert.equal(result.matches, 0, "pinned instance vs hand-built reference");
  assert.equal(result.fallback, 0, "script fallbacks vs unsplit font");
  for (const key of ["changed", "missing", "box"]) {
    assert.ok(result[key] > 0, key);
  }
} finally {
  await browser.close();
}
