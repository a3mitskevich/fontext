import {
  reportCheck,
  selectCases,
  type BrowserCase,
  type Manifest,
  type PageResults,
} from "../manifest";
import { runBrowserEntry } from "./browser-entry";
import { type Check, runFontCase } from "./checks";
import { runMergeCase } from "./merge";
import { fetchJson } from "./fetch";
import { renderCase, renderSummary } from "./report";
import "./style.css";

declare global {
  // oxlint-disable-next-line no-var -- a global the Playwright spec reads needs a var declaration
  var fontextE2E: PageResults | undefined;
}

const results: PageResults = { done: false, cases: [], selected: [], revision: null };
globalThis.fontextE2E = results;

const summary = document.querySelector<HTMLElement>("#summary") as HTMLElement;
const cases = document.querySelector<HTMLElement>("#cases") as HTMLElement;
document.querySelector("#agent")?.append(navigator.userAgent);

/** `?case=a,b` runs only those cases, the way the Playwright spec opens the page. */
const requested = new URLSearchParams(location.search)
  .getAll("case")
  .flatMap((value) => value.split(","));

function record(id: string, title: string, subtitle: string, checks: Check[]): void {
  if (checks.length === 0) {
    checks.push({ name: "checks run", passed: false, detail: "No checks returned" });
  }
  results.cases.push({ id, checks: checks.map((check) => reportCheck(check)) });
  renderCase(cases, title, subtitle, checks);
  const all = results.cases.flatMap((result) => result.checks);
  renderSummary(summary, all.length, all.filter((check) => !check.passed).length, !results.done);
}

async function checkRanges(): Promise<Check[]> {
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = "generated/Scripts.css";
  await new Promise<void>((resolve, reject) => {
    style.addEventListener("load", () => resolve(), { once: true });
    style.addEventListener("error", () => reject(new Error("Cannot load split stylesheet")), {
      once: true,
    });
    document.head.append(style);
  });
  const checks: Check[] = [];
  const loaded = new Set<FontFace>();
  const samples = ["1", "\u0301", "A", "Ω", "Д"];
  const expected = [1, 1, 1, 2, 3];
  for (const [index, text] of samples.entries()) {
    const faces = await document.fonts.load('48px "Scripts"', text);
    for (const face of faces) {
      loaded.add(face);
    }
    const count = [...document.fonts].filter(
      (face) => face.status === "loaded" && face.family.includes("Scripts"),
    ).length;
    checks.push({
      name: `Load U+${text.codePointAt(0)?.toString(16)}`,
      detail: `${faces.length} faces matched, ${count} loaded, expected ${expected[index]}`,
      passed: faces.length === 1 && count === expected[index] && loaded.size === count,
    });
  }
  return checks;
}

function runChecks(item: BrowserCase): Promise<Check[]> {
  switch (item.kind) {
    case "font": {
      return runFontCase(item);
    }
    case "split": {
      return checkRanges();
    }
    case "browser": {
      return runBrowserEntry(item.calls);
    }
    case "merge": {
      return runMergeCase(item);
    }
    default: {
      throw new Error("Unknown case type");
    }
  }
}

async function run(): Promise<void> {
  const manifest = (await fetchJson("generated/manifest.json")) as Manifest;
  results.revision = manifest.revision;
  const selection = selectCases(manifest.cases, requested);
  results.selected = selection.map((item) => item.id);
  for (const item of selection) {
    const before = new Set(document.fonts);
    try {
      const checks = await runChecks(item);
      const subtitle = item.kind === "font" ? item.option : item.id;
      record(item.id, item.title, subtitle, checks);
    } catch (error) {
      record(item.id, item.title, item.id, [pageFailure(error)]);
    } finally {
      for (const face of document.fonts) {
        if (!before.has(face)) {
          document.fonts.delete(face);
        }
      }
    }
  }
}

function pageFailure(error: unknown): Check {
  const detail = error instanceof Error ? error.message : "Page error";
  return { name: "page runs", passed: false, detail };
}

const download = document.querySelector<HTMLButtonElement>("#download") as HTMLButtonElement;
download.addEventListener("click", () => {
  const link = document.createElement("a");
  link.download = "fontext-browser.json";
  const report = { runner: "manual", time: new Date().toISOString(), ...results };
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

function onPageError(): void {
  record("page", "Page error", "", [pageFailure(new Error("Uncaught page error"))]);
}

globalThis.addEventListener("error", onPageError);
globalThis.addEventListener("unhandledrejection", onPageError);
run()
  .catch((error: unknown) => {
    record("page", "Page error", "", [pageFailure(error)]);
  })
  .finally(() => {
    const all = results.cases.flatMap((result) => result.checks);
    renderSummary(summary, all.length, all.filter((check) => !check.passed).length, false);
    results.done = true;
    download.disabled = false;
  });
