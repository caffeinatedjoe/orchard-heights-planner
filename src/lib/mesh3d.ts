import * as THREE from "three";
import { feetToThree } from "./terrainGrid";

function triKey(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): string {
  const r = (n: number) => n.toFixed(3);
  const pts = [
    [r(ax), r(ay), r(az)],
    [r(bx), r(by), r(bz)],
    [r(cx), r(cy), r(cz)],
  ].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]));
  return pts.map((p) => p.join(",")).join("|");
}

/** Build mesh from flat triangles (9 floats per tri: map x,y,elev per vertex). */
export function meshFromFlat(
  coords: number[],
  color: THREE.ColorRepresentation,
  exag: number,
  options: {
    opacity?: number;
    doubleSide?: boolean;
    dedupe?: boolean;
    polygonOffset?: boolean;
    liftZ?: number;
    depthWrite?: boolean;
  } = {},
): THREE.Mesh {
  const { opacity = 1, doubleSide = false, dedupe = false, polygonOffset = false, liftZ = 0, depthWrite = true } = options;

  const seen = dedupe ? new Set<string>() : null;
  const pos: number[] = [];
  const norm: number[] = [];
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i < coords.length; i += 9) {
    const ax = coords[i];
    const ay = coords[i + 1];
    const az = coords[i + 2] + liftZ;
    const bx = coords[i + 3];
    const by = coords[i + 4];
    const bz = coords[i + 5] + liftZ;
    const cx = coords[i + 6];
    const cy = coords[i + 7];
    const cz = coords[i + 8] + liftZ;

    if (seen) {
      const key = triKey(ax, ay, az, bx, by, bz, cx, cy, cz);
      if (seen.has(key)) continue;
      seen.add(key);
    }

    const tA = feetToThree(ax, ay, az, exag);
    const tB = feetToThree(bx, by, bz, exag);
    const tC = feetToThree(cx, cy, cz, exag);
    va.set(tA[0], tA[1], tA[2]);
    vb.set(tB[0], tB[1], tB[2]);
    vc.set(tC[0], tC[1], tC[2]);
    ab.subVectors(vb, va);
    ac.subVectors(vc, va);
    n.crossVectors(ab, ac).normalize();

    for (const [tx, ty, tz] of [tA, tB, tC]) {
      pos.push(tx, ty, tz);
      norm.push(n.x, n.y, n.z);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
  const mat = new THREE.MeshStandardMaterial({
    color,
    opacity,
    transparent: opacity < 1,
    roughness: 0.72,
    metalness: 0.04,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    depthWrite,
    polygonOffset,
    polygonOffsetFactor: polygonOffset ? -2 : 0,
    polygonOffsetUnits: polygonOffset ? -2 : 0,
  });
  return new THREE.Mesh(geo, mat);
}

export function inPolyFt(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Extruded ribbon along a polyline (3D terrain feet). */
export function ribbonVerts(path: [number, number][], width: number, lift: number, elevAt: (x: number, y: number) => number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const [ax, ay] = path[i];
    const [bx, by] = path[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 0.01) continue;
    const nx = (-(by - ay) / len) * (width / 2);
    const ny = ((bx - ax) / len) * (width / 2);
    const n = Math.ceil(len / 3);
    for (let k = 0; k < n; k++) {
      const t0 = k / n;
      const t1 = (k + 1) / n;
      const x0 = ax + (bx - ax) * t0;
      const y0 = ay + (by - ay) * t0;
      const x1 = ax + (bx - ax) * t1;
      const y1 = ay + (by - ay) * t1;
      const q: [number, number][] = [
        [x0 + nx, y0 + ny],
        [x0 - nx, y0 - ny],
        [x1 - nx, y1 - ny],
        [x1 + nx, y1 + ny],
      ];
      for (const j of [0, 1, 2, 0, 2, 3]) {
        const [x, y] = q[j];
        out.push(x, y, elevAt(x, y) + lift);
      }
    }
  }
  return out;
}