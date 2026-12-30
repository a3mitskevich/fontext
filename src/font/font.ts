import type * as HarfBuzzModule from "harfbuzzjs";
import { cmapFormats, reverseCmap } from "./cmap";
import { compositionSteps } from "./composition";
import { readLigatures, type LigatureRecord } from "./gsub";
import { singleVisibleGlyph, unusedSelectors } from "./selectors";
import { toSvgPath } from "./outline";
import { copyTable, modifiedTime, nonEmptyTable, verticalAdvance } from "./tables";

export type { LigatureRecord } from "./gsub";

/** A glyph of shaped text and the source text of its cluster. */
export interface ShapedGlyph {
  readonly id: number;
  readonly text: string;
}

/** A variation axis of a variable font, its values in the units of the axis. */
export interface VariationAxis {
  readonly tag: string;
  readonly min: number;
  readonly default: number;
  readonly max: number;
}

/** A single TrueType or OpenType font, read with HarfBuzz. Glyph metrics are in font units. */
export interface Font {
  /** Code points mapped by the cmap, ascending. */
  readonly codePoints: readonly number[];
  /** The head.modified date as Unix time in seconds; dates before 1970 give 0. */
  readonly modified: number;
  /** Units per em from head; HarfBuzz reads a value outside 16-16384 as 1000. */
  readonly unitsPerEm: number;
  /** The variation axes of fvar in their order; none for a static font. */
  readonly axes: readonly VariationAxis[];
  /** The glyph the cmap maps `codePoint` to, without shaping. */
  glyphForCodePoint: (codePoint: number) => number | undefined;
  /** Characters the cmap maps to `glyph`, by ascending code point. */
  stringsForGlyph: (glyph: number) => readonly string[];
  /**
   * Shapes `text` with the default features of its script and language, changed by `features`
   * in HarfBuzz's syntax, e.g. "-rlig" to turn rlig off.
   */
  shape: (text: string, features?: readonly string[]) => ShapedGlyph[];
  /**
   * Glyphs needed for Unicode composition, the result of `shape(text)` and intermediate
   * GSUB targets, e.g. a ligature a later lookup substitutes again. Ascending glyph ids.
   */
  layoutGlyphs: (text: string) => number[];
  /** Every ligature of the GSUB ligature lookups, whether a default feature reaches it or not. */
  ligatures: () => readonly LigatureRecord[];
  /** Tags of the GSUB features, each once, in the order of the feature list. */
  gsubFeatures: () => readonly string[];
  /** SVG path data of the glyph outline, y axis pointing down. */
  svgPath: (glyph: number) => string;
  advanceWidth: (glyph: number) => number;
  advanceHeight: (glyph: number) => number;
}

/** Additional queries for the subset engine, separate from the public browser Font interface. */
export interface OpenedFont extends Font {
  variationGlyph: (base: number, selector: number) => number | undefined;
  singleVisibleGlyph: (text: string, features?: readonly string[]) => number | undefined;
  unusedSelectors: (text: string) => ReadonlySet<number>;
  /** Collect intermediate mappings and the Unicode buffer immediately before glyph layout. */
  traceLigature: (text: string) => {
    formed: boolean;
    inputs: ReadonlySet<number>;
    normalized: readonly number[];
  };
}

type HarfBuzz = typeof HarfBuzzModule;
type Face = InstanceType<HarfBuzz["Face"]>;
type HbFont = InstanceType<HarfBuzz["Font"]>;
type HbBuffer = InstanceType<HarfBuzz["Buffer"]>;
type HbFeature = InstanceType<HarfBuzz["Feature"]>;

interface TraceTarget {
  readonly type: HarfBuzzModule.BufferContentType;
  readonly values: Set<number>;
  readonly normalized?: number[];
  beforeCompose?: HarfBuzzModule.GlyphInfo[];
  steps?: Set<number>;
}

interface Tracer {
  readonly buffer: HbBuffer;
  target?: TraceTarget;
}

