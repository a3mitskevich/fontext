import { expect, test } from "@playwright/test";
import { browserCases, runCase } from "./playwright";

for (const { id, title } of browserCases.filter((item) => item.kind !== "merge")) {
  test(title, async ({ page }, testInfo) => {
    expect(await runCase(page, testInfo, id)).toStrictEqual([]);
  });
}
