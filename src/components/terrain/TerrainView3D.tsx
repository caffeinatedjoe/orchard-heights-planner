import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  type CSSProperties,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import contours2d from "../../data/raw/contours2d.json";
import layers3d from "../../data/raw/layers3d.json";
import onshape from "../../data/raw/onshape.json";
import base2d from "../../data/raw/base2d.json";
import { SEMANTIC, STRUCTURE_COLORS, type PropertyStateMode } from "../../data/propertyState";
import {
  bldMeshFeatureId,
  onshapeMeshFeatureId,
  visibleFeatureIds,
  type SceneLayerToggles,
  type VisibilityInput,
} from "../../data/sceneModel";
import { arrivalCam, camPosition, camTarget, type Cam } from "../../lib/camera3d";
import { clipSegmentToTerrain } from "../../lib/coordFrame";
import {
  FOOTPRINT_3D_FROM_2D_IDS,
  DRAPE_LINE_2D_IDS,
  SURF_KEY_TO_FEATURE,
  buffer20Outline2d,
  buffer6Outline2d,
  drapedFootprintTris,
  drapedLineLoopPositions,
} from "../../lib/meshMapping";
import { inPolyFt, meshFromFlat } from "../../lib/mesh3d";
import type { LayerVisibility } from "../map/MapView2D";
import {
  TERRAIN_CS,
  TERRAIN_H,
  TERRAIN_OUTLINE,
  TERRAIN_SPAN_X,
  TERRAIN_SPAN_Y,
  TERRAIN_W,
  decodeGrid,
  elevAt,
  elevationColor,
  feetToThree,
} from "../../lib/terrainGrid";

export type CameraPresetId =
  | "overview"
  | "proposed-porch"
  | "barn-pad"
  | "driveway"
  | "south-sun"
  | "eye-level";

export interface TerrainView3DProps {
  propertyStateMode: PropertyStateMode;
  selectedId?: string | null;
  onSelectId?: (id: string | null) => void;
  cameraPreset?: CameraPresetId;
  solarActive?: boolean;
  proposedHouse?: boolean;
  exaggeration?: number;
  layerVisibility?: LayerVisibility;
  className?: string;
  style?: CSSProperties;
  onCompassBearing?: (azimuthRad: number) => void;
}

export interface TerrainView3DHandle {
  focusOnTree: (treeId: string) => void;
  setCameraPreset: (preset: CameraPresetId) => void;
  resetArrivalCamera: () => void;
  getAzimuth: () => number;
}

type TreeRow = (typeof layers3d.trees)[number];
type BldRow = (typeof layers3d.blds)[number];

const BLDS = layers3d.blds as BldRow[];
const TREES = layers3d.trees as TreeRow[];
const SURF = layers3d.surf as [string, number[], number[]][];
const CONTOURS = contours2d as [number, number, number[]][];
const ONSHAPE = onshape as {
  pump: [number[], number[]][];
  pole: [number[], number[]][];
  prop: [number[], number[]][];
};

const EXAG = 1;
const STUDIO_BG = 0xf4f3ef;
const GHOST_OPACITY = 0.34;

const TREE_GHOST_RGB: Record<number, string> = {
  0: "#1e4d3a",
  1: "#b8742e",
  2: "#6d7f52",
};

function rgb01(triplet: number[]): [number, number, number] {
  return [triplet[0] / 255, triplet[1] / 255, triplet[2] / 255];
}

function lathe(profile: [number, number][], segments: number): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = profile.map(([r, z]) => new THREE.Vector2(r, z));
  return new THREE.LatheGeometry(pts, segments);
}

