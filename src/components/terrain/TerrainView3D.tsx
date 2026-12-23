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
import layers3d from "../../data/raw/layers3d.json";
import onshape from "../../data/raw/onshape.json";
import {
  FUTURE_REMOVED_TREE_IDS,
  SEMANTIC,
  STRUCTURE_COLORS,
  TREE_COLORS,
  type PropertyStateMode,
} from "../../data/propertyState";
import {
  TERRAIN_CS,
  TERRAIN_H,
  TERRAIN_SPAN_X,
  TERRAIN_SPAN_Y,
  TERRAIN_W,
  decodeGrid,
  elevationColor,
  elevAt,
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
  cameraPreset?: CameraPresetId;
  solarActive?: boolean;
  proposedHouse?: boolean;
  exaggeration?: number;
  className?: string;
  style?: CSSProperties;
}

export interface TerrainView3DHandle {
  focusOnTree: (treeId: string) => void;
  setCameraPreset: (preset: CameraPresetId) => void;
}

type Cam = { az: number; el: number; dist: number; tx: number; ty: number; tz: number };

type TreeRow = (typeof layers3d.trees)[number];
type BldRow = (typeof layers3d.blds)[number];

const BLDS = layers3d.blds as BldRow[];
const TREES = layers3d.trees as TreeRow[];
const ONSHAPE = onshape as {
  pump: [number[], number[]][];
  pole: [number[], number[]][];
  prop: [number[], number[]][];
};

const EXAG_DEFAULT = 1.8;

function camPosition(c: Cam, exag: number): THREE.Vector3 {
  const eyeX = c.tx + c.dist * Math.cos(c.el) * Math.sin(c.az);
  const eyeY = c.ty - c.dist * Math.cos(c.el) * Math.cos(c.az);
  const eyeZ = c.tz + c.dist * Math.sin(c.el);
  const p = feetToThree(eyeX, eyeY, eyeZ, exag);
  return new THREE.Vector3(p[0], p[1], p[2]);
}

function camTarget(c: Cam, exag: number): THREE.Vector3 {
  const p = feetToThree(c.tx, c.ty, c.tz, exag);
  return new THREE.Vector3(p[0], p[1], p[2]);
}

function presetCam(id: CameraPresetId, grid: Float32Array): Cam {
  const porchZ = elevAt(grid, 310, 585) + 2;
  const barnZ = elevAt(grid, 230, 678) + 2;
  const driveZ = elevAt(grid, 258, 870);
  switch (id) {
    case "proposed-porch":
      return { az: -2.0, el: 0.52, dist: 95, tx: 310, ty: 585, tz: porchZ };
    case "barn-pad":
      return { az: 0.85, el: 0.58, dist: 130, tx: 230, ty: 678, tz: barnZ };
    case "driveway":
      return { az: Math.PI, el: 1.0, dist: 290, tx: 258, ty: 870, tz: driveZ - 4 };
    case "south-sun":
      return { az: Math.PI * 0.5, el: 0.42, dist: 400, tx: TERRAIN_SPAN_X / 2, ty: TERRAIN_SPAN_Y * 0.55, tz: elevAt(grid, TERRAIN_SPAN_X / 2, TERRAIN_SPAN_Y * 0.55) };
    case "eye-level": {
      const tx = 280;
      const ty = 620;
      const g = elevAt(grid, tx, ty);
      return { az: -1.1, el: 0.06, dist: 35, tx, ty, tz: g + 5.5 };
    }
    case "overview":
    default:
      return {
        az: 1.25,
        el: 0.68,
        dist: 1350,
        tx: TERRAIN_SPAN_X / 2,
        ty: TERRAIN_SPAN_Y / 2 - 20,
        tz: elevAt(grid, TERRAIN_SPAN_X / 2, TERRAIN_SPAN_Y / 2),
      };
  }
}

function rgb01(triplet: number[]): [number, number, number] {
  return [triplet[0] / 255, triplet[1] / 255, triplet[2] / 255];
}

