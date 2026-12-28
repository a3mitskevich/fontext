import { coverageGlyphs } from "./gsub";
import { type BinaryReader, createReader } from "./reader";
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

function pairSubtables(reader: BinaryReader, index: number): number[] {
  const list = reader.uint16(8);
  const lookup = list + reader.uint16(list + 2 + index * 2);
  const type = reader.uint16(lookup);
  if (type !== 2 && type !== 9) {
    return [];
  }
  const subtables = [];
  for (let i = 0; i < reader.uint16(lookup + 4); i++) {
    const sub = lookup + reader.uint16(lookup + 6 + i * 2);
    if (type === 2) {
      subtables.push(sub);
    } else if (type === 9 && reader.uint16(sub + 2) === 2) {
      subtables.push(sub + reader.uint32(sub + 4));
    }
  }
  return subtables;
}

interface PairMatch {
  first: number[];
  /** Class-based subtables cover every second glyph, including class zero. */
  second?: number[];
  consumeBoth: boolean;
}

/** Preserve the original matching order when at least one subtable consumes both glyphs. */
export function pairMatches(data: Buffer, index: number): PairMatch[] {
  const reader = createReader(data, "GPOS");
  const subtables = pairSubtables(reader, index);
  if (!subtables.some((sub) => reader.uint16(sub + 6))) {
    return [];
  }
  const matches: PairMatch[] = [];
  for (const sub of subtables) {
    const first = coverageGlyphs(reader, sub + reader.uint16(sub + 2), "GPOS");
    const format2 = reader.uint16(sub + 6);
    const consumeBoth = format2 !== 0;
    if (reader.uint16(sub) === 2) {
      matches.push({ first, consumeBoth });
    } else {
      const stride = 2 + valueSize(reader.uint16(sub + 4)) + valueSize(format2);
      for (const [i, glyph] of first.entries()) {
        const set = sub + reader.uint16(sub + 10 + i * 2);
        const second = Array.from({ length: reader.uint16(set) }, (_, j) =>
          reader.uint16(set + 2 + stride * j),
        );
        if (second.length > 0) {
          matches.push({ first: [glyph], second, consumeBoth });
        }
      }
    }
  }
  return matches;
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
  const reader = createReader(data, "GPOS");
  const list = reader.uint16(8);
  for (let i = 0; i < reader.uint16(list); i++) {
    for (const sub of pairSubtables(reader, i)) {
      sortPairPositioning(data, sub);
    }
  }
}
