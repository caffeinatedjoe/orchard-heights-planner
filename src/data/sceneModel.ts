import layers3d from "./raw/layers3d.json";
import type { MapFeature, PropertyStateMode } from "./propertyState";
import { BASE_FEATURES, FUTURE_REMOVED_TREE_IDS, isTreeFeature } from "./propertyState";
import {
  FOOTPRINT_3D_FROM_2D_IDS,
  NEIGHBOR_BLD_INDICES,
  DRAPE_LINE_2D_IDS,
  SURF_KEY_TO_FEATURE,
  bldIndexFeatureId,
} from "../lib/meshMapping";

export type SceneFeatureKind =
  | "tree"
  | "neighbor_tree"
  | "structure"
  | "parcel"
  | "drive"
  | "easement"
  | "ditch"
  | "buffer"
  | "terrain"
  | "neighbor_bld";

export type LayerToggleKey =
  | "contours"
  | "parcels"
  | "driveway"
  | "buildings"
  | "trees"
  | "neighbor_trees"
  | "polebarn"
  | "pumphouse"
  | "pole"
  | "buffer6"
  | "buffer20";

export type SceneLayerToggles = Partial<Record<LayerToggleKey, boolean>>;

export type VisibilityOpts = {
  proposedHouse: boolean;
  poleBarn: boolean;
};

export type VisibilityInput = {
  state: PropertyStateMode;
  layers: SceneLayerToggles;
  opts: VisibilityOpts;
};

export type Mesh3dRef =
  | { kind: "bld"; index: number }
  | { kind: "onshape"; layer: "pump" | "pole" | "prop"; index: number }
  | { kind: "surf"; key: string }
  | { kind: "tree"; id: string }
  | { kind: "footprint2d" }
  | { kind: "parcelLine" }
  | { kind: "bufferLine"; which: 6 | 20 };

export type SceneFeature = {
  id: string;
  kind: SceneFeatureKind;
  layer: string;
  /** Plan states in which this feature exists (before layer toggles). */
  states: readonly PropertyStateMode[];
  layerToggle?: LayerToggleKey;
  mapFeatureId?: string;
  mesh3d?: Mesh3dRef[];
  /** When true in Future, hidden if proposed house is shown (existing house footprint). */
  hideWhenProposedHouse?: boolean;
};

function mapStructureStates(f: MapFeature): PropertyStateMode[] {
  switch (f.layer) {
    case "pole":
      return ["current"];
    case "polebarn":
      return ["future"];
    default:
      return ["current", "future"];
  }
}

function treeStates(id: string): PropertyStateMode[] {
  if (FUTURE_REMOVED_TREE_IDS.has(id)) return ["current"];
  return ["current", "future"];
}

function layerToggleForFeature(f: MapFeature): LayerToggleKey | undefined {
  if (f.layer === "trees") return "trees";
  if (f.layer === "neighbor_trees") return "neighbor_trees";
  if (f.layer === "parcels") return "parcels";
  if (f.layer === "pole") return "pole";
  if (f.layer === "polebarn") return "polebarn";
  if (f.layer === "pumphouse") return "pumphouse";
  if (f.layer === "driveway" || f.layer === "easement" || f.layer === "ditch") return "driveway";
  if (f.layer === "house" || f.layer === "garage" || f.layer === "outbuilding") return "buildings";
  return undefined;
}

