import base from "../src/data/raw/base2d.json" with { type: "json" };
import layers3d from "../src/data/raw/layers3d.json" with { type: "json" };
import onshape from "../src/data/raw/onshape.json" with { type: "json" };

const TOLERANCE_FT = 5;

const TRACKED = [
  { featureId: "POLE_BARN", meshes: [{ kind: "onshape", layer: "pole", index: 0 }] },
  { featureId: "POLE", meshes: [{ kind: "bld", index: 30 }] },
  {
    featureId: "OUTBUILDING_RED_ROOF",
    meshes: [
      { kind: "bld", index: 16 },
      { kind: "bld", index: 17 },
      { kind: "bld", index: 18 },
    ],
  },
  {
    featureId: "PUMP_HOUSE",
    meshes: [
      { kind: "onshape", layer: "pump", index: 0 },
      { kind: "onshape", layer: "pump", index: 1 },
    ],
  },
];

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

/** 2D map xy ≈ 3D map xy + offset; ox from min-X, oy from max-Y (HOUSE_MAIN vs BLDS 7). */
function deriveOffset() {
  const house = base.features.find((f) => f.id === "HOUSE_MAIN");
  if (!house?.pts) throw new Error("HOUSE_MAIN missing");
  const houseB = polyBbox2d(house.pts);
  const bldB = meshMapBbox(layers3d.blds[7][2]);
  if (!bldB) throw new Error("BLDS 7 empty");
  return { ox: houseB.minX - bldB.minX, oy: houseB.maxY - bldB.maxY };
}

function distToBBox(cx, cy, box) {
  const dx = Math.max(box.minX - cx, 0, cx - box.maxX);
  const dy = Math.max(box.minY - cy, 0, cy - box.maxY);
  return Math.hypot(dx, dy);
}

function vertsFor(ref) {
  if (ref.kind === "bld") return layers3d.blds[ref.index][2];
  return onshape[ref.layer][ref.index][1];
}

const { ox, oy } = deriveOffset();
console.log(`offset (2D − 3D map xy): (${ox.toFixed(2)}, ${oy.toFixed(2)}) ft from HOUSE_MAIN vs BLDS 7`);

for (const { featureId, meshes } of TRACKED) {
  const feat = base.features.find((f) => f.id === featureId);
  if (!feat?.pts) throw new Error(`missing 2D feature ${featureId}`);
  for (const ref of meshes) {
    const b3 = meshMapBbox(vertsFor(ref));
    if (!b3) throw new Error(`empty mesh for ${featureId} ${JSON.stringify(ref)}`);
    const cx2d = b3.cx + ox;
    const cy2d = b3.cy + oy;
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