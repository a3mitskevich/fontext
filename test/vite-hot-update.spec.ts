import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createServer } from "vite";
import { expect, test } from "vitest";
import { fontext } from "../src/vite";
import { ttfOriginalFont } from "./setup";

function hotUpdate(plugin: ReturnType<typeof fontext>) {
  const hot = plugin.hotUpdate;
  if (typeof hot !== "function") {
    throw new TypeError("Missing hotUpdate hook");
  }
  return hot;
}

test("refreshes virtual CSS only when the font or matching sources change", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fontext-dev-"));
  const file = (name: string) => path.join(root, name);
  const plugin = fontext({ input: "font.ttf", fontName: "icons", scan: ["*.txt"] });
  const hot = hotUpdate(plugin);
  const server = await createServer({
    root,
    plugins: [plugin],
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
    fs.writeFileSync(file("initial.txt"), '"home"');
    await expect(update("font.ttf", "update")).resolves.toBeUndefined();
    const first = await load();
    expect(first?.code).toContain(".icon-home");
    expect(first?.code).toContain("data:font/woff2;base64,");
    const css = environment.moduleGraph.getModuleById("\0virtual:fontext.css");
    expect(css).toBeDefined();
    await expect(update("other.js", "update")).resolves.toBeUndefined();
    await expect(update("other.js", "create")).resolves.toBeUndefined();
    await expect(update("font.ttf", "update")).resolves.toEqual([css]);

    fs.writeFileSync(file("next.txt"), '"search"');
    await expect(update("next.txt", "create")).resolves.toEqual([css]);
    const second = await load();
    expect(second?.code).toContain(".icon-search");
    fs.unlinkSync(file("initial.txt"));
    await expect(update("initial.txt", "delete")).resolves.toEqual([css]);
    const third = await load();
    expect(third?.code).not.toContain(".icon-home");
    expect(third?.code).toContain(".icon-search");
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true });
  }
});
