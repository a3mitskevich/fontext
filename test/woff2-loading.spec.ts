import { expect, test, vi } from "vitest";
import { extract, scriptsFont } from "./setup";

const codec = vi.hoisted(() => ({ loaded: false }));
vi.mock(import("wawoff2"), (original) => {
  codec.loaded = true;
  return original();
});

test("loads the WOFF2 WebAssembly modules only when needed", async () => {
  const options = { engine: "subset" as const, fontName: "Subset", characters: "A" };
  await extract(scriptsFont, { ...options, formats: ["ttf"] });
  expect(codec.loaded).toBe(false);
  await extract(scriptsFont, { ...options, formats: ["woff2"] });
  expect(codec.loaded).toBe(true);
});
