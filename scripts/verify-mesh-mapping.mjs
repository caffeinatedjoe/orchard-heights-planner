import base from "../src/data/raw/base2d.json" with { type: "json" };
import layers3d from "../src/data/raw/layers3d.json" with { type: "json" };
import onshape from "../src/data/raw/onshape.json" with { type: "json" };

const TOLERANCE_FT = 5;

const SURF_KEY_TO_FEATURE = {
  joe: "DRIVEWAY_JOE",
  west: "DRIVEWAY_NEIGHBOR_EASEMENT",
  westmouth: "DRIVEWAY_NEIGHBOR_MOUTH_ROW",
  island: "DRIVEWAY_ISLAND",
  ditch1: "DRAINAGE_DITCH_1",
  ditch2: "DRAINAGE_DITCH_2",
  ditch3: "DRAINAGE_DITCH_3",
};

const NEIGHBOR_BLD_INDICES = [0, 1, 2, 3, 4, 5, 6];
const HOUSE_PART_IDS = ["HOUSE_MAIN", "HOUSE_EAST", "HOUSE_SW_WING", "HOUSE_PATIO_COVER", "GARAGE"];

function polyBbox2d(pts) {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function meshMapBbox(verts) {
  if (!verts?.length) return null;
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

function inPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 2D map xy ≈ 3D map xy + offset; ox from min-X, oy from max-Y (HOUSE_MAIN vs BLDS 7). */
function deriveOffset() {
  const house = base.features.find((f) => f.id === "HOUSE_MAIN");
  if (!house?.pts) throw new Error("HOUSE_MAIN missing");
  const houseB = polyBbox2d(house.pts);
  const bldB = meshMapBbox(layers3d.blds[7][2]);
  if (!bldB) throw new Error("BLDS 7 empty");
  return { ox: houseB.minX - bldB.minX, oy: houseB.maxY - bldB.maxY };
}

function housePartForBld(index, ox, oy) {
  const b3 = meshMapBbox(layers3d.blds[index][2]);
  if (!b3) return `BLD_UNMAPPED_${index}`;
  const x = b3.cx + ox;
  const y = b3.cy + oy;
  for (const id of HOUSE_PART_IDS) {
    const feat = base.features.find((f) => f.id === id);
    if (feat?.pts && inPoly(x, y, feat.pts)) return id;
  }
  let best = null;
  let bestD = Infinity;
  for (const id of HOUSE_PART_IDS) {
    const feat = base.features.find((f) => f.id === id);
    if (!feat?.pts) continue;
    const bb = polyBbox2d(feat.pts);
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

function buildBldMap(ox, oy) {
  const out = {};
  for (const i of NEIGHBOR_BLD_INDICES) out[i] = `NEIGHBOR_BLD_${i}`;
  for (const i of [7, 8, 9, 19, 20, 21, 22, 23]) out[i] = housePartForBld(i, ox, oy);
  out[16] = "OUTBUILDING_RED_ROOF";
  out[17] = "OUTBUILDING_RED_ROOF";
  out[18] = "OUTBUILDING_RED_ROOF";
  out[30] = "POLE";
  return out;
}

function distToBBox(cx, cy, box) {
  const dx = Math.max(box.minX - cx, 0, cx - box.maxX);
  const dy = Math.max(box.minY - cy, 0, cy - box.maxY);
  return Math.hypot(dx, dy);
}

function vertsFor(ref) {
  if (ref.kind === "bld") return layers3d.blds[ref.index][2];
  if (ref.kind === "surf") return layers3d.surf.find((s) => s[0] === ref.key)[2];
  return onshape[ref.layer][ref.index][1];
}

function buildTracked(ox, oy) {
  const byFeature = new Map();
  const add = (featureId, ref) => {
    const arr = byFeature.get(featureId) ?? [];
    arr.push(ref);
    byFeature.set(featureId, arr);
  };

  for (const [key, featureId] of Object.entries(SURF_KEY_TO_FEATURE)) {
    add(featureId, { kind: "surf", key });
  }
  const bldMap = buildBldMap(ox, oy);
  for (const [indexStr, featureId] of Object.entries(bldMap)) {
    add(featureId, { kind: "bld", index: Number(indexStr) });
  }
  add("POLE_BARN", { kind: "onshape", layer: "pole", index: 0 });
  add("PROPOSED_HOUSE", { kind: "onshape", layer: "prop", index: 0 });
  add("PUMP_HOUSE", { kind: "onshape", layer: "pump", index: 0 });
  add("PUMP_HOUSE", { kind: "onshape", layer: "pump", index: 1 });

  return [...byFeature.entries()].map(([featureId, meshes]) => ({ featureId, meshes }));
}

const { ox, oy } = deriveOffset();
console.log(`offset (2D − 3D map xy): (${ox.toFixed(2)}, ${oy.toFixed(2)}) ft from HOUSE_MAIN vs BLDS 7`);

const NEIGHBOR_PREFIX = "NEIGHBOR_BLD_";

for (const { featureId, meshes } of buildTracked(ox, oy)) {
  const feat = base.features.find((f) => f.id === featureId);
  const skip2d = featureId.startsWith(NEIGHBOR_PREFIX) || featureId === "PROPOSED_HOUSE";
  if (!skip2d && !feat?.pts) throw new Error(`missing 2D feature ${featureId}`);
  for (const ref of meshes) {
    const b3 = meshMapBbox(vertsFor(ref));
    if (!b3) throw new Error(`empty mesh for ${featureId} ${JSON.stringify(ref)}`);
    const cx2d = b3.cx + ox;
    const cy2d = b3.cy + oy;
    if (skip2d) {
      if (cx2d < -50 || cy2d < -50 || cx2d > 700 || cy2d > 1200) {
        throw new Error(`${featureId} ${JSON.stringify(ref)}: 2D centroid out of plan bounds (${cx2d.toFixed(1)}, ${cy2d.toFixed(1)})`);
      }
      continue;
    }
    const d =
      feat.geom === "point"
        ? Math.hypot(cx2d - feat.pts[0][0], cy2d - feat.pts[0][1])
        : distToBBox(cx2d, cy2d, polyBbox2d(feat.pts));
    if (d > TOLERANCE_FT) {
      throw new Error(
        `${featureId} ${JSON.stringify(ref)}: centroid 2D (${cx2d.toFixed(1)}, ${cy2d.toFixed(1)}) is ${d.toFixed(1)} ft from 2D bbox`,
      );
    }
  }
}

console.log("verify-mesh-mapping: ok");