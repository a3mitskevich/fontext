import { MalformedFontError } from "./reader";

// CFF1, Adobe Technical Note #5176, sections 4–10 and 18.
const FULL_NAME = 2;
const FAMILY_NAME = 3;
const CHARSET = 15;
const ENCODING = 16;
const CHAR_STRINGS = 17;
const PRIVATE = 18;
const ESCAPE = 12;
const FD_ARRAY = 0x0c_24;
const FD_SELECT = 0x0c_25;
const FIRST_SID = 391;

function malformed(detail: string): never {
  throw new MalformedFontError(`Malformed CFF table: ${detail}`);
}

function readIndex(data: Buffer, start: number) {
  if (!Number.isInteger(start) || start < 4 || start + 2 > data.length) {
    malformed("invalid INDEX offset");
  }
  const count = data.readUInt16BE(start);
  const items: Buffer[] = [];
  if (count === 0) {
    return { items, end: start + 2 };
  }
  const width = data[start + 2];
  const base = start + 3 + width * (count + 1);
  if (!width || width > 4 || base > data.length || data.readUIntBE(start + 3, width) !== 1) {
    malformed("invalid INDEX header");
  }
  let end = base;
  for (let i = 1; i <= count; i++) {
    const next = base + data.readUIntBE(start + 3 + i * width, width) - 1;
    if (next < end || next > data.length) {
      malformed("invalid INDEX length");
    }
    items.push(data.subarray(end, next));
    end = next;
  }
  return { items, end };
}

function writeIndex(items: Buffer[]): Buffer {
  const size = items.reduce((sum, item) => sum + item.length, 1);
  const width = Math.max(1, Math.ceil(Math.log2(size + 1) / 8));
  const header = Buffer.alloc(3 + width * (items.length + 1));
  header.writeUInt16BE(items.length);
  header[2] = width;
  let offset = 1;
  header.writeUIntBE(offset, 3, width);
  for (const [index, item] of items.entries()) {
    offset += item.length;
    header.writeUIntBE(offset, 3 + (index + 1) * width, width);
  }
  return Buffer.concat([header, ...items]);
}

interface Entry {
  op: number;
  bytes: Buffer;
  operands: number[];
}

/** Keep original bytes for entries we don't edit, including real-valued font matrices. */
function entries(data: Buffer): Entry[] {
  const result: Entry[] = [];
  let start = 0;
  let operands: number[] = [];
  for (let i = 0; i < data.length;) {
    const b = data[i++];
    if (b <= 21) {
      const op = b === ESCAPE ? b * 256 + data[i++] : b;
      if (i > data.length) {
        malformed("truncated DICT operator");
      }
      result.push({ op, bytes: data.subarray(start, i), operands });
      start = i;
      operands = [];
    } else if (b === 28 || b === 29) {
      const width = b === 28 ? 2 : 4;
      if (i + width > data.length) {
        malformed("truncated DICT integer");
      }
      operands.push(data.readIntBE(i, width));
      i += width;
    } else if (b === 30) {
      for (;;) {
        if (i === data.length) {
          malformed("unterminated DICT real");
        }
        const pair = data[i++];
        if ((pair & 15) === 15 || pair >= 240) {
          break;
        }
      }
      operands.push(NaN);
    } else if (b >= 32 && b <= 246) {
      operands.push(b - 139);
    } else if (b >= 247 && b <= 254 && i < data.length) {
      const magnitude = ((b - 247) % 4) * 256 + data[i++] + 108;
      operands.push(b <= 250 ? magnitude : -magnitude);
    } else {
      malformed("invalid DICT operand");
    }
  }
  if (start !== data.length) {
    malformed("missing DICT operator");
  }
  return result;
}

// Fixed-width operands keep the length of the DICT constant between the sizing and writing passes.
function entry(op: number, ...values: number[]): Buffer {
  const data = Buffer.alloc(values.length * 5 + (op > 255 ? 2 : 1));
  for (const [index, value] of values.entries()) {
    if (!Number.isInteger(value) || value < 0 || value > 0x7f_ff_ff_ff) {
      malformed("invalid DICT offset or SID");
    }
    data[index * 5] = 29;
    data.writeInt32BE(value, index * 5 + 1);
  }
  data.writeUIntBE(op, values.length * 5, op > 255 ? 2 : 1);
  return data;
}

