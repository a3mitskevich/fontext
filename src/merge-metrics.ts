import type * as Builder from "ot-builder";
import type { Ot } from "ot-builder";
import { scalePositioning } from "./merge-positioning";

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

/** USE_MY_METRICS takes the horizontal origin from a component, which can itself be composite. */
function outlineOrigins(glyphs: Iterable<Ot.Glyph>, { Glyph, Var }: typeof Ot) {
  const origins = new Map<Ot.Glyph, number>();
  function resolve(glyph: Ot.Glyph): number {
    const known = origins.get(glyph);
    if (known !== undefined) {
      return known;
    }
    let origin = Var.Ops.originOf(glyph.horizontal.start);
    if (glyph.geometry?.type === Glyph.GeometryType.GeometryList) {
      for (const item of glyph.geometry.items) {
        if (item.type === Glyph.GeometryType.TtReference && item.useMyMetrics) {
          origin = resolve(item.to);
        }
      }
    }
    const shift = Math.round(origin);
    origins.set(glyph, shift);
    return shift;
  }
  for (const glyph of glyphs) {
    resolve(glyph);
  }
  return origins;
}

/**
 * Variable TrueType writes the horizontal origin at zero. Shift each static donor outline
 * by its old origin, compensating for the same shift in any referenced component.
 */
export function normalizeOrigins(font: Ot.Font, ot: typeof Ot): void {
  const { Glyph, Var } = ot;
  const glyphs = [...font.glyphs.decideOrder()];
  if (!glyphs.some((glyph) => Var.Ops.originOf(glyph.horizontal.start))) {
    return;
  }
  const origins = outlineOrigins(glyphs, ot);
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
      const component = origins.get(geometry.to) ?? 0;
      // The writer uses the transform for bounds even when it stores only the point indices.
      if (origin || component) {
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
    if (glyph.geometry) {
      shift(glyph.geometry, origins.get(glyph) ?? 0);
    }
    // Keep the glyph's own hmtx advance even when it inherits the outline origin.
    const { start, end } = glyph.horizontal;
    if (Var.Ops.originOf(start)) {
      glyph.horizontal = { start: 0, end: Var.Ops.minus(end, start) };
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

/** Bounds must use the points and offsets the glyf writer will actually serialize. */
function scaleGlyphs(
  font: Ot.Font,
  scale: (v: Ot.Var.Value) => number,
  { Rectify, Ot }: typeof Builder,
) {
  // The rectifier applies the same rounding to metric endpoints as to points.
  // Keep the original metrics to scale the advances independently of the origins.
  const metrics = Array.from(font.glyphs.decideOrder(), (glyph) => ({
    glyph,
    horizontal: glyph.horizontal,
    vertical: glyph.vertical,
  }));
  Rectify.inPlaceRectifyGlyphStore(
    Rectify.IdGlyphRefRectifier,
    { coord: scale, cv: scale },
    {
      manner: Rectify.PointAttachmentRectifyManner.TrustAttachment,
      acceptOffset: (actual, desired) => ({ x: actual.x === desired.x, y: actual.y === desired.y }),
    },
    font.glyphs,
  );
  for (const { glyph, horizontal, vertical } of metrics) {
    const x = scale(horizontal.start);
    const y = scale(vertical.start);
    glyph.horizontal = {
      start: x,
      end: x + scale(Ot.Var.Ops.minus(horizontal.end, horizontal.start)),
    };
    glyph.vertical = { start: y, end: y - scale(Ot.Var.Ops.minus(vertical.start, vertical.end)) };
  }
}

/**
 * Scale only the tables contributed by the static donor. GSUB has no coordinates.
 * The generic font rectifier drops contextual exceptions and empty language systems.
 */
export function scaleDonor(font: Ot.Font, unitsPerEm: number, builder: typeof Builder): void {
  if (unitsPerEm === font.head.unitsPerEm) {
    return;
  }
  const { Ot } = builder;
  const original = font.head.unitsPerEm;
  const scale = (value: Ot.Var.Value) =>
    Math.round((Ot.Var.Ops.originOf(value) * unitsPerEm) / original);
  scaleGlyphs(font, scale, builder);
  font.head.unitsPerEm = unitsPerEm;
  const position = (value: Ot.Var.Value, tag: string) => {
    const result = scale(value);
    if (!signed16(result)) {
      throw new Error(`Scaled donor ${tag} coordinate exceeds the signed 16-bit range`);
    }
    return result;
  };
  if (font.gpos) {
    scalePositioning(font.gpos, (value) => position(value, "GPOS"), Ot);
  }
  for (const carets of font.gdef?.ligCarets?.values() ?? []) {
    for (const [i, caret] of carets.entries()) {
      if (!caret.pointAttachment) {
        carets[i] = { ...caret, x: position(caret.x, "GDEF") };
      }
    }
  }
}
