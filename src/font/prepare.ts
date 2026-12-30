import { toBuffer } from "../input";
import type { TableSizes } from "../types";
import { cmapFormats } from "./cmap";
import type { NominalFont } from "./font";
import { emptyTruncatedTables, omitTruncatedMetadata, sfntTable, withTable } from "./sfnt";
import { glyphCount } from "./tables";
import { fullCmap, fullEncoding } from "./write-cmap";

/** HarfBuzz subsetting can drop the entire nominal map for an unsupported encoding record.
 * Preserve the original glyph IDs and format 14 before any axis or glyph selection.
 */
export function prepareSubsetCmap(sfnt: Uint8Array, font: NominalFont): Uint8Array {
  const data = sfntTable(sfnt, "cmap");
  if (!data) {
    return sfnt;
  }
  const { normalize, variants } = cmapFormats(data);
  if (!normalize) {
    return sfnt;
  }
  const full = fullEncoding(font.codePoints, font.glyphForCodePoint);
  return withTable(emptyTruncatedTables(sfnt), "cmap", fullCmap(full, variants));
}

export const LEGACY_OS2_LENGTH = 68;

/**
 * Legacy TrueType OS/2 version 0 can end at usLastCharIndex. Both hb-subset and
 * ot-builder expect the longer version. Use the existing hhea line metrics and
 * nonnegative Windows distances from the baseline for the five absent fields.
 * https://learn.microsoft.com/typography/opentype/spec/os2#version-0
 */
export function expandLegacyOs2(os2?: Uint8Array, hhea?: Uint8Array): Buffer | undefined {
  if (os2?.length !== LEGACY_OS2_LENGTH || os2[0] || os2[1] || !hhea || hhea.length < 10) {
    return;
  }
  const result = Buffer.alloc(78);
  result.set(os2);
  result.set(hhea.subarray(4, 10), 68);
  result.writeUInt16BE(Math.max(0, result.readInt16BE(68)), 74);
  result.writeUInt16BE(Math.max(0, -result.readInt16BE(70)), 76);
  return result;
}

const POST_HEADER = 32;
const MACINTOSH_NAMES = 258;

/**
 * Format 1 uses the glyph ID as the Macintosh name index. HarfBuzz keeps that
 * header even when subsetting renumbers glyphs. Make the indices explicit in
 * format 2 before either input is reduced, while the original order is known.
 */
function expandPostNames(sfnt: Uint8Array): Buffer | undefined {
  const post = sfntTable(sfnt, "post");
  if (!post || toBuffer(post).readUInt32BE() !== 0x00_01_00_00) {
    return;
  }
  const maxp = sfntTable(sfnt, "maxp");
  const count = maxp && glyphCount(maxp);
  if (!count || count > MACINTOSH_NAMES) {
    return;
  }
  const names = Buffer.alloc(POST_HEADER + 2 + 2 * count);
  names.set(post);
  names.writeUInt16BE(2);
  names.writeUInt16BE(count, POST_HEADER);
  for (let id = 0; id < count; id++) {
    names.writeUInt16BE(id, POST_HEADER + 2 + 2 * id);
  }
  return names;
}

/**
 * HarfBuzz skips style names and can fail to pin axes with STAT 1.0. Give the
 * subsetter a 1.1 header using the subfamily name (ID 2) as its fallback.
 * Only the two table-relative offsets move. Axis value offsets are array-relative.
 * https://learn.microsoft.com/typography/opentype/spec/stat#style-attributes-header
 */
function upgradeLegacyStat(sfnt: Uint8Array): Buffer | undefined {
  const stat = sfntTable(sfnt, "STAT");
  const header = 18;
  if (!stat || stat.length < header || toBuffer(stat).readUInt32BE() !== 0x00_01_00_00) {
    return;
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
        return;
      }
      upgraded.writeUInt32BE(offset + 2, field);
    }
  }
  return upgraded;
}

/**
 * Prepare a validated sfnt before HarfBuzz can renumber glyphs or pin axes.
 * Read optional tables only after dropping unreadable records. Keep the original
 * directory sizes for reporting and leave a broken kern visible to the warning path.
 */
export function prepareSource(sfnt: Uint8Array, font: NominalFont, sizes: TableSizes): Uint8Array {
  const mapped = prepareSubsetCmap(omitTruncatedMetadata(sfnt), font);
  const post = sizes.post === POST_HEADER ? expandPostNames(mapped) : undefined;
  const os2 =
    sizes["OS/2"] === LEGACY_OS2_LENGTH
      ? expandLegacyOs2(sfntTable(sfnt, "OS/2"), sfntTable(sfnt, "hhea"))
      : undefined;
  const stat = sizes.STAT ? upgradeLegacyStat(mapped) : undefined;
  if (!post && !os2 && !stat) {
    return mapped;
  }

  let result = emptyTruncatedTables(mapped);
  if (post) {
    result = withTable(result, "post", post);
  }
  if (os2) {
    result = withTable(result, "OS/2", os2);
  }
  return stat ? withTable(result, "STAT", stat) : result;
}
