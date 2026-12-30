import type { CheckResult, FontCase, LoadableFormat, Metrics, Sample } from "../manifest";
import { previews } from "./report";
import { fetchBytes, fetchText, loadFace } from "./fetch";
import {
  BOX_TOLERANCE_PX,
  canvasWidth,
  compare,
  type Comparison,
  drawSvgGlyph,
  drawText,
  FONT_SIZE,
  MAX_MISMATCH,
  PATH_BOX_TOLERANCE_PX,
  measure,
  mismatchRatio,
} from "./raster";

/** A check with the drawings behind it, so the report can show what was compared. */
export interface Check extends CheckResult {
  drawings?: HTMLElement;
}

const LOADABLE_FORMATS: LoadableFormat[] = ["ttf", "woff", "woff2", "eot"];
/**
 * The icon engine truncates advances to whole units of its em, at least 512 units (`MIN_EM` in
 * src/engines/svg-font.ts), and Firefox rounds advances to whole pixels.
 */
const ADVANCE_TOLERANCE_PX = 1 + FONT_SIZE / 512;
/** Browsers round ascent and descent to whole pixels. */
const METRICS_TOLERANCE_PX = 1.5;
/** A kerned pair moves its glyphs by far more than this at FONT_SIZE. */
const KERNING_MIN_PX = 2;
/**
 * Gecko on macOS takes the line gap of `line-height: normal` from elsewhere than the patched hhea
 * and OS/2 tables, so only Chromium and WebKit are held to the typo line height.
 */
const IS_GECKO = navigator.userAgent.includes("Firefox/");
const GECKO_LINE_GAP = "not asserted in Firefox, which ignores the patched line gap";
const EOT_SIZE_OFFSET = 0;
const EOT_FONT_DATA_SIZE_OFFSET = 4;

const pass = (name: string, detail = ""): Check => ({ name, passed: true, detail });
const fail = (name: string, detail: string): Check => ({ name, passed: false, detail });

/** The TrueType font an EOT wraps: its last FontDataSize bytes, stored uncompressed by ttf2eot. */
function eotPayload(eot: ArrayBuffer): ArrayBuffer {
  const view = new DataView(eot);
  const eotSize = view.getUint32(EOT_SIZE_OFFSET, true);
  const fontDataSize = view.getUint32(EOT_FONT_DATA_SIZE_OFFSET, true);
  if (eotSize !== eot.byteLength || fontDataSize > eotSize) {
    throw new Error(
      `EOT header sizes ${eotSize}/${fontDataSize} don't fit ${eot.byteLength} bytes`,
    );
  }
  return eot.slice(eotSize - fontDataSize);
}

function shapeCheck(
  name: string,
  sample: Sample,
  comparison: Comparison,
  widthDelta: number,
  boxTolerance = BOX_TOLERANCE_PX,
): Check {
  const { boxShift, topShift, covered, mismatch } = comparison;
  let result: CheckResult;
  if (topShift === null) {
    // A literal space in a generated SVG font intentionally has no outline.
    result =
      sample.text === " " && covered === 0 && sample.expect === "match"
        ? pass(name, "blank space")
        : fail(name, "blank drawing");
  } else {
    const matches = mismatchRatio(comparison) <= MAX_MISMATCH && boxShift <= boxTolerance;
    const passed = sample.expect === "diagnostic" || matches === (sample.expect === "match");
    const detail = `${mismatch}/${covered} pixels differ, box shift ${boxShift}px, top shift ${topShift}px, width change ${widthDelta}px (${sample.expect})`;
    const measurement = {
      expect: sample.expect,
      size: FONT_SIZE,
      boxShift,
      topShift,
      widthDelta,
      mismatch,
      covered,
      matches,
    };
    result = { name, passed, detail, measurement };
  }
  return { ...result, drawings: previews(result, comparison) };
}

function advanceCheck(
  name: string,
  actual: number,
  expected: number,
  tolerance = ADVANCE_TOLERANCE_PX,
): Check {
  const detail = `${actual.toFixed(2)}px, source ${expected.toFixed(2)}px`;
  return Math.abs(actual - expected) <= tolerance ? pass(name, detail) : fail(name, detail);
}

