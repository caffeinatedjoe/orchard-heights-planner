import layers3d from "./raw/layers3d.json";
import onshape from "./raw/onshape.json";
import type { MapFeature, PropertyStateMode } from "./propertyState";
import { BASE_FEATURES, FUTURE_REMOVED_TREE_IDS, isTreeFeature } from "./propertyState";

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
  | { kind: "drives" }
  | { kind: "tree"; id: string };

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
  /** 2D-only (annotations, aerial). */
  view2dOnly?: boolean;
  /** 3D-only mesh feature without 2D geometry. */
  view3dOnly?: boolean;
};

/** Pole barn 3D meshes (see PR — index 30 sits on barn footprint corner; 16–18 are body/trim by color). */
const POLE_BARN_BODY_BLDS = [16] as const;
const POLE_BARN_ROOF_BLDS = [17, 18, 30] as const;

const NEIGHBOR_BLDS = [0, 1, 2, 3, 4, 5, 6] as const;
const EXISTING_HOUSE_BLDS = [7, 8, 9, 19, 20, 21, 22, 23] as const;

function mapStructureStates(f: MapFeature): PropertyStateMode[] {
  if (f.id === "OUTBUILDING_RED_ROOF") return ["current"];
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

  out.push({
    id: "NEIGHBORS_3D",
    kind: "neighbor_bld",
    layer: "neighbor",
    states: ["current", "future"],
    layerToggle: "buildings",
    view3dOnly: true,
    mesh3d: NEIGHBOR_BLDS.map((index) => ({ kind: "bld" as const, index })),
  });

  out.push({
    id: "PROPOSED_HOUSE",
    kind: "structure",
    layer: "proposed_house",
    states: ["future"],
    layerToggle: "buildings",
    view3dOnly: true,
    mesh3d: [{ kind: "onshape", layer: "prop", index: 0 }],
  });

  for (const i of POLE_BARN_BODY_BLDS) {
    const existing = out.find((x) => x.id === "POLE_BARN");
    if (existing) {
      existing.mesh3d = [...(existing.mesh3d ?? []), { kind: "bld", index: i }];
    }
  }
  for (const i of POLE_BARN_ROOF_BLDS) {
    const existing = out.find((x) => x.id === "POLE_BARN_ROOF");
    if (existing) {
      existing.mesh3d = [...(existing.mesh3d ?? []), { kind: "bld", index: i }];
    }
  }

  const pumpFeat = out.find((x) => x.id === "PUMP_HOUSE");
  if (pumpFeat) {
    pumpFeat.mesh3d = [
      { kind: "onshape", layer: "pump", index: 0 },
      { kind: "onshape", layer: "pump", index: 1 },
    ];
  }

  const poleFeat = out.find((x) => x.id === "POLE");
  if (poleFeat) {
    poleFeat.mesh3d = [{ kind: "onshape", layer: "pole", index: 0 }];
  }

  for (const i of EXISTING_HOUSE_BLDS) {
    const row = layers3d.blds[i];
    if (!row || !(row[2] as number[]).length) continue;
    const target =
      i <= 9 ? "HOUSE_MAIN" : "HOUSE_SW_WING";
    const feat = out.find((x) => x.id === target);
    if (feat) feat.mesh3d = [...(feat.mesh3d ?? []), { kind: "bld", index: i }];
  }

  for (const row of layers3d.trees as [string, number, number, number, number, number, number][]) {
    const id = row[0];
    const feat = out.find((x) => x.id === id);
    if (feat) feat.mesh3d = [{ kind: "tree", id }];
  }

  out.push({
    id: "BUFFER_6FT",
    kind: "buffer",
    layer: "buffer",
    states: ["future"],
    layerToggle: "buffer6",
    view2dOnly: true,
  });
  out.push({
    id: "BUFFER_20FT",
    kind: "buffer",
    layer: "buffer",
    states: ["future"],
    layerToggle: "buffer20",
    view2dOnly: true,
  });

  out.push({
    id: "CONTOURS",
    kind: "terrain",
    layer: "contours",
    states: ["current", "future"],
    layerToggle: "contours",
  });

  out.push({
    id: "TERRAIN_SURFACE",
    kind: "terrain",
    layer: "terrain",
    states: ["current", "future"],
    view3dOnly: true,
  });

  for (const [key] of layers3d.surf as [string, number[], number[]][]) {
    out.push({
      id: `SURF_${key}`,
      kind: "drive",
      layer: "surf",
      states: ["current", "future"],
      layerToggle: "driveway",
      view3dOnly: true,
      mesh3d: [{ kind: "surf", key }],
    });
  }

  out.push({
    id: "DRIVES_MESH_3D",
    kind: "drive",
    layer: "driveway",
    states: ["current", "future"],
    layerToggle: "driveway",
    view3dOnly: true,
    mesh3d: [{ kind: "drives" }],
  });

  out.push({
    id: "PARCELS_MESH_3D",
    kind: "parcel",
    layer: "parcels",
    states: ["current", "future"],
    layerToggle: "parcels",
    view3dOnly: true,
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
  if (NEIGHBOR_BLDS.includes(index as (typeof NEIGHBOR_BLDS)[number])) return "NEIGHBORS_3D";
  if (POLE_BARN_BODY_BLDS.includes(index as (typeof POLE_BARN_BODY_BLDS)[number])) return "POLE_BARN";
  if (POLE_BARN_ROOF_BLDS.includes(index as (typeof POLE_BARN_ROOF_BLDS)[number])) return "POLE_BARN_ROOF";
  if (EXISTING_HOUSE_BLDS.includes(index as (typeof EXISTING_HOUSE_BLDS)[number])) {
    return index <= 9 ? "HOUSE_MAIN" : "HOUSE_SW_WING";
  }
  return `BLD_UNMAPPED_${index}`;
}

export function onshapeMeshFeatureId(layer: "pump" | "pole" | "prop", index: number): string {
  if (layer === "pump") return "PUMP_HOUSE";
  if (layer === "pole") return "POLE";
  if (layer === "prop") return "PROPOSED_HOUSE";
  return `ONSHAPE_${layer}_${index}`;
}

function participatesInParity(feature: SceneFeature): boolean {
  if (feature.view2dOnly || feature.view3dOnly) return false;
  const has2d = Boolean(feature.mapFeatureId) || feature.id === "CONTOURS";
  const has3d =
    Boolean(feature.mesh3d?.length) || feature.id === "CONTOURS" || feature.kind === "tree" || feature.kind === "neighbor_tree";
  return has2d && has3d;
}

/** IDs that participate in 2D↔3D visibility parity checks. */
export function parityFeatureIds(ids: string[]): string[] {
  return ids.filter((id) => {
    const f = SCENE_FEATURE_BY_ID.get(id);
    return f && participatesInParity(f);
  });
}

export const ONSHAPE_DATA = onshape as {
  pump: [number[], number[]][];
  pole: [number[], number[]][];
  prop: [number[], number[]][];
};