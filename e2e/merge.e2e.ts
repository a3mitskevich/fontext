import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { FontIo } from "ot-builder";
import type * as fontext from "../src";
import type { SubsetOption } from "../src";
import { sparseCmap, withGposKern, withPairValues, withRtlPairs } from "../test/merge-fixtures";

const entry = "../dist/index.js";
const built = (): Promise<typeof fontext> => import(entry);
const asset = (name: string) => readFileSync(new URL(`../assets/${name}.ttf`, import.meta.url));
const scripts = asset("font-scripts");

async function subset(primary: Buffer, selection: Partial<SubsetOption>): Promise<Buffer> {
  const { extract } = await built();
  const result = await extract(primary, {
    fontName: "Browser",
    engine: "subset",
    formats: ["ttf"],
    ...selection,
  });
  return result.ttf as Buffer;
}

/** FontFace.load also checks that the browser accepts the generated table directory. */
function width(page: Page, font: Buffer, text: string): Promise<number> {
  return page.evaluate(
    async ({ bytes, sample }) => {
      const face = await new FontFace("Merged", new Uint8Array(bytes)).load();
      document.fonts.add(face);
      const context = document.createElement("canvas").getContext("2d");
      if (!context) {
        throw new Error("Cannot measure text without a 2D context");
      }
      context.font = "1000px Merged";
      context.fontKerning = "normal";
      const measured = context.measureText(sample).width;
      document.fonts.delete(face);
      return measured;
    },
    { bytes: [...font], sample: text },
  );
}

test("Merged fonts keep primary ligatures and kerning alongside donor features", async ({
  page,
}) => {
  const { mergeFonts } = await built();
  const home = await subset(asset("font"), { characters: "home" });
  const pairs = withGposKern(asset("font-multi-ligature-lookups"));
  const fi = await subset(scripts, { characters: "fi" });
  const ligatures = await subset(fi, { ligatures: ["fi", "home"], donor: { input: home } });
  const kerning = await subset(scripts, { characters: "AVbc", donor: { input: pairs } });
  const firstWidth = await width(page, scripts, "AV");
  expect(firstWidth).toBeCloseTo(1120, 0);
  for (const font of [await mergeFonts(fi, home), ligatures]) {
    expect(await width(page, font, "fi")).toBeCloseTo(600, 0);
    expect(await width(page, font, "home")).toBeCloseTo(1000, 0);
  }
  for (const font of [await mergeFonts(scripts, pairs), kerning]) {
    expect(await width(page, font, "AV")).toBeCloseTo(firstWidth, 0);
    expect(await width(page, font, "bc")).toBeCloseTo(1150, 0);
  }
});

test("Legacy kerning survives combining marks and right-to-left runs", async ({ page }) => {
  const { mergeFonts } = await built();
  const first = withRtlPairs(scripts);
  const input = withGposKern(asset("font-multi-ligature-lookups"));
  const filled = await subset(first, { characters: "AV\u0301bcאבاد", donor: { input } });
  const merged = await mergeFonts(first, input);
  for (const text of ["A\u0301V", "בא", "אב", "دا", "اد"]) {
    const reference = await width(page, first, text);
    expect(await width(page, merged, text)).toBeCloseTo(reference, 0);
    expect(await width(page, filled, text)).toBeCloseTo(reference, 0);
  }
});

test("Overlapping pairs retain their original spacing in the browser", async ({ page }) => {
  const { mergeFonts } = await built();
  const first = asset("font-multi-ligature-lookups");
  const input = withPairValues(scripts, "mixed");
  const filled = await subset(first, { characters: "AVb", donor: { input } });
  for (const font of [input, await mergeFonts(first, input), filled]) {
    expect(await width(page, font, "AVA")).toBeCloseTo(1715, 0);
    expect(await width(page, font, "AAV")).toBeCloseTo(1800, 0);
  }
});

test("Browsers load sparse merged maps larger than a format 4 subtable", async ({ page }) => {
  const { mergeFonts } = await built();
  const first = sparseCmap(scripts, 0x34_00);
  const second = sparseCmap(scripts, 0x60_00);
  const merged = await mergeFonts(first, second);
  expect(await width(page, merged, "\u3400\u6000")).toBeCloseTo(1200, 0);
});

test("Browsers can load merged fonts when the primary lacks post", async ({ page }) => {
  const { mergeFonts } = await built();
  const source = FontIo.readSfntOtf(scripts);
  source.tables.delete("post");
  const first = FontIo.writeSfntOtf(source);
  const input = asset("font-multi-ligature-lookups");
  const filled = await subset(first, { characters: "Ab", donor: { input } });
  for (const font of [await mergeFonts(first, input), filled]) {
    expect(await width(page, font, "Ab")).toBeCloseTo(1200, 0);
  }
});

test("Merged fonts containing only a space load and retain its advance", async ({ page }) => {
  const { mergeFonts } = await built();
  const space = await subset(scripts, { characters: " " });
  const cap = await subset(scripts, { characters: "A" });
  const filled = await subset(cap, { characters: " ", donor: { input: space } });
  for (const font of [await mergeFonts(space, space), filled]) {
    expect(await width(page, font, " ")).toBeCloseTo(600, 0);
  }
});

test("A variable primary preserves a donor icon's advance at a nonzero origin", async ({
  page,
}) => {
  const { mergeFonts } = await built();
  const primary = asset("font-variable");
  const symbol = "\uEB3E";
  const input = await subset(asset("font"), { characters: symbol });
  const merged = await mergeFonts(primary, input);
  const filled = await subset(primary, { characters: `A${symbol}`, donor: { input } });
  for (const font of [input, merged, filled]) {
    expect(await width(page, font, symbol)).toBeCloseTo(1000, 0);
  }
});
