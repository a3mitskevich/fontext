import {
  kerningRows,
  kerningTexts,
  mergeSamples,
  type KerningCase,
  type MergeCase,
} from "../manifest";
import type { Check } from "./checks";
import { fetchBytes, loadFace } from "./fetch";

/** Same kerning and strict half-pixel bound as toBeCloseTo(expected, 0). */
export async function runMergeCase(item: MergeCase | KerningCase): Promise<Check[]> {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) {
    throw new Error("Cannot measure text without a 2D context");
  }
  const family = (label: string): string => `${item.id}-${label}`;
  for (const [label, path] of Object.entries(item.fonts)) {
    try {
      await loadFace(family(label), await fetchBytes(path));
    } catch {
      return [
        {
          name: `${label} loads`,
          passed: false,
          detail: "Cannot fetch or decode the font",
        },
      ];
    }
  }
  if (item.kind === "kerning") {
    // Detect support before assigning an expando on older browsers.
    const hasDirection = "direction" in context;
    const hasKerning = "fontKerning" in context;
    return kerningRows.map(({ name, font, size, direction, kerning }) => {
      if (hasDirection) {
        context.direction = direction;
      }
      context.font = `${size}px "${family(font)}"`;
      if (hasKerning) {
        context.fontKerning = kerning;
      }
      const widths = Object.fromEntries(
        kerningTexts.map((text) => [text, context.measureText(text).width]),
      );
      if (Object.values(widths).some((width) => !Number.isFinite(width) || width <= 0)) {
        return { name, passed: false, detail: "Expected positive, finite text widths" };
      }
      return {
        name,
        passed: true,
        detail: kerningTexts.map((text) => `${text} ${widths[text]}px`).join(", "),
        kerning: {
          observedDirection: hasDirection ? context.direction : null,
          observedKerning: hasKerning ? context.fontKerning : null,
          widths,
        },
      };
    });
  }
  const width = (label: string, text: string): number => {
    if (!Object.hasOwn(item.fonts, label)) {
      throw new Error("Missing merge font");
    }
    context.font = `1000px "${family(label)}"`;
    context.fontKerning = "normal";
    return context.measureText(text).width;
  };
  return mergeSamples(item).map(({ name, label, text, expected }) => {
    const target = typeof expected === "number" ? expected : width(expected, text);
    const actual = width(label, text);
    return {
      name,
      passed: target > 0 && Math.abs(actual - target) < 0.5,
      detail: `${actual}px, expected ${target}px at 1000px`,
    };
  });
}
