/** @deprecated Import from `coordFrame` instead. */
export {
  MAP_ARRIVAL_FLIP,
  MAP_ARRIVAL_VIEW,
  HEIGHT_2D_FT as PROPERTY_HEIGHT_FT_REEXPORT,
  mapToSvgX,
  mapToSvgY,
  worldGroupTransform,
} from "./coordFrame";

import { HEIGHT_2D_FT, WIDTH_2D_FT } from "./coordFrame";

export function svgToMapX(sx: number): number {
  return sx;
}

export function svgToMapY(sy: number): number {
  return HEIGHT_2D_FT - sy;
}

export { WIDTH_2D_FT as PROPERTY_WIDTH_FT, HEIGHT_2D_FT as PROPERTY_HEIGHT_FT };