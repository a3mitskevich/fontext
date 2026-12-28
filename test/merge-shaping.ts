import * as hb from "harfbuzzjs";

export function advance(bytes: Buffer, text: string, weight = 400) {
  const font = new hb.Font(new hb.Face(new hb.Blob(bytes), 0));
  font.setVariations([new hb.Variation("wght", weight)]);
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  return buffer.getGlyphInfosAndPositions().reduce((sum, item) => sum + (item.xAdvance ?? 0), 0);
}
