import { expect, test } from "@playwright/test";
import { browserCases, isMergeCase, runCase } from "./playwright";

for (const item of browserCases.filter((entry) => !isMergeCase(entry))) {
  test(item.title, async ({ page }, testInfo) => {
    expect(await runCase(page, testInfo, item)).toStrictEqual([]);
  });
}
