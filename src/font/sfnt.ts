import { createReader, type BinaryReader, MalformedFontError } from "./reader";

export interface SfntTable {
  tag: number;
  checksum: number;
  data: Uint8Array;
}

const SFNT_HEADER_SIZE = 12;
const SFNT_TABLE_RECORD_SIZE = 16;
const HEAD_CHECKSUM_ADJUSTMENT = 8;
const CHECKSUM_MAGIC = 0xb1_b0_af_ba;
const UINT32_RANGE = 2 ** 32;
const HEAD = "head";

const padded = (length: number): number => Math.ceil(length / 4) * 4;

/** A four-character table tag as the uint32 the table directory stores. */
export const tagNumber = (tag: string): number =>
  [...tag].reduce((value, char) => value * 256 + (char.codePointAt(0) ?? 0), 0);

/** The uint32 sum of the data as big-endian words, zero-padded to a multiple of four bytes. */
export function tableChecksum(data: Uint8Array): number {
  const words = new Uint8Array(padded(data.length));
  words.set(data);
  const view = new DataView(words.buffer);
  let sum = 0;
  for (let offset = 0; offset < words.length; offset += 4) {
    sum = (sum + view.getUint32(offset)) % UINT32_RANGE;
  }
  return sum;
}

/** Offsets of the table records of an uncompressed font. */
const tableRecords = (reader: BinaryReader): number[] =>
  Array.from(
    { length: reader.uint16(4) },
    (_, index) => SFNT_HEADER_SIZE + index * SFNT_TABLE_RECORD_SIZE,
  );

const recordData = (reader: BinaryReader, record: number): Uint8Array =>
  reader.bytes(reader.uint32(record + 8), reader.uint32(record + 12));

/** The sfnt version and the tables of an uncompressed font, in directory order. */
export function readSfnt(sfnt: Uint8Array): { flavor: number; tables: SfntTable[] } {
  const reader = createReader(sfnt, "font");
  const tables = tableRecords(reader).map((record) => ({
    tag: reader.uint32(record),
    checksum: reader.uint32(record + 4),
    data: recordData(reader, record),
  }));
  return { flavor: reader.uint32(0), tables };
}

/** Keep encoding records, OS/2 for symbol fonts, units, glyph count and variation axes. */
const NOMINAL_TABLES = new Set(
  ["OS/2", "cmap", "head", "maxp", "fvar"].map((tag) => tagNumber(tag)),
);

/** Leave unusual directories to HarfBuzz. Never expand overlapping records into a larger font. */
export function nominalSfnt(sfnt: Uint8Array): Uint8Array {
  const reader = createReader(sfnt, "font");
  const tables: SfntTable[] = [];
  let previous = -1;
  let size = SFNT_HEADER_SIZE;
  for (const record of tableRecords(reader)) {
    const tag = reader.uint32(record);
    if (tag <= previous) {
      return sfnt;
    }
    previous = tag;
    if (NOMINAL_TABLES.has(tag)) {
      const length = reader.uint32(record + 12);
      size += SFNT_TABLE_RECORD_SIZE + padded(length);
      if (size >= reader.length || reader.uint32(record + 8) + length > reader.length) {
        return sfnt;
      }
      tables.push({ tag, checksum: reader.uint32(record + 4), data: recordData(reader, record) });
    }
  }
  return packSfnt(reader.uint32(0), tables);
}

/**
 * The tag and the length its record declares of every table, in directory order. The data is not
 * read, so a record past the end of the font, which HarfBuzz tolerates, is listed as it is.
 */
export function tableDirectory(sfnt: Uint8Array): { tag: string; length: number }[] {
  const reader = createReader(sfnt, "font");
  return tableRecords(reader).map((record) => ({
    tag: reader.tag(record),
    length: reader.uint32(record + 12),
  }));
}

function tableRecord(reader: BinaryReader, tag: string): number | undefined {
  const tagValue = tagNumber(tag);
  return tableRecords(reader).find((offset) => reader.uint32(offset) === tagValue);
}