/**
 * One buffer with a message function for every font: harfbuzzjs puts each message function into
 * the WebAssembly function table and never takes it out. Shaping is synchronous, so the glyphs
 * of one call are collected before another one can start.
 */
let tracer: Tracer | undefined;

function createTracer(hb: HarfBuzz): Tracer {
  const created: Tracer = { buffer: new hb.Buffer() };
  created.buffer.setMessageFunc((buffer, _font, message) => {
    const { target } = created;
    if (!target) {
      return true;
    }
    const collect = buffer.getContentType() === target.type;
    if (!collect && message !== "start compose" && message !== "end compose") {
      return true;
    }
    const infos = buffer.getGlyphInfos();
    if (message === "start compose") {
      target.beforeCompose = infos;
    } else if (message === "end compose" && target.beforeCompose) {
      target.steps = compositionSteps(target.beforeCompose, infos);
    }
    if (collect) {
      if (target.normalized) {
        target.normalized.length = 0;
      }
      for (const { codepoint } of infos) {
        target.values.add(codepoint);
        target.normalized?.push(codepoint);
      }
    }
    // Returning false would skip the lookup the message announces
    return true;
  });
  return created;
}

/** HarfBuzz reports Unicode values during normalization, then glyph IDs during layout. */
function traceLayout(hb: HarfBuzz, font: HbFont, text: string, target: TraceTarget) {
  tracer ??= createTracer(hb);
  const { buffer } = tracer;
  buffer.clearContents();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  tracer.target = target;
  try {
    hb.shape(font, buffer);
  } finally {
    tracer.target = undefined;
  }
  const { type, values } = target;
  const result = buffer.getGlyphInfos();
  for (const cp of target.steps ?? []) {
    const value = type === hb.BufferContentType.GLYPHS ? font.nominalGlyph(cp) : cp;
    if (value !== undefined) {
      values.add(value);
    }
  }
  if (type === hb.BufferContentType.GLYPHS) {
    for (const { codepoint } of result) {
      values.add(codepoint);
    }
  }
  return result.length === 1 && result[0].codepoint !== 0;
}

/** A detached lookup only needs the map once it has been built. */
function aliasLookup(build: () => Map<number, string[]>, eager: boolean): Font["stringsForGlyph"] {
  let reverse = eager ? build() : build;
  return (glyph) => {
    if (typeof reverse === "function") {
      reverse = reverse();
    }
    return reverse.get(glyph) ?? [];
  };
}

/** HarfBuzz truncates format 13 ranges as if each code point advanced the glyph ID.
 * Query the selected nominal encoding directly, bounded by the Unicode repertoire.
 */
function collectCodePoints(
  face: Face,
  font: HbFont,
  range: ReturnType<typeof cmapFormats>["manyToOne"],
): number[] {
  if (!range) {
    return [...face.collectUnicodes()];
  }
  const points = new Set(face.collectUnicodes());
  for (let cp = range.start; cp <= range.end; cp++) {
    if (font.nominalGlyph(cp)) {
      points.add(cp);
    }
  }
  return [...points].toSorted((a, b) => a - b);
}

/** Text of each cluster: from its start index to the start of the next cluster in text order. */
function clusterTexts(text: string, clusters: readonly number[]): Map<number, string> {
  const starts = [...new Set(clusters)].toSorted((a, b) => a - b);
  return new Map(
    starts.map((start, index) => [start, text.slice(start, starts[index + 1] ?? text.length)]),
  );
}

/** HarfBuzz features of their strings; a string HarfBuzz can't parse is an error. */
function parseFeatures(hb: HarfBuzz, features: readonly string[]): HbFeature[] {
  return features.map((feature) => {
    const parsed = hb.Feature.fromString(feature);
    if (!parsed) {
      throw new Error(`Invalid feature: ${JSON.stringify(feature)}`);
    }
    return parsed;
  });
}

