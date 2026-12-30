export const Format = {
  TTF: "ttf",
  EOT: "eot",
  WOFF: "woff",
  WOFF2: "woff2",
  SVG: "svg",
} as const;

export type Formats = (typeof Format)[keyof typeof Format];

/** Options of `findMissingCodePoints`. */
export interface MissingCodePointsOptions {
  /**
   * Leave out control characters (line feed, tab) and default ignorable ones (ZWJ, ZWNJ,
   * variation selectors): renderers lay them out or hide them, no font needs a glyph for them.
   */
  ignoreControls?: boolean;
}

/** Raw bytes of a TTF, OTF, WOFF or WOFF2 font. */
export type FontInput = Buffer | Uint8Array | ArrayBuffer;

/** Tables of a font and their lengths in bytes, by tag without trailing spaces ("cvt", "CFF"). */
export type TableSizes = Record<string, number>;

/** The tables of the input and of the output, and those of the input the output lacks. */
export interface TablesReport {
  /** The input after WOFF or WOFF2 decompression, before instancing. */
  input: TableSizes;
  /** The TTF every binary format was encoded from, after the transform hook. */
  output: TableSizes;
  /** Tags of the input the output has no table for, in alphabetical order. */
  dropped: string[];
}

/** A variation axis of the output, its values in the units of the axis. */
export interface AxisReport {
  tag: string;
  min: number;
  default: number;
  max: number;
}

/** What became of the variation axes of a variable input. */
export interface AxesReport {
  /** Axes the output no longer varies along, by tag: the value it was instanced at. */
  pinned: Record<string, number>;
  /** Axes the output still varies along, in the order of its fvar. */
  variable: AxisReport[];
}

/** Nominal code points in selection order. Excluded gaps were outside donor.characters. */
export type CoverageReport = Record<"fromPrimary" | "fromDonor" | "missing" | "excluded", number[]>;

export interface OptimizationReport {
  originalSize: number;
  formats: Partial<Record<Formats, { size: number; saving: number }>>;
  /** The tables of the input and the output; none when only SVG was built. */
  tables?: TablesReport;
  /** The axes of a variable input in the output; none for a static input or only SVG. */
  axes?: AxesReport;
  /** The whole subset selection with coverage enabled, omitted on individual chunks. */
  coverage?: CoverageReport;
}

/**
 * Something of the source font the output could not keep. `legacy-kern`: the font kerns only in
 * the legacy kern table, and part of that kerning was left out. `missing-characters`: the font
 * has no glyph for some `characters` of the subset engine. `unpinned-axes`: `axes` pins every
 * axis it names, but the font has others, so the output stays variable.
 */
export interface FontWarning {
  code: "legacy-kern" | "missing-characters" | "unpinned-axes";
  message: string;
}

/**
 * The font of one script when the output is split by script. Its font maps the script's code
 * points and every Common and Inherited one of the selection (digits, punctuation, space,
 * combining marks), so it draws text of its script on its own.
 */
export type FontChunk = Partial<Record<Formats, Buffer>> & {
  /**
   * The Unicode Script in lowercase, e.g. "latin", "cyrillic", "old_italic"; "unknown" for code
   * points of no script (private use), "common" when the selection has only Common and
   * Inherited code points.
   */
  script: string;
  /** Every code point the chunk's font maps, ascending. */
  codePoints: number[];
  /**
   * The code points to load this font for, in CSS `unicode-range` syntax
   * ("U+0020-007E,U+00A0"): those of its script, and in the first chunk only (latin if there is
   * one) the Common and Inherited ones too, so a digit doesn't make the browser load every chunk.
   */
  unicodeRange: string;
  meta: GlyphMeta[];
  report: OptimizationReport;
  warnings: FontWarning[];
};