/** HarfBuzz clips optional tables at EOF. Even a clipped table can have readable data. */
export function hasTableData(sfnt: Uint8Array, tag: string): boolean {
  const reader = createReader(sfnt, "font");
  const record = tableRecord(reader, tag);
  return (
    record !== undefined &&
    reader.uint32(record + 12) > 0 &&
    reader.uint32(record + 8) < reader.length
  );
}

/**
 * The data of a table of an uncompressed font, or undefined when the font has none. Only its own
 * record is read, so a broken record of another table, which HarfBuzz tolerates, does not fail it.
 */
export function sfntTable(sfnt: Uint8Array, tag: string): Uint8Array | undefined {
  const reader = createReader(sfnt, "font");
  const record = tableRecord(reader, tag);
  return record === undefined ? undefined : recordData(reader, record);
}

/** The data of a table the font must have; its absence is a MalformedFontError. */
export function requiredSfntTable(sfnt: Uint8Array, tag: string): Uint8Array {
  const table = sfntTable(sfnt, tag);
  if (!table) {
    throw new MalformedFontError(`Malformed font: it has no ${tag} table`);
  }
  return table;
}

/**
 * Tables that HarfBuzz and fontext read to map, shape, draw and measure glyphs. HarfBuzz cuts a
 * table whose record points past the end of the data short or leaves it out, so a truncated font
 * would give missing or wrong glyphs instead of an error. kern is not here: restoring legacy
 * kerning reads it on its own and keeps the subset with a warning when it can't.
 */
const GLYPH_TABLES = new Set([
  "head",
  "maxp",
  "cmap",
  "hhea",
  "hmtx",
  "OS/2",
  "vhea",
  "vmtx",
  "loca",
  "glyf",
  "CFF ",
  "CFF2",
  "GDEF",
  "GSUB",
  "GPOS",
]);

/**
 * Throws when the record of a table needed to read glyphs points past the end of the font; the
 * first such table in file order is named. Records of other tables, which HarfBuzz tolerates,
 * are not checked.
 */
export function checkGlyphTables(sfnt: Uint8Array): void {
  const reader = createReader(sfnt, "font");
  const records = tableRecords(reader)
    .filter((record) => GLYPH_TABLES.has(reader.tag(record)))
    .map((record) => ({
      name: `${reader.tag(record).trim()} table`,
      offset: reader.uint32(record + 8),
      length: reader.uint32(record + 12),
    }))
    .toSorted((a, b) => a.offset - b.offset);
  for (const { name, offset, length } of records) {
    createReader(sfnt, name).bytes(offset, length);
  }
}

/**
 * Allow repacking an input after checkGlyphTables. HarfBuzz ignores unreadable
 * optional records. Keep them empty so a broken kern still triggers a warning.
 */
export function emptyTruncatedTables(sfnt: Uint8Array): Uint8Array {
  const reader = createReader(sfnt, "font");
  let copy: Uint8Array | undefined;
  for (const record of tableRecords(reader)) {
    if (reader.uint32(record + 8) + reader.uint32(record + 12) > reader.length) {
      copy ??= new Uint8Array(sfnt);
      copy.fill(0, record + 4, record + SFNT_TABLE_RECORD_SIZE);
    }
  }
  return copy ?? sfnt;
}

// Optional records read by the instancer or copied from the primary during a merge.
// The legacy kern table has its own recovery and warning path.
const OPTIONAL_METADATA = new Set([
  "MATH",
  "avar",
  "STAT",
  "gasp",
  "meta",
  "PCLT",
  "VDMX",
  "hdmx",
  "post",
]);

/**
 * After checkGlyphTables, remove unreadable metadata before instancing or merging.
 * HarfBuzz ignores it for shaping but can fail to pin axes. ot-builder clips records
 * at EOF and can then fail to decode them or copy partial tables into the output.
 */