type Relocate = (offset: number) => number;

function relocateEntry({ op, operands, bytes }: Entry, move: Relocate) {
  const [value, offset] = operands;
  if (op === PRIVATE) {
    return entry(op, value, value === 0 && offset === 0 ? 0 : move(offset));
  }
  // Charset and encoding can instead name predefined sets by number.
  if (
    op === CHAR_STRINGS ||
    op === FD_ARRAY ||
    op === FD_SELECT ||
    (op === CHARSET && value > 2) ||
    (op === ENCODING && value > 1)
  ) {
    return entry(op, move(value));
  }
  return bytes;
}

const identity: Relocate = (value) => value;

/**
 * Rebuild the three leading indexes. String IDs may be shared with glyph names or other
 * DICT entries, so append new strings without changing old IDs. For CID-keyed fonts the
 * Font DICTs also have absolute Private offsets. Local Subrs offsets are relative and stay put.
 */
export function renameCff(
  table: Uint8Array,
  postScript: string,
  family: string,
  full: string,
): Buffer {
  const data = Buffer.from(table.buffer, table.byteOffset, table.byteLength);
  if (data[0] !== 1 || data.length < 4 || data[2] < 4) {
    malformed("expected a CFF1 header");
  }
  const names = readIndex(data, data[2]);
  const top = readIndex(data, names.end);
  const strings = readIndex(data, top.end);
  if (names.items.length !== 1 || top.items.length !== 1) {
    malformed("expected one OpenType font");
  }
  const globals = readIndex(data, strings.end);
  const dict = entries(top.items[0]).filter(({ op }) => op !== FULL_NAME && op !== FAMILY_NAME);
  const fdEntry = dict.find(({ op }) => op === FD_ARRAY);
  const fdOffset = fdEntry ? fdEntry.operands[0] : data.length;
  const fd = fdEntry ? readIndex(data, fdOffset) : undefined;
  if (fd && (fdOffset < globals.end || fd.items.length === 0)) {
    malformed("invalid FDArray");
  }
  const fdEnd = fd?.end ?? data.length;
  const fontDicts = fd?.items.map(entries);
  const sid = (name: string) => {
    const bytes = Buffer.from(name, "utf8");
    const existing = strings.items.findIndex((item) => item.equals(bytes));
    const id = FIRST_SID + (existing === -1 ? strings.items.push(bytes) - 1 : existing);
    if (id > 64_999) {
      malformed("no more string IDs");
    }
    return id;
  };
  const labels = [entry(FULL_NAME, sid(full)), entry(FAMILY_NAME, sid(family))];
  const nameIndex = writeIndex([Buffer.from(postScript, "ascii")]);
  const stringIndex = writeIndex(strings.items);
  const prefix = (move: Relocate) => {
    const relocated = dict.map((item) => relocateEntry(item, move));
    return Buffer.concat([
      data.subarray(0, data[2]),
      nameIndex,
      writeIndex([Buffer.concat([...relocated, ...labels])]),
      stringIndex,
    ]);
  };
  const fdArray = (move: Relocate) =>
    fontDicts
      ? writeIndex(
          fontDicts.map((items) => Buffer.concat(items.map((item) => relocateEntry(item, move)))),
        )
      : Buffer.alloc(0);
  const delta = prefix(identity).length - strings.end;
  const fdDelta = fdArray(identity).length - (fdEnd - fdOffset);
  function relocate(offset: number) {
    if (
      !Number.isInteger(offset) ||
      offset < globals.end ||
      offset >= data.length ||
      (offset > fdOffset && offset < fdEnd)
    ) {
      malformed("invalid absolute offset");
    }
    return offset + delta + (offset >= fdEnd ? fdDelta : 0);
  }
  return Buffer.concat([
    prefix(relocate),
    data.subarray(strings.end, fdOffset),
    fdArray(relocate),
    data.subarray(fdEnd),
  ]);
}
