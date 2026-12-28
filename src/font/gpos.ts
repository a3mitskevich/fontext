import { createReader } from "./reader";
import { sfntTable, withTable } from "./sfnt";

/** When a chunk keeps no donor positioning, let the shaper position marks as before. */
export function omitEmptyGpos(font: Uint8Array): Uint8Array {
  const data = sfntTable(font, "GPOS");
  if (!data) {
    return font;
  }
  const reader = createReader(data, "GPOS");
  const lookupList = reader.uint16(8);
  return reader.uint16(lookupList) === 0 ? withTable(font, "GPOS", null) : font;
}

/** Each set bit in the value format contributes one 16-bit field to a ValueRecord. */
function valueSize(format: number): number {
  let size = 0;
  for (let bits = format; bits; bits &= bits - 1) {
    size += 2;
  }
  return size;
}

function sortPairSet(data: Buffer, offset: number, stride: number): void {
  const count = data.readUInt16BE(offset);
  const start = offset + 2;
  for (let i = 1; i < count; i++) {
    const pos = start + i * stride;
    if (data.readUInt16BE(pos - stride) > data.readUInt16BE(pos)) {
      // Device offsets are relative to the PairSet. Move both value records with the glyph.
      const records = Array.from({ length: count }, (_, index) => {
        const at = start + index * stride;
        return data.subarray(at, at + stride);
      });
      records.sort((a, b) => a.readUInt16BE() - b.readUInt16BE());
      Buffer.concat(records).copy(data, start);
      return;
    }
  }
}

function sortPairPositioning(data: Buffer, sub: number): void {
  if (data.readUInt16BE(sub) !== 1) {
    return;
  }
  const stride = 2 + valueSize(data.readUInt16BE(sub + 4)) + valueSize(data.readUInt16BE(sub + 6));
  const count = data.readUInt16BE(sub + 8);
  for (let k = 0; k < count; k++) {
    sortPairSet(data, sub + data.readUInt16BE(sub + 10 + k * 2), stride);
  }
}

/**
 * The ot-builder writer emits some PairPos format 1 rows in class order. Shapers binary-search
 * SecondGlyph, so sort the writer's rows before serializing the final sfnt.
 * https://learn.microsoft.com/typography/opentype/spec/gpos#pairSetTbl
 */
export function sortPairSets(data: Buffer | undefined): void {
  if (!data) {
    return;
  }
  const get = (offset: number) => data.readUInt16BE(offset);
  const list = get(8);
  for (let i = 0; i < get(list); i++) {
    const lookup = list + get(list + 2 + i * 2);
    const type = get(lookup);
    if (type === 2 || type === 9) {
      for (let j = 0; j < get(lookup + 4); j++) {
        const sub = lookup + get(lookup + 6 + j * 2);
        if (type === 2) {
          sortPairPositioning(data, sub);
        } else if (get(sub + 2) === 2) {
          sortPairPositioning(data, sub + data.readUInt32BE(sub + 4));
        }
      }
    }
  }
}
