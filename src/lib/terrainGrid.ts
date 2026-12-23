import terrainData from "../data/raw/terrain.json";

export const TERRAIN_W = terrainData.w;
export const TERRAIN_H = terrainData.h;
export const TERRAIN_CS = terrainData.cs;
export const TERRAIN_BASE = terrainData.base;
export const TERRAIN_SPAN_X = TERRAIN_W * TERRAIN_CS;
export const TERRAIN_SPAN_Y = TERRAIN_H * TERRAIN_CS;
export const TERRAIN_Z_BASE = 680;
export const TERRAIN_OUTLINE = terrainData.outline as [number, number][];

const ELEV_STOPS = ["#2f6b4f", "#7fa45a", "#d9c97a", "#b8834a", "#8c5a3c"];

export function decodeGrid(data: { base: number; z: string; w: number; h: number } = terrainData): Float32Array {
  const { base, z, w, h } = data;
  const bin = atob(z);
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    out[i] = base + (bin.charCodeAt(2 * i) + 256 * bin.charCodeAt(2 * i + 1)) / 100;
  }
  return out;
}

export function gridAt(grid: Float32Array, r: number, c: number): number {
  return grid[Math.max(0, Math.min(TERRAIN_H - 1, r)) * TERRAIN_W + Math.max(0, Math.min(TERRAIN_W - 1, c))];
}

export function elevAt(grid: Float32Array, x: number, y: number): number {
  const fc = x / TERRAIN_CS - 0.5;
  const fr = TERRAIN_H - y / TERRAIN_CS - 0.5;
  const c = Math.floor(fc);
  const r = Math.floor(fr);
  const u = Math.max(0, Math.min(1, fc - c));
  const v = Math.max(0, Math.min(1, fr - r));
  return (
    (gridAt(grid, r, c) * (1 - u) + gridAt(grid, r, c + 1) * u) * (1 - v) +
    (gridAt(grid, r + 1, c) * (1 - u) + gridAt(grid, r + 1, c + 1) * u) * v
  );
}

export function elevationColor(e: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, (e - 665.6) / 35));
  const scaled = t * 4;
  const stops = ELEV_STOPS.map(hexToRgb);
  const idx = Math.min(3, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1] ?? stops[idx];
  return [
    (a[0] + (b[0] - a[0]) * frac) / 255,
    (a[1] + (b[1] - a[1]) * frac) / 255,
    (a[2] + (b[2] - a[2]) * frac) / 255,
  ];
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Map feet → Three.js: +X East, +Y Up, −Z North (right-handed). */
export function feetToThree(x: number, yMap: number, elevFt: number, exag: number): [number, number, number] {
  return [x, (elevFt - TERRAIN_Z_BASE) * exag, -yMap];
}