import type { CheckResult } from "../manifest";
import type { Check } from "./checks";
import { type Comparison, diffImage } from "./raster";

const THUMBNAIL_HEIGHT = 96;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function thumbnail(source: HTMLCanvasElement, caption: string): HTMLElement {
  const figure = element("figure", "thumb");
  const canvas = element("canvas", "");
  canvas.height = THUMBNAIL_HEIGHT;
  canvas.width = Math.ceil((source.width / source.height) * THUMBNAIL_HEIGHT);
  canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
  figure.append(canvas, element("figcaption", "", caption));
  return figure;
}

/** Keep only thumbnails between samples. Full-size canvases can exhaust Safari's canvas budget. */
export function previews(
  { name, passed }: CheckResult,
  comparison: Comparison,
): HTMLElement | undefined {
  const { reference, output } = comparison;
  try {
    if (passed && !name.startsWith("ttf shape") && !name.startsWith("svg glyph")) {
      return undefined;
    }
    const drawings = element("div", "drawings");
    const diff = diffImage(comparison);
    drawings.append(
      thumbnail(reference.canvas, "source"),
      thumbnail(output.canvas, "output"),
      thumbnail(diff, "diff"),
    );
    diff.width = 0;
    return drawings;
  } finally {
    reference.canvas.width = 0;
    output.canvas.width = 0;
  }
}

function checkRow(check: Check): HTMLElement {
  const row = element("li", check.passed ? "check pass" : "check fail");
  row.append(
    element("span", "mark", check.passed ? "pass" : "FAIL"),
    element("span", "name", check.name),
  );
  if (check.detail) {
    row.append(element("span", "detail", check.detail));
  }
  if (check.drawings) {
    row.append(check.drawings);
  }
  return row;
}

export function renderCase(
  container: HTMLElement,
  title: string,
  subtitle: string,
  checks: Check[],
): void {
  const failed = checks.filter((check) => !check.passed).length;
  const section = element("section", failed > 0 ? "case failed" : "case passed");
  const header = element("header", "case-header");
  header.append(
    element("h2", "", title),
    element(
      "span",
      "badge",
      failed > 0 ? `${failed} of ${checks.length} failed` : `${checks.length} passed`,
    ),
  );
  const details = element("details", "");
  details.open = failed > 0 || checks.some((check) => check.measurement?.expect === "diagnostic");
  details.append(element("summary", "", subtitle));
  const list = element("ul", "checks");
  list.append(...checks.map((check) => checkRow(check)));
  details.append(list);
  section.append(header, details);
  container.append(section);
}

type RunState = "running" | "failed" | "passed";

function stateOf(failed: number, running: boolean): RunState {
  if (running) {
    return "running";
  }
  return failed > 0 ? "failed" : "passed";
}

const SUMMARIES: Record<RunState, (total: number, failed: number) => string> = {
  running: (total, failed) => `Running… ${total} checks so far, ${failed} failed`,
  failed: (total, failed) => `${failed} of ${total} checks failed`,
  passed: (total) => `All ${total} checks passed`,
};

export function renderSummary(
  container: HTMLElement,
  total: number,
  failed: number,
  running: boolean,
): void {
  const state = stateOf(failed, running);
  container.textContent = SUMMARIES[state](total, failed);
  container.dataset.state = state;
}
