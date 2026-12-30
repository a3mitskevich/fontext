import { AsyncResource } from "node:async_hooks";
import { promisify } from "node:util";
import { brotliCompress } from "node:zlib";
import { createReader, MalformedFontError } from "./font/reader";
import { readSfnt, tagNumber, withTable } from "./font/sfnt";
import { glyphCount } from "./font/tables";

// On Node 22, the loader and wawoff2 startup promises retain the first caller's context.
// Initialize in the module's context there. Binding on Node 24 would itself retain that context.
const load = () => import("wawoff2");
const loadCodecs = process.versions.node.startsWith("22.") ? AsyncResource.bind(load) : load;

/**
 * The wawoff2 package returns a view of its WebAssembly memory, which the next call of the same
 * function overwrites. The view reaches the caller only after the promise settles, so a concurrent
 * call can run in between. Calls go one at a time, each result copied before the next starts.
 * Compress and decompress are separate WebAssembly modules with memories of their own, so each
 * has a queue of its own; a failed call does not hold up the calls queued after it.
 */
function oneAtATime(codec: "compress" | "decompress"): (data: Uint8Array) => Promise<Buffer> {
  let last: Promise<void> | undefined;
  return (data) => {
    const result = (last ?? Promise.resolve()).then(async () => {
      const codecs = await loadCodecs();
      return Buffer.from(await codecs[codec](data));
    });
    // Drop even the completion signal when idle. Promises can retain request context.
    const settled = () => {
      if (last === pending) {
        last = undefined;
      }
    };
    const pending = result.then(settled, settled);
    last = pending;
    return result;
  };
}

const compressWoff2 = oneAtATime("compress");
const brotli = promisify(brotliCompress);
const padded = (length: number): number => Math.ceil(length / 4) * 4;

// Indices and transform flags in the WOFF2 directory, https://www.w3.org/TR/WOFF2/#table_dir_format
const KNOWN_TAGS = (
  "cmap head hhea hmtx maxp name OS/2 post cvt fpgm glyf loca prep CFF VORG EBDT " +
  "EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH " +
  "CBDT CBLC COLR CPAL SVG sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar " +
  "gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill"
)
  .split(" ")
  .map((tag) => tagNumber(tag.padEnd(4)));

function directoryEntry(tag: number, length: number): number[] {
  // UIntBase128 stores the most significant group first, with bit 7 set on all but the last.
  const size = [length & 0x7f];
  for (let rest = length >>> 7; rest > 0; rest >>>= 7) {
    size.unshift(0x80 | (rest & 0x7f));
  }
  const index = KNOWN_TAGS.indexOf(tag);
  if (index === -1) {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(tag);
    return [63, ...bytes, ...size];
  }
  // The null transform is version 3 for glyf and loca and version 0 for every other table.
  const version = tag === tagNumber("glyf") || tag === tagNumber("loca") ? 3 : 0;
  return [(version << 6) | index, ...size];
}

/** A glyph can have no record at all or a record with zero contours and hints. */
function hasOnlyEmptyOutlines(glyf: Uint8Array, offsets: Uint8Array, stride: number): boolean {
  const records = createReader(glyf, "glyf table");
  const loca = createReader(offsets, "loca table");
  if (loca.bytes(0, stride).some(Boolean)) {
    return false;
  }
  let start = 0;
  for (let offset = stride; offset < loca.length; offset += stride) {
    const end = stride === 2 ? loca.uint16(offset) * 2 : loca.uint32(offset);
    if (end < start || end > glyf.length) {
      return false;
    }
    // The first word of the 10-byte header counts contours. A negative count is a composite.
    if (end > start && (end - start < 10 || records.int16(start) !== 0)) {
      return false;
    }
    start = end;
  }
  return true;
}

/**
 * The wawoff2 transform drops both HarfBuzz's padding byte and zero-contour records,
 * leaving a zero-length glyf that browser sanitizers reject. Store the original tables
 * with the WOFF2 null transform so every glyph, including .notdef, can stay empty.
 */
async function encodeEmptyOutlines(font: ReturnType<typeof readSfnt>): Promise<Buffer> {
  const entries = font.tables
    .filter(({ tag }) => tag !== tagNumber("DSIG"))
    .toSorted((a, b) => a.tag - b.tag);
  let sfntSize = 12 + entries.length * 16;
  for (const table of entries) {
    if (table.tag === tagNumber("head")) {
      // Set bit 11 of head.flags on a copy, keeping the TTF and WOFF unchanged.
      table.data = new Uint8Array(table.data);
      table.data[16] |= 0x08;
    } else if (table.tag === tagNumber("glyf") && table.data.length === 0) {
      table.data = new Uint8Array(1);
    }
    sfntSize += padded(table.data.length);
  }
  const directory = Buffer.from(
    entries.flatMap((table) => directoryEntry(table.tag, table.data.length)),
  );
  const compressed = await brotli(Buffer.concat(entries.map((table) => table.data)));
  const header = Buffer.alloc(48);
  const length = padded(header.length + directory.length + compressed.length);
  header.write("wOF2");
  header.writeUInt32BE(font.flavor, 4);
  header.writeUInt32BE(length, 8);
  header.writeUInt16BE(entries.length, 12);
  header.writeUInt32BE(sfntSize, 16);
  header.writeUInt32BE(compressed.length, 20);
  header.writeUInt16BE(1, 24);
  return Buffer.concat([header, directory, compressed], length);
}

export function encodeWoff2(data: Uint8Array): Promise<Buffer> {
  const font = readSfnt(data);
  const tables = new Map(font.tables.map((table) => [table.tag, table]));
  if (tables.size !== font.tables.length) {
    throw new MalformedFontError("Malformed font: duplicate table tag");
  }
  const glyf = tables.get(tagNumber("glyf"));
  const loca = tables.get(tagNumber("loca"));
  const head = tables.get(tagNumber("head"));
  const maxp = tables.get(tagNumber("maxp"));
  if (!glyf || !loca || !head || !maxp) {
    return compressWoff2(data);
  }
  const format = createReader(head.data, "head table").uint16(50);
  if (format > 1) {
    return compressWoff2(data);
  }
  // Some writers include the four-byte alignment padding in the loca length.
  // Neither encoder should interpret those bytes as another glyph offset.
  const stride = format === 0 ? 2 : 4;
  const length = (glyphCount(maxp.data) + 1) * stride;
  const hasPadding = loca.data.length !== length;
  if (hasPadding) {
    if (loca.data.length !== padded(length) || loca.data.subarray(length).some(Boolean)) {
      throw new MalformedFontError("Malformed loca table: invalid length or padding");
    }
    loca.data = loca.data.subarray(0, length);
  }
  if (hasOnlyEmptyOutlines(glyf.data, loca.data, stride)) {
    return encodeEmptyOutlines(font);
  }
  return compressWoff2(hasPadding ? withTable(data, "loca", loca.data) : data);
}

/** WOFF2 to TrueType or OpenType, through wawoff2. */
export const decodeWoff2 = oneAtATime("decompress");
