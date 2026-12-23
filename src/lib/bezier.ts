/** Bezier pen / shape utilities (2D map feet coordinates). */

export type XY = [number, number];

export type PenAnchor = {
  x: number;
  y: number;
  hin: XY | null;
  hout: XY | null;
};

export const r2 = (v: number) => Math.round(v * 100) / 100;

export const hasHandle = (h: XY | null) => !!h && Math.hypot(h[0], h[1]) > 0.01;

const bez = (p0: XY, p1: XY, p2: XY, p3: XY, t: number): XY => {
  const u = 1 - t;
  return [
    u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
    u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
  ];
};

export function segPts(a: PenAnchor, b: PenAnchor): XY[] {
  const p0: XY = [a.x, a.y];
  const p3: XY = [b.x, b.y];
  if (!hasHandle(a.hout) && !hasHandle(b.hin)) return [p3];
  const p1: XY = a.hout ? [a.x + a.hout[0], a.y + a.hout[1]] : p0;
  const p2: XY = b.hin ? [b.x + b.hin[0], b.y + b.hin[1]] : p3;
  const len =
    Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) +
    Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) +
    Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
  const n = Math.max(8, Math.min(48, Math.ceil(len / 0.75)));
  const out: XY[] = [];
  for (let i = 1; i <= n; i++) out.push(bez(p0, p1, p2, p3, i / n));
  return out;
}

export function sampleShape(s: { anchors: PenAnchor[]; closed: boolean }): XY[] {
  const A = s.anchors;
  if (!A.length) return [];
  const pts: XY[] = [[A[0].x, A[0].y]];
  for (let i = 0; i < A.length - 1; i++) pts.push(...segPts(A[i], A[i + 1]));
  if (s.closed && A.length > 2) pts.push(...segPts(A[A.length - 1], A[0]));
  return pts;
}

export function measureShape(s: { anchors: PenAnchor[]; closed: boolean }): { area: number; perim: number } {
  const p = sampleShape(s);
  let perim = 0;
  let a2 = 0;
  for (let i = 0; i < p.length - 1; i++) perim += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
  if (s.closed && p.length > 2) {
    for (let i = 0; i < p.length; i++) {
      const q = p[(i + 1) % p.length];
      a2 += p[i][0] * q[1] - q[0] * p[i][1];
    }
  }
  return { area: Math.abs(a2) / 2, perim };
}

/** SVG path in map feet; `flipY` maps map y → SVG y (top-down). */
export function pathD(
  s: { anchors: PenAnchor[]; closed: boolean },
  flipY: (y: number) => number,
): string {
  const A = s.anchors;
  if (!A.length) return "";
  const S = (x: number, y: number) => `${r2(x)} ${r2(flipY(y))}`;
  let d = `M${S(A[0].x, A[0].y)}`;
  const seg = (a: PenAnchor, b: PenAnchor) => {
    if (!hasHandle(a.hout) && !hasHandle(b.hin)) return `L${S(b.x, b.y)}`;
    const c1 = a.hout ? [a.x + a.hout[0], a.y + a.hout[1]] : [a.x, a.y];
    const c2 = b.hin ? [b.x + b.hin[0], b.y + b.hin[1]] : [b.x, b.y];
    return `C${S(c1[0], c1[1])} ${S(c2[0], c2[1])} ${S(b.x, b.y)}`;
  };
  for (let i = 0; i < A.length - 1; i++) d += seg(A[i], A[i + 1]);
  if (s.closed && A.length > 2) d += seg(A[A.length - 1], A[0]) + "Z";
  return d;
}

export function inPoly(x: number, y: number, poly: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    if (poly[i][1] > y !== poly[j][1] > y && x < ((poly[j][0] - poly[i][0]) * (y - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) {
      inside = !inside;
    }
  }
  return inside;
}

export function segDist(x: number, y: number, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
}