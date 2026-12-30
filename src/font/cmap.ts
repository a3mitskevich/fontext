import type { Font as HbFont } from "harfbuzzjs";
import { copyTable, glyphCount, nonEmptyTable } from "./tables";

/** HarfBuzz can shape with other encoding records that its subsetter skips. */
function subsetEncoding(platform: number, encoding: number, format: number | undefined) {
  if (platform === 0) {
    return (format === 4 && encoding === 3) || (format === 12 && encoding === 4);
  }
  if (platform === 3) {
    return (format === 4 && encoding === 1) || (format === 12 && encoding === 10);
  }
  return false;
}

/** Inspect encoding records without taking over HarfBuzz's choice of the nominal subtable. */
export function cmapFormats(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = data.length >= 4 ? view.getUint16(2) : 0;
  let standard = false;
  let legacy = false;
  let unicodeFallback = false;
  let hasFormat10 = false;
  let bmp: number | undefined;
  let full: number | undefined;
  const directorySize = 4 + 8 * count;
  let simple = count > 0 && view.getUint16(0) === 0 && directorySize <= data.length;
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
    // Only try the common Unicode layout with one unambiguous subtable per repertoire.
    // Macintosh records and variation sequences do not override the Unicode mapping.
    const supported = subsetEncoding(platform, encoding, format);
    simple &&=
      offset >= directorySize &&
      (i === 0 || view.getUint32(record) > view.getUint32(record - 8)) &&
      (supported ||
        (platform === 1 && (format === 0 || format === 6)) ||
        (platform === 0 && encoding === 5 && format === 14));
    hasFormat10 ||= format === 10;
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
    } else if (supported) {
      standard = true;
      if (format === 4) {
        bmp ??= offset;
        simple &&= bmp === offset;
      } else {
        full ??= offset;
        simple &&= full === offset;
      }
    } else if (format === 0 || format === 4 || format === 6 || format === 10 || format === 12) {
      legacy = true;
      // Skip auxiliary Macintosh and deprecated Unicode maps when a standard map wins.
      unicodeFallback ||=
        (platform === 0 && encoding >= 3 && encoding !== 5) ||
        (platform === 3 && (encoding === 0 || encoding === 1 || encoding === 10));
    }
  }
  const manyToOne = end >= start ? { start, end } : undefined;
  const normalize = Boolean(manyToOne) || unicodeFallback || (legacy && !standard);
  const ranges = simple ? (full ?? bmp) : undefined;
  return { manyToOne, normalize, variants, hasFormat10, ranges };
}

/**
 * Face.collectUnicodes leaks its result in harfbuzzjs 1.6.2 and 1.6.4. Try dense format 4
 * segments or format 12 groups first. HarfBuzz still supplies the glyph IDs. Defer holes,
 * overlapping ranges and malformed fonts to its original set operation.
 */
function denseCodePoints(
  cmap: Uint8Array,
  offset: number,
  count: number,
  glyphOf: (cp: number) => number | undefined,
  glyphs?: number[],
): number[] | undefined {
  const data = new DataView(cmap.buffer, cmap.byteOffset + offset, cmap.length - offset);
  if (data.byteLength < 16) {
    return;
  }
  const bmp = data.getUint16(0) === 4;
  const groups = bmp ? data.getUint16(6) / 2 : data.getUint32(12);
  const length = bmp ? data.getUint16(2) : data.getUint32(4);
  if (
    !groups ||
    !Number.isInteger(groups) ||
    length < 16 + groups * (bmp ? 8 : 12) ||
    length > data.byteLength
  ) {
    return;
  }
  const points: number[] = [];
  for (let i = 0; i < groups; i++) {
    const start = bmp ? data.getUint16(16 + 2 * groups + 2 * i) : data.getUint32(16 + 12 * i);
    const end = bmp ? data.getUint16(14 + 2 * i) : data.getUint32(20 + 12 * i);
    if (bmp && i === groups - 1) {
      // Format 4 ends in a sentinel segment.
      return start === 0xff_ff && end === start ? points : undefined;
    }
    if (start > end || end > 0x10_ff_ff || start <= (points.at(-1) ?? -1)) {
      return;
    }
    // Format 12 advances the glyph ID at every step. Check just the endpoints for the list.
    if (!bmp && !glyphs) {
      const first = glyphOf(start);
      const last = end === start ? first : glyphOf(end);
      if (!first || !last || last >= count || last - first !== end - start) {
        return;
      }
    }
    for (let cp = start; cp <= end; cp++) {
      if (bmp || glyphs) {
        const glyph = glyphOf(cp);
        if (!glyph || glyph >= count) {
          return;
        }
        glyphs?.push(glyph);
      }
      points.push(cp);
    }
  }
  return points;
}

