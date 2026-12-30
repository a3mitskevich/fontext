import type * as HarfBuzz from "harfbuzzjs";

export const hasSelector = (text: string) => /.\p{Variation_Selector}/su.test(text);

/** Shape normally but remove unused ignorables before HarfBuzz can replace them with spaces. */
export function singleVisibleGlyph(
  hb: typeof HarfBuzz,
  font: HarfBuzz.Font,
  text: string,
  features: HarfBuzz.Feature[],
) {
  const buffer = new hb.Buffer();
  buffer.setFlags(hb.BufferFlag.REMOVE_DEFAULT_IGNORABLES);
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer, features);
  const [first, second] = buffer.getGlyphInfos();
  return first?.codepoint && !second ? first.codepoint : undefined;
}

/** Keep individual character offsets so a leftover joiner cannot mask a consumed selector. */
export function unusedSelectors(hb: typeof HarfBuzz, font: HarfBuzz.Font, text: string) {
  const buffer = new hb.Buffer();
  buffer.setFlags(hb.BufferFlag.PRESERVE_DEFAULT_IGNORABLES);
  buffer.setClusterLevel(hb.ClusterLevel.CHARACTERS);
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  const unused = new Set<number>();
  for (const { cluster } of buffer.getGlyphInfos()) {
    if (/^\p{Variation_Selector}/u.test(text.slice(cluster))) {
      unused.add(cluster);
    }
  }
  return unused;
}
