import fs from "node:fs";
import { c } from "./cli-output";
import { VALID_FORMATS } from "./cli-args";
export function printHelp(): void {
  console.log(`
${c.bold}fontext${c.reset} — extract and subset fonts

${c.bold}Usage:${c.reset}
  fontext ${c.dim}[options]${c.reset}

${c.bold}Common Options:${c.reset}
  ${c.cyan}-i${c.reset}, ${c.cyan}--input${c.reset} <path>        Path to the font file ${c.dim}(required)${c.reset}
  ${c.cyan}-o${c.reset}, ${c.cyan}--output${c.reset} <dir>        Output directory ${c.dim}(default: .)${c.reset}
  ${c.cyan}-n${c.reset}, ${c.cyan}--font-name${c.reset} <name>    Name for the output font ${c.dim}(required)${c.reset}
  ${c.cyan}-f${c.reset}, ${c.cyan}--formats${c.reset} <list>      icon and convert default to ${c.dim}${VALID_FORMATS.join(", ")}${c.reset}
                              subset defaults to ttf,woff,woff2 and also supports eot.
                              subset skips svg in mixed lists and rejects svg alone.
      ${c.cyan}--engine${c.reset} <type>        Engine: ${c.dim}icon${c.reset} ${c.dim}(default)${c.reset} | ${c.dim}subset${c.reset} | ${c.dim}convert${c.reset}
      ${c.cyan}--safari-fix${c.reset}            Fix OS/2 and hhea tables for Safari compatibility
      ${c.cyan}--dry-run${c.reset}              Run without writing files ${c.dim}(preview output only)${c.reset}
      ${c.cyan}--cache${c.reset}                Reuse results in .cache or the configured directory (off by default)
      ${c.cyan}--cache-dir${c.reset} <dir>      Enable the disk cache in a trusted directory for all jobs
      ${c.cyan}--no-cache${c.reset}             Skip cache reads and writes, as with --dry-run
  ${c.cyan}-s${c.reset}, ${c.cyan}--silent${c.reset}              Suppress progress and summaries ${c.dim}(--json takes priority)${c.reset}
  ${c.cyan}-j${c.reset}, ${c.cyan}--json${c.reset}                Output result as JSON ${c.dim}(for CI/scripts)${c.reset}
      ${c.cyan}--watch${c.reset}               Watch the font and matched sources for changes
      ${c.cyan}--init${c.reset}                Create .fontextrc.json via interactive wizard
  ${c.cyan}-h${c.reset}, ${c.cyan}--help${c.reset}                Show this help message
  ${c.cyan}-v${c.reset}, ${c.cyan}--version${c.reset}             Show version

${c.bold}Optimization:${c.reset}
      ${c.cyan}--css${c.reset}, ${c.cyan}--scss${c.reset}        Write @font-face and icon classes
      ${c.cyan}--types${c.reset}               Write an IconName union (.d.ts)
      ${c.cyan}--sprite${c.reset}, ${c.cyan}--glyphs${c.reset}   Write an SVG sprite or individual glyph files
      ${c.cyan}--preset${c.reset} <name>        ${c.dim}web-font${c.reset} (hinting kept, CFF desubroutinized) | ${c.dim}outline-render${c.reset} (no hinting)
                              Both keep the default layout features.
                              ${c.dim}geometry${c.reset} (subset only, simple outlines without hinting or layout)
                              Drops GSUB, GPOS, GDEF and kern unless layout features are requested.
                              All keep name ids 1,2,4,6. Flags below override preset defaults.
      ${c.cyan}--no-hinting${c.reset}          Drop TrueType hinting ${c.dim}(--hinting keeps it; subset and convert engines)${c.reset}
      ${c.cyan}--layout-features${c.reset} <v>  Layout features to keep: ${c.dim}all${c.reset} | ${c.dim}default${c.reset} | ${c.dim}tag,tag${c.reset} ${c.dim}(subset and convert engines)${c.reset}
      ${c.cyan}--name-ids${c.reset} <list>      Name ids to keep ${c.dim}(e.g. 1,2,4)${c.reset}
      ${c.cyan}--name-languages${c.reset} <v>   Name record languages to keep: ${c.dim}all${c.reset} | ${c.dim}0x409,0x419${c.reset} ${c.dim}(default: 0x409)${c.reset}
      ${c.cyan}--drop-tables${c.reset} <list>   Tables to drop ${c.dim}(e.g. MATH,DSIG)${c.reset}
      ${c.cyan}--keep-tables${c.reset} <list>   Tables to keep that would be dropped: ${c.dim}gasp, meta, PCLT${c.reset}
                              Binary convert without split, axes or transform: SVG, morx, kerx, EBDT/EBLC
      ${c.cyan}--glyph-names${c.reset}         Keep glyph names in post ${c.dim}(dropped by default)${c.reset}
      ${c.cyan}--desubroutinize${c.reset}      Inline CFF subroutines ${c.dim}(--no-desubroutinize keeps them)${c.reset}
      ${c.cyan}--notdef-outline${c.reset}      Keep the box of .notdef drawn for missing characters
      ${c.cyan}--axes${c.reset} <list>          Pin axes in any engine ${c.dim}(e.g. 'wght=700,*=default')${c.reset}
                              subset and convert also accept ranges ${c.dim}(e.g. wdth=75:100)${c.reset}
      ${c.cyan}--rename${c.reset}               Name the font after the pinned weight ${c.dim}(--no-rename disables a configured rename)${c.reset}
      ${c.cyan}--rename-family${c.reset} <name> New family name
      ${c.cyan}--rename-style${c.reset} <name>  New style name
      ${c.cyan}--split${c.reset} scripts       Also write a font per Unicode script: ${c.dim}<font-name>.<script>.<format>${c.reset}
                              ${c.dim}Each keeps digits, punctuation and marks (subset and convert engines)${c.reset}

${c.bold}Icon Engine:${c.reset} ${c.dim}--engine icon (default, for icon fonts)${c.reset}
  ${c.cyan}-l${c.reset}, ${c.cyan}--ligatures${c.reset} <list>    Comma-separated ligature names
      ${c.cyan}--scan${c.reset} <glob>         Find names and code points in sources (repeatable)
      ${c.cyan}--preserve-metrics${c.reset}   Keep the source advances and vertical metrics
  ${c.cyan}-r${c.reset}, ${c.cyan}--raws${c.reset} <list>         Comma-separated raw unicode characters
  ${c.cyan}-u${c.reset}, ${c.cyan}--unicode-ranges${c.reset} <list>  Comma-separated unicode ranges

${c.bold}Subset Engine:${c.reset} ${c.dim}--engine subset (for text fonts, preserves kerning)${c.reset}
  ${c.cyan}-c${c.reset}, ${c.cyan}--characters${c.reset} <text>   Characters to keep ${c.dim}(e.g. "ABCabc0-9")${c.reset}
      ${c.cyan}--ignore-controls${c.reset}     Don't warn about line feeds and other control characters the font lacks
  ${c.cyan}-l${c.reset}, ${c.cyan}--ligatures${c.reset} <list>    Keep the requested ligatures and their letters
  ${c.cyan}-u${c.reset}, ${c.cyan}--unicode-ranges${c.reset} <list>  Comma-separated unicode ranges

${c.bold}Convert Engine:${c.reset} ${c.dim}--engine convert (format conversion with optional optimization)${c.reset}
  ${c.dim}No glyph selection needed — converts every mapped code point.${c.reset}

${c.bold}Config file:${c.reset}
  Create ${c.cyan}.fontextrc.json${c.reset} in your project root with default options.
  Search starts in the working directory and continues upward.
  In a single job, flags such as --formats override config values.

  ${c.dim}Example .fontextrc.json:${c.reset}
  ${c.dim}{ "input": "icons.woff2", "fontName": "my-icons",${c.reset}
  ${c.dim}  "ligatures": ["home","search"], "formats": ["woff2","ttf"] }${c.reset}

  ${c.dim}Optimization keys: "preset", "hinting", "layoutFeatures" ("all", "default" or tags),${c.reset}
  ${c.dim}"nameIds", "nameLanguages", "dropTables", "keepTables", "glyphNames", "desubroutinize",${c.reset}
  ${c.dim}"notdefOutline", "axes" ({ "wght": 700, "wdth": { "min": 75, "max": 100 } }), "rename"${c.reset}
  ${c.dim}(true or { "family": "Brand", "style": "Bold" }) and "split".${c.reset}

  ${c.dim}Also "preserveMetrics", "ignoreControls", "safariFix", "scan" (array of globs),${c.reset}
  ${c.dim}"css", "scss", "types", "sprite" and "glyphs".${c.reset}

  Batch entries override shared settings. Set job options such as formats in the file.
  --input skips the batch and runs a single job.
  Use --dry-run or top-level "dryRun" to preview every job.
  Per-entry "dryRun" and "silent" are ignored. Files may be overwritten.
  Top-level "cacheDir" enables caching across runs. --cache-dir overrides it.
  To clear the cache, delete the fontext-v1 subdirectory inside it.
  ${c.dim}{ "output": "./fonts", "formats": ["woff2"],${c.reset}
  ${c.dim}  "batch": [${c.reset}
  ${c.dim}    { "input": "icons.woff2", "fontName": "icons", "ligatures": ["home"] },${c.reset}
  ${c.dim}    { "input": "symbols.ttf", "fontName": "symbols", "unicodeRanges": ["U+E000-U+E100"] }${c.reset}
  ${c.dim}  ] }${c.reset}

${c.bold}Examples:${c.reset}
  ${c.dim}$${c.reset} fontext -i icons.woff2 -n my-icons -l home,search,menu -f woff2,ttf -o ./fonts
  ${c.dim}$${c.reset} fontext -i icons.ttf -n my-icons -r "$(node -p 'String.fromCodePoint(0xE88A)')" -f woff2
  ${c.dim}$${c.reset} fontext -i icons.ttf -n my-icons -u U+E000-U+E010 -f woff2
  ${c.dim}$${c.reset} fontext -i Roboto.ttf -n roboto-latin --engine subset -c "ABCabc" -f woff2
  ${c.dim}$${c.reset} fontext -i Roboto.ttf -n roboto-cyrillic --engine subset -u U+0400-U+04FF -f woff2
  ${c.dim}$${c.reset} fontext -i Roboto.ttf -n roboto --engine convert -f woff2,ttf
  ${c.dim}$${c.reset} fontext -i Roboto.ttf -n roboto-3d --engine subset -c "ABCabc" --preset geometry -f ttf
  ${c.dim}$${c.reset} fontext ${c.dim}# uses .fontextrc.json${c.reset}
`);
}

export function printVersion(): void {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  console.log(pkg.version);
}