/** Draws each sample with the output font and with the source font and compares. */
function sampleChecks(label: string, family: string, reference: string, sample: Sample): Check[] {
  const referenceText = sample.referenceText ?? sample.text;
  const referenceSize = FONT_SIZE * sample.referenceScale;
  const outputAdvance = measure(family, FONT_SIZE, sample.text).width;
  const referenceAdvance = measure(reference, referenceSize, referenceText).width;
  if (sample.exactAdvance && (!(outputAdvance > 0) || !(referenceAdvance > 0))) {
    return [fail(`${label} advance`, "expected two positive widths")];
  }
  const width = canvasWidth(Math.max(outputAdvance, referenceAdvance));
  const comparison = compare(
    drawText(reference, referenceSize, referenceText, width),
    drawText(family, FONT_SIZE, sample.text, width),
  );
  const checks = [
    shapeCheck(
      `${label} shape ${JSON.stringify(sample.text)}`,
      sample,
      comparison,
      outputAdvance - referenceAdvance,
    ),
  ];
  if (sample.expect === "match" || (sample.expect === "mismatch" && sample.exactAdvance)) {
    checks.push(
      advanceCheck(
        `${label} advance ${JSON.stringify(sample.text)}`,
        outputAdvance,
        referenceAdvance,
        sample.exactAdvance ? 0 : ADVANCE_TOLERANCE_PX,
      ),
    );
  }
  return checks;
}

/** The source font must kern the sample in this browser, or the width check can't see lost kerning. */
function kerningCheck(reference: string, sample: Sample): Check {
  const name = `source kerns ${JSON.stringify(sample.text)}`;
  const whole = measure(reference, FONT_SIZE, sample.text).width;
  const parts = [...sample.text].reduce(
    (sum, char) => sum + measure(reference, FONT_SIZE, char).width,
    0,
  );
  const detail = `kerned ${whole.toFixed(2)}px, unkerned ${parts.toFixed(2)}px`;
  return Math.abs(parts - whole) >= KERNING_MIN_PX ? pass(name, detail) : fail(name, detail);
}

function lineHeight(family: string, text: string): number {
  const block = document.createElement("div");
  block.style.cssText = `position:absolute;visibility:hidden;font:${FONT_SIZE}px "${family}";line-height:normal;white-space:nowrap`;
  block.textContent = text;
  document.body.append(block);
  const { height } = block.getBoundingClientRect();
  block.remove();
  return height;
}

/** Metrics of text the font maps: a character it lacks brings in the line box of a fallback font. */
function metricsChecks(label: string, family: string, text: string, expected: Metrics): Check[] {
  const metrics = measure(family, FONT_SIZE, text);
  const within = (name: string, actual: number, em: number): Check => {
    const detail = `${actual.toFixed(2)}px, expected ${(em * FONT_SIZE).toFixed(2)}px`;
    return Math.abs(actual - em * FONT_SIZE) <= METRICS_TOLERANCE_PX
      ? pass(`${label} ${name}`, detail)
      : fail(`${label} ${name}`, detail);
  };
  const lineGapChecked = within(
    "line height",
    lineHeight(family, text),
    expected.ascent + expected.descent + expected.lineGap,
  );
  return [
    within("ascent", metrics.fontBoundingBoxAscent, expected.ascent),
    within("descent", metrics.fontBoundingBoxDescent, expected.descent),
    IS_GECKO
      ? pass(lineGapChecked.name, `${lineGapChecked.detail}; ${GECKO_LINE_GAP}`)
      : lineGapChecked,
  ];
}