export type ExtractedResult = Partial<Record<Formats, Buffer>> & {
  meta: GlyphMeta[];
  report: OptimizationReport;
  warnings: FontWarning[];
  /** A font per script, only with `split: "scripts"`; the fields above are the unsplit font. */
  chunks?: FontChunk[];
};

export interface GlyphMeta {
  name: string;
  unicode: string[];
  svg: string;
}

export type Engine = "icon" | "subset" | "convert";

/**
 * All presets keep name ids 1, 2, 4 and 6 and leave formats and axes to the caller.
 * `web-font` keeps hinting and inlines CFF subroutines for compression. `outline-render`
 * drops hinting and gasp and keeps CFF subroutines for raw fonts. Both use HarfBuzz's
 * default layout features. `geometry` (subset only) uses the outline settings for simple
 * shapes with no layout features and drops GSUB, GPOS, GDEF and kern. Requesting features
 * disables those automatic drops. Explicit `dropTables` replaces the list.
 */
export type Preset = "web-font" | "outline-render" | "geometry";

/** Layout features to keep: every one, HarfBuzz's default set or these tags. */
export type LayoutFeatures = "all" | "default" | string[];

/**
 * A setting of a variation axis, in the units of the axis (wght 100-900, wdth in percent): a
 * value pins the axis, "default" pins it at the font's default, `{ min, max }` narrows its range.
 */
export type AxisSetting = number | "default" | { min: number; max: number };

/**
 * Variation axis settings by axis tag, e.g. `{ wght: 700, wdth: { min: 75, max: 100 } }`. The key
 * `"*"` with "default" pins every axis the others don't name at its default:
 * `{ wght: 700, "*": "default" }` gives a static font of any variable one.
 */
export type Axes = Record<string, AxisSetting>;

/**
 * New names for the output font: its family and style, as in "Inter" and "SemiBold". `true`, or
 * a part left out, takes the family of the source and the style of the pinned wght axis (700:
 * Bold), else the style of the source.
 */
export type Rename = true | { family?: string; style?: string };

/** Languages of the name records to keep: every one or these language ids, e.g. 0x409. */
export type NameLanguages = "all" | number[];

/**
 * How to split the output into several fonts. `scripts`: a font per Unicode script, for CSS
 * `unicode-range` and runtimes that pick a fallback font per missing glyph.
 */
export type Split = "scripts";

/** The chunk a transform gets; the unsplit font comes without a context. */
export interface TransformContext {
  /** The script of the chunk, `FontChunk.script`. */
  readonly script: string;
}

/**
 * Rewrites the final TrueType or OpenType font; its result is encoded into every binary format.
 * It must return an uncompressed font, not WOFF, WOFF2 or a collection. The chunks of a split
 * come with a context naming their script; the unsplit font comes without one.
 */
export type FontTransform = (
  ttf: Uint8Array,
  context?: TransformContext,
) => Uint8Array | Promise<Uint8Array>;

interface BaseOption {
  fontName: string;
  /**
   * Icon and convert default to all five formats. Subset defaults to TTF, WOFF and WOFF2
   * and also accepts EOT. It skips SVG in mixed lists and rejects SVG alone.
   */
  formats?: Formats[];
  safariFix?: boolean;
  silent?: boolean;
  /** Explicit options override this preset. Only the subset engine accepts `geometry` at runtime. */
  preset?: Preset;
  /**
   * Instance a variable font first: a value pins an axis, `{ min, max }` narrows it (not in the
   * icon engine, whose font is static). Unknown axes, values outside the font's range and static
   * fonts are rejected.
   */
  axes?: Axes;
  /**
   * Rewrite the family and style names, e.g. after pinning wght, which leaves the names of the
   * default instance: name ids 1, 2, 4 and 6 (3, 16 and 17 when needed) in Windows English, and
   * the bold and italic bits of OS/2 and head. CFF1 names follow the family, full and PostScript names.
   */
  rename?: Rename;
  /** Name ids to keep. */
  nameIds?: number[];
  /** Use `post` format 2 for PDF glyph names. The default format 3 omits names. */
  glyphNames?: boolean;
  /** Tables to drop, tags of 1-4 printable ASCII characters; shorter tags are padded with spaces. */
  dropTables?: string[];
  /**
   * Called once with the final TTF (after kerning restore and Safari fix, before encoding); its
   * result is encoded into every binary format, and the subset and convert engines read `meta`
   * from it. Not called when only `svg` is requested. With `split` it is called once more for each
   * chunk, with the chunk's script in the context.
   */
  transform?: FontTransform;
}

