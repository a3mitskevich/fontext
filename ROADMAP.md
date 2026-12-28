# Roadmap

## Released in 2.2.0 — 2026-12-28

[PR #111](https://github.com/a3mitskevich/fontext/pull/111) delivered the two TrueType operations
in [phase 22](#phase-22--combining-truetype-fonts). Use `mergeFonts` to build a reusable source
and `subset` with `donor` to fill gaps in a single selection.
[PR #112](https://github.com/a3mitskevich/fontext/pull/112) shipped [fontext 2.2.0](https://github.com/a3mitskevich/fontext/releases/tag/fontext-v2.2.0).
Icon-specific selection and duplicate rejection remain open in 20.9.

## Release history for 2.1.0 — 2026-12-20

The feature stack ended at #105. It included the output controls in phase 21, opt-in icon metrics
for #108, source scanning, asset generation and Vite. Merging icon fonts stays in the backlog (20.9).
Safari on macOS passed according to the separate test report.

### Pull requests

| PR | Revision on `main` | Scope | Verification |
| --- | --- | --- | --- |
| [#99](https://github.com/a3mitskevich/fontext/pull/99) | `35abe3e` | `extract()` rejects invalid input asynchronously. | CI passed. |
| [#101](https://github.com/a3mitskevich/fontext/pull/101) | `0a58858` | Direct hb-subset and selective ligature closure. | CI passed. Browser checks cover selected and unselected ligatures. Concurrent calls can retry a failed WASM load. |
| [#102](https://github.com/a3mitskevich/fontext/pull/102) | `3108822` | Repack icons using the source units per em, with bounds for small and wide glyphs. | CI, Firefox and WebKit passed. #105 adds opt-in source metrics for #108. |
| [#103](https://github.com/a3mitskevich/fontext/pull/103) | `9c85193` | Hinting, layout features, names, dropped tables and `transform`. | CI passed. #105 replaces the interim `target` API with `preset`. |
| [#104](https://github.com/a3mitskevich/fontext/pull/104) | `736124f` | `split: "scripts"` for subset and convert, chunk files, ranges, reports and warnings. | CI passed. CSS loading and the README fallback callback passed in browsers and Rive respectively. |
| [#105](https://github.com/a3mitskevich/fontext/pull/105) | [Final checks](https://github.com/a3mitskevich/fontext/pull/105/checks) | Output controls, variable fonts, presets and phase 20 tooling. | CFF renaming, glyph-indexed tables, Rive rendering and Vite HMR verified. |
| [#100](https://github.com/a3mitskevich/fontext/pull/100) | `02003cf` | Release notes and version bump. | Published [2.1.0](https://github.com/a3mitskevich/fontext/releases/tag/fontext-v2.1.0). |

The browser and runtime checks below cover the combined changes. Rebase and follow-up tests leave
the implementation from `71ebe14` unchanged.

### P0 — Output correctness

- [x] **API** — explicit options override `preset`, then engine defaults apply. Presets never choose formats.
      Reject `target` in JS and config (including batch), unknown engines and `GSUB` drops that break a requested ligature.
- [x] **Output** — implemented 21.10 and 21.11. Seven comparisons against a separate build of `aff0030`
      matched all 38 buffers, metadata, reports and warnings for unchanged options across all three engines.
- [x] **[Issue #108](https://github.com/a3mitskevich/fontext/issues/108)** — with the attached Material Symbols
      Outlined font at 48 px, Chromium measured `archive` at 48 px in the source and 40 px in default `icon`.
      `--preserve-metrics` and `--engine subset -l archive` matched the source's 48 px advance, 58 px line height,
      ascent 53, descent 5 and ink bounds. Subset kept all four axes. `--axes 'wght=700,*=default'` made it static.
- [x] **Documentation** — engine choices, CLI and config, normalization, preset migration, tables, axes,
      mixed-script ligatures, `legacy-kern` losses, `rlig` closure and generated files in [README](README.md).
- [x] **Browsers** — 100/100, 25 cases each in Chrome for Testing 157.0.8103.50 and Playwright 1.63.0
      Chromium, Firefox and WebKit in Docker. Includes negative controls, ligatures, icon metrics, CFF, variable
      instances and ranges, presets, `fontext/browser` and actual `unicode-range` loading with Common and Inherited.
- [x] **Rive Runtime** — `npm run test:e2e:rive` uses @rive-app/webgl2 2.61.0 and local WASM.
      Chromium 156 drew a pinned `outline-render` TTF identically to a hand-built reference. The Latin primary
      plus fallbacks for Ω (U+03A9) and Д (U+0414) matched the full font pixel for pixel.
      Removing fallback, hiding `.notdef` and switching to the default instance each changed the frame.
- [x] **Safari on macOS** — the separate run for #105 was reported successful on 2026-12-20.
      The revision supplied for testing was `71ebe14`. No Safari version or runner log was provided.
      Playwright WebKit is included only in the browser matrix above.

### P1–P2 — Phase 20 and verification

- [x] **P1** — split the CLI and cover its modules, upgrade TypeScript, generate CSS, SCSS, types and SVG assets.
- [x] **P2** — scan sources, then build the Vite plugin on the shared selection and CSS generators.
      Real Chromium HMR passed on font changes and source edits, creation and removal without a page reload.
- [x] **Build** — clean `npm ci` on Node 22.18.0, lint, formatting, typecheck, build, publint and
      Are the Types Wrong passed. On Node 22.14.0 the existing dev dependencies reject a fresh install.
      The packed runtime installed with `--engine-strict` and ran on Node 22.13.0.
- [x] **Tests** — baseline `aff0030` passed 653 tests. At `71ebe14`, 710/710 passed on Node 24.21.0
      in source and dist, also in dist on 22.14.0, 22.18.0 and 26.15.1. With the new retry, CFF, CLI and Vite
      tests, 735/735 passed in source and dist on Node 24.21.0 and in dist on 22.14.0. Coverage on 24.21.0
      includes the CLI, with 97.50% lines, 92.92% branches, 99.29% functions and 97.66% statements.
- [x] **Package** — clean tarball installation, ESM, `require(esm)`, CLI, WASM and browser entry without Vite.
      Strict TypeScript 7.0.2 consumer of all three entries, Sass compilation and Vite 8.4.4 production build
      passed with generated declarations and hashed font URLs. tsdown 0.23.0 still labels TS 7 support experimental.

### Integration and release

- [x] Rebase the two new #101 commits onto `main` without duplicating #99. Add a regression test for
      a failed WASM load. Integrate #101 → #102 → #103 → #104 with fresh CI after each base change.
- [x] Rebase #105 onto the resulting `main`. Compare its implementation with `71ebe14`.
      The only additions after that revision are tests and this roadmap update.
- [x] **Release** — #100 shipped #103–105 together in 2.1.0. The published API uses `preset`.

## Phase 1 — Documentation & Structure

- [x] **1.1** Restructure `README.md` — clear value proposition, usage examples, API docs, badges
- [x] **1.2** Update `CHANGELOG.md` — adopt Keep a Changelog format, document all planned changes going forward

## Phase 2 — Tooling Modernization

- [x] **2.1** Replace ESLint with Oxlint — remove ESLint and all related plugins, configure Oxlint
- [x] **2.2** Add Oxfmt — configure as the project formatter, format the codebase
- [x] **2.3** Update TypeScript to 5.9
- [x] **2.4** Update remaining dev dependencies (Jest 30, ts-jest, tsup 8.5)
- [x] **2.5** Update CI workflow — add lint and format check jobs

## Phase 3 — Stability & Error Handling

- [x] **3.1** Fix stream error handling in `convertToSvgFont` — add `reject` on stream `error` event
- [x] **3.2** Cache SVG template — lazy singleton instead of reading from disk on every glyph
- [x] **3.3** Replace `console.error` with proper error propagation (thrown errors)
- [x] **3.4** Add input validation — validate format values, specific error messages
- [x] **3.5** Remove unsafe `_metrics` access — use public fontkit API or wrap safely

## Phase 4 — Test Coverage

- [x] **4.1** Add negative tests — missing fontName, empty ligatures/raws, invalid formats, non-existent ligatures
- [x] **4.2** Add per-format output tests — verify SVG, EOT, WOFF outputs individually
- [x] **4.3** Add human-readable coverage reporter for local development

## Phase 5 — Features

- [x] **5.1** CLI interface — `fontext --input font.ttf --ligatures home,search --formats woff2`
- [x] **5.2** Unicode range extraction — extract by code point ranges (`U+E000-U+E100`)
- [x] **5.3** ESM-native template loading — inline template, remove handlebars + svg.hbs
- [x] **5.4** Optimization report — show size diff (before/after/saved)

## Phase 6 — Packaging & Correctness

- [x] **6.1** Add npm publish step to CI — auto-publish to npm after release-please creates a GitHub Release
- [x] **6.2** Move `@tsconfig/node20` from `dependencies` to `devDependencies` — it's only used at build time
- [x] **6.3** Fix "Supported Input Formats" in README — remove TTC/DFONT (not supported)

## Phase 7 — Performance

- [x] **7.1** Parallel format conversion — convert WOFF/WOFF2/EOT in parallel via `Promise.all` instead of sequential `reduce`
- [x] **7.2** Optimize stream buffering — collect chunks in array and `Buffer.concat` once in `end`, not per-chunk

## Phase 8 — CLI Enhancements

- [x] **8.1** `--json` flag — output result as JSON for CI pipelines and build script integration
- [x] **8.2** Progress indicator — animated spinner during extraction
- [x] **8.3** Config file support — `.fontextrc.json` with default options, CLI flags override
- [x] **8.4** Watch mode — `fontext --watch` to re-extract on source font changes
- [x] **8.5** Batch mode — process multiple fonts via `batch` array in `.fontextrc.json`

## Phase 9 — Architecture

- [x] **9.1** Extract GSUB parser into separate module — `src/glyphs.ts` with all glyph discovery logic
- [x] **9.2** Browser-compatible build — `fontext/browser` entry point for glyph discovery without Node.js deps

## Phase 10 — Dual Engine

- [x] **10.1** Subset engine — HarfBuzz-based font subsetting (first via `subset-font`, now hb-subset from harfbuzzjs directly), preserving kerning/hinting/OpenType
- [x] **10.2** Engine router — `extract.ts` routes to icon or subset engine based on `option.engine`
- [x] **10.3** `characters` option — subset by character string (e.g. `"ABCabc0123"`)
- [x] **10.4** CLI `--engine` and `--characters` flags

## Phase 11 — Code Deduplication

- [x] **11.1** Extract shared pure functions into `src/core.ts` — `renderSvg`, `codePointsToName`, `toSvg`, `glyphToMeta`, `parseUnicodeRanges`, `findMetaByCodePoints`, `findMetaByLigatures`, `resolveLigatures`
- [x] **11.2** Thin wrappers in `glyphs.ts` and `browser.ts` — re-export from core, each adding only its `createFont` variant (`Buffer` vs `Uint8Array`)
- [x] **11.3** Fix `Format` re-export in `src/index.ts` — export `Format` as value, not type alias

## Phase 12 — Robustness & Edge Cases

- [x] **12.1** Guard empty `glyphsForString` result — check array length, throw descriptive error
- [x] **12.2** Validate unicode code points in `parseUnicodeRanges` — reject values > `U+10FFFF`
- [x] **12.3** Error on unsupported formats in subset engine — throw on `formats: ["svg"]` with subset
- [x] **12.4** Remove dead code in subset engine — empty `if` block removed during safariFix refactor
- [x] **12.5** Handle `fs.watch` errors in watch mode — added error event handler

## Phase 13 — Test Coverage Expansion

- [x] **13.1** Install `@vitest/coverage-v8` — coverage via `vitest --coverage` works
- [x] **13.2** Add coverage threshold to CI — 85% statements, 70% branches, 90% functions
- [x] **13.3** Add tests for `fontext/browser` entry point — 12 tests covering all 5 public functions
- [x] **13.4** Remove unused `_source` parameter in test helper
- [x] **13.5** Integration smoke tests — test font is Material Icons (2185 chars), used across all test suites

## Phase 14 — CI & Publishing

- [x] **14.1** Automated npm publish — release-please + npm publish with provenance (already existed)
- [x] **14.2** Add coverage reporting to CI — Codecov upload on Node 22, badge in README
- [x] **14.3** Add `.npmrc` with `engine-strict=true` to enforce Node >=20 at install time

## Phase 15 — Convert & Processing

- [x] **15.1** Convert engine — `engine: "convert"` for format conversion without glyph extraction
- [x] **15.2** Silent mode — `--silent` CLI flag, `silent` option in API
- [x] **15.3** Safari compatibility fix — `--safari-fix` patches OS/2 and hhea tables (fsType, fsSelection, metric normalization)
- [x] **15.4** Discriminated union types — `MinifyOption` = `IconOption | SubsetOption | ConvertOption`, compile-time enforcement
- [x] **15.5** Non-BMP Unicode test coverage — verified support for codepoints > U+FFFF across all engines

## Phase 16 — CLI UX

- [x] **16.1** `--dry-run` flag — full extraction without writing files to disk
- [x] **16.2** `--init` interactive wizard — creates `.fontextrc.json` with engine-specific templates
- [x] **16.3** Help grouped by engine compatibility — Common, Icon, Subset, Convert sections
- [x] **16.4** CLI npm scripts — `cli:help`, `cli:init`

## Phase 17 — Dependency Upgrade & Toolchain

- [x] **17.1** Patch `@xmldom/xmldom` advisories via svg2ttf 6.1; subset-font 2.9, oxlint 1.85, oxfmt 0.70
- [x] **17.2** Require Node.js >=22.13 (Node 20 EOL); `@tsconfig/node22`, Vitest 5, CI matrix 22/24/26
- [x] **17.3** Replace tsup with tsdown; TypeScript 6.0
- [x] **17.4** ESM only (`"type": "module"`), a single `exports` condition per entry; CommonJS consumers load it via `require(esm)`
- [x] **17.5** Package checks in CI — publint + arethetypeswrong (`lint:pkg`), `typecheck` script incl. strict tests
- [x] **17.6** LF via `.gitattributes`, grouped Dependabot updates for npm and Actions

## Phase 18 — Correctness & Performance

- [x] **18.1** Fix call stack overflow on large code point sets (`String.fromCodePoint(...spread)`)
- [x] **18.2** Encode WOFF2 via wawoff2 instead of native ttf2woff2 — ~3x faster WOFF2, no node-gyp
- [x] **18.3** Shared engine module — one subset per request, single report and Safari-fix path
- [x] **18.4** Resolve ligatures from every GSUB lookup, subtable and extension lookup; keep only those the default features form
- [x] **18.5** Accept `Uint8Array` and `ArrayBuffer` input in `extract()`
- [x] **18.6** Deterministic icon engine output — TTF timestamp from the source font

## Phase 19 — HarfBuzz instead of fontkit

- [x] **19.1** Read fonts with harfbuzzjs plus an own layer (`src/font/`): shaping, outlines, metrics, cmap, GSUB ligatures; drop fontkit and `@types/fontkit`
- [x] **19.2** Own WOFF decoding and TTC/DFONT rejection; bounds-checked GSUB parsing with clear errors on malformed tables
- [x] **19.3** Fix outlines of contours that start at an off-curve point, zero vertical advances of fonts with vmtx, U+FFFF in the code point set
- [x] **19.4** Async `createFont()` in `fontext/browser`; WOFF2 rejected there (wawoff2 does not run in browsers), browser entry marked experimental
- [x] **19.5** CFF + `liga`/`calt` + vmtx fixture generated in Node, reference outlines checked against fontTools, Vite bundle test

## Phase 20 — Tooling, exports and backlog

- [x] **20.1** Split CLI argument parsing, config, help, initialization, reporting, execution and watch mode. Test the modules and CLI, including atomic saves, JSON, dry runs and batch jobs. Include the CLI in coverage at the existing thresholds.
- [x] **20.2** npm trusted publishing — #98 switched the workflow to OIDC. The [2.0.0 publish job](https://github.com/a3mitskevich/fontext/actions/runs/36435111386) succeeded. Remove the legacy publish token separately after confirming it has no other consumers.
- [x] **20.3** TypeScript 7.0.2 — declarations and strict consumers pass. Track tsdown's experimental TS 7 warning. This overlaps #87.
- [x] **20.4** `fontext/vite` — optional Vite 8 plugin with `virtual:fontext.css`, build assets, relative base handling and HMR. See `test/vite.spec.ts` and `e2e/run-vite.mjs`.
- [x] **20.5** `scanIcons` and `--scan` — literal ligatures, classes and code points in selected sources, verified against the font. Explicit selections cover dynamic names.
- [x] **20.6** `generateAssets` — CSS and SCSS with chunk ranges, icon classes, SCSS map and `IconName` union. Test escaping, stable order, URLs and browser loading.
- [x] **20.7** Variable fonts — direct hb-subset instancing, see 21.4 and 21.12.
- [x] **20.8** SVG sprites and per-glyph files from `meta` with safe unique IDs, paths and view boxes. The `svg` format still exports an SVG font.
- [ ] **20.9** Deferred — merge icon fonts. Each source supplies its own ligatures, raws and ranges. Scale to a shared em, reject duplicate ligatures and code points across inputs, and test deterministic output. Icon engine only.

Dependency PRs are separate from the feature stack. #87 and #109 (Vite 8.4.4) await review.
The older updates in #75, #81, #82 and #83 conflict with `main`. Reassess them separately.

## Phase 21 — Output control

- [x] **21.1** Tables — `keepTables` brings back `gasp`, `meta` and `PCLT`, tags in both `keepTables` and `dropTables` rejected
- [x] **21.2** Hinting — `hinting: false` drops `gasp` too; `desubroutinize` option for CFF, measured: 2-8% smaller compressed, up to 45% larger raw
- [x] **21.3** Metadata — `nameLanguages`, `glyphNames` (post format 2), post format 3 by default
- [x] **21.4** Variable fonts — `axes` pins axes in all engines and narrows ranges in subset and convert. Icon output is static. Instance once and reject static inputs with axis settings, unknown axes and out-of-range values. Expose `Font.axes`.
- [x] **21.5** `rename` — family and style names after the pinned weight or given, RIBBI and typographic names, `fsSelection` / `macStyle`
- [x] **21.6** Presets `web-font` and `outline-render` instead of the unreleased `target`; a preset sets no formats
- [x] **21.7** `report.tables` — table sizes of the input and the output and the dropped tags
- [x] **21.8** `findMissingCodePoints()` in Node and `fontext/browser`; `missing-characters` warning of the subset engine
- [x] **21.9** CLI flags and `.fontextrc.json` keys for all of the above; browser checks of instances against a hand-built reference
- [x] **21.10** CFF1 `rename` — synchronize the Name INDEX and Top DICT `FullName` and `FamilyName` with `name`. Test shared and absent names, malformed indexes, offsets, CID Font DICTs and both subroutine modes. fontTools reopened Nimbus Sans convert and Source Han Sans KR subset as SFNT and WOFF2 with matching names, outlines and advances.
- [x] **21.11** Indexed `keepTables` — unsplit binary convert preserves every glyph ID, including unmapped glyphs, for `SVG `, `morx`, `kerx` and paired `EBDT`/`EBLC`. Cover companion tables, conflicts and WOFF2 round trips. Reject subset, icon, split, axes and transforms.
- [x] **21.12** Axis defaults — `"default"`, `"*": "default"`, `unpinned-axes` and `report.axes`. Keep `notdefOutline` by default in `outline-render`, support `ignoreControls` for missing characters, drop `STAT` and its exclusive names when all axes are pinned.

## Phase 22 — Combining TrueType fonts

- [x] **22.1** `mergeFonts(first, second)` — combine two complete or subsetted glyf TTFs. Preserve the first font's mappings, metrics and axes. Scale the static second font to the same units per em.
- [x] **22.2** Optional `donor` for `subset` — fill missing characters using the same merge operation and independent donor axis settings. Keep the ordinary subset when the first font covers the request.

See [Combining TrueType fonts](README.md#combining-truetype-fonts) for limitations. Icon-specific selection and duplicate rejection remain in 20.9.
