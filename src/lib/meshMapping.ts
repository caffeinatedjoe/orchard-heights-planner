import base from "../data/raw/base2d.json";
import layers3d from "../data/raw/layers3d.json";
import onshape from "../data/raw/onshape.json";
import { POLE_SLAB } from "../data/propertyState";
import { map2dTo3d } from "./coordFrame";

export const SURF_KEY_TO_FEATURE: Record<string, string> = {
  joe: "DRIVEWAY_JOE",
  west: "DRIVEWAY_NEIGHBOR_EASEMENT",
  westmouth: "DRIVEWAY_NEIGHBOR_MOUTH_ROW",
  island: "DRIVEWAY_ISLAND",
  ditch1: "DRAINAGE_DITCH_1",
  ditch2: "DRAINAGE_DITCH_2",
  ditch3: "DRAINAGE_DITCH_3",
};

export const NEIGHBOR_BLD_INDICES = [0, 1, 2, 3, 4, 5, 6] as const;

const EXISTING_HOUSE_BLDS = [7, 8, 9, 19, 20, 21, 22, 23] as const;

function meshBbox3d(verts: number[]) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < verts.length; i += 3) {
    minX = Math.min(minX, verts[i]);
    maxX = Math.max(maxX, verts[i]);
    minY = Math.min(minY, verts[i + 1]);
    maxY = Math.max(maxY, verts[i + 1]);
  }
  return { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function polyBbox(pts: [number, number][]) {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

function inPoly(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 2D map xy ≈ 3D mesh xy + offset; derived from HOUSE_MAIN vs BLDS 7. */
export function deriveMeshOffset2d(): { ox: number; oy: number } {
  const house = base.features.find((f) => f.id === "HOUSE_MAIN");
  if (!house?.pts) throw new Error("HOUSE_MAIN missing");
  const houseB = polyBbox(house.pts as [number, number][]);
  const bldB = meshBbox3d(layers3d.blds[7][2] as number[]);
  return { ox: houseB.minX - bldB.minX, oy: houseB.maxY - bldB.maxY };
}

export const MESH_OFFSET_2D = deriveMeshOffset2d();

export function meshVertexTo2d(x3d: number, y3d: number): [number, number] {
  return [x3d + MESH_OFFSET_2D.ox, y3d + MESH_OFFSET_2D.oy];
}

const HOUSE_PART_IDS = ["HOUSE_MAIN", "HOUSE_EAST", "HOUSE_SW_WING", "HOUSE_PATIO_COVER", "GARAGE"] as const;

function housePartForBld(index: number): string {
  const verts = layers3d.blds[index][2] as number[];
  if (!verts.length) return `BLD_UNMAPPED_${index}`;
  const { cx, cy } = meshBbox3d(verts);
  const x = cx + MESH_OFFSET_2D.ox;
  const y = cy + MESH_OFFSET_2D.oy;
  for (const id of HOUSE_PART_IDS) {
    const feat = base.features.find((f) => f.id === id);
    if (feat?.pts && inPoly(x, y, feat.pts as [number, number][])) return id;
  }
  let best: string | null = null;
  let bestD = Infinity;
  for (const id of HOUSE_PART_IDS) {
    const feat = base.features.find((f) => f.id === id);
    if (!feat?.pts) continue;
    const bb = polyBbox(feat.pts as [number, number][]);
    const dx = Math.max(bb.minX - x, 0, x - bb.maxX);
    const dy = Math.max(bb.minY - y, 0, y - bb.maxY);
    const d = Math.hypot(dx, dy);
    if (d < bestD) {
      bestD = d;
      best = id;
    }
  }
  return best ?? `BLD_UNMAPPED_${index}`;
}

export const BLD_INDEX_TO_FEATURE: Record<number, string> = (() => {
  const out: Record<number, string> = {};
  for (const i of NEIGHBOR_BLD_INDICES) out[i] = `NEIGHBOR_BLD_${i}`;
  for (const i of EXISTING_HOUSE_BLDS) out[i] = housePartForBld(i);
  out[16] = "OUTBUILDING_RED_ROOF";
  out[17] = "OUTBUILDING_RED_ROOF";
  out[18] = "OUTBUILDING_RED_ROOF";
  out[30] = "POLE";
  return out;
})();

export function bldIndexFeatureId(index: number): string {
  return BLD_INDEX_TO_FEATURE[index] ?? `BLD_UNMAPPED_${index}`;
}

function cross(o: [number, number], a: [number, number], b: [number, number]): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** Graham-scan convex hull (map feet). */
export function convexHull2d(points: [number, number][]): [number, number][] {
  const pts = [...points];
  if (pts.length < 3) return pts;
  pts.sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  const lower: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export function meshFootprintOutline2d(verts: number[]): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < verts.length; i += 3) {
    pts.push(meshVertexTo2d(verts[i], verts[i + 1]));
  }
  return convexHull2d(pts);
}

export type DerivedMapPoly = {
  id: string;
  layer: string;
  geom: "poly";
  pts: [number, number][];
  type: string;
};

export const DERIVED_MAP_POLYS: DerivedMapPoly[] = (() => {
  const out: DerivedMapPoly[] = [];
  for (const i of NEIGHBOR_BLD_INDICES) {
    const verts = layers3d.blds[i][2] as number[];
    if (!verts.length) continue;
    out.push({
      id: `NEIGHBOR_BLD_${i}`,
      layer: "neighbor",
      geom: "poly",
      pts: meshFootprintOutline2d(verts),
      type: "neighbor building",
    });
  }
  const propVerts = onshape.prop[0]?.[1] as number[] | undefined;
  if (propVerts?.length) {
    out.push({
      id: "PROPOSED_HOUSE",
      layer: "proposed_house",
      geom: "poly",
      pts: meshFootprintOutline2d(propVerts),
      type: "house",
    });
  }
  return out;
})();

export const FOOTPRINT_3D_FROM_2D_IDS = ["GARAGE", "HOUSE_SW_WING"] as const;

export const PARCEL_IDS = ["TL412", "TL421", "TL463"] as const;

/** 2D polygons rendered as draped line loops in 3D (parcels, pole barn roof). */
export const DRAPE_LINE_2D_IDS = [...PARCEL_IDS, "POLE_BARN_ROOF"] as const;

export function buffer6Outline2d(): [number, number][] {
  return [
    [POLE_SLAB.x0 - 6, POLE_SLAB.y0 - 6],
    [POLE_SLAB.x1 + 6, POLE_SLAB.y0 - 6],
    [POLE_SLAB.x1 + 6, POLE_SLAB.y1 + 6],
    [POLE_SLAB.x0 - 6, POLE_SLAB.y1 + 6],
  ];
}

export function buffer20Outline2d(): [number, number][] {
  return [
    [POLE_SLAB.x0 - 20, POLE_SLAB.y0 - 20],
    [POLE_SLAB.x1 + 20, POLE_SLAB.y0 - 20],
    [POLE_SLAB.x1 + 20, POLE_SLAB.y1 + 20],
    [POLE_SLAB.x0 - 20, POLE_SLAB.y1 + 20],
  ];
}

export function densifyRing(pts: [number, number][], stepFt: number): [number, number][] {
  if (pts.length < 2) return pts;
  const ring = [...pts, pts[0]];
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < ring.length; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(len / stepFt));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
    }
  }
  return out;
}