function presetCam(id: CameraPresetId, grid: Float32Array): Cam {
  const porchZ = elevAt(grid, 310, 585) + 2;
  const barnZ = elevAt(grid, 230, 678) + 2;
  switch (id) {
    case "proposed-porch":
      return { az: -2.0, el: 0.52, dist: 95, tx: 310, ty: 585, tz: porchZ };
    case "barn-pad":
      return { az: 0.85, el: 0.58, dist: 130, tx: 230, ty: 678, tz: barnZ };
    case "driveway":
      return { az: Math.PI, el: 1.0, dist: 290, tx: 258, ty: 870, tz: elevAt(grid, 258, 870) - 4 };
    case "south-sun":
      return { az: Math.PI * 0.5, el: 0.42, dist: 400, tx: TERRAIN_SPAN_X / 2, ty: TERRAIN_SPAN_Y * 0.55, tz: elevAt(grid, TERRAIN_SPAN_X / 2, TERRAIN_SPAN_Y * 0.55) };
    case "eye-level": {
      const tx = 280;
      const ty = 620;
      return { az: -1.1, el: 0.06, dist: 35, tx, ty, tz: elevAt(grid, tx, ty) + 5.5 };
    }
    case "overview":
    default:
      return arrivalCam(16 / 9, grid);
  }
}

