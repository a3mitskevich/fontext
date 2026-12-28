import type { GlyphInfo } from "harfbuzzjs";

/**
 * HarfBuzz reports A + ring + acute and then Ǻ. It needs a mapping for Å to
 * make the first composition, even though Å never appears in either buffer.
 * Walk back through the canonical prefixes of each changed starter. The work
 * per character is bounded by the decomposition of a single Unicode scalar.
 */
export function compositionSteps(before: readonly GlyphInfo[], after: readonly GlyphInfo[]) {
  // A single composition consumes one mark and has no intermediate result.
  if (before.length < after.length + 2) {
    return;
  }
  const steps = new Set<number>();
  const starters = new Map<number, number>();
  for (const { cluster, codepoint } of before) {
    if (!starters.has(cluster)) {
      starters.set(cluster, codepoint);
    }
  }
  for (const { cluster, codepoint } of after) {
    const starter = starters.get(cluster);
    if (starter !== codepoint) {
      const parts = [...String.fromCodePoint(codepoint).normalize("NFD")];
      for (let length = parts.length - 1; length >= 2; length--) {
        const prefix = parts.slice(0, length).join("").normalize("NFC");
        const cp = Number(prefix.codePointAt(0));
        if (cp === starter) {
          break;
        }
        if (prefix === String.fromCodePoint(cp)) {
          steps.add(cp);
        }
      }
    }
  }
  return steps;
}