async function formatChecks(
  fontCase: FontCase,
  format: LoadableFormat,
  reference: string,
): Promise<Check[]> {
  const path = fontCase.outputs[format];
  if (!path) {
    return [];
  }
  const label = format === "eot" ? "eot (wrapped TTF)" : format;
  const family = `out-${fontCase.id}-${format}`;
  try {
    const data = await fetchBytes(path);
    await loadFace(family, format === "eot" ? eotPayload(data) : data);
  } catch {
    return [fail(`${label} loads`, "Cannot fetch or decode the font")];
  }
  return [
    pass(`${label} loads`),
    ...(fontCase.compareMetrics
      ? (["fontBoundingBoxAscent", "fontBoundingBoxDescent"] as const).map((key) => {
          const text = fontCase.samples[0].text;
          return advanceCheck(
            `${label} ${key}`,
            measure(family, FONT_SIZE, text)[key],
            measure(reference, FONT_SIZE, text)[key],
          );
        })
      : []),
    ...fontCase.samples.flatMap((sample) => sampleChecks(label, family, reference, sample)),
    ...(fontCase.metrics
      ? metricsChecks(label, family, fontCase.samples[0].text, fontCase.metrics)
      : []),
  ];
}

function svgGlyphCheck(
  glyphs: Element[],
  unitsPerEm: number,
  reference: string,
  sample: Sample,
): Check[] {
  const name = `svg glyph ${JSON.stringify(sample.text)}`;
  const glyph = glyphs.find((element) => element.getAttribute("unicode") === sample.text);
  if (!glyph) {
    return [fail(name, "no <glyph> element has this unicode")];
  }
  const referenceSize = FONT_SIZE * sample.referenceScale;
  const referenceAdvance = measure(reference, referenceSize, sample.text).width;
  const advance = (Number(glyph.getAttribute("horiz-adv-x")) * FONT_SIZE) / unitsPerEm;
  const width = canvasWidth(Math.max(advance, referenceAdvance));
  const comparison = compare(
    drawText(reference, referenceSize, sample.text, width),
    drawSvgGlyph(glyph.getAttribute("d") ?? "", FONT_SIZE / unitsPerEm, width),
  );
  return [
    shapeCheck(
      `${name} shape`,
      sample,
      comparison,
      advance - referenceAdvance,
      PATH_BOX_TOLERANCE_PX,
    ),
    advanceCheck(`${name} advance`, advance, referenceAdvance),
  ];
}

/** The SVG font must be well-formed XML with a glyph drawing each sample like the source. */
async function svgChecks(fontCase: FontCase, reference: string): Promise<Check[]> {
  if (!fontCase.outputs.svg) {
    return [];
  }
  let text: string;
  try {
    text = await fetchText(fontCase.outputs.svg);
  } catch {
    return [fail("svg loads", "Cannot fetch the SVG font")];
  }
  const document = new DOMParser().parseFromString(text, "image/svg+xml");
  const error = document.querySelector("parsererror");
  if (error) {
    return [fail("svg is well-formed XML", "XML parser error")];
  }
  const glyphs = [...document.querySelectorAll("glyph")];
  const unitsPerEm = Number(document.querySelector("font-face")?.getAttribute("units-per-em"));
  if (!(unitsPerEm > 0)) {
    return [fail("svg has units per em", "no font-face element with a positive units-per-em")];
  }
  return [
    pass("svg is well-formed XML"),
    ...fontCase.svgSamples.flatMap((sample) =>
      svgGlyphCheck(glyphs, unitsPerEm, reference, sample),
    ),
  ];
}

export async function runFontCase(fontCase: FontCase): Promise<Check[]> {
  const reference = `ref-${fontCase.id}`;
  try {
    await loadFace(reference, await fetchBytes(fontCase.reference));
  } catch {
    return [fail("source font loads", "Cannot fetch or decode the font")];
  }
  const checks: Check[] = fontCase.samples
    .filter((sample) => sample.kerned)
    .map((sample) => kerningCheck(reference, sample));
  for (const format of [...LOADABLE_FORMATS, "svg"] as const) {
    try {
      const result =
        format === "svg"
          ? await svgChecks(fontCase, reference)
          : await formatChecks(fontCase, format, reference);
      checks.push(...result);
    } catch {
      checks.push(fail(`${format} renders`, "Cannot measure or draw the sample"));
    }
  }
  return checks;
}
