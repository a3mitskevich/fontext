# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Fontext is an ESM library and CLI for Node.js 22.13 or later. It builds static icon fonts,
subsets or converts text fonts, and merges TrueType fonts. The font readers use harfbuzzjs
(WebAssembly) and `src/font/`. The engines use svg2ttf for icon outlines, hb-subset for
subsetting, ttf2woff and wawoff2 for web fonts, and ttf2eot for EOT. The Node merge path
loads ot-builder on demand.

## Commands

- Install with `npm ci`, then run `npm run build`. tsdown emits the Node, browser, Vite and CLI entries in `dist/`. CLI tests execute `dist/cli.js` even when testing source, so rebuild after CLI changes and finish the build before starting tests.
- Run `npm test` or `npm run test:watch` for source and `npm run test:dist` for the built package. Use `npx vitest run --coverage` for the coverage report.
- Run `npm run test:e2e:browsers` for Playwright Chromium, Firefox and WebKit. Install them once with `npx playwright install chromium firefox webkit`. The separate `npm run test:e2e:chrome` uses installed Google Chrome and `npm run test:e2e:firefox` uses Playwright Firefox.
- Run `npm run test:e2e:rive` for WebGL2 fallback and variable font rendering, and `npm run test:e2e:vite` for CSS hot updates. Both accept `CHROMIUM_PATH`. Use `RIVE_SCENE` for an offline copy of the pinned scene.
- Safari is required before a release. Enable Safari > Settings > Developer > Allow remote automation once per Mac, then run `npm run test:e2e:safari` through `safaridriver`. Append `-- <case-id>…` to select cases. For manual checks, `npm run test:e2e:manual` serves the page at http://localhost:4178.
- **Typecheck:** `npm run typecheck` (lib, test, config and e2e tsconfig projects)
- **Package checks:** `npm run lint:pkg` (publint + arethetypeswrong on the packed tarball, needs a build first)
- **Lint:** `npm run lint` / `npm run lint:fix` (Oxlint, `--deny-warnings`)
- **Format:** `npm run format` / `npm run format:check` (Oxfmt)

## Architecture

### Public entry points

- `src/index.ts` exports `extract` (also the default), `findMissingCodePoints`, `mergeFonts`,
  `scanIcons`, `generateAssets`, `Format` and public types. `toBuffer()` in `src/input.ts`
  accepts `Buffer`, `Uint8Array` and `ArrayBuffer`.
- `src/browser.ts` exposes `fontext/browser` for coverage, ligature and outline queries on
  TTF, OTF and WOFF. WOFF2 decoding and font generation use the Node entry.
- `src/vite.ts` exposes the `fontext/vite` icon plugin for Vite 8. It resolves paths relative
  to the Vite root, serves virtual CSS in development and emits hashed fonts for production.
- `src/cli.ts` calls `main()` in `src/cli-run.ts`. Flags live in `src/cli-args.ts` and help
  in `src/cli-help.ts`. `src/cli-config.ts` resolves job settings, including `ignoreControls`,
  with `src/cli-optimization.ts` and `src/cli-split.ts`. Single jobs accept flag overrides
  such as `--no-rename`. Batch jobs inherit root settings and override them in each entry.
  `--input` skips the batch. The CLI resolves `dryRun` and `silent` once at the top level.
  `--json` includes tables and axes when available, plus generated assets and script chunks.

### Extraction

`src/extract.ts` validates options (`axes` first, which `rename` depends on), resolves them with `resolveOptimization()` and routes to an engine by `option.engine`, passing the resolved `Optimization`. Each engine reads the input once with `loadSource()` (`src/engines/source.ts`: `toSfnt()` with WOFF2 via wawoff2, the table sizes and variation axes of the input, and with `axes` the instance) after the checks it makes without the font, so an invalid selection is reported before a malformed font; it works on the `SourceFont` (`content`: the uncompressed, instanced font; `input`: the bytes as given, for `report.originalSize`):

- **icon** (`src/engines/icon.ts`, default) resolves `raws` to ligatures, rejects names that
  fail to shape to one glyph and rejects empty selections. It builds an SVG font, converts
  it with svg2ttf and repacks the TTF with hb-subset. By default glyphs are normalized.
  `preserveMetrics: true` keeps the source em, advances, outlines and line metrics of the
  selected instance. The result is static. The source `head.modified` supplies the timestamp.
