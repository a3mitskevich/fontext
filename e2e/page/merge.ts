import type { MergeCase } from "../manifest";
import type { Check } from "./checks";
import { fetchBytes, loadFace } from "./fetch";

/** Same kerning and strict half-pixel bound as toBeCloseTo(expected, 0). */
export async function runMergeCase(item: MergeCase): Promise<Check[]> {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) {
    throw new Error("Cannot measure text without a 2D context");
  }
  const family = (label: string): string => `${item.id}-${label}`;
  for (const [label, path] of Object.entries(item.fonts)) {
    try {
      await loadFace(family(label), await fetchBytes(path));
    } catch (error) {
      return [
        {
          name: `${label} loads`,
          passed: false,
          detail: error instanceof Error ? error.message : "Font load failed",
        },
      ];
    }
  }
  const width = (label: string, text: string): number => {
    if (!Object.hasOwn(item.fonts, label)) {
      throw new Error("Missing merge font");
    }
    context.font = `1000px "${family(label)}"`;
    context.fontKerning = "normal";
    return context.measureText(text).width;
  };
  return item.samples.flatMap(({ text, expected, fonts = Object.keys(item.fonts) }) => {
    const target = typeof expected === "number" ? expected : width(expected, text);
    return fonts.map((label) => {
      const actual = width(label, text);
      return {
        name: `${label} advance ${JSON.stringify(text)}`,
        passed: target > 0 && Math.abs(actual - target) < 0.5,
        detail: `${actual}px, expected ${target}px at 1000px`,
      };
    });
  });
}