/**
 * Options of the engines that subset a source font. The icon engine builds its font from SVG
 * outlines, with no hinting and one `liga` feature it needs, so it takes neither.
 */
interface SourceLayoutOption {
  /**
   * Keep TrueType hinting: fpgm, prep, cvt, gasp, glyph instructions, hdmx and VDMX. HarfBuzz
   * drops LTSH either way.
   */
  hinting?: boolean;
  /** Layout features to keep: every one ("all"), HarfBuzz's default set ("default") or these tags. */
  layoutFeatures?: LayoutFeatures;
  /**
   * Languages of the name records to keep: every one ("all") or these language ids. By default
   * only English (United States), 0x409.
   */
  nameLanguages?: NameLanguages;
  /**
   * Tables to keep that HarfBuzz or `hinting: false` would drop: gasp, meta and PCLT.
   * Unsplit binary convert without axes or transform can also keep SVG, morx, kerx and EBDT/EBLC.
   * Keeping those tables retains every glyph at its original index.
   */
  keepTables?: string[];
  /**
   * Inline the subroutines of CFF outlines: about 2-8% smaller after WOFF2, WOFF or HTTP
   * compression, up to half again as large as a raw font. TrueType outlines don't change.
   */
  desubroutinize?: boolean;
  /**
   * Keep the outline of .notdef, the box a renderer without fallback fonts draws for a character
   * the font lacks. HarfBuzz empties it in TrueType outlines by default (CFF keeps it); the
   * outline-render and geometry presets keep it.
   */
  notdefOutline?: boolean;
}

/**
 * Splitting the output of the engines that subset a source font. The icon engine's glyphs are
 * private use code points and ligatures, which have no script, so it takes no split.
 */
interface SplitOption {
  /**
   * Also build a font per Unicode script into `chunks`: `scripts`. Each keeps the selection's
   * Common and Inherited code points and the ligatures of its script.
   */
  split?: Split;
}

export interface IconOption extends BaseOption {
  engine?: "icon";
  /** Keep the source em, advances, baseline and line metrics instead of normalizing each glyph. */
  preserveMetrics?: boolean;
  ligatures?: string[];
  raws?: string[];
  unicodeRanges?: string[];
}

/** Merging requires two uncompressed TrueType fonts with glyf outlines. */
export interface SubsetDonor {
  input: FontInput;
  /** Limit additions to these characters. Omit for all gaps, use "" to fill none. */
  characters?: string;
  /** A variable donor must be pinned to a single instance before merging. */
  axes?: Axes;
}

export interface SubsetOption extends BaseOption, SourceLayoutOption, SplitOption {
  engine: "subset";
  /** Include report.coverage for characters, unicodeRanges and literal ligature inputs. */
  coverage?: boolean;
  /** Fill gaps in one selection. The primary font wins every overlap. See SubsetDonor. */
  donor?: SubsetDonor;
  characters?: string;
  /**
   * Leave control characters (line feed, tab) out of the `missing-characters` warning; default
   * ignorable ones (ZWJ, variation selectors) are left out anyway.
   */
  ignoreControls?: boolean;
  ligatures?: string[];
  unicodeRanges?: string[];
}

export interface ConvertOption extends BaseOption, SourceLayoutOption, SplitOption {
  engine: "convert";
}

export type MinifyOption = IconOption | SubsetOption | ConvertOption;
