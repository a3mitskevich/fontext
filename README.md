<p align="center">
  <img src="assets/logo.png" alt="Fontext" width="400" />
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/fontext"><img src="https://img.shields.io/npm/v/fontext" alt="npm version" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/npm/l/fontext" alt="license" /></a>
  <a href="./package.json"><img src="https://img.shields.io/node/v/fontext" alt="node" /></a>
  <a href="https://codecov.io/gh/a3mitskevich/fontext"><img src="https://codecov.io/gh/a3mitskevich/fontext/graph/badge.svg" alt="coverage" /></a>
</p>

Extract glyphs from fonts and generate optimized, minimal font files.

Choose an engine for the job.

- **Icon** (default) builds a static font from selected outlines. Use it for icon names, raw characters and code points.
- **Subset** keeps selected characters or ligatures in the source font, including OpenType layout and variable axes.
- **Convert** re-encodes all mapped characters. It needs no glyph selection.

For game text, start with [Small fonts for Rive and PixiJS](#small-fonts-for-rive-and-pixijs).

## Why Fontext?

Icon fonts often contain 1000+ glyphs. Text fonts ship entire alphabets when you only need a subset. Fontext solves
both:

- **Extract by ligature** — pass ligature names like `"home"`, `"search"`, `"menu"` (icon engine)
- **Extract by raw unicode** — pass the actual unicode character and Fontext resolves the ligature automatically (icon
  engine)
- **Subset by characters** — pass `"ABCabc0123"` to keep only those characters (subset engine)
- **Subset by unicode range** — pass `U+0400-U+04FF` for Cyrillic (icon and subset)
- **Subset by ligature** — pass `"home"` to keep that icon and its letters (subset engine). Selecting
  ligatures alone avoids pulling in every other icon the letters can spell
- **Multiple output formats** — SVG, TTF, WOFF, WOFF2, EOT
- **Preserves font features** — subset engine keeps kerning, hinting, GSUB/GPOS via HarfBuzz; pairs of a legacy
  `kern` table are kept only for the glyphs that stay in the font, and `warnings` tells when some of it can't be kept
- **Glyph metadata** — get name, unicode mappings, and SVG path data for each extracted glyph
- **Reproducible output** — identical input produces byte-identical fonts, so content-hashed asset names stay stable
  between builds
- **Presets** — `web-font` keeps hinting for browser text. `outline-render` removes it for runtimes
  that draw outlines. Both trim layout features and names. See [Presets and optimization options](#presets-and-optimization-options).
- **Variable fonts** — pin or narrow axes such as `wght` and name the instance after its weight (see
  [Variable fonts](#variable-fonts))
- **Static geometry** — use `preset: "geometry"` with `subset` for renderers that place outlines
  by advance width alone
- **[Combine TrueType fonts](#combining-truetype-fonts)** — merge two fonts in order, or fill gaps
  in a subset from a donor font
- **Coverage** — find the characters of a text a font lacks before subsetting it, and a warning when a subset misses
  some

## Installation

```bash
npm install fontext
```

Requires Node.js 22.13 or later. The package is ESM only; CommonJS code can still load it with
`require("fontext")`, which Node supports for ES modules since 22.13 without warnings.

## CLI

```bash
npx fontext -i material-icons.woff2 -n my-icons -l home,search,menu -f woff2,ttf -o ./fonts
```

| Flag                                | Description                                                      |
| ----------------------------------- | ---------------------------------------------------------------- |
| `-i, --input`                       | Path to the font file (required)                                 |
| `-n, --font-name`                   | Name for the output font (required)                              |
| `--engine`                          | `icon` (default), `subset` or `convert`                          |
| `-c, --characters`                  | Characters to keep with `subset`                                 |
| `--scan`                            | Find icons in a source glob, repeat for more patterns            |
| `--preserve-metrics`                | Keep the original icon scale, advances and line metrics          |
| `--css`, `--scss`                   | Write stylesheets, including icon classes for `icon`             |
| `--types`                           | Write a declaration file exporting `IconName`                    |
| `--sprite`, `--glyphs`              | Write an SVG sprite or a directory of individual SVGs            |
| `--safari-fix`                      | Patch OS/2 and hhea vertical metrics                             |
| `--dry-run`                         | Preview files and sizes without writing them                     |
| `--cache`                           | Reuse results across runs in `.cache` or the configured directory |
| `--cache-dir <dir>`                 | Enable the [disk cache](#disk-cache) in a trusted directory       |
| `--no-cache`                        | Skip cache reads and writes for this run                         |
| `-s, --silent`, `-j, --json`        | Suppress output or print a JSON report                           |
| `--watch`                           | Rebuild one job on font or matched source file edits             |
| `--init`                            | Create `.fontextrc.json` interactively                           |
| `-h, --help`, `-v, --version`       | Show the options or version                                      |
| `-l, --ligatures`                   | Comma-separated ligature names                                   |
| `-r, --raws`                        | Comma-separated Unicode characters for the icon engine           |
| `-u, --unicode-ranges`              | Comma-separated unicode ranges (e.g. `U+E000-U+E100`)            |
| `-f, --formats`                     | Comma-separated [output formats](#output-formats) by engine      |
| `-o, --output`                      | Output directory (default: `.`)                                  |
| `--preset`                          | `web-font`, `outline-render` or `geometry` (subset only)         |
| `--no-hinting`                      | Drop TrueType hinting and `gasp` (`--hinting` keeps them)        |
| `--layout-features`                 | `all`, `default` or tags: `liga,kern`                            |
| `--name-ids`                        | Name ids to keep: `1,2,4`                                        |
| `--name-languages`                  | Name record languages to keep: `all` or `0x409,0x419`            |
| `--drop-tables`                     | Tables to drop: `MATH,DSIG`                                      |
| `--keep-tables`                     | `gasp,meta,PCLT` plus indexed tables in binary convert           |
| `--glyph-names`                     | Keep glyph names in `post`                                       |
| `--desubroutinize`                  | Inline CFF subroutines (`--no-desubroutinize` keeps them)        |
| `--notdef-outline`                  | Keep the box of `.notdef` drawn for missing characters           |
| `--ignore-controls`                 | Don't warn about control characters the font lacks               |
| `--axes`                            | Pin axes in any engine. Ranges require `subset` or `convert`.    |
| `--rename`                          | Name the font after its pinned weight (`Bold` for `wght=700`)    |
| `--rename-family`, `--rename-style` | New family and style names                                       |
| `--split scripts`                   | Also write a font per script: `<font-name>.<script>.<format>`    |

### Output formats

| Engine | Default formats | Additional formats |
| --- | --- | --- |
| `icon`, `convert` | `ttf,woff,woff2,eot,svg` | None |
| `subset` | `ttf,woff,woff2` | `eot` |

With `subset`, requesting only `svg` fails. A mixed list such as `-f ttf,svg` produces only the
binary formats. The SVG font format is separate from the [SVG sprite and individual glyphs](#scanning-and-generated-files).
A preset leaves the format selection alone.
If you tried the draft `target` option, replace it with `preset` and pass `formats` separately.

### Configuration and batch runs

The CLI searches for `.fontextrc.json` starting in the working directory and going up to the root.
Paths are relative to the working directory. For a single job, pass flags to override settings such
as `input`, `formats` or `preset`. Use `--no-rename` to disable a configured rename.

With a nonempty `batch`, each job inherits the top-level settings and overrides them with its own
values. Set per-job options such as `formats` in the file. The CLI ignores `--formats` and other
job options in batch mode. Passing `--input` selects a single job and skips the batch.

**Preview a batch with `--dry-run` or set `dryRun` at the top level.** A `dryRun` inside a batch
entry has no effect and the CLI can overwrite existing files. `silent` also applies to the whole
run. `--json` takes precedence over silent mode.

```json
{
  "input": "labels.ttf",
  "output": "./fonts",
  "engine": "subset",
  "characters": "Score 0123456789",
  "dryRun": true,
  "batch": [
    { "fontName": "labels-rive", "preset": "outline-render", "formats": ["ttf"] },
    { "fontName": "labels-web", "preset": "web-font", "formats": ["woff2"] }
  ]
}
```

Run `npx fontext --json` to check the planned files and sizes. Remove the top-level `dryRun`
or set it to `false` when ready to write them.

The shared configuration and individual jobs also accept `preserveMetrics`, `ignoreControls`, `safariFix`,
`scan`, `css`, `scss`, `types`, `sprite`, `glyphs`, `preset`, `hinting`, `layoutFeatures`,
`nameIds`, `nameLanguages`, `dropTables`, `keepTables`, `glyphNames`, `desubroutinize`, `notdefOutline`, `axes`
(`{ "wght": 700, "wdth": { "min": 75, "max": 100 } }`), `rename` (`true` or `{ "family": "Brand", "style": "Bold" }`)
and `split`. The same engine restrictions apply as in the [API](#minifyoption).

## Quick Start

```javascript
import { extract } from "fontext";
import fs from "fs";

const font = fs.readFileSync("material-icons.woff2");

const result = await extract(font, {
  fontName: "my-icons",
  ligatures: ["home", "search", "menu"],
  formats: ["woff2", "ttf"],
});

// result.woff2 — Buffer with optimized WOFF2 font
// result.ttf  — Buffer with optimized TTF font
// result.meta — glyph metadata (name, unicode, svg)

fs.writeFileSync("my-icons.woff2", result.woff2);
```

## Small fonts for Rive and PixiJS

Start with the exact text the scene can display. Include every digit for dynamic scores, plus
spaces, punctuation and currency symbols used by each locale. Build only the format each renderer loads.

| Consumer | Preset | Format | What it keeps |
| --- | --- | --- | --- |
| Rive font asset | `outline-render` | TTF | Outlines and the missing-glyph box, with hinting removed |
| PixiJS text using a browser font | `web-font` | WOFF2 | Browser hinting and the default layout features |

This Node.js example builds both assets from a variable TrueType font with a `wght` axis.
It pins the other axes at their defaults to produce static fonts. Use the
[batch configuration](#configuration-and-batch-runs) for the same outputs from a static TTF.

```javascript
import { readFile, writeFile } from "node:fs/promises";
import { extract } from "fontext";

const source = await readFile("labels-variable.ttf");
const selection = {
  engine: "subset",
  fontName: "Labels",
  characters: "Score 0123456789",
  axes: { wght: 700, "*": "default" },
};

const rive = await extract(source, { ...selection, preset: "outline-render", formats: ["ttf"] });
const pixi = await extract(source, { ...selection, preset: "web-font", formats: ["woff2"] });

for (const warning of [...rive.warnings, ...pixi.warnings]) {
  if (warning.code === "missing-characters") throw new Error(warning.message);
  console.warn(warning.message);
}
await writeFile("labels-rive.ttf", rive.ttf);
await writeFile("labels-web.woff2", pixi.woff2);
```

Omit `axes` for a static input. If the scene animates weight, keep the required range, for example
`axes: { wght: { min: 600, max: 800 }, "*": "default" }`. Check `report.axes` and `report.formats`
to see which axes remain and how many bytes each file uses.

For missing characters, add a [donor](#combining-truetype-fonts) to `selection` or load
[fallback fonts by script](#splitting-by-script). Check representative words in the target renderer,
especially combining marks and scripts that rely on contextual shaping.

## Scanning and generated files

```bash
npx fontext -i icons.ttf -n ui -f woff2 -o public/fonts \
  --scan 'src/**/*.{html,tsx}' --scan 'src/**/*.css' -l menu \
  --css --scss --types --sprite --glyphs
```

Pass quoted globs relative to the working directory. The CLI watches the font and the files matched at
startup with `--watch`. Keep generated files outside the scan. Use an array for `scan` in `.fontextrc.json`.

```json
{
  "input": "icons.ttf",
  "fontName": "ui",
  "output": "public/fonts",
  "formats": ["woff2"],
  "scan": ["src/**/*.{html,tsx,css}"],
  "ligatures": ["menu"],
  "css": true,
  "types": true
}
```

The scanner checks whole quoted names, text nodes, lines and `icon-home` classes against the font.
It also recognizes private-use characters, `U+E88A`, `\uE88A`, `\u{E88A}`, CSS `\e88a` and numeric HTML entities.
It reads text without executing code. A literal in a comment can match. Add dynamic names explicitly with
`ligatures`, `raws` or `unicodeRanges`. With no matches and no explicit selection the CLI reports an error.

| Option   | File               | Contents                                                                           |
| -------- | ------------------ | ---------------------------------------------------------------------------------- |
| `css`    | `ui.css`           | `@font-face` rules for the binary fonts and `.icon-home::before` classes for icons |
| `scss`   | `ui.scss`          | The same rules plus an `$icons` map for icon classes                               |
| `types`  | `ui.d.ts`          | `export type IconName = "home" \| "menu"` for the names in `meta`                  |
| `sprite` | `ui.sprite.svg`    | Symbols such as `<symbol id="icon-home">`                                          |
| `glyphs` | `ui/icon-home.svg` | A standalone SVG per glyph, with the original path and view box                    |

Names outside ASCII letters, digits, hyphens and underscores use hexadecimal code points, for example
`icon-u-e88a`. Collisions get suffixes like `-2`, including case-only differences. The `svg` font format is
separate. Styles require WOFF2, WOFF or TTF. The CLI includes additional file paths and byte sizes in
`--json` under `assets`.

```javascript
import { extract, generateAssets, scanIcons } from "fontext";
import { readFile, writeFile } from "node:fs/promises";

const font = await readFile("icons.ttf");
const selection = await scanIcons(font, [await readFile("index.html", "utf8")]);
const result = await extract(font, { fontName: "ui", formats: ["woff2"], ...selection });
const files = generateAssets(result, { fontName: "ui", css: true, types: true, sprite: true });
await writeFile("ui.woff2", result.woff2);
for (const [name, content] of Object.entries(files)) {
  await writeFile(name, content);
}
```

`generateAssets` returns relative filenames and strings. Create the subdirectory when using `glyphs`.
Pass the same `fontName` and `engine` as the extraction. The default engine is `icon`.
Use `url: (fileName, bytes) => ...` to replace each relative font URL.

## Vite

Use `fontext/vite` with Vite 8. The plugin accepts icon options and resolves `input` and `scan` from the Vite root.

```javascript
// vite.config.js
import { defineConfig } from "vite";
import fontext from "fontext/vite";

export default defineConfig({
  plugins: [
    fontext({
      input: "fonts/icons.ttf",
      fontName: "ui",
      scan: ["src/**/*.{html,tsx,vue}"],
      ligatures: ["menu"],
      preserveMetrics: true,
    }),
  ],
});
```

```javascript
// src/main.js
import "virtual:fontext.css";
```

Use `<i class="icon-menu" aria-hidden="true"></i>` for a decorative icon. Production builds emit hashed
font assets and resolve the CSS URLs against Vite's `base`. The dev server embeds the font and updates
the stylesheet on font changes and edits, creation or removal of matching sources. The default format
is WOFF2. To use several fonts, give each plugin a distinct `moduleId` ending in `.css` and import each one.

## Disk cache

Caching is off by default. For repeated builds, pass `--cache` or set a top-level
`"cacheDir": ".cache"` in `.fontextrc.json`. The directory applies to every batch job and
`--watch`. Use `--cache-dir <dir>` to override it. Both `--dry-run` and `--no-cache` bypass the cache.

```bash
npx fontext -i labels.ttf -n score --engine subset -c "Score 0123456789" -f woff2 --cache
```

In Vite, add `cacheDir: ".cache"` to the `fontext({...})` plugin options. Vite resolves it from
the project root. The CLI and Node resolve it from the working directory. Keep the cache outside
scanned folders and Vite's `publicDir` and `outDir`. Vite can copy public files into the build
or empty its output directory. Scans still run on each build to pick up the current icons, and
output files are written even on a cache hit.

In Node, `fontext/cache` provides the same `extract`, `mergeFonts` and `findMissingCodePoints`
signatures and results as `fontext`. Calls with a `transform` callback always run in full.
For short, repeated `findMissingCodePoints` calls in one process, reading from disk can take
longer than running the check again.

```javascript
import { readFile } from "node:fs/promises";
import { createFontCache } from "fontext/cache";

const cache = createFontCache(".cache");
const font = await readFile("labels.ttf");
const missing = await cache.findMissingCodePoints(font, "Score 0123456789");
```

On Node 22 servers, import `fontext` or `fontext/cache` at startup, outside request-scoped
`AsyncLocalStorage`. The loader can retain the import context. WOFF2 loads on first use.

Use a trusted local directory outside version control. Each distinct request stores one file
under `fontext-v1/`, including all requested formats, metadata and script chunks. Font and donor
bytes, options, the fontext build, Node and codec versions determine the key. Unreadable or
damaged entries are rebuilt. If the cache cannot be written, the operation still returns its result.

There is no size limit or automatic eviction. Old entries remain after input changes and upgrades.
To clear the cache, delete only the `fontext-v1` subdirectory (for example, `.cache/fontext-v1`).
Fontext recreates it on the next successful write.

## API

### `extract(content, options): Promise<ExtractedResult>`

| Parameter | Type                                  | Description                                 |
| --------- | ------------------------------------- | ------------------------------------------- |
| `content` | `Buffer \| Uint8Array \| ArrayBuffer` | Font file contents: TTF, OTF, WOFF or WOFF2 |
| `options` | `MinifyOption`                        | Extraction configuration (see below)        |

### `MinifyOption`

| Field            | Type             | Default                | Description                                                                                                                                                            |
| ---------------- | ---------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fontName`       | `string`         | —                      | **Required.** Name for the output font                                                                                                                                 |
| `ligatures`      | `string[]`       | `[]`                   | Ligature strings to extract (e.g. `['home', 'search']`); the subset engine keeps each with its letters, and characters and unicode ranges keep the ligatures they form |
| `raws`           | `string[]`       | `[]`                   | Raw Unicode characters whose ligatures the icon engine resolves                                                                                                           |
| `unicodeRanges`  | `string[]`       | `[]`                   | Unicode ranges to extract (e.g. `['U+E000-U+E100', 'U+F000']`)                                                                                                         |
| `characters`     | `string`         | —                      | Characters to keep (e.g. `'ABCabc0123'`) — subset engine only                                                                                                          |
| `donor`          | `SubsetDonor`    | —                      | Supply missing characters from another TTF, [subset engine only](#combining-truetype-fonts) |
| `coverage`       | `boolean`        | `false`                | Include [input mappings](#combining-truetype-fonts) in `report.coverage` for the whole subset (Node API only) |
| `preserveMetrics` | `boolean`       | `false`                | Keep source advances, em and line metrics in the icon engine |
| `ignoreControls` | `boolean`        | `false`                | Skip unmapped controls and default ignorables in donor lookup, coverage and the `missing-characters` warning (subset only) |
| `engine`         | `Engine`         | `'icon'`               | `'icon'` for ligature fonts, `'subset'` for text fonts (preserves kerning), `'convert'` to change format only                                                          |
| `formats`        | `Formats[]`      | depends on engine      | See [Output formats](#output-formats). The `subset` engine produces binary formats only. |
| `safariFix`      | `boolean`        | `false`                | Patch OS/2 and hhea metrics for Safari                                                                                                                                 |
| `preset`         | `Preset`         | —                      | `'web-font'`, `'outline-render'` or `'geometry'` (subset only), see [Presets and optimization options](#presets-and-optimization-options)                               |
| `hinting`        | `boolean`        | `true`                 | Keep TrueType hinting and `gasp` — subset and convert engines                                                                                                          |
| `layoutFeatures` | `LayoutFeatures` | `'all'`                | `'all'`, `'default'` (HarfBuzz's default set) or feature tags — subset and convert engines                                                                             |
| `nameIds`        | `number[]`       | 0–6 (icon: 1, 2, 4, 6) | Name ids to keep                                                                                                                                                       |
| `nameLanguages`  | `NameLanguages`  | `[0x409]`              | `'all'` or the language ids of the name records to keep — subset and convert engines                                                                                   |
| `dropTables`     | `string[]`       | `[]`                   | Tags of tables to drop                                                                                                                                                 |
| `keepTables`     | `string[]`       | `[]`                   | `gasp`, `meta`, `PCLT` in subset and convert, also `SVG`, `morx`, `kerx`, `EBDT` and `EBLC` in unsplit binary convert                                                                              |
| `glyphNames`     | `boolean`        | `false`                | Keep the glyph names (`post` format 2)                                                                                                                                 |
| `desubroutinize` | `boolean`        | `false`                | Inline CFF subroutines — subset and convert engines                                                                                                                    |
| `notdefOutline`  | `boolean`        | `false`                | Keep the TrueType outline of `.notdef`, the box drawn for missing characters — subset and convert engines                                                              |
| `axes`           | `Axes`           | —                      | Pin (`{ wght: 700 }`, `"default"`, `"*": "default"` for the rest) or narrow (`{ wght: { min: 600, max: 700 } }`) variation axes, see [Variable fonts](#variable-fonts) |
| `rename`         | `Rename`         | —                      | `true` or `{ family?, style? }`: rewrite the family and style names, see [Variable fonts](#variable-fonts)                                                             |
| `transform`      | `FontTransform`  | —                      | `(ttf: Uint8Array, context?: { script }) => Uint8Array \| Promise<Uint8Array>`, rewrites the final TTF before encoding                                                 |
| `split`          | `Split`          | —                      | `'scripts'`: also a font per Unicode script in `chunks`, see [Splitting by script](#splitting-by-script) — subset and convert engines                                  |

> Choose `ligatures`, `raws` or `unicodeRanges` for icon, and `characters`, `ligatures` or `unicodeRanges`
> for subset. Convert needs only `fontName` and `engine: "convert"`.

### Error Handling

`extract()` returns a rejected promise, never a synchronous throw, in the following cases:

- Font input is not a `Buffer`, `Uint8Array` or `ArrayBuffer` — `TypeError: "Font input must be a Buffer, Uint8Array or ArrayBuffer"`
- Font data is not TTF, OTF, WOFF or WOFF2 — `"Unsupported font format: ..."`
- Font is a collection (TTC, DFONT) — `"Font collections (TTC/DFONT) are not supported. Provide a single font file."`
- Font tables are damaged, or the file is cut short so that a table needed to read glyphs runs past its end — `"Malformed GSUB table: ..."`, `"Malformed glyf table: ..."`, `"Malformed WOFF file: ..."` and similar, naming the table and offset
- Unknown engine, the removed `target` option, or `preserveMetrics: true` outside `icon`
- Dropping `GSUB` would break a requested ligature — `"Cannot drop GSUB: required for ligatures ..."`
- Dropping `GDEF` would remove glyph classes a requested ligature needs — `"Cannot drop GDEF: required for ligatures ..."`.
  Remove `GDEF` from `dropTables` even if `layoutFeatures` already includes the required feature.
- Missing `fontName` — `"fontName is required"`
- No glyph selection for the icon or subset engine —
  `"At least one of ligatures, raws, unicodeRanges, or characters must be provided"`
- Empty or unknown `formats` — `"At least one output format must be specified"` / `"Invalid format(s): ..."`
- Only `svg` requested with `subset` — `"Subset engine does not support SVG format. Use icon engine for SVG output."`
- A `donor` outside `subset`, a missing `donor.input` or a variable donor that still has unpinned axes
  when needed. See [Combining TrueType fonts](#combining-truetype-fonts) for input requirements.
- Font lacks a GSUB ligature lookup table (required for `raws`) — `"Font does not contain a GSUB ligature lookup table"`
- A raw unicode character has no matching ligature, or an icon engine ligature doesn't form a single glyph (an
  unknown name or a typo would otherwise give the glyphs of its letters) — `"Font does not contain a ligature for \"...\""`
- The icon engine selection matches no glyph, e.g. unicode ranges the font maps none of —
  `"No glyphs match the selection: the font maps none of unicodeRanges ..."`
- An unknown `preset`, a `hinting`, `glyphNames`, `desubroutinize` or `notdefOutline` that is not a boolean, a `layoutFeatures`
  keyword other than `all` / `default`, a name id that is not an integer from 0 to 32767, a name language that is
  not an integer from 0 to 65535, or a tag that is not 1–4 printable ASCII characters — `"Invalid preset: ..."`,
  `"Invalid name id(s): ..."`, `"Invalid tag(s) in dropTables: ..."` and similar; a `dropTables` tag of a table
  every font needs — `"Invalid tag(s) in dropTables: \"head\". The font needs these tables: ..."`; a `keepTables`
  tag outside the supported set, or one also in `dropTables` — `"Invalid tag(s) in keepTables: ..."`,
  `"keepTables and dropTables both name: ..."`
- `axes` that are not an object of numbers, `"default"` and `{ min, max }` — `"Invalid value for axis \"wght\": ..."`;
  `"*"` with anything but `"default"` — `"Invalid value for axes[\"*\"]: ..."`; a range in
  the icon engine — `"The icon engine builds a static font: pin axis \"wght\" to one value"`; a static font —
  `"axes is set, but the font has no variation axes"`; an axis the font lacks — `"Unknown axis \"opsz\". The font
has: wght 100-900, ..."`; a value outside the axis — `"Axis \"wght\" value 950 is outside the font's range
100-900"` (HarfBuzz would clamp it silently)
- A `rename` that is neither `true` nor `{ family?, style? }` with non-empty strings — `"rename must be true or an
object with family and/or style"`; `rename: true` without a pinned `wght` — `"rename: true takes the style from a
pinned wght axis: ..."`, a `wght` range without `rename.style` — `"rename takes the style from a pinned wght axis, and
wght is a range: set rename.style"`; a pinned weight without a usual name — `"Cannot name weight 650: set rename.style"`; a
  family without a character a PostScript name allows — `"rename gives an empty PostScript name: ..."`
- The subset engine keeps `ligatures` the source forms, but the `layoutFeatures` left out the feature that forms
  them — `"Ligatures do not form with these layoutFeatures: \"home\"; they need the GSUB feature(s) rlig, which the
subset left out. ..."` (Material Icons forms its ligatures with `rlig`, not `liga`)
- A `split` other than `'scripts'` — `"Invalid split: ..."`; `split` with the icon engine — `"split is not supported by
the icon engine: ..."`; a subset `ligatures` text whose letters belong to two scripts (Common letters such as `_` and
  digits aside) — `"Ligature \"...\" mixes the scripts latin and greek, ..."`: split fonts can't form it
- `transform` throws or rejects — `"transform failed: ..."` with the original error as `cause`; it returns WOFF,
  WOFF2, a collection or no font — `"transform must return an uncompressed TrueType or OpenType font, not WOFF2"` and
  similar

### `ExtractedResult`

An object with optional keys for each generated format (`svg`, `ttf`, `woff`, `woff2`, `eot`), each containing a
`Buffer`. Also includes `meta`, `report` and `warnings`, and with `split` the `chunks` (see
[Splitting by script](#splitting-by-script)):

```typescript
import type { Formats } from "fontext";

interface GlyphMeta {
  name: string; // ligature name
  unicode: string[]; // unicode mappings
  svg: string; // SVG markup for the glyph
}

interface OptimizationReport {
  originalSize: number; // input font size in bytes
  // Only formats actually produced have entries. Size is in bytes.
  // Saving is a percentage and can be negative for a larger output.
  formats: Partial<Record<Formats, { size: number; saving: number }>>;
  // The tables of the input (decompressed, before instancing) and of the TTF every binary format was
  // encoded from, with their sizes in bytes; no tables when only SVG was built
  tables?: {
    input: Record<string, number>; // { cmap: 808, cvt: 496, glyf: 37826, ... }
    output: Record<string, number>;
    dropped: string[]; // tags of the input the output lacks, sorted
  };
  // What became of the axes of a variable input, in the units of each axis; none for a static input or
  // when only SVG was built
  axes?: {
    pinned: Record<string, number>; // axes the output no longer varies along: { wght: 700 }
    variable: { tag: string; min: number; default: number; max: number }[]; // axes it still has
  };
}

interface FontWarning {
  code: "legacy-kern" | "missing-characters" | "unpinned-axes"; // what the output could not keep
  message: string;
}
```

Table tags lose their trailing spaces (`"cvt"`, `"CFF"`), the form `dropTables` and `keepTables` take.

`warnings` lists what the subset and convert engines could not keep from the source font; the CLI prints them
(and puts them in `--json` output). `legacy-kern`: the font kerns only in the legacy `kern` table, and part of it was
left out — an Apple or malformed table, format 2/3, cross-stream or vertical subtables, or pairs of glyphs without a
code point that could not be matched in the subset. A version of the font with kerning in GPOS avoids it.
`missing-characters`: the source has no glyph for some `characters` of the subset engine, named by code point
(`U+0416 "Ж", U+000A`, up to 20). Joiners and variation selectors (default ignorable code points) don't count,
shaping hides them; control characters such as a line feed do, unless `ignoreControls: true` (`--ignore-controls`)
leaves them out. Unicode ranges don't warn: they cover whatever the font has. `unpinned-axes`: `axes`
pins every axis it names, but the font has others, so the output stays variable along them (`fvar`, `gvar` and the
other variation tables stay, often doubling the size); `"*": "default"` pins them.

### Icon engine output

The icon engine builds a new font from the extracted glyphs. By default each glyph is scaled so that its vertical advance fills
the em, which is the source font's units per em: a glyph as tall as the em keeps its coordinates. An em below 512
units is multiplied up to at least 512, since outlines are rounded to whole units, and an em at which a very wide glyph
would overflow TrueType coordinates is lowered. Ligatures are `liga` ligatures under the `DFLT` and `latn` scripts. The
font keeps only the family, subfamily, full and PostScript names (Windows, English) and has no glyph names in its
`post` table unless `glyphNames` is set: `meta` gives the name of each glyph.

Normalization can change the icon's size and baseline. For example, at 48 px the `archive` icon in
[Material Symbols Outlined from #108](https://github.com/a3mitskevich/fontext/issues/108) advances 48 px
in the source and 40 px after normalization. `preserveMetrics: true` keeps the source em, horizontal
advances, outline coordinates and line metrics of the selected instance. The result is still static,
with outlines rounded to the TrueType grid. `safariFix` and `transform` run afterwards and can change those metrics.

```bash
npx fontext -i symbols.woff2 -n static-icon -l archive --preserve-metrics -f woff2
npx fontext -i symbols.woff2 -n variable --engine subset -l archive -f woff2
npx fontext -i symbols.woff2 -n bold --engine subset -l archive --axes 'wght=700,*=default' -f woff2
```

Use `subset` to keep source layout and variable axes. The last command pins the weight and all remaining axes.

### Presets and optimization options

Choose a preset by how the renderer positions glyphs. With `engine: "subset"` and the
`characters` you need, try these settings.

- For Rive text with shaping, use `preset: "outline-render", formats: ["ttf"]`.
- For PixiJS `Text` using browser fonts, use `preset: "web-font", formats: ["woff2"]`.
- For simple labels built with Three.js `TTFLoader` and `TextGeometry`, use
  `preset: "geometry", formats: ["ttf"]` when each character needs only its outline and advance.

Keep layout for complex scripts, joining, mark placement, ligatures and kerning. This also applies
to 3D text that uses a shaper such as HarfBuzz. A complete character set alone cannot ensure correct shaping.

| `preset`           | Hinting             | Layout features  | Name ids               | CFF             | `.notdef` outline |
| ------------------ | ------------------- | ---------------- | ---------------------- | --------------- | ----------------- |
| none               | kept                | all              | 0–6 (icon: 1, 2, 4, 6) | kept as is      | emptied           |
| `'web-font'`       | kept                | HarfBuzz default | 1, 2, 4, 6             | desubroutinized | emptied           |
| `'outline-render'` | dropped, `gasp` too | HarfBuzz default | 1, 2, 4, 6             | kept as is      | kept              |
| `'geometry'`       | dropped, `gasp` too | none             | 1, 2, 4, 6             | kept as is      | kept              |

Presets leave `formats` and `axes` unchanged. For a static instance of a variable font, pin every
axis, e.g. `axes: { wght: 700, "*": "default" }`. Pin a variable donor separately with `donor.axes`.

**Geometry** requires `engine: "subset"`. All three TypeScript option types accept a `Preset`
variable for compatibility with existing callers. At runtime, `extract()` rejects `"geometry"`
with `convert` or `icon`, including when you omit `engine`. For settings that must work with every
engine, use `Exclude<Preset, "geometry">` in your own code.

The `geometry` preset applies `outline-render` with `layoutFeatures: []`
and `dropTables: ["GSUB", "GPOS", "GDEF", "kern"]`. Explicit options take priority.
Setting `layoutFeatures` to `"default"`, `"all"` or a nonempty tag list cancels the automatic table
drops. An explicit `dropTables` list, even `[]`, replaces the preset list and leaves the feature
selection unchanged. If a requested `ligatures` entry forms in the source but loses its required
substitution, extraction fails. To keep shaping, start with `outline-render` and leave `GSUB` and
`GDEF` out of `dropTables`.

- **Hinting** is most of a hinted TrueType font: Latin and Cyrillic of Liberation Sans take 53 840 → 20 496 bytes as
  TTF (WOFF2 32 272 → 11 224), DejaVu 38 832 → 22 256. `hinting: false` drops `fpgm`, `prep`, `cvt `, `hdmx`,
  `VDMX`, `gasp` (which HarfBuzz would keep) and the glyph instructions; outlines stay the same. HarfBuzz drops
  `LTSH` either way.
- **Layout features**: HarfBuzz's default set (`liga`, `rlig`, `calt`, `kern`, `mark`, script features and so on)
  is what troika, opentype.js and Rive apply, and browsers apply it unless CSS asks for more. Dropping the other
  features takes DejaVu's WOFF2 9 984 → 8 892 bytes. Glyphs only an optional feature such as `dlig` reaches are
  left out too. A subset by `ligatures` is rejected when the listed features no longer form a ligature the source
  forms, naming the feature it needs.
- **Names**: ids 1, 2, 4 and 6 are family, subfamily, full name (three.js `TTFLoader` reads it) and PostScript name;
  the rest saves a few hundred bytes. Only English (United States) records stay unless `nameLanguages` lists other
  language ids or is `'all'`: Arial's `name` table grows 762 → 1 904 bytes with every language. HarfBuzz keeps the
  names `fvar` and `STAT` refer to. Before subsetting or pinning axes, `extract` upgrades a legacy
  `STAT` 1.0 header to 1.1 using the subfamily name (ID 2) as the fallback. A static instance
  drops `STAT` and its names.
- **Glyph names**: `post` is format 3, without glyph names, in every engine; `glyphNames: true` keeps them (format 2),
  e.g. for PDF text extraction.
- **CFF desubroutinization** inlines the subroutines: smaller once compressed, larger raw. Measured on four CFF fonts,
  Latin to the whole font:

  | Font, glyphs           | raw OTF | WOFF  | WOFF2 | brotli |
  | ---------------------- | ------- | ----- | ----- | ------ |
  | Nimbus Sans, Latin     | +1.2%   | −5.6% | −6.5% | −5.6%  |
  | Nimbus Sans, whole     | +22.5%  | −2.4% | −2.9% | −3.3%  |
  | P052 Bold, Latin       | +5.3%   | −6.8% | −7.9% | −7.9%  |
  | Source Code Pro, whole | +44.7%  | +4.0% | −1.7% | −2.0%  |

  `web-font` inlines CFF subroutines. `outline-render` and `geometry` keep them. The `desubroutinize`
  option overrides this choice. TrueType outlines stay the same.

- **`.notdef`** is the glyph drawn for a character the font lacks. HarfBuzz empties its TrueType outline, which is
  fine in a browser (it draws the character with a fallback font) but leaves a blank where a runtime without fallback
  fonts would draw the source's box. `outline-render` and `geometry` set `notdefOutline: true` to keep it.
  CFF keeps it either way.

- **Tables HarfBuzz drops**: `DSIG` (a signature can't match a changed font), `JSTF`, `LTSH`, `PCLT`, `kern` (fontext
  restores pairs by default) and tables it doesn't know, such as `meta`. `keepTables` copies `meta` and `PCLT` from the
  source, whose data refers to no glyph id, and keeps `gasp` without hinting. For unsplit binary `convert` you can also
  request `SVG`, `morx`, `kerx`, `EBDT` or `EBLC`. When present these tables require keeping **every** glyph
  at its original index, including unmapped glyphs. This can increase file size. `morx` brings along `feat`
  and `kerx` brings along `ankr` when present. Bitmap data needs both `EBDT` and `EBLC`. Dropping a required
  companion, splitting, setting axes or using `transform` is rejected. Request at least one binary format.
  The SVG font format and the OpenType `SVG` table are independent.

Tags of `layoutFeatures`, `dropTables` and `keepTables` are 1–4 printable ASCII characters; shorter ones are padded
with spaces, so `"cvt"` is the `cvt ` table. `dropTables` rejects the tables every font needs — those browsers require
(`cmap`, `head`, `hhea`, `hmtx`, `maxp`, `name`, `OS/2`, `post`) and the outlines (`glyf`, `loca`, `CFF`,
`CFF2`). Dropping `kern` also keeps the subset and convert engines from putting the legacy kern pairs back.
`report.tables` shows what each option left: the size of every table and what was dropped.

When GPOS includes a `kern` feature, the subset and convert engines normally omit legacy pairs.
HarfBuzz can use legacy kerning for Hebrew when GPOS lacks a `hebr` script and the font has
no `kerx` table. If the output keeps GPOS kerning, Fontext also keeps these fallback pairs
from a single valid horizontal format 0 subtable for glyphs mapped exclusively to Hebrew
characters in the output.

The subset and convert engines support the optimization options above, except that only subset accepts
`geometry`. The icon engine takes `web-font` or `outline-render` as its preset and accepts `nameIds`,
`dropTables`, `glyphNames`, `axes`, `rename` and `transform`; its font comes from SVG outlines, so it has no hinting,
one `liga` feature that forms the icons and English names only: `hinting`, `layoutFeatures`, `nameLanguages`,
`keepTables`, `desubroutinize` and `notdefOutline` are checked but ignored. The `svg` format is not affected by any of these options
except `axes`. In the icon engine `preserveMetrics` also affects the SVG font.

`transform` receives the final font once (and once more per chunk with `split`) — after the legacy `kern` table is
restored, the font renamed and the Safari fix applied, before encoding — and what it returns is encoded into every
binary format. It must return an uncompressed TrueType or OpenType font. The subset and convert engines read `meta`
from the transformed font. It is not called when only `svg` is requested:

```javascript
const result = await extract(font, {
  fontName: "roboto-3d",
  engine: "subset",
  characters: "ABCabc0123",
  preset: "outline-render",
  formats: ["ttf"],
  // e.g. run the font through another tool that takes and returns TTF bytes
  transform: async (ttf) => myFontTool(ttf),
});

fs.writeFileSync("roboto-3d.ttf", result.ttf);
```

### Variable fonts

`axes` selects a variable font instance before extraction. A value pins an axis in every engine.
In subset and convert `{ min, max }` narrows it, in the units of the axis (`wght` 100–900, `wdth` in percent). A pinned axis leaves `fvar`, `gvar` and the other
variation tables; a font with every axis pinned is static and loses `STAT` too, with the axis and style names only it
used (100–240 bytes on Inter, Roboto, Montserrat, Rubik, Oswald and Roboto Slab): it describes axes the font no longer
has. While an axis stays variable, `STAT` stays. The outlines, advances, shaping, legacy kern pairs, `meta`
and the SVG font all come from the instance. A narrowed axis keeps the font's default, clamped into the range, so
`wght: { min: 600, max: 700 }` of a font whose default is 400 draws at 600 unless CSS sets `font-weight`. The icon
engine builds a static font, so it takes only values.

`"default"` pins an axis at the font's default, and the key `"*"` with `"default"` pins every axis the others don't
name: `{ wght: 700, "*": "default" }` gives a static Bold of Inter, whose `opsz` would otherwise stay variable. Pinning
some axes and leaving others gives an `unpinned-axes` warning; a range keeps the font variable on purpose and gives none.
`report.axes` lists the pinned axes with their values and
the axes the output still varies along.

An instance at a master of the font (a weight the designer drew, such as the default) has the outlines of the
source. Between masters HarfBuzz interpolates the points and rounds them to whole font units, so an outline may lie up
to one unit (0.1% of a 1000-unit em) from what a renderer interpolating the variable font draws; advances match.

```javascript
const result = await extract(font, {
  fontName: "inter-bold",
  engine: "subset",
  characters: text,
  axes: { wght: 700, "*": "default" },
  rename: true,
  preset: "outline-render",
  formats: ["ttf"],
});
```

HarfBuzz would clamp a value outside an axis silently and ignore an axis the font lacks; fontext rejects both, and
`axes` on a static font. HarfBuzz sets `usWeightClass` and `usWidthClass` of the instance but leaves its names: a
Bold instance is still called Regular. `rename` rewrites them:

- `rename: true` keeps the family of the source and names the style after the pinned weight (`"default"` and `"*"` pin it at the font's default): 100 Thin, 200
  ExtraLight, 300 Light, 400 Regular, 500 Medium, 600 SemiBold, 700 Bold, 800 ExtraBold, 900 Black, with Italic when
  the source is italic or `ital` is pinned to 1. Other weights need `rename.style`.
- `rename: { family, style }` sets either or both, with or without axes; a part left out comes from the source as
  above, so `{ family: 'Brand' }` renames a subset that must not clash with an installed font.
- Regular, Italic, Bold and Bold Italic are written as the four styles of the family (name ids 1 and 2); any other
  style gets a family of its own (`Inter SemiBold`, `Regular`) and the typographic names 16 and 17 (`Inter`,
  `SemiBold`) that group it with the others, also when `nameIds` leaves them out. The full name (4), PostScript name
  (6, `Inter-SemiBold`) and, if the font has it, the unique id (3) follow. The records are Windows English; records
  of these ids in other languages go, and so do the WWS names (21, 22) and the variations PostScript prefix (25),
  which would keep the old family. A narrowed `wght` has no single weight to name the style after: set
  `rename.style`. The bold, italic and regular bits of `OS/2` `fsSelection` and `head`
  `macStyle` match the style.
- For CFF1, `rename` also updates the PostScript name in the Name INDEX and the Top DICT `FullName`
  and `FamilyName`. This keeps tools that read internal CFF names in sync with the `name` table.
  TrueType and CFF2 need only the OpenType names.

### Characters a font lacks

`findMissingCodePoints(content, text)` lists the code points of a text the font has no glyph for, each once, in the
order they occur — what a subset of the text would lack, before building it. Control characters such as a line feed
are listed too; `{ ignoreControls: true }` leaves them out, and default ignorable ones such as ZWJ and variation
selectors with them, since renderers lay them out or hide them. It reads TTF, OTF, WOFF and WOFF2 and is also in
`fontext/browser` (without WOFF2).

```javascript
import { findMissingCodePoints } from "fontext";

const missing = await findMissingCodePoints(font, translations.join("\n"), {
  ignoreControls: true,
});
// [0x416, 0x1f600] — "Ж" and "😀", not the line feeds
```

### Combining TrueType fonts

Use `extract` with `donor` for one selection, or `mergeFonts` to build a reusable source for
several selections. Both are available through the Node.js API only. The CLI and `.fontextrc.json`
have no donor option.

`mergeFonts(first, second): Promise<Buffer>` builds one TTF from two complete fonts or two subsets.
Each `FontInput` can be a `Buffer`, `Uint8Array` or `ArrayBuffer`. The inputs stay unchanged.
The output maps the union of their Unicode code points. **The first font wins every overlap**,
including spaces, digits and punctuation. It also supplies the family, line metrics and variation axes.
The second font scales to its units per em. The merge uses `cmap` format 12 for maps that
exceed the 65,535-byte limit of format 4 or have many aliases for the same glyphs.
This keeps every code point in a format 13 range, even when thousands share one glyph.
Before subsetting or pinning axes, Fontext converts nominal maps in formats 0, 6, 10 and 13
to format 12 and preserves any format 14 variation sequences. It also normalizes format 4
and 12 maps under legacy encoding IDs that HarfBuzz can read but cannot subset.
For a legacy 68-byte `OS/2` version 0 table, Fontext fills the missing line metrics from
`hhea` before merging or subsetting. The input report still shows the original table size.
If an optional table such as `STAT`, `meta` or `post` is empty or extends past the end of
the file, Fontext omits it before pinning axes or merging. A truncated glyph table
still causes an error. The subset engine reports unreadable legacy kerning separately.

```typescript
import { extract, mergeFonts } from "fontext";

const combined = await mergeFonts(latinTtf, georgianTtf);

// Reuse the same combined font for different selections.
const { ttf } = await extract(combined, {
  engine: "subset",
  fontName: "Labels",
  characters: "Hello საქართველო 123",
  formats: ["ttf"],
});
```

Merging keeps both glyph stores, including unmapped components and layout targets.
It rebuilds composite references and the applicable GSUB, GPOS and GDEF rules.
When one font adds a script or language, the other font's default rules still apply
to its own glyphs.
When a lookup needs glyph classes and an input lacks them, the merge infers nonspacing
marks from Unicode and follows GSUB substitutions, including targets without a code point.
A glyph shared with a spacing character keeps its spacing behavior.
For a variation sequence declared by both fonts, the first mapping wins even when it
selects the default glyph.
The result can be large. Cache it by both inputs **in order** if several selections share the pair.

For a single selection, pass `donor: { input, axes?, characters? }` to the subset engine. This includes only
missing code points and the glyphs needed to draw and shape them. The primary font's `axes` and
the donor's `axes` are independent. This example uses a variable donor with a weight axis.

```typescript
const { woff2, warnings } = await extract(latinTtf, {
  engine: "subset",
  fontName: "Labels",
  characters: "Hello საქართველო 123",
  donor: { input: variableGeorgianTtf, axes: { wght: 700, "*": "default" } },
  formats: ["woff2"],
});
```

Use `donor.characters` to limit which requested gaps the donor can fill. It never adds to the
request or replaces a primary glyph. Omit it to allow every eligible gap, or use `""`
to fill none. If no eligible gap remains, Fontext skips parsing the donor and produces the
same font bytes as a subset of the primary alone.

For example, suppose the primary maps `A` and the donor maps both `€` and `¥`. To keep `¥`
only when the primary already has it, allow just `€` from the donor.

```typescript
const { report } = await extract(primaryTtf, {
  engine: "subset",
  fontName: "Prices",
  characters: "A€¥",
  donor: { input: currencyTtf, characters: "€" },
  coverage: true,
  formats: ["ttf"],
});
// report.coverage
// { fromPrimary: [65], fromDonor: [8364], missing: [], excluded: [165] }
// Omitting donor.characters moves 165 from excluded to fromDonor.
```

Set `coverage: true` on a Node subset, with or without a donor, to get `report.coverage`.
The four arrays contain nominal Unicode code points in first occurrence order across
`characters`, expanded `unicodeRanges` and the literal letters of `ligatures`. Each appears
at most once. Leave reporting off for large ranges if you don't need the lists.

| Field | Meaning before axis pinning |
| --- | --- |
| `fromPrimary` | Mapped by the primary, including overlaps. |
| `fromDonor` | Missing from the primary and supplied by the donor. |
| `missing` | Unmapped by the primary and by the donor if supplied. |
| `excluded` | Missing from the primary and outside `donor.characters`. The donor may or may not have a glyph. |

Fontext checks the primary first. With `ignoreControls: true`, controls and default
ignorables mapped by the primary stay in `fromPrimary`. For those missing from the primary,
Fontext skips donor lookup and all four lists even if `donor.characters` explicitly allows
them. A donor ligature that needs a separate glyph for a variation selector may then fall
back to the base character. A transform may map ignored codes even with an empty list.
With the default `ignoreControls: false`, an unmapped selector can appear in `missing`
or `excluded` even when its variation sequence works.

Coverage describes the literal input mappings. For example, suppose the donor maps only
`Á` and the primary maps neither `A` nor the combining acute accent. With no donor filter,
`ligatures: ["A\u0301"]` can still select `Á` through Unicode normalization while
`missing` is `[65, 769]` and `fromDonor` is empty.
If you explicitly request and exclude a normalization step, its mapping stays out.
Fontext keeps the remaining steps and checks ligatures that form through other substitutions.

- `missing-characters` warns only about unmapped `characters`, skipping intentional exclusions
  and default ignorables. With `split: "scripts"`, coverage and this warning belong to the
  unsplit result. A `transform` that adds a mapping leaves both `report.coverage` and the warning
  unchanged. Use each chunk's `codePoints` to inspect its actual mappings.
- With a donor or `coverage: true`, losing a requested, available character during subsetting
  or a `transform` rejects the call, including in a chunk. A transform also cannot introduce
  an explicitly excluded mapping.
- After a merge, Fontext also checks requested ligatures that formed entirely in one
  source and Unicode variation sequences in `characters` or `ligatures` supported by the
  font supplying the base character. Setting `coverage: true` or specifying
  `donor.characters` (even `""`) enables these checks without a merge. After a `transform`,
  Fontext also checks for lost selector ligatures even without either option.
  If a sequence produces several glyphs, a custom transform must preserve any unrequested
  intermediate mappings it needs. Fontext does not verify each step after a transform.
- When `"A\u030A\u0301"` in `ligatures` forms `Ǻ` during normalization before GSUB, the subset
  also keeps the intermediate `Å`. If the font lacks both `Ǻ` and the combining ring,
  an explicit `donor.characters` list can preserve `Å` where omitting the list loses it,
  even with identical coverage. Normalization can also decompose a character in either
  input. For example, `"Á"` can select `A` and the combining accent when a substitution
  joins them.
- Size and axis reports refer to the primary input. A user `transform` runs on the combined
  subset, once per output including chunks.
- Both operations require individual, uncompressed TTFs with `glyf` outlines for merging.
  The first must include `name` and `OS/2` and may be static or variable.
  The second must be static at merge time. For a variable
  second font, pin every axis explicitly with [convert](#variable-fonts) before `mergeFonts`,
  or supply `donor.axes`. Omit `donor.axes` for a static font. The combined glyph limit is 65,535.
  The merge rejects outlines, metrics or layout coordinates that exceed TrueType limits after
  scaling to the first font's units per em, including an average nonzero advance above
  32,767 in `OS/2`. If a donor mapping introduces a different nonzero advance, the merge
  clears the primary's `post.isFixedPitch` flag. If the first font has vertical metrics, the merge
  uses the donor's vertical advances or, when absent, its typographic line height.
- `mergeFonts` scales ligature caret positions and GPOS adjustments in font units.
  Pixel corrections for specific sizes stay in pixels. HarfBuzz subsetting can discard
  these device corrections, including when a donor supplies the glyphs.
- The merged font uses the first font's `name` table. Stylistic sets and character variants
  keep their primary labels. The merge omits feature labels from the second font because
  the same name IDs can refer to unrelated strings. Include the label IDs in `nameIds`
  when subsetting to keep those strings.
- CFF, collections, color glyphs, embedded bitmap strikes and AAT substitution tables are unsupported.
  The first font supplies the TrueType hint program, `MATH` and legacy `kern` tables.
  Instructions from the second font are discarded because they refer to its own hint program.
  The merge keeps the first font's vertical device metrics (`VDMX`) and extends its `hdmx`
  records with unhinted pixel widths for the added glyphs. It omits pixel sizes where a
  width exceeds 255. Subsetting with `hinting: false` drops both device tables.
  Custom tables may be lost.
- If either font has glyph names, the merged TTF uses `post` format 2. Unnamed glyphs get
  generated names and duplicate names get numeric suffixes in glyph order.
  Before subsetting, Fontext converts the implicit Macintosh names of `post` format 1
  to explicit format 2 indices so names follow their glyphs through renumbering.
  Format 2 allows up to 65,278 custom names in addition to the 258 standard names.
  Set `glyphNames: true` to keep these names in a subset. Without it, the donor path skips
  naming the combined glyphs. If the primary lacks `post` and no names are kept,
  the merge creates a format 3 table so browsers can load the font.
- Use GPOS for kerning in the second font. If only the second font provides GPOS kerning,
  the merge also copies the first font's horizontal format 0 pairs into GPOS so they stay
  active. These pairs skip intervening marks and follow the visual order of the pair
  in left-to-right and right-to-left scripts. Other legacy kerning may be ignored by renderers.
  The subset engine reports unsupported legacy subtables in a `legacy-kern` warning.
- Selection is by code point. A shared character keeps the same source in every language.
  Substitutions and mark positioning spanning glyphs from different fonts may not work.
  Renderers can switch off automatic mark placement for the entire font when GPOS is
  present. The merge keeps the first font's GPOS and omits an empty donor GPOS when
  the first font has none. Check marks even within one script if only one font has GPOS.
  A language system can have only one required feature per layout table. The merge rejects
  conflicting required feature tags in the same script and language.
  `mergeFonts` keeps explicit language systems with no features. HarfBuzz subsetting can
  remove them, allowing the default features to apply in that language, for example
  an `fi` ligature in Turkish. This also applies when using a donor.
  Verify representative words and combining marks with the intended renderer.

The merge path loads `ot-builder` on demand.
With the current lockfile it adds 39 installed production packages (about 2.9 MB on Linux).
Ordinary extraction does not load it.

### Splitting by script

`split: 'scripts'` also builds a font per Unicode script of the selection into `result.chunks`, so an app loads the
writing system a text needs and the others on demand: browsers through `@font-face` with `unicode-range`, runtimes
through their fallback fonts (Rive's `setFallbackFontCallback`, troika's fallback fonts). The top-level buffers,
`meta`, `report` and `warnings` stay the unsplit font, as without `split`. The subset engine splits its
characters, unicode ranges and ligature letters (only code points the font maps), convert every code point of the font.
The icon engine rejects `split`.

```typescript
import type { Formats, GlyphMeta, OptimizationReport, FontWarning } from "fontext";

type FontChunk = Partial<Record<Formats, Buffer>> & {
  script: string; // "latin", "cyrillic", "old_italic"...; "unknown" (private use), "common"
  codePoints: number[]; // everything the chunk's font maps
  unicodeRange: string; // "U+0020-007E,U+00A0" — what to load this font for
  meta: GlyphMeta[];
  report: OptimizationReport;
  warnings: FontWarning[];
};
```

- **Common and Inherited code points** — digits, punctuation, space, emoji, combining marks — are in **every** chunk's
  font, so a Cyrillic font draws "12:30, №5" and accents on its own. They are in the `unicodeRange` of one chunk only,
  latin or else the first: a page with a digit loads that one font, not all of them. A selection of Common and
  Inherited code points alone gives one chunk, `"common"`.
- **Unknown**: code points of no script, e.g. private use icons, form a chunk of their own.
- **Ligatures** of the subset engine go to the chunk of their letters' script; Common letters (`_`, digits) don't
  decide it, and a ligature of Common letters only goes into every chunk. A ligature mixing two scripts is rejected:
  its letters would be in different fonts, where it can't form.
- Chunks are ordered by the first code point of their script, and each is a subset of the source with the same
  options: preset, axes, hinting, layout features, names, kept and dropped tables, legacy kern pairs of its glyphs,
  Safari fix.
  Kern pairs across two scripts stay only in the unsplit font. `transform` runs for the unsplit font as before, then
  once per chunk with `{ script }` as its second argument.
- A Latin chunk of an icon font can be large. Keeping letters through `characters` or `unicodeRanges`
  also keeps glyphs reached through layout features such as `rlig`. Use `ligatures` alone for selected icons.
  Check each chunk's `legacy-kern` warnings for pairs with unmapped glyphs.
- Scripts follow the Unicode version of the Node.js runtime (`\p{Script=…}`); the list covers Unicode 17.

The CLI writes the chunks next to the unsplit font as `<font-name>.<script>.<format>`, and `--json` lists each with
its script, `unicodeRange`, counts and files.

```javascript
import { extract, generateAssets } from "fontext";
import fs from "node:fs";

const result = await extract(font, {
  fontName: "noto",
  engine: "subset",
  unicodeRanges: ["U+0000-00FF", "U+0370-03FF", "U+0400-04FF"],
  formats: ["woff2"],
  split: "scripts",
});

for (const { script, woff2 } of result.chunks) {
  fs.writeFileSync(`noto.${script}.woff2`, woff2);
}
const files = generateAssets(result, { fontName: "noto", engine: "subset", css: true });
fs.writeFileSync("noto.css", files["noto.css"]);
```

The generated CSS points only to the chunks and uses their `unicodeRange` values.

In Rive, the chunks of `preset: 'outline-render', formats: ['ttf']` are fallback fonts, looked up by the missing code
point. Use the Latin TTF as the primary font asset and register fallbacks before rendering.

```javascript
import { RiveFont, decodeFont } from "@rive-app/webgl2";

// chunks: [{script, codePoints}] saved at build time, next to the chunks' TTF files
const fallbacks = await Promise.all(
  chunks.map(async ({ script, codePoints }) => {
    const bytes = await fetch(`/fonts/noto.${script}.ttf`).then((res) => res.arrayBuffer());
    return { codePoints: new Set(codePoints), font: await decodeFont(new Uint8Array(bytes)) };
  }),
);

// Before Rive starts rendering
RiveFont.setFallbackFontCallback((codePoint) =>
  fallbacks.filter(({ codePoints }) => codePoints.has(codePoint)).map(({ font }) => font),
);
```

After cleaning up the last Rive instance using these fonts, call `RiveFont.setFallbackFontCallback(null)`
and `font.unref()` on each decoded fallback. The [runtime test](e2e/run-rive.mjs) compares the actual
frames with and without fallback, including the missing-glyph outline.

## Supported Input Formats

Single TrueType and OpenType fonts (TTF, OTF with CFF outlines), WOFF and WOFF2. Fonts are read with
[HarfBuzz](https://github.com/harfbuzz/harfbuzzjs), which also lays out the ligatures. Font collections (TTC, DFONT)
are not supported.

## Browser Usage (experimental)

A browser entry point finds glyphs and their SVG outlines without Node.js APIs or format conversion. It reads TTF, OTF
and WOFF; WOFF2 is rejected with an error, so decode it first or use the Node entry, which reads WOFF2.

```javascript
import {
  createFont,
  findMetaByLigatures,
  findLigaturesByRaws,
  findMissingCodePoints,
} from "fontext/browser";

const response = await fetch("/fonts/icons.woff");
const data = new Uint8Array(await response.arrayBuffer());

const font = await createFont(data);
const meta = findMetaByLigatures(font, ["home", "search"]);
// meta[0].svg — SVG markup for the glyph
const ligatures = await findLigaturesByRaws(data, ["\uE88A"]);
const missing = await findMissingCodePoints(data, "home"); // [] — Material Icons maps the letters
```

`Font.axes` lists the variation axes of a variable font: `{ tag, min, default, max }`.

`findMetaByLigatures()` returns the glyphs the text is laid out to: a text that forms no ligature gives the glyphs of
its letters. The icon engine rejects such names. The subset engine keeps the letters.

HarfBuzz runs as WebAssembly (`harfbuzz.wasm`, about 430 KB, 180 KB gzipped). It is loaded on the first
`createFont()` call from a URL relative to the module (`new URL(..., import.meta.url)`), and the module uses top-level
await, so the bundler has to keep both:

- **Vite** works with the default config. In a Web Worker set `worker: { format: 'es' }`.
- **webpack 5** needs `resolve: { fallback: { module: false } }`.
- A Content Security Policy must allow `'wasm-unsafe-eval'` in `script-src`, and `.wasm` files must be served as
  `application/wasm`.

## Development

The runtime supports Node 22.13 and later. The build tools in the lockfile need Node 22.18+ on the
22.x line, 24.11+ on 24.x, or 26+. Run `npm ci`, then `npm run build` before `npm test` and
`npm run test:dist`. The browser tests compare rendered output with the source or a reference
and check which script chunks CSS loads.

- `npm run test:e2e:browsers` runs Playwright Chromium, Firefox and WebKit. Install them first with
  `npx playwright install chromium firefox webkit`. Real Safari has a separate check.
- `npm run test:e2e:vite` checks hot updates in Chromium on source and font changes.
- `npm run test:e2e:rive` checks WebGL2 rendering in Chromium with the installed Rive runtime and WASM.
  It fetches a pinned test scene from rive-app/rive-wasm and verifies its SHA-256. Set `RIVE_SCENE` to a
  local copy for offline runs. Both Chromium scripts accept `CHROMIUM_PATH`.
- `npm run test:e2e:safari` — the installed Safari, through `safaridriver`. Once per Mac: Safari > Settings >
  Advanced > "Show features for web developers", then Settings > Developer > "Allow remote automation".
- `npm run test:e2e:chrome` — the installed Google Chrome, through Playwright.
- `npm run test:e2e:firefox` — Playwright's Firefox; run `npx playwright install firefox` once.

`npm run test:e2e:manual` serves the same checks at http://localhost:4178 to open in any browser.

### Font benchmarks

`npm run bench` builds the package and runs the bundled fonts in fresh Node processes. To save
a baseline and check a change, run the two commands on the same machine before and after editing.

```sh
npm run bench -- --output before.json
npm run bench -- --compare before.json --output after.json
```

Each process times the first call after import, then a series with no added pauses or forced GC.
The cases cover 1,000 repeat calls to `findMissingCodePoints` on IBM Plex Sans, a subset, a
variable font with a donor and per-script TTF and WOFF2 files, and a merge with JetBrains Mono.
When the package exports `fontext/cache`, each case also runs once with an empty temporary
directory and again in a new process with that cache populated. The runner removes it afterwards.

The JSON records versions, inputs, timings in milliseconds and sizes in bytes. Peak RSS covers
the whole child process. The snapshots show JS heap used, external memory and the capacity of
observed WebAssembly memory exports (`null` if none). These figures overlap. A safety check
between calls stops the run at 512 MiB of peak RSS or observed Wasm capacity, or below 256 MiB
of available memory.

Incomplete runs and incompatible inputs fail the check. Changes to coverage, missing code points,
file sizes or SHA-256 hashes also fail. Across different environments only outputs are compared.
On the same setup, increases above 25% warn if they also exceed 5 ms for the first call or series,
0.02 ms for the repeat median or 16 MiB for memory. Repeat the run to check for noise.

## License

[MIT](./LICENSE)
