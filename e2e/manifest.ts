/**
 * What `e2e/generate.mjs` writes to `generated/manifest.json`: the fonts fontext built for each
 * case and what the browser checks them against. Paths are relative to the page.
 */

export type OutputFormat = "ttf" | "woff" | "woff2" | "eot" | "svg";

/** Formats a browser loads with `FontFace`; EOT is loaded through the TrueType font it wraps. */
export type LoadableFormat = Exclude<OutputFormat, "svg">;

/**
 * Text rendered with the output font and with the source font. The source font is drawn
 * `referenceScale` times larger: the icon engine scales every glyph so its vertical advance fills
 * the em. `referenceText` draws different text with the source font, and `expect: "mismatch"`
 * means the drawings must differ, which shows the comparison can tell glyphs apart.
 */
export interface Sample {
  text: string;
  referenceScale: number;
  referenceText?: string;
  expect: "match" | "mismatch" | "diagnostic";
  exactAdvance?: boolean;
  /** The source font kerns the text, so its width must differ from the sum of its characters. */
  kerned?: boolean;
}

/** Vertical metrics in em units every browser should use once `safariFix` is applied. */
export interface Metrics {
  ascent: number;
  descent: number;
  lineGap: number;
}

interface NamedCase {
  id: string;
  title: string;
}

export interface FontCase extends NamedCase {
  kind: "font";
  engine: "icon" | "subset" | "convert";
  /** The option passed to `extract()`, for display. */
  option: string;
  /** The source font as TTF or OTF, so the browser can render the expected glyphs. */
  reference: string;
  outputs: Partial<Record<OutputFormat, string>>;
  samples: Sample[];
  /** Glyphs of the SVG font: single characters or ligature texts. */
  svgSamples: Sample[];
  metrics?: Metrics;
  compareMetrics?: boolean;
}

export type CallResult = { value: unknown } | { error: string };

/** A call of the `fontext/browser` entry and what it returns in Node. */
export interface BrowserCall {
  label: string;
  input: string;
  call:
    | { name: "findMetaByLigatures"; ligatures: string[] }
    | { name: "findMetaByCodePoints"; codePoints: number[] }
    | { name: "findLigaturesByRaws"; raws: string[] }
    | { name: "findMissingCodePoints"; text: string }
    | { name: "createFont" };
  expected: CallResult;
}

export interface MergeCase extends NamedCase {
  kind: "merge";
  fonts: Record<string, string>;
  samples: { text: string; expected: string | number; fonts?: string[] }[];
}

export type BrowserCase =
  | FontCase
  | MergeCase
  | (NamedCase & { kind: "split" })
  | (NamedCase & { kind: "browser"; calls: BrowserCall[] });

export interface Manifest {
  revision: string | null;
  cases: BrowserCase[];
}

/** One selection rule for generation, both runners and the manual page. */
export function selectCases(cases: BrowserCase[], requested: string[] = []): BrowserCase[] {
  const ids = new Set(cases.map(({ id }) => id));
  if (
    ids.size === 0 ||
    ids.size !== cases.length ||
    cases.some(({ id }) => typeof id !== "string" || !/^[a-z0-9-]+$/u.test(id))
  ) {
    throw new Error("Empty case list, invalid or duplicate case ID");
  }
  for (const item of cases) {
    if (
      item.kind === "merge" &&
      item.samples?.some((s) => (s.fonts ?? Object.keys(item.fonts)).length === 0)
    ) {
      throw new Error(`No target fonts for merge case ${item.id}`);
    }
    // Successful font/module loads alone must never count as a run.
    if (item.kind !== "split") {
      const checks = item.kind === "browser" ? item.calls : item.samples;
      if (!Array.isArray(checks) || checks.length === 0) {
        throw new Error(`No checks defined for case ${item.id}`);
      }
    }
  }
  if (new Set(requested).size !== requested.length || requested.some((id) => !ids.has(id))) {
    throw new Error("Unknown or duplicate case ID. Check generated/manifest.json");
  }
  return requested.length === 0 ? cases : cases.filter(({ id }) => requested.includes(id));
}

export interface Measurement {
  expect: Sample["expect"];
  size: number;
  topShift: number;
  widthDelta: number;
  boxShift: number;
  mismatch: number;
  covered: number;
  matches: boolean;
}

/** One check of a case in one browser; `detail` explains a failure. */
export interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
  measurement?: Measurement;
}

export interface CaseResult {
  id: string;
  checks: CheckResult[];
}

/** What the page exposes as `window.fontextE2E` once every requested case has run. */
export interface PageResults {
  done: boolean;
  selected: string[];
  revision: string | null;
  cases: CaseResult[];
}

export const ranges = ["1", "\u0301", "A", "Ω", "Д"].map((text, index) => ({
  text,
  expected: [1, 1, 1, 2, 3][index],
  name: `Load U+${text.codePointAt(0)?.toString(16)}`,
}));

export function mergeSamples(item: MergeCase) {
  return item.samples.flatMap(({ text, expected, fonts = Object.keys(item.fonts) }) =>
    fonts.map((label) => ({
      text,
      expected,
      label,
      name: `${label} advance ${JSON.stringify(text)}`,
    })),
  );
}

