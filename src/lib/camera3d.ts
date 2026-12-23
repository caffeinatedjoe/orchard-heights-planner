import * as THREE from "three";
import { elevAt } from "./terrainGrid";
export type Cam = { az: number; el: number; dist: number; tx: number; ty: number; tz: number };

/** NW driveway approach — matches product spec (az ≈ 3.108, el ≈ 0.615). */
export const ARRIVAL_CAM: Cam = {
  az: 3.108,
  el: 0.615,
  dist: 2000,
  tx: 250,
  ty: 540,
  tz: 685.2,
};

export function arrivalCam(aspect: number, grid: Float32Array): Cam {
  const narrow = aspect < 1;
  const tz = elevAt(grid, ARRIVAL_CAM.tx, ARRIVAL_CAM.ty);
  const dist = narrow ? Math.max(1800, Math.min(2200, 2000 / Math.max(0.55, aspect))) : Math.max(1600, 2100 / Math.max(1, aspect));
  return { ...ARRIVAL_CAM, tz, dist };
}

export function camPosition(c: Cam, exag: number, feetToThree: (x: number, y: number, z: number, e: number) => [number, number, number]): THREE.Vector3 {
  const eyeX = c.tx + c.dist * Math.cos(c.el) * Math.sin(c.az);
  const eyeY = c.ty - c.dist * Math.cos(c.el) * Math.cos(c.az);
  const eyeZ = c.tz + c.dist * Math.sin(c.el);
  const p = feetToThree(eyeX, eyeY, eyeZ, exag);
  return new THREE.Vector3(p[0], p[1], p[2]);
}

export function camTarget(c: Cam, exag: number, feetToThree: (x: number, y: number, z: number, e: number) => [number, number, number]): THREE.Vector3 {
  const p = feetToThree(c.tx, c.ty, c.tz, exag);
  return new THREE.Vector3(p[0], p[1], p[2]);
}