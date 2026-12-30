# Browser checks

Use a clean Git checkout on the Mac with Node 24.11 or later in the 24.x line. Install the dependencies, then
[enable WebDriver](https://developer.apple.com/documentation/safari-developer-tools/macos-enabling-webdriver)
once per Mac. Run the tests from the repository root.

```sh
npm ci --ignore-scripts
safaridriver --enable
npm run test:e2e:safari
```

The command builds the current package, fonts and page, then opens each case in
the installed Safari via safaridriver. If Safari refuses the session, check
**Allow remote automation** in Safari’s Developer Settings. The runner never
changes these settings. Playwright’s WebKit is a separate test.

Copy `test-results/safari.json` before the next run. It contains the Git revision,
macOS and Safari session versions, timestamps, selected IDs, checks and measurements.
A failed run exits nonzero and keeps the available results. Nothing is uploaded.
To run just the three decomposed Й cases, use the exact IDs from
`e2e/.output/generated/manifest.json`.

```sh
npm run test:e2e:safari -- plex-u419-characters plex-u419-ligatures plex-u419-nfc
```

For decomposed Й, Ё and Á, the characters-only check records any difference.
Requesting the ligature or also including NFC must preserve the shapes and widths.
In each measurement, positive `topShift` means the ink starts lower and positive
`widthDelta` means the output is wider, in pixels at the reported font size.
`mismatch` counts covered pixels outside the raster tolerance.

## Diagnose kerning differences

The full run includes both the strict `merge-rtl` comparison and the independent
`merge-kerning` diagnostic. To collect just the measurements on a Mac, run

```sh
npm run test:e2e:safari -- merge-kerning
```

The diagnostic uses the same source, merged font and subset with a donor as
`merge-rtl`, plus five controls with `kern`, `GPOS` or both tables removed.
Each check name lists the font, size, requested direction and kerning mode.
`kerning.widths` maps each sample to its width in pixels. `observedDirection`
and `observedKerning` record the canvas settings after assignment, or `null`
when unsupported. A complete report contains 216 checks with seven widths each.
Success means all fonts loaded and all 1,512 widths were positive and finite.
`merge-rtl` still fails if the output advances differ from the source by 0.5px or more.

## Other ways to run the same cases

- `npm run test:e2e:browsers` runs Playwright Chromium, Firefox and WebKit.
  After building, `npx playwright test e2e/merge.e2e.ts --project=webkit` selects
  just the merge checks. Use `-g` to filter by title.
- `npm run test:e2e:manual` builds and serves the page. For an existing build,
  use `npm run e2e:serve`. Open the printed local URL, optionally with
  `?case=merge-rtl,split-css`, and choose **Download JSON**. The manual report
  has no WebDriver session. Include your browser and OS versions when sharing it.

## Add a check

Add a definition with a unique ID, title, source, options and expectations to
`FONT_CASES` in [cases.mjs](cases.mjs) or one of its input lists. See
[corpus.mjs](corpus.mjs) for source comparisons and [merge-cases.mjs](merge-cases.mjs)
for width checks. Rebuild with `npm run e2e:build`. The page and both runners
read the same generated manifest, so there is no second list to update.
