import type { Ot } from "ot-builder";

const IGNORE_BASE = 0x02;
const IGNORE_LIGATURES = 0x04;
const IGNORE_MARKS = 0x08;
const USE_MARK_FILTERING_SET = 0x10;
const FILTER_MARKS = USE_MARK_FILTERING_SET | 0xff_00;

/** Before scaling, the decoded lookups are still in their original LookupList order. */
function lookupFlags(font: Ot.Font, source: Ot.Sfnt) {
  const result = [];
  for (const [tag, table] of [
    ["GSUB", font.gsub],
    ["GPOS", font.gpos],
  ] as const) {
    const data = source.tables.get(tag);
    if (table && data) {
      const list = data.readUInt16BE(8);
      for (const [index, lookup] of table.lookups.entries()) {
        const offset = list + data.readUInt16BE(list + 2 + 2 * index);
        const flags = data.readUInt16BE(offset + 2);
        if (flags & (IGNORE_BASE | IGNORE_LIGATURES | IGNORE_MARKS | FILTER_MARKS)) {
          // MarkFilteringSet follows the array of subtable offsets.
          const subtableCount = data.readUInt16BE(offset + 4);
          const filter =
            flags & USE_MARK_FILTERING_SET
              ? font.gdef?.markGlyphSets?.[data.readUInt16BE(offset + 6 + 2 * subtableCount)]
              : undefined;
          result.push({ lookup, flags, filter });
        }
      }
    }
  }
  return result;
}

/**
 * HarfBuzz infers nonspacing marks from Unicode only in the absence of glyph classes.
 * A glyph also mapped to a spacing character must not lose that character's advance.
 */
function glyphClasses(font: Ot.Font, Gdef: typeof Ot.Gdef): Ot.Gdef.ClassDef {
  if (font.gdef?.glyphClassDef?.size) {
    return font.gdef.glyphClassDef;
  }
  const { Base, Mark } = Gdef.GlyphClass;
  const classes: Ot.Gdef.ClassDef = new Map();
  function classify(cp: number, glyph: Ot.Glyph) {
    if (classes.get(glyph) !== Base) {
      classes.set(glyph, /^\p{Mn}$/u.test(String.fromCodePoint(cp)) ? Mark : Base);
    }
  }
  for (const [cp, glyph] of font.cmap?.unicode.entries() ?? []) {
    classify(cp, glyph);
  }
  for (const [cp, , glyph] of font.cmap?.vs.entries() ?? []) {
    classify(cp, glyph);
  }
  font.gdef ??= new Gdef.Table();
  font.gdef.glyphClassDef = classes;
  return classes;
}

/** Group once, so a mark-only lookup need not visit every base in a large font. */
function groupByFlag(classes: Ot.Gdef.ClassDef, { GlyphClass }: typeof Ot.Gdef) {
  const groups = new Map<number, Ot.Glyph[]>([
    [IGNORE_BASE, []],
    [IGNORE_LIGATURES, []],
    [IGNORE_MARKS, []],
  ]);
  for (const [glyph, cls] of classes) {
    if (cls === GlyphClass.Base || cls === GlyphClass.Ligature || cls === GlyphClass.Mark) {
      // GDEF classes 1, 2 and 3 correspond to LookupFlag bits 1, 2 and 3.
      groups.get(1 << cls)?.push(glyph);
    }
  }
  return groups;
}

function expandIgnores(
  lookups: ReturnType<typeof lookupFlags>,
  groups: Map<number, Ot.Glyph[]>,
  other: boolean,
) {
  for (const { lookup, flags, filter } of lookups) {
    // A mark filter keeps its own subset of marks and excludes the other font's marks.
    const skip = other && (flags & FILTER_MARKS) !== 0 ? flags | IGNORE_MARKS : flags;
    for (const [bit, glyphs] of groups) {
      if (skip & bit) {
        lookup.ignoreGlyphs ??= new Set();
        for (const glyph of glyphs) {
          lookup.ignoreGlyphs.add(glyph);
        }
      }
    }
    // The reader intersects the filters. UseMarkFilteringSet overrides MarkAttachmentType.
    // IgnoreMarks still takes precedence over both.
    if (filter && !(skip & IGNORE_MARKS)) {
      lookup.ignoreGlyphs ??= new Set();
      for (const mark of groups.get(IGNORE_MARKS) ?? []) {
        if (filter.has(mark)) {
          lookup.ignoreGlyphs.delete(mark);
        } else {
          lookup.ignoreGlyphs.add(mark);
        }
      }
    }
  }
}

/**
 * The ot-builder merger adds the primary's largest class number to every entry in the donor.
 * Zero means unassigned, even when stored explicitly in a format 1 ClassDef.
 * LookupFlag has only eight bits for the class. Give the writer an equivalent
 * mark filtering set for any class it could no longer encode after the shift.
 */
function prepareMarkAttachments(first: Ot.Font, second: Ot.Font) {
  const primary = first.gdef?.markAttachClassDef;
  const donor = second.gdef;
  if (!primary?.size || !donor?.markAttachClassDef) {
    return;
  }
  let offset = 0;
  for (const value of primary.values()) {
    offset = Math.max(offset, value);
  }
  const filters = new Map<number, Set<Ot.Glyph>>();
  for (const [glyph, value] of donor.markAttachClassDef) {
    if (value === 0) {
      donor.markAttachClassDef.delete(glyph);
    } else if (offset + value > 0xff) {
      const filter = filters.get(value) ?? new Set<Ot.Glyph>();
      filter.add(glyph);
      filters.set(value, filter);
      donor.markAttachClassDef.delete(glyph);
    }
  }
  if (filters.size > 0) {
    donor.markGlyphSets ??= [];
    donor.markGlyphSets.push(...filters.values());
  }
}

/**
 * The writer encodes flag bits from sets of ignored glyphs. It only expands those sets
 * when both inputs have the layout table. A donor with only GDEF also grows the classes.
 */
export function prepareGlyphClasses(
  first: Ot.Font,
  second: Ot.Font,
  original: Ot.Sfnt,
  other: Ot.Sfnt,
  Gdef: typeof Ot.Gdef,
): void {
  const left = lookupFlags(first, original);
  const right = lookupFlags(second, other);
  if (
    !first.gdef?.glyphClassDef?.size &&
    !second.gdef?.glyphClassDef?.size &&
    left.length === 0 &&
    right.length === 0
  ) {
    return;
  }
  const a = groupByFlag(glyphClasses(first, Gdef), Gdef);
  const b = groupByFlag(glyphClasses(second, Gdef), Gdef);
  prepareMarkAttachments(first, second);
  expandIgnores(left, a, false);
  expandIgnores(left, b, true);
  expandIgnores(right, b, false);
  expandIgnores(right, a, true);
}