/** Characters mapped to each glyph, in ascending code point order. */
function reverseCmap(
  codePoints: readonly number[],
  glyphOf: (codePoint: number, index: number) => number | undefined,
) {
  const strings = new Map<number, string[]>();
  for (const [index, codePoint] of codePoints.entries()) {
    const glyph = glyphOf(codePoint, index);
    if (glyph !== undefined) {
      const character = String.fromCodePoint(codePoint);
      const aliases = strings.get(glyph);
      if (aliases) {
        aliases.push(character);
      } else {
        strings.set(glyph, [character]);
      }
    }
  }
  return strings;
}

/** A detached lookup only needs the map once it has been built. */
function aliasLookup(build: () => Map<number, string[]>, eager: boolean) {
  let reverse = eager ? build() : build;
  return (glyph: number) => {
    if (typeof reverse === "function") {
      reverse = reverse();
    }
    return reverse.get(glyph) ?? [];
  };
}

/** HarfBuzz truncates format 13 ranges as if each code point advanced the glyph ID.
 * Query the selected nominal encoding directly, bounded by the Unicode repertoire.
 */
function collectCodePoints(
  font: HbFont,
  range: ReturnType<typeof cmapFormats>["manyToOne"],
): number[] {
  const { face } = font;
  if (!range) {
    return [...face.collectUnicodes()];
  }
  const points = new Set(face.collectUnicodes());
  for (let cp = range.start; cp <= range.end; cp++) {
    if (font.nominalGlyph(cp)) {
      points.add(cp);
    }
  }
  return [...points].toSorted((a, b) => a - b);
}

export function readCmap(font: HbFont, sfnt: Uint8Array) {
  const glyphForCodePoint = (codePoint: number) => font.nominalGlyph(codePoint);
  const cmap = copyTable(sfnt, "cmap");
  const formats = cmap && cmapFormats(cmap);
  const range = formats?.manyToOne;
  const maxp = nonEmptyTable(sfnt, "maxp");
  const count = maxp && maxp.length >= 6 ? glyphCount(maxp) : 0;
  let points: number[] | undefined;
  const codePoints = (glyphs?: number[]) => {
    if (!points && cmap && formats?.ranges !== undefined && count) {
      points = denseCodePoints(cmap, formats.ranges, count, glyphForCodePoint, glyphs);
      if (!points && glyphs) {
        glyphs.length = 0;
      }
    }
    return (points ??= collectCodePoints(font, range));
  };
  // HarfBuzz can return out-of-range values for a malformed format 10 cmap. Keep the
  // String.fromCodePoint error at open time in that case. The code points are sorted.
  const validate = Boolean(formats?.hasFormat10) && (codePoints().at(-1) ?? 0) > 0x10_ff_ff;
  const stringsForGlyph = aliasLookup(() => {
    // When aliases are requested first, reuse the nominal lookups from the range walk.
    const glyphs: number[] = [];
    return reverseCmap(codePoints(glyphs), (cp, i) => glyphs[i] ?? glyphForCodePoint(cp));
  }, validate);
  return { codePoints, glyphForCodePoint, stringsForGlyph };
}
