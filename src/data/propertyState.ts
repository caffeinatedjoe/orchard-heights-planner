import base from "./raw/base2d.json";

export type PropertyStateMode = "current" | "future";
export type ViewLayout = "2d" | "3d" | "split";

export type MapFeature = (typeof base.features)[number];

export const PROPERTY_WIDTH_FT = base.width_ft;
export const PROPERTY_HEIGHT_FT = base.height_ft;

/** Pole barn pad in local feet (matches prototypes). */
export const POLE_SLAB = { x0: 210.4, x1: 250.4, y0: 637.8, y1: 717.8 };

/** Plan features asserted in smoke tests (stable ids from base2d). */
export const TRACKED_PLAN_FEATURE_IDS = ["POLE", "POLE_BARN", "POLE_BARN_ROOF", "PUMP_HOUSE"] as const;
export type TrackedPlanFeatureId = (typeof TRACKED_PLAN_FEATURE_IDS)[number];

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

/** Whether a non-tree plan feature belongs to Current vs Future (trees use removal set). */
export function featureInPlanState(f: MapFeature, state: PropertyStateMode): boolean {
  if (isTreeFeature(f)) {
    if (state === "current") return true;
    return !FUTURE_REMOVED_TREE_IDS.has(f.id);
  }
  if (f.id === "OUTBUILDING_RED_ROOF") return state === "current";
  switch (f.layer) {
    case "pole":
      return state === "current";
    case "polebarn":
      return state === "future";
    case "pumphouse":
      return true;
    default:
      return true;
  }
}

export function treeVisibleInMode(id: string, mode: PropertyStateMode): "show" | "hide" {
  if (mode === "current") return "show";
  return FUTURE_REMOVED_TREE_IDS.has(id) ? "hide" : "show";
}

export type FeatureVisibilityOpts = { proposedHouse: boolean; poleBarn: boolean };

export function featureVisibleInMode(f: MapFeature, mode: PropertyStateMode, opts: FeatureVisibilityOpts): boolean {
  if (isTreeFeature(f)) return treeVisibleInMode(f.id, mode) !== "hide";
  if (!featureInPlanState(f, mode)) return false;
  if (f.layer === "polebarn" && !opts.poleBarn) return false;
  return true;
}

export type LayerGateOpts = {
  pole?: boolean;
  polebarn?: boolean;
  pumphouse?: boolean;
};

/** Tracked structure ids visible for a plan state (respects layer toggles). */
export function trackedPlanFeatureIds(
  mode: PropertyStateMode,
  opts: FeatureVisibilityOpts,
  layers: LayerGateOpts = {},
): TrackedPlanFeatureId[] {
  const poleOn = layers.pole !== false;
  const barnOn = layers.polebarn !== false;
  const pumpOn = layers.pumphouse !== false;
  return TRACKED_PLAN_FEATURE_IDS.filter((id) => {
    const f = BASE_FEATURES.find((x) => x.id === id);
    if (!f || !featureVisibleInMode(f, mode, opts)) return false;
    if (f.layer === "pole" && !poleOn) return false;
    if (f.layer === "polebarn" && !barnOn) return false;
    if (f.layer === "pumphouse" && !pumpOn) return false;
    return true;
  });
}

export const BASE_FEATURES: MapFeature[] = base.features;