export const browserCallName = (call: BrowserCall): string => `browser entry ${call.label}`;
export const formatLabel = (format: string): string =>
  format === "eot" ? "eot (wrapped TTF)" : format;
export function sampleNames(label: string, sample: Sample) {
  const text = JSON.stringify(sample.text);
  const checkAdvance =
    sample.expect === "match" || (sample.expect === "mismatch" && sample.exactAdvance);
  return {
    shape: `${label} shape ${text}`,
    advance: checkAdvance ? `${label} advance ${text}` : undefined,
  };
}

/** Validate the actual assertions in order, not just their number or the font loads. */
export function complete(item: BrowserCase, checks: CheckResult[]): boolean {
  const names = (expected: string[]): boolean =>
    checks.length === expected.length &&
    expected.every((name, i) => checks[i].name === name || checks[i].name === safe(name));
  if (item.kind === "split") {
    return names(ranges.map((range) => range.name));
  }
  if (item.kind === "browser") {
    return names(["fontext/browser loads", ...item.calls.map((call) => browserCallName(call))]);
  }
  if (item.kind === "merge") {
    return names(mergeSamples(item).map((sample) => sample.name));
  }
  const expected: string[] = [];
  const shapes = new Map<number, Sample>();
  for (const sample of item.samples.filter((s) => s.kerned)) {
    expected.push(`source kerns ${JSON.stringify(sample.text)}`);
  }
  for (const format of Object.keys(item.outputs)) {
    const label = formatLabel(format);
    if (format === "svg") {
      expected.push("svg is well-formed XML");
      for (const sample of item.svgSamples) {
        const glyph = `svg glyph ${JSON.stringify(sample.text)}`;
        shapes.set(expected.length, sample);
        expected.push(`${glyph} shape`, `${glyph} advance`);
      }
    } else {
      expected.push(`${label} loads`);
      if (item.compareMetrics) {
        expected.push(`${label} fontBoundingBoxAscent`, `${label} fontBoundingBoxDescent`);
      }
      for (const sample of item.samples) {
        const { shape, advance } = sampleNames(label, sample);
        shapes.set(expected.length, sample);
        expected.push(shape);
        if (advance) {
          expected.push(advance);
        }
      }
      if (item.metrics) {
        expected.push(`${label} ascent`, `${label} descent`, `${label} line height`);
      }
    }
  }
  return (
    shapes.size > 0 &&
    names(expected) &&
    [...shapes].every(([i, sample]) => {
      const { measurement, detail } = checks[i];
      if (!measurement) {
        return sample.text === " " && sample.expect === "match" && detail === "blank space";
      }
      return (
        measurement.expect === sample.expect &&
        (sample.expect === "diagnostic" ||
          (measurement.matches === (sample.expect === "match") &&
            (!sample.exactAdvance || measurement.widthDelta === 0)))
      );
    })
  );
}

/** An empty, stale or partial response must fail even when it contains no failed checks. */
export function caseResult(
  page: PageResults,
  item: BrowserCase,
  revision: string | null,
): CaseResult {
  const { id } = item;
  const result = page.cases?.[0];
  if (
    page.done !== true ||
    page.revision !== revision ||
    !Array.isArray(page.selected) ||
    !Array.isArray(page.cases) ||
    page.selected.length !== 1 ||
    page.selected[0] !== id ||
    page.cases.length !== 1 ||
    result?.id !== id ||
    !Array.isArray(result.checks) ||
    result.checks.length === 0 ||
    result.checks.some(
      (check) =>
        typeof check?.name !== "string" ||
        !check.name ||
        typeof check.passed !== "boolean" ||
        typeof check.detail !== "string",
    ) ||
    (result.checks.every((check) => check.passed) && !complete(item, result.checks))
  ) {
    throw new Error("Page returned missing, unexpected or incomplete checks");
  }
  return { id, checks: result.checks.map((check) => reportCheck(check)) };
}

const safe = (text: string): string =>
  /(?:file:|~\/|(?:^|[^a-zA-Z0-9])\/[^/ ]+\/|[A-Za-z]:\\|\b(?:user|config)=)/iu.test(text)
    ? "Local detail omitted"
    : text;

/** Keep the report independent of DOM nodes, driver metadata and local file names in errors. */
export function reportCheck({ name, passed, detail, measurement }: CheckResult): CheckResult {
  const result: CheckResult = { name: safe(name), passed, detail: safe(detail) };
  if (measurement) {
    const { expect, size, topShift, widthDelta, boxShift, mismatch, covered, matches } =
      measurement;
    const numeric = { size, topShift, widthDelta, boxShift, mismatch, covered };
    if (
      !["match", "mismatch", "diagnostic"].includes(expect) ||
      typeof matches !== "boolean" ||
      !Object.values(numeric).every((value) => Number.isFinite(value)) ||
      covered <= 0
    ) {
      throw new Error("Page returned an invalid measurement");
    }
    result.measurement = { expect, ...numeric, matches };
  }
  return result;
}
