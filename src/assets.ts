import type { Engine, ExtractedResult, GlyphMeta } from "./types";

export interface AssetOptions {
  fontName: string;
  /** Only icon fonts get ::before classes. */
  engine?: Engine;
  css?: boolean;
  scss?: boolean;
  types?: boolean;
  sprite?: boolean;
  glyphs?: boolean;
  /** Override the URL of a font file, e.g. when emitting bundler assets. */
  url?: (fileName: string, data: Buffer) => string;
}

const FONT_FORMATS = { woff2: "woff2", woff: "woff", ttf: "truetype" } as const;
const formats = ["woff2", "woff", "ttf"] as const;
const code = (text: string) => [...text].map((char) => char.codePointAt(0)?.toString(16)).join("-");
const escapeCss = (text: string) =>
  text.replaceAll(/[\p{Cc}"\\<#]/gu, (char) => `\\${code(char)} `);

function fontFaces(result: ExtractedResult, options: AssetOptions) {
  const fonts = result.chunks ?? [result];
  return fonts.map((font) => {
    const suffix = "script" in font ? `.${font.script}` : "";
    const range =
      "unicodeRange" in font && font.unicodeRange ? `\n  unicode-range: ${font.unicodeRange};` : "";
    const sources = formats.flatMap((format) => {
      const data = font[format];
      if (!data) {
        return [];
      }
      const file = `${options.fontName}${suffix}.${format}`;
      const url = options.url?.(file, data) ?? encodeURIComponent(file);
      const kind =
        format === "ttf" && data.toString("ascii", 0, 4) === "OTTO"
          ? "opentype"
          : FONT_FORMATS[format];
      return [`url("${escapeCss(url)}") format("${kind}")`];
    });
    if (sources.length === 0) {
      throw new Error("CSS output requires a WOFF2, WOFF or TTF font");
    }
    return `@font-face {\n  font-family: "${escapeCss(options.fontName)}";\n  src: ${sources.join(", ")};${range}\n}`;
  });
}

/** Use the same safe, case-insensitively unique identifiers for classes, symbols and files. */
function identifiers(meta: readonly GlyphMeta[]) {
  const used = new Set<string>();
  return meta.map((glyph) => {
    const base = /^[a-zA-Z0-9_-]{1,120}$/u.test(glyph.name)
      ? glyph.name
      : `u-${code(glyph.name).slice(0, 120)}`;
    let id = `icon-${base}`;
    for (let i = 2; used.has(id.toLowerCase()); i++) {
      id = `icon-${base}-${i}`;
    }
    used.add(id.toLowerCase());
    return { glyph, id };
  });
}

/** Generate relative filenames and text. The caller chooses where to write them. */
export function generateAssets(
  result: ExtractedResult,
  options: AssetOptions,
): Record<string, string> {
  const { fontName } = options;
  if (!fontName || /[/\\\p{Cc}:]/u.test(fontName) || fontName === "." || fontName === "..") {
    throw new Error("Asset fontName must be a non-empty filename without path separators");
  }
  const assets: Record<string, string> = {};
  const entries = identifiers(result.meta);
  if (options.css || options.scss) {
    const rules = fontFaces(result, options);
    const variables: string[] = [];
    if ((options.engine ?? "icon") === "icon") {
      for (const { glyph, id } of entries) {
        const content = escapeCss(glyph.unicode[0] ?? glyph.name);
        variables.push(`  "${id}": "${content}"`);
        rules.push(
          `.${id}::before { font-family: "${escapeCss(fontName)}"; content: "${content}"; }`,
        );
      }
    }
    const css = `${rules.join("\n")}\n`;
    if (options.css) {
      assets[`${fontName}.css`] = css;
    }
    if (options.scss) {
      assets[`${fontName}.scss`] =
        variables.length > 0 ? `$icons: (\n${variables.join(",\n")}\n);\n${css}` : css;
    }
  }
  if (options.types) {
    const names = [...new Set(result.meta.map((g) => g.name))].toSorted();
    assets[`${fontName}.d.ts`] =
      `export type IconName = ${names.map((n) => JSON.stringify(n)).join(" | ") || "never"};\n`;
  }
  if (options.sprite || options.glyphs) {
    const symbols = entries.map(({ glyph, id }) => {
      const box = /viewBox="(?<box>[-+\d.eE ]+)"/u.exec(glyph.svg)?.groups?.box;
      const path = /<path d="(?<path>[MLQCZ0-9eE.,+\s-]*)"/u.exec(glyph.svg)?.groups?.path;
      if (!box || path === undefined) {
        throw new Error(`Invalid SVG for ${id}`);
      }
      const body = `viewBox="${box}"><path d="${path}"/>`;
      if (options.glyphs) {
        assets[`${fontName}/${id}.svg`] = `<svg xmlns="http://www.w3.org/2000/svg" ${body}</svg>\n`;
      }
      return `  <symbol id="${id}" ${body}</symbol>`;
    });
    if (options.sprite) {
      assets[`${fontName}.sprite.svg`] =
        `<svg xmlns="http://www.w3.org/2000/svg">\n${symbols.join("\n")}\n</svg>\n`;
    }
  }
  return assets;
}