function makeGhostTree(row: TreeRow, exag: number): THREE.Object3D {
  const id = row[0] as string;
  const x = row[1] as number;
  const y = row[2] as number;
  const ground = row[3] as number;
  const height = row[4] as number;
  const dia = row[5] as number;
  const kind = (row[6] as number) ?? 0;

  const g = new THREE.Group();
  g.name = id;
  g.userData.pickId = id;
  const base = feetToThree(x, y, ground, exag);
  g.position.set(base[0], base[1], base[2]);

  const scale = Math.max(0.4, height / 90);
  const color = TREE_GHOST_RGB[kind] ?? TREE_GHOST_RGB[0];
  const crownMat = new THREE.MeshStandardMaterial({
    color,
    transparent: true,
    opacity: GHOST_OPACITY,
    depthWrite: false,
    roughness: 0.85,
  });
  const trunkMat = new THREE.MeshStandardMaterial({ color: "#4a3528", roughness: 0.95 });

  const trunk = new THREE.Mesh(lathe([[1, 0], [0.75, 1]], 8), trunkMat);
  trunk.scale.set(dia * 0.04, height * 0.22 * scale, dia * 0.04);
  trunk.position.y = height * 0.08 * scale * 0.01 * exag;

  const profile: [number, number][] =
    kind === 1
      ? [[0.02, 0], [0.72, 0.1], [1, 0.38], [0.88, 0.7], [0.52, 0.92], [0, 1]]
      : [[0.02, 0], [1, 0.02], [0.66, 0.36], [0, 1]];
  const crown = new THREE.Mesh(lathe(profile, kind === 1 ? 12 : 10), crownMat);
  crown.scale.set(dia * 0.5 * scale, height * 0.42 * scale, dia * 0.5 * scale);
  crown.position.y = height * 0.18 * scale * 0.01 * exag;
  crown.renderOrder = 2;

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(dia * 0.32, dia * 0.38, 20),
    new THREE.MeshBasicMaterial({ color: "#f5d90a", transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.15;

  g.add(trunk, crown, ring);
  return g;
}

export const TerrainView3D = forwardRef<TerrainView3DHandle, TerrainView3DProps>(function TerrainView3D(
  {
    propertyStateMode: mode,
    selectedId,
    onSelectId,
    cameraPreset = "overview",
    solarActive = false,
    proposedHouse = true,
    exaggeration = EXAG,
    layerVisibility,
    className,
    style,
    onCompassBearing,
  },
  ref,
) {
  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const gridRef = useRef<Float32Array | null>(null);
  const camRef = useRef<Cam | null>(null);
  const groupsRef = useRef<{
    bldMeshes: THREE.Mesh[];
    onshapeMeshes: THREE.Mesh[];
    surfMeshes: THREE.Mesh[];
    footprintMeshes: THREE.Mesh[];
    lineFeatures: THREE.LineSegments[];
    trees: THREE.Object3D[];
    contours: THREE.LineSegments | null;
    terrain: THREE.Mesh | null;
  } | null>(null);
  const raycaster = useRef(new THREE.Raycaster());
  const pointerDown = useRef({ x: 0, y: 0, t: 0, pid: -1 });
  const onSelectIdRef = useRef(onSelectId);
  onSelectIdRef.current = onSelectId;

  const isObjectVisible = useCallback((obj: THREE.Object3D | null): boolean => {
    let o: THREE.Object3D | null = obj;
    while (o) {
      if (!o.visible) return false;
      o = o.parent;
    }
    return true;
  }, []);

  const grid = useMemo(() => decodeGrid(), []);

  const applyCam = useCallback(
    (c: Cam) => {
      const cam = cameraRef.current;
      const controls = controlsRef.current;
      if (!cam || !controls) return;
      camRef.current = c;
      cam.position.copy(camPosition(c, exaggeration, feetToThree));
      controls.target.copy(camTarget(c, exaggeration, feetToThree));
      controls.update();
    },
    [exaggeration],
  );

  const resetArrival = useCallback(() => {
    const mount = mountRef.current;
    const aspect = mount ? mount.clientWidth / Math.max(1, mount.clientHeight) : 16 / 9;
    applyCam(arrivalCam(aspect, gridRef.current ?? grid));
  }, [applyCam, grid]);

  useImperativeHandle(ref, () => ({
    focusOnTree: (treeId: string) => {
      const t = TREES.find((row) => row[0] === treeId);
      if (!t || !cameraRef.current || !controlsRef.current) return;
      const x = t[1] as number;
      const y = t[2] as number;
      const z = t[3] as number;
      const c: Cam = { az: -1.2, el: 0.35, dist: 55, tx: x, ty: y, tz: z + (t[4] as number) * 0.2 };
      applyCam(c);
    },
    setCameraPreset: (preset: CameraPresetId) => applyCam(presetCam(preset, gridRef.current ?? grid)),
    resetArrivalCamera: resetArrival,
    getAzimuth: () => camRef.current?.az ?? 0,
  }));

  useEffect(() => {
    gridRef.current = grid;
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(STUDIO_BG);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(32, 1, 2, 25000);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    mount.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controlsRef.current = controls;

    scene.add(new THREE.HemisphereLight(0xfff8f0, 0x8b7355, 0.55));
    const sun = new THREE.DirectionalLight(0xfff4e6, 1.1);
    sun.position.set(-220, 380, 160);
    scene.add(sun);
    scene.add(new THREE.AmbientLight(0xffffff, 0.32));

    const positions: number[] = [];
    const colors: number[] = [];
    const fadeGrey: [number, number, number] = [0.72, 0.7, 0.68];
    for (let r = 0; r < TERRAIN_H; r++) {
      for (let c = 0; c < TERRAIN_W; c++) {
        const i = r * TERRAIN_W + c;
        const x = (c + 0.5) * TERRAIN_CS;
        const y = (TERRAIN_H - r - 0.5) * TERRAIN_CS;
        const elev = grid[i];
        const t = feetToThree(x, y, elev, exaggeration);
        positions.push(t[0], t[1], t[2]);
        const inside = inPolyFt(x, y, TERRAIN_OUTLINE);
        const col = inside ? elevationColor(elev) : fadeGrey;
        colors.push(col[0], col[1], col[2]);
      }
    }
    const indices: number[] = [];
    for (let r = 0; r < TERRAIN_H - 1; r++) {
      for (let c = 0; c < TERRAIN_W - 1; c++) {
        const a = r * TERRAIN_W + c;
        indices.push(a, a + TERRAIN_W + 1, a + TERRAIN_W, a, a + 1, a + TERRAIN_W + 1);
      }
    }
    const terrainGeo = new THREE.BufferGeometry();
    terrainGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    terrainGeo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    terrainGeo.setIndex(indices);
    terrainGeo.computeVertexNormals();
    const terrain = new THREE.Mesh(terrainGeo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    terrain.name = "terrain-ground";
    scene.add(terrain);

    const contourPts: number[] = [];
    const elevFn = (x: number, y: number) => elevAt(grid, x, y);
    for (const c of CONTOURS) {
      const arr = c[2];
      for (let j = 0; j + 3 < arr.length; j += 2) {
        const clipped = clipSegmentToTerrain(arr[j], arr[j + 1], arr[j + 2], arr[j + 3]);
        if (!clipped) continue;
        const [[x0, y0], [x1, y1]] = clipped;
        const z0 = elevFn(x0, y0) + 0.35;
        const z1 = elevFn(x1, y1) + 0.35;
        const p0 = feetToThree(x0, y0, z0, exaggeration);
        const p1 = feetToThree(x1, y1, z1, exaggeration);
        contourPts.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
      }
    }
    const contourGeo = new THREE.BufferGeometry();
    contourGeo.setAttribute("position", new THREE.Float32BufferAttribute(contourPts, 3));
    const contours = new THREE.LineSegments(
      contourGeo,
      new THREE.LineBasicMaterial({ color: 0x2a1810, transparent: true, opacity: 0.6 }),
    );
    contours.userData.featureId = "CONTOURS";
    scene.add(contours);
    if (contourPts.length >= 3) {
      let cMinX = Infinity;
      let cMaxX = -Infinity;
      let cMinZ = Infinity;
      let cMaxZ = -Infinity;
      for (let i = 0; i < contourPts.length; i += 3) {
        cMinX = Math.min(cMinX, contourPts[i]);
        cMaxX = Math.max(cMaxX, contourPts[i]);
        cMinZ = Math.min(cMinZ, contourPts[i + 2]);
        cMaxZ = Math.max(cMaxZ, contourPts[i + 2]);
      }
      mount.dataset.contourBbox = [cMinX, cMaxX, cMinZ, cMaxZ].map((n) => n.toFixed(1)).join(",");
    }

    const lineMat = () =>
      new THREE.LineBasicMaterial({
        color: 0xcc1a1a,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });

    const lineFeatures: THREE.LineSegments[] = [];
    const toThree = (x: number, yMap: number, elev: number) => feetToThree(x, yMap, elev, exaggeration);

    for (const lineId of DRAPE_LINE_2D_IDS) {
      const feat = base2d.features.find((f) => f.id === lineId);
      if (!feat?.pts) continue;
      const lift = lineId === "POLE_BARN_ROOF" ? 0.55 : 0.45;
      const pos = drapedLineLoopPositions(feat.pts as [number, number][], elevFn, lift, 3, toThree);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      const mat =
        lineId === "POLE_BARN_ROOF"
          ? new THREE.LineBasicMaterial({
              color: 0xffffff,
              transparent: true,
              opacity: 0.85,
              depthWrite: false,
              polygonOffset: true,
              polygonOffsetFactor: -3,
              polygonOffsetUnits: -3,
            })
          : lineMat();
      const lines = new THREE.LineSegments(geo, mat);
      lines.userData.featureId = lineId;
      scene.add(lines);
      lineFeatures.push(lines);
    }

    for (const [id, outline] of [
      ["BUFFER_6FT", buffer6Outline2d()] as const,
      ["BUFFER_20FT", buffer20Outline2d()] as const,
    ]) {
      const pos = drapedLineLoopPositions(outline, elevFn, 0.42, 3, toThree);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      const bufMat = new THREE.LineBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: id === "BUFFER_6FT" ? 1 : 0.75,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      const lines = new THREE.LineSegments(geo, bufMat);
      lines.userData.featureId = id;
      scene.add(lines);
      lineFeatures.push(lines);
    }

    const footprintMeshes: THREE.Mesh[] = [];
    for (const fid of FOOTPRINT_3D_FROM_2D_IDS) {
      const feat = base2d.features.find((f) => f.id === fid);
      if (!feat?.pts) continue;
      const col = STRUCTURE_COLORS[fid === "GARAGE" ? "garage" : "house"] ?? "#ff6fae";
      const tris = drapedFootprintTris(feat.pts as [number, number][], elevFn, 0.5);
      const mesh = meshFromFlat(tris, col, exaggeration, {
        polygonOffset: true,
        doubleSide: true,
        depthWrite: true,
      });
      mesh.userData.featureId = fid;
      scene.add(mesh);
      footprintMeshes.push(mesh);
    }

    const surfMeshes = SURF.map(([key, col, v]) => {
      const mesh = meshFromFlat(v as number[], new THREE.Color(rgb01(col)[0], rgb01(col)[1], rgb01(col)[2]), exaggeration, {
        polygonOffset: true,
        liftZ: 0.45,
        dedupe: true,
        doubleSide: true,
      });
      mesh.userData.featureId = SURF_KEY_TO_FEATURE[key] ?? `SURF_${key}`;
      return mesh;
    });
    const surfGroup = new THREE.Group();
    surfGroup.name = "surf";
    surfMeshes.forEach((m, i) => {
      m.userData.pickId = `surf-${i}`;
      surfGroup.add(m);
    });
    scene.add(surfGroup);

    const bldMeshes: THREE.Mesh[] = [];
    BLDS.forEach((row, i) => {
      const col = row[1] as number[];
      const verts = row[2] as number[];
      if (!verts.length) return;
      const color = rgb01(col);
      const mesh = meshFromFlat(verts, new THREE.Color(color[0], color[1], color[2]), exaggeration, {
        doubleSide: true,
        dedupe: i === 16 || i === 30,
      });
      mesh.userData.bldIndex = i;
      mesh.userData.featureId = bldMeshFeatureId(i);
      mesh.userData.pickId = `bld-${i}`;
      bldMeshes.push(mesh);
      scene.add(mesh);
    });

    const onshapeMeshes: THREE.Mesh[] = [];
    (["pump", "pole", "prop"] as const).forEach((layer) => {
      ONSHAPE[layer].forEach(([col, v], idx) => {
        const c = rgb01(col as number[]);
        let color = new THREE.Color(c[0], c[1], c[2]);
        if (layer === "prop") color = new THREE.Color(0.45, 0.48, 0.52);
        const mesh = meshFromFlat(v as number[], color, exaggeration, {
          dedupe: true,
          doubleSide: true,
        });
        mesh.userData.featureId = onshapeMeshFeatureId(layer, idx);
        mesh.userData.pickId = `${layer}-${idx}`;
        onshapeMeshes.push(mesh);
        scene.add(mesh);
      });
    });

    const trees: THREE.Object3D[] = [];
    const treeGroup = new THREE.Group();
    TREES.forEach((row) => {
      const obj = makeGhostTree(row, exaggeration);
      obj.userData.featureId = row[0] as string;
      trees.push(obj);
      treeGroup.add(obj);
    });
    scene.add(treeGroup);

    groupsRef.current = {
      bldMeshes,
      onshapeMeshes,
      surfMeshes,
      footprintMeshes,
      lineFeatures,
      trees,
      contours,
      terrain,
    };

    resetArrival();
    mount.dataset.terrainMesh = "ready";
    mount.dataset.terrainSpan = `${TERRAIN_SPAN_X},${TERRAIN_SPAN_Y}`;
    mount.dataset.feetToThreeZSign = "-1";

    const pickIdFromObject = (root: THREE.Object3D): string | null => {
      let o: THREE.Object3D | null = root;
      while (o) {
        const id = o.userData.pickId ?? (o.name?.startsWith("T-") ? o.name : null);
        if (id) return String(id);
        o = o.parent;
      }
      return null;
    };

    const onPointerDown = (ev: PointerEvent) => {
      pointerDown.current = { x: ev.clientX, y: ev.clientY, t: performance.now(), pid: ev.pointerId };
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerDown.current.pid) return;
      const dt = performance.now() - pointerDown.current.t;
      const dist = Math.hypot(ev.clientX - pointerDown.current.x, ev.clientY - pointerDown.current.y);
      if (dist >= 8 || dt >= 350) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.current.setFromCamera(new THREE.Vector2(x, y), camera);
      const hits = raycaster.current.intersectObjects(scene.children, true);
      for (const h of hits) {
        if (!isObjectVisible(h.object)) continue;
        const id = pickIdFromObject(h.object);
        if (id) {
          onSelectIdRef.current?.(id);
          return;
        }
      }
      onSelectIdRef.current?.(null);
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    const projectPickTestTap = () => {
      const sample = trees.find((t) => t.visible) ?? trees[0];
      if (!sample) return;
      const world = new THREE.Vector3();
      sample.updateMatrixWorld(true);
      sample.getWorldPosition(world);
      world.project(camera);
      if (world.z > 1) return;
      mount.dataset.testTreeTap = `${((world.x + 1) / 2).toFixed(4)},${((1 - world.y) / 2).toFixed(4)}`;
      mount.dataset.testTreeId = sample.name;
    };
    requestAnimationFrame(() => {
      controls.update();
      projectPickTestTap();
    });

    let frame = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      controls.update();
      if (onCompassBearing) {
        const dir = new THREE.Vector3().subVectors(controls.target, camera.position);
        onCompassBearing(Math.atan2(dir.x, -dir.z));
      }
      renderer.render(scene, camera);
    };
    animate();

    const onResize = () => {
      const w = Math.max(1, mount.clientWidth);
      const h = Math.max(1, mount.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(mount);
    onResize();

    return () => {
      cancelAnimationFrame(frame);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      terrainGeo.dispose();
      mount.removeChild(renderer.domElement);
      scene.clear();
      groupsRef.current = null;
    };
    // Scene built once — visibility updated separately
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (cameraPreset) applyCam(presetCam(cameraPreset, grid));
  }, [cameraPreset, applyCam, grid]);

  const collectVisibleFromScene = useCallback((g: NonNullable<typeof groupsRef.current>) => {
    const visible = new Set<string>();
    const visit = (obj: THREE.Object3D) => {
      const fid = obj.userData.featureId as string | undefined;
      if (fid && obj.visible) visible.add(fid);
    };
    g.bldMeshes.forEach(visit);
    g.onshapeMeshes.forEach(visit);
    g.surfMeshes.forEach(visit);
    g.footprintMeshes.forEach(visit);
    g.lineFeatures.forEach(visit);
    g.trees.forEach(visit);
    if (g.contours) visit(g.contours);
    return [...visible].sort();
  }, []);

  useEffect(() => {
    const g = groupsRef.current;
    const mount = mountRef.current;
    if (!g) return;

    const visibilityInput: VisibilityInput = {
      state: mode,
      layers: (layerVisibility ?? {}) as SceneLayerToggles,
      opts: {
        proposedHouse,
        poleBarn: layerVisibility?.polebarn !== false,
      },
    };
    const allowed = new Set(visibleFeatureIds(visibilityInput));

    const setVisByFeature = (obj: THREE.Object3D) => {
      const fid = obj.userData.featureId as string | undefined;
      if (!fid) return;
      obj.visible = allowed.has(fid);
    };

    const applySolarToMesh = (mesh: THREE.Mesh) => {
      const fid = mesh.userData.featureId as string;
      if (fid === "POLE_BARN" && mesh.visible && solarActive) {
        (mesh.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(SEMANTIC.solar);
        (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.12;
      } else if (fid === "POLE_BARN") {
        (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 0;
      }
    };

    g.bldMeshes.forEach((mesh) => {
      setVisByFeature(mesh);
      applySolarToMesh(mesh);
    });
    g.onshapeMeshes.forEach((mesh) => {
      setVisByFeature(mesh);
      applySolarToMesh(mesh);
    });
    g.surfMeshes.forEach(setVisByFeature);
    g.footprintMeshes.forEach(setVisByFeature);
    g.lineFeatures.forEach(setVisByFeature);
    g.trees.forEach((t) => {
      setVisByFeature(t);
      if (t.visible) {
        t.traverse((ch) => {
          if (ch instanceof THREE.Mesh && (ch.material as THREE.MeshStandardMaterial).opacity !== undefined) {
            const m = ch.material as THREE.MeshStandardMaterial;
            if (m.transparent && m.opacity < 1) m.opacity = ch.geometry.type === "RingGeometry" ? 0.85 : GHOST_OPACITY;
          }
        });
      }
    });
    if (g.contours) setVisByFeature(g.contours);
    if (g.terrain) g.terrain.visible = true;

    if (mount) {
      mount.dataset.visiblePlanFeatures = collectVisibleFromScene(g).join(",");
      mount.dataset.propertyState = mode;
    }
  }, [mode, proposedHouse, solarActive, layerVisibility, collectVisibleFromScene]);

  useEffect(() => {
    const g = groupsRef.current;
    if (!g) return;
    g.trees.forEach((t) => {
      t.scale.setScalar(t.name === selectedId ? 1.12 : 1);
    });
  }, [selectedId]);

  return (
    <div
      ref={mountRef}
      className={className}
      style={{ width: "100%", height: "100%", position: "relative", ...style }}
      data-terrain-view
    />
  );
});