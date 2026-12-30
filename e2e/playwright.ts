import { readFileSync } from "node:fs";
import type { Page, TestInfo } from "@playwright/test";
import {
  caseResult,
  selectCases,
  type BrowserCase,
  type Manifest,
  type PageResults,
} from "./manifest";

const manifest = JSON.parse(
  readFileSync(new URL(".output/generated/manifest.json", import.meta.url), "utf8"),
) as Manifest;

export const browserCases = selectCases(manifest.cases);
export const isMergeCase = (item: BrowserCase): boolean =>
  item.kind === "merge" || item.kind === "kerning";

export async function runCase(
  page: Page,
  testInfo: TestInfo,
  item: BrowserCase,
): Promise<string[]> {
  await page.goto(`/?case=${item.id}`);
  const handle = await page.waitForFunction(
    () => globalThis.fontextE2E?.done && globalThis.fontextE2E,
  );
  const results = (await handle.jsonValue()) as PageResults;

  const { checks } = caseResult(results, item, manifest.revision);
  const diagnostics = checks.filter(
    (check) => check.kerning || check.measurement?.expect === "diagnostic",
  );
  if (diagnostics.length > 0) {
    await testInfo.attach("measurements", {
      body: JSON.stringify(diagnostics, null, 2),
      contentType: "application/json",
    });
  }
  const failures = checks
    .filter((check) => !check.passed)
    .map((check) => `${check.name}: ${check.detail}`);
  if (failures.length > 0) {
    await testInfo.attach("report", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  }

  return failures;
}
