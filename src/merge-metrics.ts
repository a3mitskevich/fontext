import type { Ot } from "ot-builder";

/**
 * Variable TrueType writes the horizontal origin at zero. Shift each static donor outline
 * by its old origin, compensating for the same shift in any referenced component.
 */
export function normalizeOrigins(font: Ot.Font, { Glyph, Var }: typeof Ot): void {
  const glyphs = font.glyphs.decideOrder();
  const origins = new Map<Ot.Glyph, number>();
  for (const glyph of glyphs) {
    const origin = Var.Ops.originOf(glyph.horizontal.start);
    if (origin) {
      origins.set(glyph, origin);
    }
  }
  if (origins.size === 0) {
    return;
  }
  const {
    GeometryType,
    PointOps,
    Transform2X3: { Translate: translate },
  } = Glyph;
  function shift(geometry: Ot.Glyph.Geometry, origin: number): void {
    if (geometry.type === GeometryType.GeometryList) {
      for (const item of geometry.items) {
        shift(item, origin);
      }
    } else if (geometry.type === GeometryType.TtReference) {
      const component = Math.round(origins.get(geometry.to) ?? 0);
      // Point-matched components already follow the parent's translated points.
      if (!geometry.pointAttachment && (origin || component)) {
        geometry.transform = PointOps.combineTransform(
          translate(-origin, 0),
          PointOps.combineTransform(geometry.transform, translate(component, 0)),
        );
      }
    } else if (origin) {
      const move = translate(-origin, 0);
      for (const contour of geometry.contours) {
        for (let i = 0; i < contour.length; i++) {
          contour[i] = PointOps.applyTransform(contour[i], move);
        }
      }
    }
  }
  for (const glyph of glyphs) {
    const origin = origins.get(glyph) ?? 0;
    if (glyph.geometry) {
      // Match the static writer's integer origin. Round the advance separately, after subtraction.
      shift(glyph.geometry, Math.round(origin));
    }
    if (origin) {
      glyph.horizontal = { start: 0, end: Var.Ops.minus(glyph.horizontal.end, origin) };
    }
  }
}

const HEADER = 8;
const RECORD_HEADER = 2;
const recordSize = (count: number) => Math.ceil((RECORD_HEADER + count) / 4) * 4;

/**
 * The hdmx table stores a pixel width per glyph at each ppem. Keep the primary's hinted widths
 * and derive the unhinted additions from the final hmtx. Omit sizes that exceed uint8.
 * https://learn.microsoft.com/typography/opentype/spec/hdmx
 */
export function extendDeviceWidths(primary: Ot.Sfnt, merged: Ot.Sfnt): void {
  const hdmx = primary.tables.get("hdmx");
  const hhea = merged.tables.get("hhea");
  const hmtx = merged.tables.get("hmtx");
  if (!hdmx || hdmx.length < HEADER || hdmx.readUInt16BE() !== 0 || !hhea || !hmtx) {
    return;
  }
  const oldCount = primary.tables.get("maxp")?.readUInt16BE(4);
  const count = merged.tables.get("maxp")?.readUInt16BE(4);
  const em = merged.tables.get("head")?.readUInt16BE(18);
  const records = hdmx.readUInt16BE(2);
  const stride = hdmx.readUInt32BE(4);
  if (
    !oldCount ||
    !count ||
    !em ||
    records > 255 ||
    stride !== recordSize(oldCount) ||
    HEADER + records * stride > hdmx.length
  ) {
    return;
  }
  const last = hhea.readUInt16BE(34) - 1;
  const size = recordSize(count);
  const result = Buffer.alloc(HEADER + records * size);
  result.writeUInt32BE(size, 4);
  let kept = 0;
  for (let i = 0; i < records; i++) {
    const from = HEADER + i * stride;
    const to = HEADER + kept * size;
    const ppem = hdmx[from];
    hdmx.copy(result, to, from, from + RECORD_HEADER + oldCount);
    let max = hdmx[from + 1];
    for (let gid = oldCount; gid < count; gid++) {
      const advance = hmtx.readUInt16BE(4 * Math.min(gid, last));
      const width = Math.round((advance * ppem) / em);
      max = Math.max(max, width);
      result[to + RECORD_HEADER + gid] = width;
    }
    if (max <= 255) {
      result[to + 1] = max;
      kept++;
    }
  }
  if (kept > 0) {
    result.writeUInt16BE(kept, 2);
    merged.tables.set("hdmx", result.subarray(0, HEADER + kept * size));
  }
}