/** Line segment positions in Three feet (flat array for LineSegments). */
export function drapedLineLoopPositions(
  pts2d: [number, number][],
  elevFn: (x: number, y: number) => number,
  liftFt: number,
  stepFt: number,
  toThree: (x: number, yMap: number, elev: number) => [number, number, number],
): number[] {
  const dense = densifyRing(pts2d, stepFt);
  const out: number[] = [];
  for (let i = 0; i + 1 < dense.length; i++) {
    const [lx0, ly0] = dense[i];
    const [lx1, ly1] = dense[i + 1];
    const [x0, y0] = map2dTo3d(lx0, ly0);
    const [x1, y1] = map2dTo3d(lx1, ly1);
    const p0 = toThree(x0, y0, elevFn(x0, y0) + liftFt);
    const p1 = toThree(x1, y1, elevFn(x1, y1) + liftFt);
    out.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
  }
  const [lx0, ly0] = dense[dense.length - 1];
  const [lx1, ly1] = dense[0];
  const [x0, y0] = map2dTo3d(lx0, ly0);
  const [x1, y1] = map2dTo3d(lx1, ly1);
  const p0 = toThree(x0, y0, elevFn(x0, y0) + liftFt);
  const p1 = toThree(x1, y1, elevFn(x1, y1) + liftFt);
  out.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
  return out;
}

/** Flat triangle soup for a simple 2D polygon draped on terrain (3D map feet). */
export function drapedFootprintTris(
  pts2d: [number, number][],
  elevFn: (x: number, y: number) => number,
  liftFt: number,
): number[] {
  const lifted: [number, number, number][] = pts2d.map(([lx, ly]) => {
    const [x, y] = map2dTo3d(lx, ly);
    return [x, y, elevFn(x, y) + liftFt];
  });
  const out: number[] = [];
  for (let i = 1; i + 1 < lifted.length; i++) {
    out.push(...lifted[0], ...lifted[i], ...lifted[i + 1]);
  }
  return out;
}

/** All mesh-backed mappings for verify script. */
export function allMeshMappingEntries(): { featureId: string; meshes: { kind: string; index?: number; layer?: string; key?: string }[] }[] {
  const byFeature = new Map<string, { kind: string; index?: number; layer?: string; key?: string }[]>();
  const add = (featureId: string, ref: { kind: string; index?: number; layer?: string; key?: string }) => {
    const arr = byFeature.get(featureId) ?? [];
    arr.push(ref);
    byFeature.set(featureId, arr);
  };

  for (const [key, featureId] of Object.entries(SURF_KEY_TO_FEATURE)) {
    add(featureId, { kind: "surf", key });
  }
  for (const [indexStr, featureId] of Object.entries(BLD_INDEX_TO_FEATURE)) {
    add(featureId, { kind: "bld", index: Number(indexStr) });
  }
  add("POLE_BARN", { kind: "onshape", layer: "pole", index: 0 });
  add("PROPOSED_HOUSE", { kind: "onshape", layer: "prop", index: 0 });
  add("PUMP_HOUSE", { kind: "onshape", layer: "pump", index: 0 });
  add("PUMP_HOUSE", { kind: "onshape", layer: "pump", index: 1 });

  return [...byFeature.entries()].map(([featureId, meshes]) => ({ featureId, meshes }));
}