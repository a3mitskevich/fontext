import fs from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { createServer } from "vite";
import { expect, test } from "vitest";
import type * as pluginApi from "../src/vite";
import { ttfOriginalFont } from "./setup";

const DIST = "../dist/vite.js";
const loadPlugin = (): Promise<typeof pluginApi> =>
  process.env.TEST_TARGET === "dist" ? import(DIST) : import("../src/vite");

function hotUpdate(plugin: ReturnType<typeof pluginApi.fontext>) {
  const hot = plugin.hotUpdate;
  if (typeof hot !== "function") {
    throw new TypeError("Missing hotUpdate hook");
  }
  return hot;
}

test("refreshes virtual CSS only when the font or matching sources change", async () => {
  const { fontext } = await loadPlugin();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fontext-dev-"));
  const file = (name: string) => path.join(root, name);
  const plugin = fontext({
    input: "font.ttf",
    fontName: "icons",
    scan: ["src/**/*"],
    cacheDir: "src",
  });
  const hot = hotUpdate(plugin);
  const peer = fontext({
    input: "font.ttf",
    fontName: "peer",
    moduleId: "virtual:peer.css",
    scan: ["src/**/*"],
    formats: ["ttf", "svg"],
    cacheDir: "src/second",
  });
  const server = await createServer({
    root,
    plugins: [plugin, peer],
    configFile: false,
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, watch: null, hmr: false },
  });
  try {
    const environment = server.environments.client;
    const context = { environment } as ThisParameterType<typeof hot>;
    const update = (name: string, type: "update" | "create" | "delete") =>
      Promise.resolve(
        hot.call(context, {
          type,
          file: file(name),
          timestamp: Date.now(),
          modules: [],
          server,
          read: () => fs.readFileSync(file(name), "utf8"),
        }),
      );
    const load = () => environment.transformRequest("virtual:fontext.css");
    fs.writeFileSync(file("font.ttf"), ttfOriginalFont);
    fs.mkdirSync(file("src"));
    fs.writeFileSync(file("src/initial.txt"), '"home"');
    await expect(update("font.ttf", "update")).resolves.toBeUndefined();
    const first = await load();
    expect(first?.code).toContain(".icon-home");
    expect(first?.code).toContain("data:font/woff2;base64,");
    const css = environment.moduleGraph.getModuleById("\0virtual:fontext.css");
    expect(css).toBeDefined();
    await expect(update("other.js", "update")).resolves.toBeUndefined();
    await expect(update("other.js", "create")).resolves.toBeUndefined();
    const cache = "src/fontext-v1";
    await environment.transformRequest("virtual:peer.css");
    const [key] = fs.readdirSync(file("src/second/fontext-v1"));
    const entry = `src/second/fontext-v1/${key}`;
    const temp = `${entry}.${randomUUID()}.tmp`;
    await expect(update(entry, "create")).resolves.toBeUndefined();
    fs.writeFileSync(file(temp), '"add"');
    await expect(update(temp, "create")).resolves.toBeUndefined();
    await expect(update("font.ttf", "update")).resolves.toEqual([css]);

    fs.writeFileSync(file("src/next.txt"), '"search"');
    await expect(update("src/next.txt", "create")).resolves.toEqual([css]);
    const second = await load();
    expect(second?.code).toContain(".icon-search");
    expect(second?.code).not.toContain(".icon-add");
    await expect(update(entry, "update")).resolves.toBeUndefined();
    fs.unlinkSync(file(temp));
    await expect(update(temp, "delete")).resolves.toBeUndefined();
    fs.unlinkSync(file("src/initial.txt"));
    await expect(update("src/initial.txt", "delete")).resolves.toEqual([css]);
    const third = await load();
    expect(third?.code).not.toContain(".icon-home");
    expect(third?.code).toContain(".icon-search");
    fs.writeFileSync(file("src/next.txt"), '"home"');
    await expect(update("src/next.txt", "update")).resolves.toEqual([css]);
    const restored = await load();
    expect(restored?.code).toEqual(first?.code);
    expect(fs.readdirSync(file(cache))).toHaveLength(3);
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true });
  }
});
