import { PROPERTY_HEIGHT_FT, PROPERTY_WIDTH_FT } from "../data/propertyState";

/** Arrival orientation: road / driveway at bottom of screen. */
export const MAP_ARRIVAL_FLIP = true;

const W = PROPERTY_WIDTH_FT;
const H = PROPERTY_HEIGHT_FT;

export function mapToSvgX(x: number): number {
  return MAP_ARRIVAL_FLIP ? W - x : x;
}

export function mapToSvgY(y: number): number {
  return MAP_ARRIVAL_FLIP ? y : H - y;
}

export function svgToMapX(sx: number): number {
  return MAP_ARRIVAL_FLIP ? W - sx : sx;
}

export function svgToMapY(sy: number): number {
  return MAP_ARRIVAL_FLIP ? sy : H - sy;
}

/** Default 2D viewport centered on driveway approach (entrance at bottom). */
export const MAP_ARRIVAL_VIEW = MAP_ARRIVAL_FLIP
  ? { cx: W - 272, cy: 665, k: 2 }
  : { cx: 272, cy: H - 665, k: 2 };