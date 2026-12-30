import { expect, test } from "@playwright/test";
import { browserCases, runCase } from "./playwright";

for (const item of browserCases.filter((entry) => entry.kind === "merge")) {
  test(item.title, async ({ page }, testInfo) => {
    expect(await runCase(page, testInfo, item)).toStrictEqual([]);
  });
}
