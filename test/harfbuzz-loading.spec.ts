import { AsyncLocalStorage } from "node:async_hooks";
import { expect, test, vi } from "vitest";
import { importFontext, textFont } from "./setup";

const request = new AsyncLocalStorage<string>();
const loads: (string | undefined)[] = [];
const expectedContext = process.versions.node.startsWith("22.") ? undefined : "first";

vi.mock(import("harfbuzzjs"), (importOriginal) => {
  loads.push(request.getStore());
  return importOriginal();
});

function transform(id: string) {
  return async (bytes: Uint8Array) => {
    expect(request.getStore()).toBe(id);
    await Promise.resolve();
    expect(request.getStore()).toBe(id);
    if (id === "failed") {
      throw new Error("failed transform");
    }
    return bytes;
  };
}

test("loads HarfBuzz lazily and keeps concurrent transforms in their own requests", async () => {
  const { extract } = await importFontext();
  expect(loads).toEqual([]);
  const run = (id: string) =>
    request.run(id, () =>
      extract(textFont, {
        engine: "subset",
        characters: "AV",
        fontName: "Subset",
        formats: ["ttf"],
        transform: transform(id),
      }),
    );

  await Promise.all([
    expect(run("first")).resolves.toHaveProperty("ttf"),
    expect(run("failed")).rejects.toThrow("failed transform"),
  ]);
  await expect(run("warm")).resolves.toHaveProperty("ttf");
  expect(request.getStore()).toBeUndefined();
  expect(loads).toEqual([expectedContext]);
});

test("loads HarfBuzz in the caller context without Node builtin support", async () => {
  const previousLoads = loads.length;
  const nodeProcess = process;
  vi.resetModules();
  vi.doMock(import("harfbuzzjs"), (importOriginal) => {
    loads.push(request.getStore());
    return importOriginal();
  });
  vi.stubGlobal("process", {
    ...nodeProcess,
    versions: { ...nodeProcess.versions, node: "22.14.0" },
    getBuiltinModule: null,
  });

  try {
    const { loadHarfBuzz } = await import("../src/font/harfbuzz");
    expect(loads).toHaveLength(previousLoads);

    const outcome = await request.run("fallback", async () => ({
      harfBuzz: await loadHarfBuzz(),
      context: request.getStore(),
    }));
    expect(outcome.harfBuzz).toHaveProperty("Blob");
    expect(outcome.context).toBe("fallback");
    expect(loads.slice(previousLoads)).toHaveLength(1);
  } finally {
    vi.doUnmock("harfbuzzjs");
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
