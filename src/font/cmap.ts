/** Inspect encoding records without taking over HarfBuzz's choice of the nominal subtable. */
export function cmapFormats(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = data.length >= 4 ? view.getUint16(2) : 0;
  let standard = false;
  let legacy = false;
  let unicodeFallback = false;
  let start = Infinity;
  let end = -1;
  let variants: Uint8Array | undefined;
  for (let i = 0; i < count; i++) {
    const record = 4 + 8 * i;
    if (record + 8 > data.length) {
      break;
    }
    const platform = view.getUint16(record);
    const encoding = view.getUint16(record + 2);
    const offset = view.getUint32(record + 4);
    const format = offset + 2 <= data.length ? view.getUint16(offset) : undefined;
    if (format === 14 && platform === 0 && encoding === 5 && offset + 10 <= data.length) {
      const length = view.getUint32(offset + 2);
      if (length >= 10 && offset + length <= data.length) {
        variants = data.subarray(offset, offset + length);
      }
    } else if (format === 13 && offset + 16 <= data.length) {
      // Groups are sorted. Bound the nominal queries even for overlapping subtables.
      const groups = view.getUint32(offset + 12);
      const last = offset + 16 + 12 * groups;
      if (groups && last <= data.length) {
        start = Math.min(start, view.getUint32(offset + 16));
        end = Math.min(0x10_ff_ff, Math.max(end, view.getUint32(last - 8)));
      }
    } else if (format === 4 || format === 12) {
      standard = true;
    } else if (format === 0 || format === 6 || format === 10) {
      legacy = true;
      // An auxiliary Macintosh map must not trigger rewriting a regular Unicode font.
      unicodeFallback ||= platform === 0 || platform === 3;
    }
  }
  const manyToOne = end >= start ? { start, end } : undefined;
  const normalize = Boolean(manyToOne) || unicodeFallback || (legacy && !standard);
  return { manyToOne, normalize, variants };
}
