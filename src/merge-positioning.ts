import type { Data, Ot } from "ot-builder";
import { pairMatches } from "./font/gpos";

type Scale = (value: Ot.Var.Value) => Ot.Var.Value;

/**
 * PairPos advances past both glyphs when ValueFormat2 is present, even if every
 * second adjustment is zero. ot-builder infers formats from values and can also
 * turn individual pairs into classes. Let a context rule consume the original
 * input and use the rewritten pair lookup only to apply the adjustments.
 */
export function preservePairConsumption(font: Ot.Font, source: Ot.Sfnt, { Gpos }: typeof Ot) {
  const table = font.gpos;
  const data = source.tables.get("GPOS");
  if (!table || !data) {
    return;
  }
  const features = [...table.features];
  for (const record of table.featureVariations ?? []) {
    features.push(...record.substitutions.values());
  }
  const direct = new Set(features.flatMap((feature) => feature.lookups));
  const replacements = new Map<Ot.Gpos.Lookup, Ot.Gpos.Chaining>();
  const order = font.glyphs.decideOrder();
  const glyphs = (ids: number[]) => new Set(ids.map((id) => order.at(id)));
  let all: Set<Ot.Glyph> | undefined;
  const secondGlyphs = (ids?: number[]) => (ids ? glyphs(ids) : (all ??= new Set(order)));
  for (const [index, lookup] of table.lookups.entries()) {
    const matches =
      lookup.type === Gpos.LookupType.Pair && direct.has(lookup) ? pairMatches(data, index) : [];
    if (matches.length > 0) {
      const context = new Gpos.Chaining();
      context.ignoreGlyphs = lookup.ignoreGlyphs;
      context.rules = matches.map(({ first, second, consumeBoth }) => ({
        match: [glyphs(first), secondGlyphs(second)],
        inputBegins: 0,
        inputEnds: consumeBoth ? 2 : 1,
        applications: [{ at: 0, apply: lookup }],
      }));
      replacements.set(lookup, context);
    }
  }
  if (replacements.size > 0) {
    const replace = (lookup: Ot.Gpos.Lookup) => replacements.get(lookup) ?? lookup;
    // Keep the original feature order and leave existing contextual references intact.
    table.lookups = [...table.lookups.map(replace), ...replacements.keys()];
    for (const feature of features) {
      feature.lookups = feature.lookups.map(replace);
    }
  }
}

function mapAdjustments(
  lookup: Ot.Gpos.Single | Ot.Gpos.Pair,
  adjust: (value: Ot.Gpos.Adjustment) => Ot.Gpos.Adjustment,
  { Gpos, DicingStore }: typeof Ot,
) {
  if (lookup.type === Gpos.LookupType.Single) {
    for (const [glyph, value] of lookup.adjustments) {
      lookup.adjustments.set(glyph, adjust(value));
    }
    return;
  }
  const pairs = lookup.adjustments.toRep();
  let changed = false;
  for (const row of pairs.data) {
    for (const [i, pair] of row.entries()) {
      if (pair) {
        const left = adjust(pair[0]);
        const right = adjust(pair[1]);
        if (left !== pair[0] || right !== pair[1]) {
          row[i] = [left, right];
          changed = true;
        }
      }
    }
  }
  if (changed) {
    lookup.adjustments = DicingStore.create(pairs);
  }
}

/**
 * The ot-builder 1.8.1 writer tests XAdvance when deciding whether to write the YAdvance
 * device or variation offset. An empty X device encodes zero at every size and
 * lets the writer emit the actual Y deltas. Keep any existing X data intact.
 */
export function preserveVerticalDeltas(table: Data.Maybe<Ot.Gpos.Table>, ot: typeof Ot): void {
  const { Ops } = ot.Var;
  const { LookupType } = ot.Gpos;
  const preserve = (value: Ot.Gpos.Adjustment) =>
    (value.dHeightDevice || !Ops.isConstant(value.dHeight)) &&
    !value.dWidthDevice &&
    Ops.isConstant(value.dWidth)
      ? { ...value, dWidthDevice: [] }
      : value;
  for (const lookup of table?.lookups ?? []) {
    if (lookup.type === LookupType.Single || lookup.type === LookupType.Pair) {
      mapAdjustments(lookup, preserve, ot);
    }
  }
}

/**
 * Only design-space coordinates scale. Keep device deltas, point indices, lookup
 * references and the original classes. ot-builder's generic rectifier uses a
 * ligature's component count as its mark class count and drops later anchors.
 */
export function scalePositioning(table: Ot.Gpos.Table, scale: Scale, ot: typeof Ot): void {
  const anchor = (point: Data.Maybe<Ot.Gpos.Anchor>) =>
    point && { ...point, x: scale(point.x), y: scale(point.y) };
  const adjustment = (value: Ot.Gpos.Adjustment) => ({
    ...value,
    dX: scale(value.dX),
    dY: scale(value.dY),
    dWidth: scale(value.dWidth),
    dHeight: scale(value.dHeight),
  });
  const { LookupType } = ot.Gpos;
  for (const lookup of table.lookups) {
    if (lookup.type === LookupType.Single || lookup.type === LookupType.Pair) {
      mapAdjustments(lookup, adjustment, ot);
    } else if (lookup.type === LookupType.Cursive) {
      for (const [glyph, { entry, exit }] of lookup.attachments) {
        lookup.attachments.set(glyph, { entry: anchor(entry), exit: anchor(exit) });
      }
    } else if (lookup.type !== LookupType.Chaining) {
      for (const mark of lookup.marks.values()) {
        mark.markAnchors = mark.markAnchors.map((a) => anchor(a));
      }
      if (lookup.type === LookupType.MarkToLigature) {
        for (const base of lookup.bases.values()) {
          base.baseAnchors = base.baseAnchors.map((row) => row.map((a) => anchor(a)));
        }
      } else {
        const bases = lookup.type === LookupType.MarkToBase ? lookup.bases : lookup.baseMarks;
        for (const base of bases.values()) {
          base.baseAnchors = base.baseAnchors.map((a) => anchor(a));
        }
      }
    }
  }
}
