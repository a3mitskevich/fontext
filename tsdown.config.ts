import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { defineConfig, type UserConfig } from "tsdown";

// Include unreleased changes too. The CLI and the Node entries share the same disk cache.
const revision = createHash("sha256").update(readFileSync("package.json"));
for (const file of readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".ts"))
  .toSorted()) {
  revision.update(file).update(readFileSync(`src/${file}`));
}

// ESM only; with "type": "module" the output keeps plain .js / .d.ts names
const shared: UserConfig = {
  tsconfig: "./tsconfig.lib.json",
  format: "esm",
  fixedExtension: false,
  define: { FONTEXT_CACHE_REVISION: JSON.stringify(revision.digest("hex")) },
};

export default defineConfig([
  {
    ...shared,
    entry: ["src/index.ts", "src/vite.ts", "src/cache.ts"],
    dts: true,
    clean: true,
  },
  {
    ...shared,
    entry: ["src/browser.ts"],
    platform: "neutral",
    dts: true,
    clean: false,
  },
  {
    ...shared,
    entry: ["src/cli.ts"],
    banner: { js: "#!/usr/bin/env node" },
    dts: false,
    clean: false,
  },
]);
