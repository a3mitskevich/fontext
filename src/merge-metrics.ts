import type * as Builder from "ot-builder";
import type { Ot } from "ot-builder";
import { scalePositioning } from "./merge-positioning";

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

const signed16 = (value: number) => value >= -0x80_00 && value <= 0x7f_ff;

/** Check every glyph, including unencoded components and layout targets, before narrowing. */
export function checkScaledGlyphs(
  font: Ot.Font,
  hasVerticalMetrics: boolean,
  { GeometryUtil, Glyph, Var }: typeof Ot,
): void {
  const round = (value: Ot.Var.Value) => Math.round(Var.Ops.originOf(value));
  const order = font.glyphs.decideOrder();
  for (let id = 0; id < order.length; id++) {
    const { geometry, horizontal, vertical } = order.at(id);
    const { xMin, yMin, xMax, yMax } = GeometryUtil.apply(GeometryUtil.GetBound, geometry);
    const advance = round(Var.Ops.minus(horizontal.end, horizontal.start));
    if (![xMin, yMin, xMax, yMax].every((value) => signed16(value))) {
      throw new Error(`Scaled donor glyph ${id} exceeds the TrueType outline bounds`);
    }
    const lsb = xMin - round(horizontal.start);
    const extent = lsb + xMax - xMin;
    if (advance < 0 || advance > 0xff_ff || !signed16(lsb) || extent > 0x7f_ff) {
      throw new Error(`Scaled donor glyph ${id} exceeds the TrueType horizontal metric limits`);
    }
    if (hasVerticalMetrics) {
      const height = round(Var.Ops.minus(vertical.start, vertical.end));
      const top = round(vertical.start) - yMax;
      if (height < 0 || height > 0xff_ff || !signed16(top) || top + yMax - yMin > 0x7f_ff) {
        throw new Error(`Scaled donor glyph ${id} exceeds the TrueType vertical metric limits`);
      }
    }
    // Even valid points on separate contours can be more than one signed delta apart.
    let x = 0;
    let y = 0;
    const fits = (item: Ot.Glyph.Geometry): boolean => {
      if (item.type === Glyph.GeometryType.GeometryList) {
        return item.items.every((child) => fits(child));
      }
      if (item.type === Glyph.GeometryType.TtReference) {
        return (
          Boolean(item.pointAttachment) ||
          (signed16(round(item.transform.dx)) && signed16(round(item.transform.dy)))
        );
      }
      for (const contour of item.contours) {
        for (const point of contour) {
          const nextX = round(point.x);
          const nextY = round(point.y);
          if (!signed16(nextX - x) || !signed16(nextY - y)) {
            return false;
          }
          x = nextX;
          y = nextY;
        }
      }
      return true;
    };
    if (geometry && !fits(geometry)) {
      throw new Error(`Scaled donor glyph ${id} exceeds the TrueType coordinate delta limits`);
    }
  }
}

/**
 * Scale layout separately from outlines. GPOS positions and GDEF caret coordinates
 * are signed 16-bit values even when a glyph advance can use the full unsigned range.
 */
export function scaleDonor(
  font: Ot.Font,
  unitsPerEm: number,
  { CliProc, Ot }: typeof Builder,
): void {
  if (unitsPerEm === font.head.unitsPerEm) {
    return;
  }
  const factor = unitsPerEm / font.head.unitsPerEm;
  // GSUB has no coordinates. The generic rectifier drops contextual exceptions
  // (zero lookup applications) and explicit language systems with no features.
  const { gpos, gsub } = font;
  font.gsub = null;
  font.gpos = null;
  CliProc.rebaseFont(font, unitsPerEm);
  font.gsub = gsub;
  if (gpos) {
    scalePositioning(
      gpos,
      (value) => {
        const result = Ot.Var.Ops.scale(factor, value);
        if (!signed16(Math.round(Ot.Var.Ops.originOf(result)))) {
          throw new Error("Scaled donor GPOS coordinate exceeds the signed 16-bit range");
        }
        return result;
      },
      Ot,
    );
    font.gpos = gpos;
  }
  for (const carets of font.gdef?.ligCarets?.values() ?? []) {
    for (const caret of carets) {
      if (!caret.pointAttachment && !signed16(Math.round(Ot.Var.Ops.originOf(caret.x)))) {
        throw new Error("Scaled donor GDEF coordinate exceeds the signed 16-bit range");
      }
    }
  }
}