function meshFromFlat(coords: number[], color: THREE.ColorRepresentation, exag: number, opacity = 1): THREE.Mesh {
  const pos: number[] = [];
  const norm: number[] = [];
  for (let i = 0; i < coords.length; i += 9) {
    const ax = coords[i];
    const ay = coords[i + 1];
    const az = coords[i + 2];
    const bx = coords[i + 3];
    const by = coords[i + 4];
    const bz = coords[i + 5];
    const cx = coords[i + 6];
    const cy = coords[i + 7];
    const cz = coords[i + 8];
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const len = Math.hypot(nx, ny, nz) || 1;
    for (const [x, y, z] of [
      [ax, ay, az],
      [bx, by, bz],
      [cx, cy, cz],
    ] as const) {
      const t = feetToThree(x, y, z, exag);
      pos.push(t[0], t[1], t[2]);
      norm.push(nx / len, nz / len, ny / len);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
  const mat = new THREE.MeshStandardMaterial({ color, opacity, transparent: opacity < 1, roughness: 0.75, metalness: 0.05 });
  return new THREE.Mesh(geo, mat);
}

function lathe(profile: [number, number][], segments: number): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = profile.map(([r, z]) => new THREE.Vector2(r, z));
  return new THREE.LatheGeometry(pts, segments);
}

function treeMesh(row: TreeRow, mode: PropertyStateMode, exag: number): THREE.Object3D | null {
  const id = row[0] as string;
  const x = row[1] as number;
  const y = row[2] as number;
  const ground = row[3] as number;
  const height = row[4] as number;
  const dia = row[5] as number;
  const removed = FUTURE_REMOVED_TREE_IDS.has(id);
  if (mode === "future" && removed) return null;

  const g = new THREE.Group();
  g.name = id;
  const base = feetToThree(x, y, ground, exag);
  g.position.set(base[0], base[1], base[2]);

  const scale = Math.max(0.4, height / 90);
  const crownColor = new THREE.Color(TREE_COLORS.conifer);
  const trunkMat = new THREE.MeshStandardMaterial({ color: "#5c4033", roughness: 0.9 });
  const crownMat = new THREE.MeshStandardMaterial({
    color: crownColor,
    transparent: mode === "compare" && removed,
    opacity: mode === "compare" && removed ? 0.35 : 1,
  });

  const trunk = new THREE.Mesh(lathe([[1, 0], [0.75, 1]], 8), trunkMat);
  trunk.scale.set(dia * 0.04, height * 0.25 * scale, dia * 0.04);
  trunk.position.y = height * 0.12 * scale * 0.01 * exag;

  const crown = new THREE.Mesh(lathe([[0.02, 0], [1, 0.02], [0.66, 0.36], [0, 1]], 10), crownMat);
  crown.scale.set(dia * 0.5 * scale, height * 0.45 * scale, dia * 0.5 * scale);
  crown.position.y = height * 0.2 * scale * 0.01 * exag;

  if (mode === "compare" && removed) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(dia * 0.35, dia * 0.42, 24),
      new THREE.MeshBasicMaterial({ color: SEMANTIC.removal, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.2;
    g.add(ring);
  }

  g.add(trunk, crown);
  return g;
}

function buildingIndexRole(i: number): "house" | "poleitem" | "other" {
  if ((i >= 7 && i <= 15) || (i >= 19 && i <= 29) || i === 31 || i === 32) return "house";
  if (i === 30) return "poleitem";
  return "other";
}

export const TerrainView3D = forwardRef<TerrainView3DHandle, TerrainView3DProps>(function TerrainView3D(
  {
    propertyStateMode: mode,
    selectedId,
    cameraPreset = "overview",
    solarActive = false,
    proposedHouse = true,
    exaggeration = EXAG_DEFAULT,
    className,
    style,
  },
  ref,
) {
  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const gridRef = useRef<Float32Array | null>(null);
  const treeGroupRef = useRef<THREE.Group | null>(null);
  const focusTreeRef = useRef<(id: string) => void>(() => {});

  const grid = useMemo(() => decodeGrid(), []);

  const applyPreset = useCallback(
    (preset: CameraPresetId) => {
      const cam = cameraRef.current;
      const controls = controlsRef.current;
      const g = gridRef.current ?? grid;
      if (!cam || !controls) return;
      const c = presetCam(preset, g);
      cam.position.copy(camPosition(c, exaggeration));
      controls.target.copy(camTarget(c, exaggeration));
      controls.update();
    },
    [grid, exaggeration],
  );

  useImperativeHandle(ref, () => ({
    focusOnTree: (treeId: string) => focusTreeRef.current(treeId),
    setCameraPreset: (preset: CameraPresetId) => applyPreset(preset),
  }));

  useEffect(() => {
    gridRef.current = grid;
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1220);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(32, 1, 1, 20000);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    mount.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controlsRef.current = controls;

    scene.add(new THREE.AmbientLight(0xffffff, 0.42));
    scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x5c4033, 0.62));
    const sun = new THREE.DirectionalLight(0xfff2dd, 1.25);
    sun.position.set(-280, 520, 180);
    scene.add(sun);

    const positions: number[] = [];
    const colors: number[] = [];
    for (let r = 0; r < TERRAIN_H; r++) {
      for (let c = 0; c < TERRAIN_W; c++) {
        const i = r * TERRAIN_W + c;
        const x = (c + 0.5) * TERRAIN_CS;
        const y = (TERRAIN_H - r - 0.5) * TERRAIN_CS;
        const elev = grid[i];
        const t = feetToThree(x, y, elev, exaggeration);
        positions.push(t[0], t[1], t[2]);
        const col = elevationColor(elev);
        colors.push(col[0], col[1], col[2]);
      }
    }
    const indices: number[] = [];
    for (let r = 0; r < TERRAIN_H - 1; r++) {
      for (let c = 0; c < TERRAIN_W - 1; c++) {
        const a = r * TERRAIN_W + c;
        // Winding aimed at +Y (visible from typical orbit cameras); DoubleSide is a safety net.
        indices.push(a, a + 1, a + TERRAIN_W + 1, a, a + TERRAIN_W + 1, a + TERRAIN_W);
      }
    }
    const terrainGeo = new THREE.BufferGeometry();
    terrainGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    terrainGeo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    terrainGeo.setIndex(indices);
    terrainGeo.computeVertexNormals();
    terrainGeo.computeBoundingSphere();
    const terrainMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    const terrain = new THREE.Mesh(terrainGeo, terrainMat);
    terrain.name = "terrain-ground";
    terrain.frustumCulled = false;
    terrain.receiveShadow = true;
    scene.add(terrain);
    mount.dataset.terrainMesh = "ready";

    const bldGroup = new THREE.Group();
    BLDS.forEach((row, i) => {
      const col = row[1] as number[];
      const verts = row[2] as number[];
      const role = buildingIndexRole(i);
      const isFutureBarn = role === "poleitem";
      if (mode === "current" && isFutureBarn) return;

      const color = rgb01(col);
      const mesh = meshFromFlat(verts, new THREE.Color(color[0], color[1], color[2]), exaggeration, mode === "compare" && isFutureBarn ? 0.85 : 1);
      if (isFutureBarn && solarActive) {
        (mesh.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(SEMANTIC.solar);
        (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.15;
      }
      mesh.userData.id = `bld-${i}`;
      bldGroup.add(mesh);
    });
    scene.add(bldGroup);

    const onshapeGroup = new THREE.Group();
    const addOnshape = (layer: keyof typeof ONSHAPE, show: boolean, colorHint: string) => {
      if (!show) return;
      ONSHAPE[layer].forEach(([col, v], idx) => {
        const c = rgb01(col as number[]);
        const mesh = meshFromFlat(
          v as number[],
          colorHint || new THREE.Color(c[0], c[1], c[2]),
          exaggeration,
          layer === "prop" && mode === "compare" ? 0.9 : 1,
        );
        mesh.userData.layer = layer;
        mesh.userData.id = `${layer}-${idx}`;
        onshapeGroup.add(mesh);
      });
    };
    const showProp = mode !== "current" && proposedHouse;
    const showPole = mode === "current" || mode === "compare";
    const showPump = mode !== "current";
    addOnshape("prop", showProp, STRUCTURE_COLORS["pole barn"]);
    addOnshape("pole", showPole, "#ffffff");
    addOnshape("pump", showPump, STRUCTURE_COLORS["pump house"]);
    scene.add(onshapeGroup);

    const treesGroup = new THREE.Group();
    treeGroupRef.current = treesGroup;
    TREES.forEach((row) => {
      const obj = treeMesh(row, mode, exaggeration);
      if (obj) treesGroup.add(obj);
    });
    scene.add(treesGroup);

    focusTreeRef.current = (treeId: string) => {
      const t = TREES.find((row) => row[0] === treeId);
      if (!t || !cameraRef.current || !controlsRef.current) return;
      const x = t[1] as number;
      const y = t[2] as number;
      const z = t[3] as number;
      const target = feetToThree(x, y, z + (t[4] as number) * 0.35, exaggeration);
      const c: Cam = { az: -1.2, el: 0.35, dist: 55, tx: x, ty: y, tz: z + (t[4] as number) * 0.2 };
      cameraRef.current.position.copy(camPosition(c, exaggeration));
      controlsRef.current.target.set(target[0], target[1], target[2]);
      controlsRef.current.update();
    };

    applyPreset(cameraPreset);

    let frame = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const onResize = () => {
      if (!mount || !renderer || !camera) return;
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
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      terrainGeo.dispose();
      mount.removeChild(renderer.domElement);
      scene.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuild scene when mode / solar changes
  }, [grid, mode, solarActive, proposedHouse, exaggeration]);

  useEffect(() => {
    applyPreset(cameraPreset);
  }, [cameraPreset, applyPreset]);

  useEffect(() => {
    const g = treeGroupRef.current;
    if (!g || !selectedId) return;
    g.children.forEach((ch) => {
      if (ch.name === selectedId) {
        ch.scale.setScalar(1.15);
      } else {
        ch.scale.setScalar(1);
      }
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