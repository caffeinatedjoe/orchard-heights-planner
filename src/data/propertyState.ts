import base from "./raw/base2d.json";

export type PropertyStateMode = "current" | "future" | "compare";
export type ViewLayout = "2d" | "3d" | "split";

export type MapFeature = (typeof base.features)[number];

export const PROPERTY_WIDTH_FT = base.width_ft;
export const PROPERTY_HEIGHT_FT = base.height_ft;

/** Pole barn pad in local feet (matches prototypes). */
export const POLE_SLAB = { x0: 210.4, x1: 250.4, y0: 637.8, y1: 717.8 };

/** Trees removed in future / proposed state. */
export const FUTURE_REMOVED_TREE_IDS = new Set([
  "T-025",
  "T-033",
  "T-037",
  "T-041",
  "T-042",
  "T-027",
  "T-030",
  "T-034",
]);

export const TREE_COLORS: Record<string, string> = {
  conifer: "#35d07f",
  oak: "#ff9d1f",
  broadleaf: "#c6f03c",
  "unknown tree": "#cfcfcf",
  stump: "#a0764a",
};

export const STRUCTURE_COLORS: Record<string, string> = {
  driveway: "#ffd23f",
  house: "#ff6fae",
  garage: "#ff3b3b",
  outbuilding: "#d9a6ff",
  "utility pole": "#ffffff",
  "pole barn": "#f4a261",
  "pole barn roof": "#ffffff",
  "pump house": "#d9a6ff",
  "parcel line": "#ff2d2d",
};

export const SEMANTIC = {
  current: "#64748b",
  futureAdd: "#e06d3b",
  removal: "#dc2626",
  solar: "#f59e0b",
  solarDeep: "#312e81",
} as const;

export function isTreeFeature(f: MapFeature): boolean {
  return f.layer === "trees" || f.layer === "neighbor_trees";
}

export function treeVisibleInMode(id: string, mode: PropertyStateMode): "show" | "hide" | "removal-marker" {
  const removed = FUTURE_REMOVED_TREE_IDS.has(id);
  if (mode === "current") return "show";
  if (mode === "future") return removed ? "hide" : "show";
  return removed ? "removal-marker" : "show";
}

export function featureVisibleInMode(
  f: MapFeature,
  mode: PropertyStateMode,
  opts: { proposedHouse: boolean; poleBarn: boolean },
): boolean {
  if (isTreeFeature(f)) return treeVisibleInMode(f.id, mode) !== "hide";
  if (f.layer === "pole") return mode === "current";
  if (f.layer === "polebarn" || f.layer === "pumphouse") return mode !== "current" && opts.poleBarn;
  if (f.id === "OUTBUILDING_RED_ROOF") return mode === "current";
  return true;
}

export const BASE_FEATURES: MapFeature[] = base.features;