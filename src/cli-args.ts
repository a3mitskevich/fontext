import { parseArgs } from "node:util";
import { Format } from "./types";
export const VALID_FORMATS = Object.values(Format);
export function parseFlags(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      input: { type: "string", short: "i" },
      output: { type: "string", short: "o", default: "." },
      "font-name": { type: "string", short: "n" },
      scan: { type: "string", multiple: true },
      css: { type: "boolean" },
      scss: { type: "boolean" },
      types: { type: "boolean" },
      sprite: { type: "boolean" },
      glyphs: { type: "boolean" },
      ligatures: { type: "string", short: "l" },
      raws: { type: "string", short: "r" },
      "unicode-ranges": { type: "string", short: "u" },
      characters: { type: "string", short: "c" },
      "preserve-metrics": { type: "boolean" },
      "ignore-controls": { type: "boolean" },
      engine: { type: "string" },
      formats: { type: "string", short: "f" },
      "safari-fix": { type: "boolean", default: false },
      preset: { type: "string" },
      hinting: { type: "boolean" },
      "layout-features": { type: "string" },
      "name-ids": { type: "string" },
      "name-languages": { type: "string" },
      "drop-tables": { type: "string" },
      "keep-tables": { type: "string" },
      "glyph-names": { type: "boolean" },
      desubroutinize: { type: "boolean" },
      "notdef-outline": { type: "boolean" },
      axes: { type: "string" },
      rename: { type: "boolean" },
      "rename-family": { type: "string" },
      "rename-style": { type: "string" },
      split: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      "cache-dir": { type: "string" },
      cache: { type: "boolean" },
      silent: { type: "boolean", short: "s", default: false },
      json: { type: "boolean", short: "j", default: false },
      watch: { type: "boolean", default: false },
      init: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
    strict: true,
    // --no-hinting, --no-glyph-names, --no-desubroutinize, --no-notdef-outline
    allowNegative: true,
  });

  return values;
}
export type Flags = ReturnType<typeof parseFlags>;
