import type { Data, Ot } from "ot-builder";

type Scale = (value: Ot.Var.Value) => Ot.Var.Value;

/**
 * Only design-space coordinates scale. Keep device deltas, point indices, lookup
 * references and the original classes. ot-builder's generic rectifier uses a
 * ligature's component count as its mark class count and drops later anchors.
 */
export function scalePositioning(
  table: Ot.Gpos.Table,
  scale: Scale,
  { Gpos, DicingStore }: typeof Ot,
): void {
  const anchor = (point: Data.Maybe<Ot.Gpos.Anchor>) =>
    point && { ...point, x: scale(point.x), y: scale(point.y) };
  const adjustment = (value: Ot.Gpos.Adjustment) => ({
    ...value,
    dX: scale(value.dX),
    dY: scale(value.dY),
    dWidth: scale(value.dWidth),
    dHeight: scale(value.dHeight),
  });
  const { LookupType } = Gpos;
  for (const lookup of table.lookups) {
    if (lookup.type === LookupType.Single) {
      for (const [glyph, value] of lookup.adjustments) {
        lookup.adjustments.set(glyph, adjustment(value));
      }
    } else if (lookup.type === LookupType.Pair) {
      const pairs = lookup.adjustments.toRep();
      for (const row of pairs.data) {
        for (const [i, pair] of row.entries()) {
          row[i] = pair && [adjustment(pair[0]), adjustment(pair[1])];
        }
      }
      lookup.adjustments = DicingStore.create(pairs);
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
