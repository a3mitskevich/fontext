import type { Ot } from "ot-builder";

/** Reuse the same axis objects as the rest of the decoded font. */
async function variationStore(data: Buffer, font: Ot.Font) {
  const offset = data.readUInt16BE(2) >= 3 ? data.readUInt32BE(14) : 0;
  if (!font.fvar || !offset) {
    return;
  }
  const [{ BinaryView }, { ReadTimeIVS }] = await Promise.all([
    import("@ot-builder/bin-util"),
    import("@ot-builder/var-store"),
  ]);
  return new BinaryView(data, offset).next(ReadTimeIVS, font.fvar.getDesignSpace());
}

/**
 * The ot-builder 1.8.1 reader treats CaretValue format 1 as unsigned and omits the variation
 * store when reading format 3. Restore both before scaling or rewriting GDEF.
 * LigCaretList is decoded in coverage order, with one array per LigGlyph.
 */
export async function restoreCaretValues(font: Ot.Font, source: Ot.Sfnt, { Ops }: typeof Ot.Var) {
  const data = source.tables.get("GDEF");
  const list = font.gdef?.ligCarets;
  if (!data || !list?.size) {
    return;
  }
  const store = await variationStore(data, font);
  const start = data.readUInt16BE(8);
  let record = start + 4;
  for (const carets of list.values()) {
    const glyph = start + data.readUInt16BE(record);
    record += 2;
    for (const [i, caret] of carets.entries()) {
      const offset = glyph + data.readUInt16BE(glyph + 2 + 2 * i);
      const format = data.readUInt16BE(offset);
      if (format === 1) {
        carets[i] = { x: data.readInt16BE(offset + 2) };
      } else if (format === 3 && store) {
        const device = data.readUInt16BE(offset + 4);
        const at = offset + device;
        // Only a VariationIndex uses the store. Retain ordinary pixel deltas as decoded.
        if (device && data.readUInt16BE(at + 4) === 0x80_00) {
          const delta = store.queryValue(data.readUInt16BE(at), data.readUInt16BE(at + 2));
          carets[i] = { ...caret, x: Ops.add(data.readInt16BE(offset + 2), delta) };
        }
      }
    }
  }
}
