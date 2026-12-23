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

/** Build mesh from flat triangles (9 floats per tri), with optional dedup and winding fix. */
export function meshFromFlat(
  coords: number[],
  color: THREE.ColorRepresentation,
  exag: number,
  options: {
    opacity?: number;
    doubleSide?: boolean;
    dedupe?: boolean;
    reverseWinding?: boolean;
    polygonOffset?: boolean;
    liftZ?: number;
    depthWrite?: boolean;
  } = {},
): THREE.Mesh {
  const {
    opacity = 1,
    doubleSide = false,
    dedupe = false,
    reverseWinding = true,
    polygonOffset = false,
    liftZ = 0,
    depthWrite = true,
  } = options;

  const seen = dedupe ? new Set<string>() : null;
  const pos: number[] = [];
  const norm: number[] = [];

  for (let i = 0; i < coords.length; i += 9) {
    let ax = coords[i];
    let ay = coords[i + 1];
    let az = coords[i + 2] + liftZ;
    let bx = coords[i + 3];
    let by = coords[i + 4];
    let bz = coords[i + 5] + liftZ;
    let cx = coords[i + 6];
    let cy = coords[i + 7];
    let cz = coords[i + 8] + liftZ;

    if (reverseWinding) {
      [bx, by, bz, cx, cy, cz] = [cx, cy, cz, bx, by, bz];
    }

    if (seen) {
      const key = triKey(ax, ay, az, bx, by, bz, cx, cy, cz);
      if (seen.has(key)) continue;
      seen.add(key);
    }

    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    const nnx = nx / len;
    const nny = ny / len;
    const nnz = nz / len;

    for (const [x, y, z] of [
      [ax, ay, az],
      [bx, by, bz],
      [cx, cy, cz],
    ] as const) {
      const t = feetToThree(x, y, z, exag);
      pos.push(t[0], t[1], t[2]);
      norm.push(nnx, nnz, nny);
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

/** Extruded ribbon along a polyline (map feet). */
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