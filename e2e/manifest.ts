import type {
  BrowserCase,
  BrowserCall,
  KerningCase,
  MergeCase,
  Sample,
  CheckResult,
  PageResults,
  CaseResult,
} from "./browser-types";
export type * from "./browser-types";

const syntheticFonts = [
  "source",
  "merged",
  "subset",
  "sourceNoKern",
  "mergedNoGPOS",
  "mergedNoKern",
  "mergedNoBoth",
  "subsetNoGPOS",
];
const directions = ["inherit", "ltr", "rtl"] as const;
const modes = ["normal", "none", "auto"] as const;
const kerningTexts = ["AV", "VA", "A\u0301V", "בא", "אב", "دا", "اد"];

// Only measure text covered by the font. A fallback face could hide a lost pair.
const rubik = ["AV", "AW", "בל", "לב"];
const plex = ["To", "oT", "T\u0301o", "ГА"];
const combined = [...rubik, ...plex];
export const realKerningTexts = {
  rubikBoth: rubik,
  rubikKern: rubik,
  rubikGPOS: rubik,
  rubikNeither: rubik,
  plexGPOS: plex,
  plexNoGPOS: plex,
  fromKernMerge: combined,
  fromKernSubset: combined,
  mergeOnlyKern: combined,
  mergeOnlyGPOS: combined,
  mergeNeither: combined,
  subsetNeither: combined,
  fromGPOSMerge: combined,
  fromGPOSSubset: combined,
  fromBothMerge: combined,
  fromBothSubset: combined,
  fromBothNoDonor: rubik,
};

function rows(fonts: Record<string, string[]>) {
  return [1000, 40, 16].flatMap((size) =>
    directions.flatMap((direction) =>
      modes.flatMap((kerning) =>
        Object.entries(fonts).map(([font, texts]) => ({
          name: `${font} ${size}px ${direction} ${kerning}`,
          texts,
          font,
          size,
          direction,
          kerning,
        })),
      ),
    ),
  );
}

const kerningRows = rows(Object.fromEntries(syntheticFonts.map((font) => [font, kerningTexts])));
const realRows = rows(realKerningTexts);
export const kerningRowsFor = (item: KerningCase) =>
  item.profile === "rubik" ? realRows : kerningRows;
const textsByCheck = new Map([...kerningRows, ...realRows].map(({ name, texts }) => [name, texts]));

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
    if (item.kind === "kerning") {
      const labels = item.profile === "rubik" ? Object.keys(realKerningTexts) : syntheticFonts;
      const paths = labels.map((label) => item.fonts?.[label]);
      if (
        paths.some((path) => typeof path !== "string" || !path) ||
        new Set(paths).size !== paths.length
      ) {
        throw new Error(`Missing or duplicate fonts for kerning case ${item.id}`);
      }
    }
    if (
      item.kind === "merge" &&
      item.samples?.some((s) => (s.fonts ?? Object.keys(item.fonts)).length === 0)
    ) {
      throw new Error(`No target fonts for merge case ${item.id}`);
    }
    // Successful font/module loads alone must never count as a run.
    if (item.kind !== "split" && item.kind !== "kerning") {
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
  if (item.kind === "kerning") {
    return (
      names(kerningRowsFor(item).map((row) => row.name)) &&
      checks.every((check) => Boolean(check.kerning))
    );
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
export function reportCheck({
  name,
  passed,
  detail,
  measurement,
  kerning,
}: CheckResult): CheckResult {
  const result: CheckResult = { name: safe(name), passed, detail: safe(detail) };
  if (kerning) {
    const { observedDirection, observedKerning, widths } = kerning;
    const texts = textsByCheck.get(name);
    if (
      (observedDirection !== null && !directions.includes(observedDirection)) ||
      (observedKerning !== null && !modes.includes(observedKerning)) ||
      !texts ||
      !texts.every((text) => Number.isFinite(widths?.[text]) && widths[text] > 0)
    ) {
      throw new Error("Page returned an invalid kerning measurement");
    }
    result.kerning = {
      observedDirection,
      observedKerning,
      widths: Object.fromEntries(texts.map((text) => [text, widths[text]])),
    };
  }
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