export function omitTruncatedMetadata(sfnt: Uint8Array): Uint8Array {
  const reader = createReader(sfnt, "font");
  const omit = new Set<number>();
  for (const record of tableRecords(reader)) {
    const length = reader.uint32(record + 12);
    if (
      (!length || reader.uint32(record + 8) + length > reader.length) &&
      OPTIONAL_METADATA.has(reader.tag(record))
    ) {
      omit.add(reader.uint32(record));
    }
  }
  if (omit.size === 0) {
    return sfnt;
  }
  const { flavor, tables } = readSfnt(emptyTruncatedTables(sfnt));
  return repackSfnt(
    flavor,
    tables.filter(({ tag }) => !omit.has(tag)),
  );
}

/** Packs tables into an sfnt with the given version; tables keep their order and checksums. */
export function packSfnt(flavor: number, tables: SfntTable[]): Uint8Array {
  const directorySize = SFNT_HEADER_SIZE + tables.length * SFNT_TABLE_RECORD_SIZE;
  const offsets = tables.reduce<number[]>(
    (acc, table, index) => [...acc, acc[index] + padded(table.data.length)],
    [directorySize],
  );
  const out = new Uint8Array(offsets[tables.length]);
  const view = new DataView(out.buffer);
  const entrySelector = Math.floor(Math.log2(Math.max(tables.length, 1)));
  const searchRange = 2 ** entrySelector * SFNT_TABLE_RECORD_SIZE;

  view.setUint32(0, flavor);
  view.setUint16(4, tables.length);
  view.setUint16(6, searchRange);
  view.setUint16(8, entrySelector);
  view.setUint16(10, tables.length * SFNT_TABLE_RECORD_SIZE - searchRange);
  tables.forEach(({ tag, checksum, data }, index) => {
    const record = SFNT_HEADER_SIZE + index * SFNT_TABLE_RECORD_SIZE;
    view.setUint32(record, tag);
    view.setUint32(record + 4, checksum);
    view.setUint32(record + 8, offsets[index]);
    view.setUint32(record + 12, data.length);
    out.set(data, offsets[index]);
  });
  return out;
}

/** A copy of the head table with checkSumAdjustment zeroed, as its checksum is defined. */
function withoutChecksumAdjustment(head: Uint8Array): Uint8Array {
  // The constructor copies; slice() of a Node Buffer is a view on the same memory
  const copy = new Uint8Array(head);
  new DataView(copy.buffer).setUint32(HEAD_CHECKSUM_ADJUSTMENT, 0);
  return copy;
}

/**
 * A copy of the font with the table added, replaced, or removed for null. Tables stay sorted
 * by tag as the spec requires, and head.checkSumAdjustment is recomputed for the new font.
 */
export function withTable(sfnt: Uint8Array, tag: string, data: Uint8Array | null): Uint8Array {
  const { flavor, tables } = readSfnt(sfnt);
  const tagValue = tagNumber(tag);
  return repackSfnt(flavor, [
    ...tables.filter((table) => table.tag !== tagValue),
    ...(data ? [{ tag: tagValue, checksum: tableChecksum(data), data }] : []),
  ]);
}

function repackSfnt(flavor: number, tables: SfntTable[]): Uint8Array {
  const headTag = tagNumber(HEAD);
  const next = tables
    .map(({ tag: tableTag, checksum, data: tableData }) => ({
      tag: tableTag,
      checksum,
      data: tableTag === headTag ? withoutChecksumAdjustment(tableData) : tableData,
    }))
    .toSorted((a, b) => a.tag - b.tag);
  const font = packSfnt(flavor, next);
  const headIndex = next.findIndex((table) => table.tag === headTag);
  if (headIndex !== -1) {
    const view = new DataView(font.buffer);
    const headOffset = view.getUint32(SFNT_HEADER_SIZE + headIndex * SFNT_TABLE_RECORD_SIZE + 8);
    const adjustment = (CHECKSUM_MAGIC - tableChecksum(font) + UINT32_RANGE) % UINT32_RANGE;
    view.setUint32(headOffset + HEAD_CHECKSUM_ADJUSTMENT, adjustment);
  }
  return font;
}