- **subset** (`src/engines/subset.ts`) keeps characters and ranges with layout closure.
  For explicit ligatures it keeps the letters and intermediate glyphs used during shaping,
  including Unicode composition. This limits unrelated ligatures formed by the same letters.
  `assertLigaturesKept()` in `src/engines/ligature-check.ts` checks for requested ligatures
  lost by filtering features or dropping GSUB. Output is binary only.
- **convert** (`src/engines/convert.ts`) selects every mapped code point. Binary formats
  use the subset pipeline. SVG is built separately from the source instance.

### Combining TrueType fonts

`mergeFonts(first, second)` in `src/merge.ts` keeps both glyph stores. Both inputs must
be uncompressed TrueType fonts with glyf outlines. The first owns overlapping code points,
metrics and axes. The second must be static and is scaled to the primary em. The `merge-*.ts`
modules handle Unicode mappings, glyph classes, layout, metrics, positioning and variations.

For a single selection, `src/engines/donor.ts` checks coverage before reading a donor font.
It pins donor axes independently, reduces the donor to missing characters and required layout
glyphs, then passes the merged source through the normal subset pipeline. Verify mappings,
ligatures and variation sequences after transforms and in each chunk. Reports use the primary
input as their baseline. See [Combining TrueType fonts](README.md#combining-truetype-fonts)
for limits and `test/donor*.spec.ts` and `test/merge*.spec.ts` for fixtures.

### Output controls

`split: "scripts"` (subset and convert; `assertSplit()` rejects it for icon) adds `chunks`: the engine builds the unsplit font as before, then one font per script with the same `Optimization`, Safari fix and transform, one after another. `src/scripts.ts` classifies code points with `\p{Script=…}` regexes compiled once from an explicit list of the Unicode 17 scripts (JS can't enumerate them; a value the engine doesn't know is skipped), trying the previous code point's script first so a run costs one test per code point; Common and Inherited are `common`, no script `unknown`; `toUnicodeRange()` merges runs into CSS syntax. `src/engines/split.ts` — `planChunks()` gives each script its code points plus every Common/Inherited one and the Common letters of other chunks' ligatures, ligatures go to the script of their non-Common letters (Common-only ones to every chunk, two scripts reject), so a one-script selection plans the unsplit selection; the subset engine plans only code points the source maps. `buildChunks()` adds `unicodeRange`: the chunk's script, plus Common/Inherited only in the primary chunk (latin, else the first). Order: first code point of each script

`resolveOptimization()` in `src/optimization.ts` applies explicit options, then preset values,
then engine defaults. Presets leave formats alone. All three retain name IDs 1, 2, 4 and 6.
`geometry` uses an empty layout feature set. `web-font` and `outline-render` use the HarfBuzz defaults. `web-font` retains hinting and inlines CFF subroutines. `outline-render`
drops hinting and `gasp`, keeps CFF subroutines and preserves the TrueType `.notdef` outline.

`assertOptimizationOptions()` validates values for every engine. Tags are padded to four
characters. `dropTables` rejects required tables and dropping `kern` skips legacy kerning
restoration. For `keepTables`, subset and convert accept `gasp`, `meta` and `PCLT`.
Unsplit binary convert without axes or a transform can also keep `SVG`, `morx`, `kerx`,
`EBDT` and `EBLC`. When present these tables require all original glyph IDs.
`src/engines/keep-tables.ts` checks companion tables and the glyph count.

`applyTransform()` in `src/engines/transform.ts` receives a copy of the final uncompressed font
after kerning, renaming and the Safari fix, before encoding. It also runs once per chunk with
`{ script }`. SVG-only requests skip it. The return value must be an uncompressed sfnt with
intact glyph tables. A thrown error is preserved as `cause`.

`src/engines/svg-font.ts` — `buildSvgFont()`, the SVG font of the icon engine and of the `svg` format of convert. By default each glyph is scaled so its vertical advance fills the em (the float operations of svgicons2svgfont with `normalize`, which it replaced). The em is the source font's units per em (`Font.unitsPerEm`), so a glyph whose vertical advance is the em keeps its coordinates; below 512 it is multiplied up to at least 512, since svg2ttf rounds every point to whole units, and it is lowered when a glyph would overflow the int16 coordinates of TrueType (a glyph over twice as wide as its vertical advance at 16 384 units). The `svg` format of convert uses the same em, a `<glyph>` element per character and per ligature text (svg2ttf merges elements with the same outline and advance and builds GSUB ligatures from multi-code-point `unicode` values), names and texts escaped for XML. It reads the viewBox and path of `GlyphMeta.svg` and accepts only the absolute M, L, Q, C and Z commands `outline.ts` writes.

`src/engines/hb-subset.ts` — `hbSubset()`, a Node-only call into `harfbuzz-subset.wasm` (resolved through `createRequire(import.meta.url)`, instantiated once on first use): unicodes and glyph ids (a list or `*` for all), flags, layout features (`*` or a list), extra tables to drop, name ids and name language ids (`*` for all) to keep, `keepEverything` and variation `axes` (pin or range). The face is created before the input is configured: the axis calls take it.

`src/engines/instance.ts` — `assertAxesOption()` (shape, tags, `"*"` only with `"default"`, ranges in the icon engine), `resolveAxes()`: checks the settings against `Font.axes` (static font, unknown axis, value outside the axis) and turns `"default"` and `"*"` into the axis defaults, so HarfBuzz and `rename` get only values and ranges (`SourceFont.axes`, not `Optimization`: only the font knows them); `instanceFont()`: one `keep_everything` pass with them, so the whole pipeline (closure, ligature checks, `openFont` for `meta` and `svg`, legacy kern restore, split chunks) reads the instance. `src/engines/keep-tables.ts` — `keepSourceTables()` copies `meta` / `PCLT` from the source into the subset. `src/engines/rename-option.ts` — `assertRenameOption()` and the weight names; `src/engines/rename.ts` — `renameFont()`: family from the source (16, else 1) or `rename.family`, style from `rename.style`, the pinned `wght` (100 Thin … 900 Black, Italic from the source or `ital=1`) or the source; RIBBI styles in ids 1/2, others in 16/17 with their own family in 1; ids 4, 6 and 3 (if present) follow; Windows English records replace those ids in every language; `fsSelection` and `macStyle` bits; a weight from `"default"` is checked for a name when renaming. `unpinnedAxesWarning()` — the `unpinned-axes` warning of subset and convert (unsplit font only) when `axes` pins every axis it names, has no range and no `"*"`, and the font has more axes. `src/engines/report.ts` — `buildReport()`, `tableSizes()` (lengths from the table directory, so a record past the end is listed as declared) and the axes report: the axes of the output font (`Font.axes` of the subset or converted TTF, none for icon) are variable, the input axes it lacks pinned at their setting or default; values rounded to the 7 digits of float32. `src/engines/missing-characters.ts` — the `missing-characters` warning of the subset engine (`characters` only, default ignorables skipped, control characters too with `ignoreControls`, up to 20 code points named, once with `split`). Every WebAssembly object is freed on error paths too, and memory views are taken fresh at each use because the memory can grow.

`src/engines/closure.ts` — `layoutClosure()`, the glyph ids hb-subset keeps for code points with its layout closure over the same layout features as the final subset. It subsets a copy of the font whose hmtx advances are glyph id + 1 and reads the kept ids back from the subset's advances.

`src/engines/shared.ts` holds what all engines share: `subsetToTtf()` (subset to TrueType with the flags, layout features, name ids and languages and dropped tables of the `Optimization` (`NO_HINTING` plus `gasp`, `DESUBROUTINIZE`, `GLYPH_NAMES`, `NOTDEF_OUTLINE`): code points with the layout closure, ligatures by glyph id with `NO_LAYOUT_CLOSURE`; then in order kept tables, legacy kerning restore with warnings about what it can't keep, rename, the Safari fix and the `transform` hook) and `encodeFromTtf()` (TTF → WOFF via ttf2woff, WOFF2 via wawoff2, EOT via ttf2eot).

`src/font/` is the font access layer shared by both entries:

- `container.ts` — `toSfnt()` detects the format by signature, inflates WOFF with `DecompressionStream`, hands WOFF2 to a decoder passed in by the entry (wawoff2 in Node, an error in the browser), rejects TTC/DFONT and, through `checkGlyphTables()`, fonts whose glyph tables (head, maxp, cmap, hhea, hmtx, OS/2, vhea, vmtx, loca, glyf, CFF, CFF2, GDEF, GSUB, GPOS) run past the end of the data. HarfBuzz would cut them short silently; records of other tables past the end stay tolerated
- `font.ts` — `openFont()` returns an `OpenedFont` with `traceLigature()` and the public `Font` methods for units per em, variation `axes` (`getAxisInfos()`), cmap and reverse cmap, `shape()` (HarfBuzz shaping with optional feature strings such as `-rlig`, glyphs with the source text of their cluster, UTF-16 indices), `gsubFeatures()`, `layoutGlyphs()` (every glyph of every GSUB stage of shaping a text, collected through the buffer message function), SVG paths, advances, `modified`, GSUB ligature records
- `gsub.ts` — ligature records of every lookup of type 4 and type 7 wrapping type 4; `reader.ts` — bounds-checked big-endian reads that throw `MalformedFontError` ("Malformed <table>: ...")
- `kern.ts` — the legacy kern table: pair kerning as HarfBuzz applies it (every horizontal format 0 subtable added up, minimum and override bits ignored), a subset of it for the kept glyphs in subtables of at most 10 920 pairs, and what it had to leave out; `sfnt.ts` — table directory reading, the glyph table range check, packing and adding a table with checksums
- `outline.ts` — HarfBuzz draw commands to SVG path data (y flipped, closing line before `Z` dropped); `tables.ts` — head, maxp, vmtx, OS/2 and hhea fields; `name.ts` — the name table read and written (formats 0 and 1, records sorted, equal strings stored once, UTF-16BE with surrogate pairs); `sfnt.ts` also lists the table directory (`tableDirectory()`)

`src/core.ts` holds the environment-independent logic: `missingCodePoints()` (code points of a text the cmap doesn't map, each once, control characters included unless `ignoreControls` leaves them and default ignorables out), `resolveLigatures()` turns GSUB records into texts and keeps those the default layout forms (`formsGlyph`); `findMetaByLigatures()` / `findMetaByCodePoints()` build `GlyphMeta` from whatever glyphs they find (the letters of a text that forms no ligature), the icon engine checks the selection with `assertLigaturesForm()` / `assertGlyphsSelected()`. `src/glyphs.ts` adds the Node `createFont()` with WOFF2 via wawoff2. `src/woff2.ts` runs wawoff2 `compress` / `decompress` one call at a time: each returns a view of WebAssembly memory that the next call overwrites, and the view reaches the caller only after its promise settles, so each result is copied before the next call starts. `src/safari.ts` patches OS/2 and hhea tables for `safariFix`.

The `MinifyOption` union in `src/types.ts` covers `IconOption`, `SubsetOption` (including
`SubsetDonor`) and `ConvertOption`. `ExtractedResult` contains optional format buffers,
`meta`, `report`, `warnings` and optional `chunks`. Each `FontChunk` has its own buffers,
metadata, report and warnings plus `script`, `codePoints` and `unicodeRange`. The warning
codes are `legacy-kern`, `missing-characters` and `unpinned-axes`.

**harfbuzzjs gotchas:**

- hb-subset drops the legacy `kern` table (it cannot renumber its glyphs). `src/engines/kerning.ts` puts back the non-zero pairs of the glyphs the subset kept. Glyphs are matched through the cmap, and in between by order: hb-subset keeps old glyph order, so a gap where it kept all or none of the glyphs is exact. Pairs it can't match, Apple tables, format 2/3, cross-stream and vertical subtables and malformed tables give a `legacy-kern` warning. Fonts whose GPOS has a `kern` feature don't get the table back. OTS drops a kern table with a subtable over 10 922 pairs. The harfbuzzjs build ignores `kern` when shaping, so tests compare pairs, not advances
- It is imported with `await import("harfbuzzjs")` inside `openFont()`: the module instantiates WebAssembly with top-level await, and a static import would break `require("fontext")`
- `Face.referenceTable()` returns a view of WebAssembly memory that detaches when memory grows; `tableOf()` copies it
- The build has no vertical metrics (`glyphVAdvance` is always the em size), so vmtx is read in `tables.ts`
- It cannot read WOFF or WOFF2; wawoff2 does not work in browsers (its emscripten glue exports only under Node)
- hb-subset lives in a separate `harfbuzz-subset.wasm` with a raw C export list and no JS glue; `src/engines/hb-subset.ts` instantiates it itself. It exports no closure API, and `NO_LAYOUT_CLOSURE` applies to the whole call
- With its layout closure, hb-subset keeps every glyph GSUB can reach from the kept glyphs: the letters of a few Material Icons ligatures reach almost every icon (`rlig`). Ligatures are therefore kept by glyph id without the closure; a request that also has characters or unicode ranges first finds their closure in a pass of its own (`layoutClosure()`), then subsets once with the union. hb-subset maps every code point of a glyph kept by id, so that output's cmap can hold more code points than asked for (the PUA code points of icons, components of accented letters)
- `Buffer.setMessageFunc()` adds a function to the WebAssembly table and never removes it, so `layoutGlyphs()` shares one buffer and one message function across calls
- hb-subset clamps an axis value outside the axis silently and returns false for an axis the font lacks or a static font; `instanceFont()` checks first. Pinning sets `usWeightClass` / `usWidthClass` but no names, `fsSelection` or `macStyle`, and drops the name records only the pinned axes used (e.g. 256 "Weight") unless `STAT` still refers to them. It keeps `STAT` even when every axis is pinned; `subsetToTtf()` drops it then (axes set, no `fvar` left in the instance), and with it its names. A range keeps the font's default clamped into it
- hb-subset empties the TrueType outline of `.notdef` unless `NOTDEF_OUTLINE`; CFF keeps it either way
- `NO_HINTING` leaves `gasp`, so `hinting: false` drops it too. hb-subset drops `DSIG`, `JSTF`, `LTSH`, `PCLT`, `kern` and unrecognized tables such as `meta` by default. Avoid blanket `PASSTHROUGH_UNRECOGNIZED` when glyph IDs can change. Tables such as `kern` and `LTSH` contain glyph references.
- `post` comes out as format 3 unless `GLYPH_NAMES`; name records keep only language 0x409 and ids 0-6 by default, plus those `fvar` / `STAT` refer to
- `keep_everything` fills the unicode and glyph sets, so `hbSubset()` replaces them, never adds to them; the subset wasm has no `override_name_table`, so `rename` writes the name table itself

## Testing

Vitest with real fonts from `assets/`: Material Icons (`font.ttf`, `font.woff2`), a text font without GSUB, and four generated fixtures:

- `font-multi-ligature-lookups.ttf` — ligatures split across subtables, lookups and an extension lookup, plus a `dlig`-only ligature that must not be resolved (`node scripts/make-ligature-fixture.mjs`)
- `font-cff-features.otf` — CFF outlines, vhea/vmtx, a `liga` ligature, a ligature `calt` forms without context and one it forms only before another glyph; letters end their charstrings in a global subroutine, ligatures in a local one (`node scripts/make-cff-fixture.mjs`)
- `font-scripts.ttf` — Latin, Greek, Cyrillic, Common (space, `,`, `.`, `0`, `1`), an Inherited combining acute with no advance, a private use glyph, a `liga` "fi" (its glyph between `f` and `i`, so kerning restore matches it) and legacy kern pairs within a script, between Common and a script and across scripts (`node scripts/make-scripts-fixture.mjs`)
- `font-variable.ttf` — `fvar` / `gvar` with `wght` 100-400-900 (+1.0 moves each box's right edge and advance by 100, its top by 50) and `wdth` 75-100 (-1.0 moves them by -150), a `liga` "fi", legacy kern A V, `STAT` with both axes and wght values 400 "Regular" (258) and 700 "Bold" (259), English and Russian names, `meta` and an empty `DSIG` (`node scripts/make-variable-fixture.mjs`). Its `buildVariableFont({ location })` also builds the static font at a location with the deltas applied by hand: tests check boxes against that arithmetic, the browser checks draw instances against it

The generators write tables by hand through `scripts/sfnt-writer.mjs`, `font-tables.mjs` (also a format 0 `kern`), `gsub-writer.mjs`, `cff-writer.mjs` and `variation-writer.mjs` (`fvar`, `gvar`, `meta`, `DSIG`). WOFF, TTC and DFONT inputs are built in tests from the TTF fixtures (`test/font-containers.ts`). `test/setup.ts` switches between `src` and `dist` via `TEST_TARGET`. Tests cover all engines and formats, the hb-subset wrapper, the icon engine repack (post, name and cmap tables, glyphs and ligatures kept, a WOFF2 size budget) and units per em (kept, raised from 16, 16 384 with overflow guard), subset engine ligatures (only the requested ones form) and the layout closure of characters, option resolution and validation, hinting / layout features / name ids / dropped tables per engine, byte-identical output without options (against hb-subset called with the previous parameters), presets and CFF subroutines per preset and with `desubroutinize` (`test/cff-utils.ts`), variation axes per engine (boxes against the fixture's arithmetic, kerning, ligatures, WOFF/WOFF2 input, split, errors), kept tables, name languages, glyph names, the name table, rename (RIBBI and typographic names, PostScript names, style bits), the table report, `findMissingCodePoints` and the `missing-characters` warning, the transform hook, CLI optimization flags and rc keys, the split by script (classification against `\p{Script=Unknown}` for every code point, its cost on 60 000 Han code points by counting regex tests, `unicode-range` syntax, chunk planning, each chunk's cmap, outlines, kern pairs and `unicodeRange` coverage, options and transform per chunk, convert, Material Icons ligatures and private use, CLI `--split`, rc and `--json`), metadata, reference outlines (checked against fontTools), the SVG font and the TTF built from it (TTF outlines recorded from svgicons2svgfont output), CFF, reports, Safari fix, CLI, browser entry and its Vite bundle, input formats and malformed fonts, determinism and validation errors. Coverage thresholds live in `vitest.config.ts`.

**Browser checks (`e2e/`):** `generate.mjs` runs the cases of `cases.mjs` through the built `dist/` and writes the fonts plus `manifest.json` to `e2e/page/public/generated/` (gitignored). The page (`e2e/page/`, built by Vite with `fontext/browser` aliased to `dist/browser.js`) loads every output format with `FontFace` (EOT through the TTF it wraps), draws each sample with the output font and with the source font at 400px and compares the covered pixels (`raster.ts`: every pixel within 2px of the other drawing, at most 0.2% outliers, ink boxes within 1px, 2px for SVG glyphs drawn with Path2D; resolution about 1% of the em), checks advances, legacy kerning, `safariFix` metrics (typo ascent, descent and line height; Firefox's line height is reported, not asserted), that the SVG font is well-formed XML with each glyph drawn like the source, and that `fontext/browser` returns in the browser what it returns in Node. Icon glyphs are compared with the source drawn `unitsPerEm / verticalAdvance` times larger; SVG glyphs are drawn at the `units-per-em` of the SVG font's `font-face`. Mismatch controls (`expect: "mismatch"`) prove the comparison tells near-identical glyphs apart. Cases of the variable fixture with a `referenceLocation` are drawn against `buildVariableFont({ location })`, not the source; a control shows the default instance differs from the wght 700 one. `fontext.e2e.ts` (Playwright: Chrome, Firefox) and `run-safari.mjs` (plain WebDriver calls to `/usr/bin/safaridriver`, since Playwright only drives its own WebKit build) open the page once per case (`?case=<id>`) and fail on any failed check; without `?case` the page runs everything, for manual runs.

## Tooling

- **Linter:** Oxlint (not ESLint) over `src/`, `test/`, `scripts/` and `e2e/`; test rules use the `vitest/` namespace
- **Browser tests** use Playwright for Chromium, Firefox, WebKit and installed Chrome. The `*.e2e.ts` names keep Vitest from picking up these specs. Safari uses safaridriver.
- **Scripts:** repo scripts are plain Node ESM (`.mjs`), no Python
- **Formatter:** Oxfmt (not Prettier); `.gitattributes` enforces LF
- **Test runner:** Vitest (not Jest)
- **Bundler:** tsdown (not tsup)
- **TypeScript** 7.0.2 with `@tsconfig/node22`. Tests use `module: preserve` and `moduleResolution: bundler`.
- **Node version:** `.nvmrc` set to 24 for development; `engines.node` is `>=22.13.0`, the first 22.x where `require()` of an ES module runs without an experimental warning
- **Module format:** `"type": "module"`, ESM only — no CJS build. `tsconfig.lib.json` uses `moduleResolution: bundler` because tsdown bundles the sources, so relative imports need no extensions
- **Releases:** Automated via release-please (manifest mode). Conventional commits (`feat:`, `fix:`, `perf:`) trigger release PRs; `!` / `BREAKING CHANGE` bumps the major. Config in `release-please-config.json` + `.release-please-manifest.json`
- **CI:** GitHub Actions — lint, format check and typecheck on Node 22; build, `lint:pkg` and tests on Node 22/24/26
- **Dependabot:** grouped weekly npm updates, monthly GitHub Actions updates

## Rules

- Never write placeholder or dummy code (e.g., `expect(true).toBe(true)`, empty functions with comments, no-op stubs). If an approach doesn't work, ask the user for guidance instead of substituting real logic with meaningless constructs.

## Conventions

- Conventional commits: `feat:`, `fix:`, `chore:`, `docs:`, `ci:`, `test:`, `perf:`
- Author email: `mitskevich.aliaksandr@gmail.com`
- No manual versioning — release-please handles CHANGELOG and version bumps