/**
 * Opens an uncompressed sfnt font. HarfBuzz is imported on first use: it instantiates its
 * WebAssembly module with top-level await, which a static import would pass on to this package
 * and break `require()` of it.
 */
export async function openFont(sfnt: Uint8Array): Promise<OpenedFont> {
  const hb: HarfBuzz = await import("harfbuzzjs");
  const face = new hb.Face(new hb.Blob(sfnt), 0);
  const head = nonEmptyTable(sfnt, "head");
  if (!head) {
    throw new Error("Malformed font: it has no head table");
  }
  const font = new hb.Font(face);
  const glyphForCodePoint = (codePoint: number) => font.nominalGlyph(codePoint);
  const cmap = nonEmptyTable(sfnt, "cmap");
  const formats = cmap && cmapFormats(cmap);
  const range = formats?.manyToOne;
  // Face.collectUnicodes allocates a WASM array that harfbuzzjs 1.6.2 and 1.6.4 never free.
  // A nominal glyph lookup needs no enumeration. Capture only the numeric range.
  let points: number[] | undefined;
  const codePoints = () => (points ??= collectCodePoints(face, font, range));
  // HarfBuzz can return out-of-range values for a malformed format 10 cmap. Keep the
  // String.fromCodePoint error at open time in that case. The code points are sorted.
  const validate = Boolean(formats?.hasFormat10) && (codePoints().at(-1) ?? 0) > 0x10_ff_ff;
  const stringsForGlyph = aliasLookup(() => reverseCmap(codePoints(), glyphForCodePoint), validate);
  const advanceHeight = verticalAdvance(sfnt);
  let ligatures: Uint8Array | LigatureRecord[] | undefined = copyTable(sfnt, "GSUB");

  return {
    get codePoints() {
      return codePoints();
    },
    modified: modifiedTime(head),
    unitsPerEm: face.upem,
    axes: Object.values(face.getAxisInfos())
      .toSorted((a, b) => a.axisIndex - b.axisIndex)
      .map(({ tag, min, default: defaultValue, max }) => ({
        tag,
        min,
        default: defaultValue,
        max,
      })),
    glyphForCodePoint,
    variationGlyph: (base, selector) => font.variationGlyph(base, selector),
    stringsForGlyph,
    shape(text, features = []) {
      const buffer = new hb.Buffer();
      buffer.addText(text);
      buffer.guessSegmentProperties();
      hb.shape(font, buffer, parseFeatures(hb, features));
      const infos = buffer.getGlyphInfos();
      const texts = clusterTexts(
        text,
        infos.map(({ cluster }) => cluster),
      );
      return infos.map(({ codepoint, cluster }) => ({
        id: codepoint,
        text: texts.get(cluster) ?? "",
      }));
    },
    layoutGlyphs(text) {
      const glyphs = new Set<number>();
      traceLayout(hb, font, text, { type: hb.BufferContentType.GLYPHS, values: glyphs });
      return [...glyphs].toSorted((a, b) => a - b);
    },
    singleVisibleGlyph: (text, features = []) =>
      singleVisibleGlyph(hb, font, text, parseFeatures(hb, features)),
    unusedSelectors: (text) => unusedSelectors(hb, font, text),
    traceLigature(text) {
      const inputs = new Set<number>();
      const normalized: number[] = [];
      const type = hb.BufferContentType.UNICODE;
      const formed = traceLayout(hb, font, text, { type, values: inputs, normalized });
      return { formed, inputs, normalized };
    },
    ligatures() {
      // Discard the GSUB snapshot only after a successful parse.
      if (!Array.isArray(ligatures)) {
        ligatures = readLigatures(ligatures);
      }
      return ligatures;
    },
    gsubFeatures: () => [...new Set(face.getTableFeatureTags("GSUB"))],
    svgPath: (glyph) => toSvgPath(font.glyphToJson(glyph)),
    advanceWidth: (glyph) => font.glyphHAdvance(glyph),
    advanceHeight,
  };
}
