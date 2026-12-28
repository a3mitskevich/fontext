import type { Axes, TableSizes } from "../types";
import { toSfnt } from "../font/container";
import { openFont, type VariationAxis } from "../font/font";
import { emptyTruncatedTables, omitTruncatedMetadata, sfntTable, withTable } from "../font/sfnt";
import { glyphCount } from "../font/tables";
import { prepareSubsetCmap } from "../merge-cmap";
import { expandLegacyOs2, LEGACY_OS2_LENGTH } from "../merge-metrics";
import { decodeWoff2 } from "../woff2";
import type { InstanceAxes } from "./hb-subset";
import { instanceFont, resolveAxes } from "./instance";
import { tableSizes } from "./report";

/** The font an engine reads, and the input the report compares the output with. */
export interface SourceFont {
  /** The input uncompressed, instanced when axes are set. */
  readonly content: Buffer;
  /** The input as given. */
  readonly input: Buffer;
  /** The tables of the input, decompressed, before instancing. */
  readonly inputTables: TableSizes;
  /** The variation axes of the input; none for a static font. */
  readonly inputAxes: readonly VariationAxis[];
  /**
   * The axes the content was instanced at, "default" and `"*"` resolved to values; empty when it
   * was not instanced.
   */
  readonly axes: InstanceAxes;
}

const toBuffer = (data: Uint8Array): Buffer =>
  Buffer.from(data.buffer, data.byteOffset, data.byteLength);

const POST_HEADER = 32;
const MACINTOSH_NAMES = 258;

/**
 * Format 1 uses the glyph ID as the Macintosh name index. HarfBuzz keeps that
 * header even when subsetting renumbers glyphs. Make the indices explicit in
 * format 2 before either input is reduced, while the original order is known.
 */
function expandPostNames(sfnt: Uint8Array): Uint8Array {
  const post = sfntTable(sfnt, "post");
  if (!post || toBuffer(post).readUInt32BE() !== 0x00_01_00_00) {
    return sfnt;
  }
  const maxp = sfntTable(sfnt, "maxp");
  const count = maxp && glyphCount(maxp);
  if (!count || count > MACINTOSH_NAMES) {
    return sfnt;
  }
  const names = Buffer.alloc(POST_HEADER + 2 + 2 * count);
  names.set(post);
  names.writeUInt16BE(2);
  names.writeUInt16BE(count, POST_HEADER);
  for (let id = 0; id < count; id++) {
    names.writeUInt16BE(id, POST_HEADER + 2 + 2 * id);
  }
  return withTable(emptyTruncatedTables(sfnt), "post", names);
}

/**
 * HarfBuzz skips style names and can fail to pin axes with STAT 1.0. Give the
 * subsetter a 1.1 header using the subfamily name (ID 2) as its fallback.
 * Only the two table-relative offsets move. Axis value offsets are array-relative.
 * https://learn.microsoft.com/typography/opentype/spec/stat#style-attributes-header
 */
function upgradeLegacyStat(sfnt: Uint8Array): Uint8Array {
  const stat = sfntTable(sfnt, "STAT");
  const header = 18;
  if (!stat || stat.length < header || toBuffer(stat).readUInt32BE() !== 0x00_01_00_00) {
    return sfnt;
  }
  const upgraded = Buffer.concat([
    stat.subarray(0, header),
    Buffer.from([0, 2]),
    stat.subarray(header),
  ]);
  upgraded.writeUInt16BE(1, 2);
  for (const field of [8, 14]) {
    const offset = upgraded.readUInt32BE(field);
    if (offset > 0) {
      if (offset < header || offset >= stat.length) {
        return sfnt;
      }
      upgraded.writeUInt32BE(offset + 2, field);
    }
  }
  return withTable(emptyTruncatedTables(sfnt), "STAT", upgraded);
}

/** Reads the input once: WOFF and WOFF2 are decompressed, a variable font instanced. */
export async function loadSource(input: Buffer, axes: Axes | undefined): Promise<SourceFont> {
  const sfnt = await toSfnt(input, decodeWoff2);
  const font = await openFont(sfnt);
  const { axes: inputAxes } = font;
  const inputTables = tableSizes(sfnt);
  let mapped = prepareSubsetCmap(omitTruncatedMetadata(sfnt), font);
  if (inputTables.post === POST_HEADER) {
    mapped = expandPostNames(mapped);
  }
  if (inputTables["OS/2"] === LEGACY_OS2_LENGTH) {
    const os2 = expandLegacyOs2(sfntTable(sfnt, "OS/2"), sfntTable(sfnt, "hhea"));
    if (os2) {
      mapped = withTable(emptyTruncatedTables(mapped), "OS/2", os2);
    }
  }
  const source = inputTables.STAT ? upgradeLegacyStat(mapped) : mapped;
  const isInstanced = axes !== undefined && Object.keys(axes).length > 0;
  const instanceAxes = isInstanced ? resolveAxes(inputAxes, axes) : {};
  return {
    input,
    inputTables,
    inputAxes,
    axes: instanceAxes,
    content: toBuffer(isInstanced ? await instanceFont(source, instanceAxes) : source),
  };
}