function buildSceneFeatures(): SceneFeature[] {
  const out: SceneFeature[] = [];

  for (const f of BASE_FEATURES) {
    const states = isTreeFeature(f) ? treeStates(f.id) : mapStructureStates(f);
    const hideWhenProposedHouse =
      !isTreeFeature(f) && (f.layer === "house" || f.layer === "garage") && states.includes("future");
    out.push({
      id: f.id,
      kind: isTreeFeature(f) ? (f.layer === "neighbor_trees" ? "neighbor_tree" : "tree") : "structure",
      layer: f.layer,
      states,
      layerToggle: layerToggleForFeature(f),
      mapFeatureId: f.id,
      hideWhenProposedHouse,
    });
  }

  for (const i of NEIGHBOR_BLD_INDICES) {
    out.push({
      id: `NEIGHBOR_BLD_${i}`,
      kind: "neighbor_bld",
      layer: "neighbor",
      states: ["current", "future"],
      layerToggle: "buildings",
      mapFeatureId: `NEIGHBOR_BLD_${i}`,
      mesh3d: [{ kind: "bld", index: i }],
    });
  }

  out.push({
    id: "PROPOSED_HOUSE",
    kind: "structure",
    layer: "proposed_house",
    states: ["future"],
    layerToggle: "buildings",
    mapFeatureId: "PROPOSED_HOUSE",
    mesh3d: [{ kind: "onshape", layer: "prop", index: 0 }],
  });

  const poleBarnFeat = out.find((x) => x.id === "POLE_BARN");
  if (poleBarnFeat) {
    poleBarnFeat.mesh3d = [{ kind: "onshape", layer: "pole", index: 0 }];
  }

  const pumpFeat = out.find((x) => x.id === "PUMP_HOUSE");
  if (pumpFeat) {
    pumpFeat.mesh3d = [
      { kind: "onshape", layer: "pump", index: 0 },
      { kind: "onshape", layer: "pump", index: 1 },
    ];
  }

  for (let index = 0; index < layers3d.blds.length; index++) {
    const verts = layers3d.blds[index][2] as number[];
    if (!verts?.length) continue;
    const fid = bldIndexFeatureId(index);
    const feat = out.find((x) => x.id === fid);
    if (feat) feat.mesh3d = [...(feat.mesh3d ?? []), { kind: "bld" as const, index }];
  }

  for (const id of FOOTPRINT_3D_FROM_2D_IDS) {
    const feat = out.find((x) => x.id === id);
    if (feat) feat.mesh3d = [...(feat.mesh3d ?? []), { kind: "footprint2d" as const }];
  }

  for (const row of layers3d.trees as [string, number, number, number, number, number, number][]) {
    const id = row[0];
    const feat = out.find((x) => x.id === id);
    if (feat) feat.mesh3d = [{ kind: "tree", id }];
  }

  for (const [key, featureId] of Object.entries(SURF_KEY_TO_FEATURE)) {
    const feat = out.find((x) => x.id === featureId);
    if (feat) feat.mesh3d = [...(feat.mesh3d ?? []), { kind: "surf" as const, key }];
  }

  for (const lineId of DRAPE_LINE_2D_IDS) {
    const feat = out.find((x) => x.id === lineId);
    if (feat) feat.mesh3d = [...(feat.mesh3d ?? []), { kind: "parcelLine" as const }];
  }

  out.push({
    id: "BUFFER_6FT",
    kind: "buffer",
    layer: "buffer",
    states: ["future"],
    layerToggle: "buffer6",
    mapFeatureId: "BUFFER_6FT",
    mesh3d: [{ kind: "bufferLine", which: 6 }],
  });
  out.push({
    id: "BUFFER_20FT",
    kind: "buffer",
    layer: "buffer",
    states: ["future"],
    layerToggle: "buffer20",
    mapFeatureId: "BUFFER_20FT",
    mesh3d: [{ kind: "bufferLine", which: 20 }],
  });

  out.push({
    id: "CONTOURS",
    kind: "terrain",
    layer: "contours",
    states: ["current", "future"],
    layerToggle: "contours",
  });

  return out;
}

export const SCENE_FEATURES: SceneFeature[] = buildSceneFeatures();
export const SCENE_FEATURE_BY_ID = new Map(SCENE_FEATURES.map((f) => [f.id, f]));

function layerEnabled(toggles: SceneLayerToggles, key: LayerToggleKey | undefined): boolean {
  if (!key) return true;
  return toggles[key] !== false;
}

/** Whether a scene feature should be visible for the given state and layer toggles. */
export function featureVisibleInScene(feature: SceneFeature, input: VisibilityInput): boolean {
  if (!feature.states.includes(input.state)) return false;
  if (!layerEnabled(input.layers, feature.layerToggle)) return false;
  if (feature.layer === "polebarn" && !input.opts.poleBarn) return false;
  if (feature.id === "PROPOSED_HOUSE" && !input.opts.proposedHouse) return false;
  if (
    feature.hideWhenProposedHouse &&
    input.state === "future" &&
    input.opts.proposedHouse
  ) {
    return false;
  }
  return true;
}

/** Sorted feature ids visible for this state and toggles (shared by 2D and 3D logic). */
export function visibleFeatureIds(input: VisibilityInput): string[] {
  return SCENE_FEATURES.filter((f) => featureVisibleInScene(f, input))
    .map((f) => f.id)
    .sort();
}

/** Feature id for a BLDS mesh index. */
export function bldMeshFeatureId(index: number): string {
  return bldIndexFeatureId(index);
}

/** Onshape layer name `pole` is the pole barn volume (not the utility pole). */
export function onshapeMeshFeatureId(layer: "pump" | "pole" | "prop", index: number): string {
  if (layer === "pump") return "PUMP_HOUSE";
  if (layer === "pole") return "POLE_BARN";
  if (layer === "prop") return "PROPOSED_HOUSE";
  return `ONSHAPE_${layer}_${index}`;
}