import fs from "node:fs";
import path from "node:path";
import { TARGET_REMOVED, WITH_WHITESPACE_REMOVED } from "./extract";
import type { Flags } from "./cli-args";
import { type OptimizationConfig, resolveOptimizationOptions } from "./cli-optimization";
import { resolveSplit } from "./cli-split";
import type { Formats, MinifyOption } from "./types";
import type { AssetOptions } from "./assets";
export interface ConfigEntry
  extends OptimizationConfig, Omit<AssetOptions, "url" | "engine" | "fontName"> {
  scan?: string[];
  input?: string;
  output?: string;
  fontName?: string;
  ligatures?: string[];
  raws?: string[];
  unicodeRanges?: string[];
  characters?: string;
  ignoreControls?: boolean;
  preserveMetrics?: boolean;
  engine?: string;
  formats?: string[];
  safariFix?: boolean;
  split?: string;
  dryRun?: boolean;
  silent?: boolean;
}

interface ConfigFile extends ConfigEntry {
  batch?: ConfigEntry[];
}

export function findConfig(dir = process.cwd()): ConfigFile | null {
  while (true) {
    const configPath = path.join(dir, ".fontextrc.json");
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, "utf8"));
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return null;
}

export interface Job {
  inputPath: string;
  outputDir: string;
  fontName: string;
  extractOpts: MinifyOption;
  scan?: string[];
  assets: AssetOptions;
}
export function resolveEntry(entry: ConfigEntry, values: Flags, cliOverrides = true): Job {
  const input = cliOverrides ? (values.input ?? entry.input) : entry.input;
  const fontName = cliOverrides ? (values["font-name"] ?? entry.fontName) : entry.fontName;

  if (!input) {
    throw new Error("input is required");
  }
  if (!fontName) {
    throw new Error("fontName is required");
  }
  if ("target" in entry) {
    throw new Error(TARGET_REMOVED);
  }
  if ("withWhitespace" in entry) {
    throw new Error(WITH_WHITESPACE_REMOVED);
  }

  const ligatures =
    cliOverrides && values.ligatures ? values.ligatures.split(",") : (entry.ligatures ?? []);
  const raws = cliOverrides && values.raws ? values.raws.split(",") : (entry.raws ?? []);
  const unicodeRanges =
    cliOverrides && values["unicode-ranges"]
      ? values["unicode-ranges"].split(",")
      : (entry.unicodeRanges ?? []);
  const characters = cliOverrides ? (values.characters ?? entry.characters) : entry.characters;
  const engine = (cliOverrides ? (values.engine ?? entry.engine) : entry.engine) as
    | "icon"
    | "subset"
    | "convert"
    | undefined;

  const scan = (cliOverrides ? values.scan : undefined) ?? entry.scan;
  if (scan !== undefined && !Array.isArray(scan)) {
    throw new TypeError("scan must be a non-empty array of file patterns");
  }
  if (scan && engine && engine !== "icon") {
    throw new Error("scan is only available in the icon engine");
  }
  if (!scan && engine !== "convert") {
    const hasSelection =
      ligatures.length > 0 ||
      raws.length > 0 ||
      unicodeRanges.length > 0 ||
      (characters !== undefined && characters.length > 0);

    if (!hasSelection) {
      throw new Error("at least one of ligatures, raws, unicodeRanges, or characters is required");
    }
  }

  const inputPath = path.resolve(input);
  if (!fs.existsSync(inputPath)) {
    throw new Error(`file not found: ${inputPath}`);
  }

  const outputDir = path.resolve(
    cliOverrides && values.output !== "." ? (values.output ?? ".") : (entry.output ?? "."),
  );
  let formats: Formats[] | undefined;
  if (cliOverrides && values.formats) {
    formats = values.formats.split(",") as Formats[];
  } else if (entry.formats) {
    formats = entry.formats as Formats[];
  }
  const safariFix = (cliOverrides && values["safari-fix"]) || (entry.safariFix ?? false);
  const silent = (cliOverrides && values.silent) || (entry.silent ?? false);
  const optimization = resolveOptimizationOptions(entry, values, cliOverrides);
  const split = resolveSplit(entry.split, values.split, cliOverrides);
  const ignoreControls =
    (cliOverrides ? values["ignore-controls"] : undefined) ?? entry.ignoreControls;

  return {
    inputPath,
    outputDir,
    fontName,
    scan,
    assets: {
      fontName,
      engine,
      ...Object.fromEntries(
        (["css", "scss", "types", "sprite", "glyphs"] as const).map((key) => {
          const value = (cliOverrides ? values[key] : undefined) ?? entry[key];
          if (value !== undefined && typeof value !== "boolean") {
            throw new TypeError(`${key} must be a boolean`);
          }
          return [key, value];
        }),
      ),
    },
    extractOpts: {
      fontName,
      ligatures,
      raws,
      unicodeRanges,
      characters,
      preserveMetrics:
        (cliOverrides ? values["preserve-metrics"] : undefined) ?? entry.preserveMetrics,
      ...(ignoreControls === undefined ? {} : { ignoreControls }),
      engine,
      formats,
      safariFix,
      silent,
      ...optimization,
      split,
    },
  };
}
