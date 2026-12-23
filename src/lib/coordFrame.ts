import { PROPERTY_HEIGHT_FT, PROPERTY_WIDTH_FT } from "../data/propertyState";
import { TERRAIN_SPAN_X, TERRAIN_SPAN_Y } from "./terrainGrid";
import terrainMeta from "../data/raw/terrain.json";

/** 2D plan frame origin offset vs 3D terrain grid (feet). Verified via T-001 / parcel alignment. */
export const OFFSET_2D_TO_3D_X = 60;
export const OFFSET_2D_TO_3D_Y = 60;

export const WIDTH_2D_FT = PROPERTY_WIDTH_FT;
export const HEIGHT_2D_FT = PROPERTY_HEIGHT_FT;

/** True north rotation of map grid (degrees east of north). */
export const NORTH_DEG = (terrainMeta as { northDeg?: number }).northDeg ?? 0;

/** Rotate entire 2D map 180° so driveway entrance is at bottom of screen. */
export const MAP_ARRIVAL_FLIP = true;

export function map2dTo3d(x2d: number, y2d: number): [number, number] {
  return [x2d - OFFSET_2D_TO_3D_X, y2d - OFFSET_2D_TO_3D_Y];
}

export function map3dTo2d(x3d: number, y3d: number): [number, number] {
  return [x3d + OFFSET_2D_TO_3D_X, y3d + OFFSET_2D_TO_3D_Y];
}

export function inTerrainBounds(x3d: number, y3d: number, margin = 0): boolean {
  return (
    x3d >= margin &&
    x3d <= TERRAIN_SPAN_X - margin &&
    y3d >= margin &&
    y3d <= TERRAIN_SPAN_Y - margin
  );
}

/** Canonical 2D SVG Y: map north +y → SVG +y down. */
export function mapToSvgY(yMap: number): number {
  return HEIGHT_2D_FT - yMap;
}

export function mapToSvgX(xMap: number): number {
  return xMap;
}

/** Default viewBox center (map feet in canonical 2D group coords). */
export const MAP_ARRIVAL_VIEW = { cx: 306, cy: mapToSvgY(620), k: 2.05 };

export function worldGroupTransform(): string | undefined {
  if (!MAP_ARRIVAL_FLIP) return undefined;
  const cx = WIDTH_2D_FT / 2;
  const cy = HEIGHT_2D_FT / 2;
  return `rotate(180 ${cx} ${cy})`;
}

/** Clip a 2D→3D segment to the terrain slab; returns null if fully outside. */
export function clipSegmentToTerrain(
  x2d0: number,
  y2d0: number,
  x2d1: number,
  y2d1: number,
): [[number, number], [number, number]] | null {
  let [x0, y0] = map2dTo3d(x2d0, y2d0);
  let [x1, y1] = map2dTo3d(x2d1, y2d1);
  const minX = 0;
  const minY = 0;
  const maxX = TERRAIN_SPAN_X;
  const maxY = TERRAIN_SPAN_Y;
  let dx = x1 - x0;
  let dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (
    !clip(-dx, x0 - minX) ||
    !clip(dx, maxX - x0) ||
    !clip(-dy, y0 - minY) ||
    !clip(dy, maxY - y0)
  ) {
    return null;
  }
  return [
    [x0 + t0 * dx, y0 + t0 * dy],
    [x0 + t1 * dx, y0 + t1 * dy],
  ];
}