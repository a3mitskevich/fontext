import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "vite";
import extract from "./extract";
import { cachePaths } from "./cache-dir";
import { generateAssets } from "./assets";
import { scanFiles, sourceFiles } from "./scan-files";
import type { IconOption } from "./types";

export interface FontextPluginOptions extends IconOption {
  /** Input font and optional source globs, relative to the Vite root. */
  input: string;
  scan?: string[];
  /** Reuse extraction results across builds in this directory relative to the Vite root. */
  cacheDir?: string;
  /** Override when using multiple plugins in one build. Keep the .css extension. */
  moduleId?: string;
}

/** Import virtual:fontext.css for icon classes and a generated @font-face. */
export function fontext({
  input,
  scan,
  cacheDir,
  moduleId = "virtual:fontext.css",
  ...options
}: FontextPluginOptions): Plugin {
  if (!moduleId.endsWith(".css")) {
    throw new Error("fontext moduleId must end in .css");
  }
  const id = `\0${moduleId}`;
  let root: string;
  let entries: string | undefined;
  let run = extract;
  let build = false;
  let font: string;
  let sources = new Set<string>();
  return {
    name: "fontext",
    enforce: "pre",
    async configResolved(config) {
      root = config.root;
      font = path.resolve(root, input);
      if (cacheDir !== undefined) {
        const paths = cachePaths(cacheDir, root);
        const { createFontCache } = await import("./cache");
        entries = paths.entries;
        run = createFontCache(paths.parent).extract;
      }
      build = config.command === "build";
    },
    resolveId(source) {
      return source === moduleId ? id : null;
    },
    async load(request) {
      if (request !== id) {
        return null;
      }
      this.addWatchFile(font);
      const content = await readFile(font);
      const selection = scan ? await scanFiles(content, options, scan, root, entries) : undefined;
      sources = new Set(selection?.files.map((file) => path.resolve(file)));
      for (const file of sources) {
        this.addWatchFile(file);
      }
      const result = await run(content, {
        formats: ["woff2"],
        ...(selection?.option ?? options),
      });
      const { fontName } = options;
      const assets = generateAssets(result, {
        fontName,
        css: true,
        url: (name, data) => {
          if (!build) {
            return `data:font/${path.extname(name).slice(1)};base64,${data.toString("base64")}`;
          }
          // Vite resolves the asset reference relative to the final CSS file, including base and hashes.
          const ref = this.emitFile({ type: "asset", name, source: data });
          return `__VITE_ASSET__${ref}__`;
        },
      });
      return assets[`${fontName}.css`];
    },
    async hotUpdate({ file, modules, type }) {
      const css = this.environment.moduleGraph.getModuleById(id);
      if (!css) {
        return;
      }
      const changed = path.resolve(file);
      if (changed !== font && !sources.has(changed)) {
        if (type !== "create" || !scan || path.dirname(changed) === entries) {
          return;
        }
        const matches = await sourceFiles(scan, root, entries);
        if (!matches.some((match) => path.resolve(match) === changed)) {
          return;
        }
      }
      this.environment.moduleGraph.invalidateModule(css);
      return [...new Set([...modules, css])];
    },
  };
}

export default fontext;
