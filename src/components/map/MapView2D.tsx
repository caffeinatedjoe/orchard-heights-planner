import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import contours2d from "../../data/raw/contours2d.json";
import aerialUrls from "../../data/raw/aerial.json";
import {
  BASE_FEATURES,
  FUTURE_REMOVED_TREE_IDS,
  POLE_SLAB,
  PROPERTY_HEIGHT_FT,
  PROPERTY_WIDTH_FT,
  SEMANTIC,
  STRUCTURE_COLORS,
  TREE_COLORS,
  featureVisibleInMode,
  isTreeFeature,
  treeVisibleInMode,
  type MapFeature,
  type PropertyStateMode,
} from "../../data/propertyState";
import { loadSolarData, type SolarBundle } from "../../data/solarData";
import {
  hasHandle,
  inPoly,
  measureShape,
  pathD,
  r2,
  sampleShape,
  segDist,
  type PenAnchor,
  type XY,
} from "../../lib/bezier";
import {
  HEIGHT_2D_FT,
  MAP_ARRIVAL_VIEW,
  mapToSvgY,
  worldGroupTransform,
} from "../../lib/coordFrame";

export type MapTool = "pen" | "pin" | "select" | "hand" | "measure" | "edit-shape";

export type AnnotationState = "current" | "proposed";
export type AnnotationStatus = "note" | "existing" | "remove" | "add";

export interface AnnotationShape {
  id: string;
  label: string;
  notes: string;
  color: string;
  closed: boolean;
  anchors: PenAnchor[];
  state: AnnotationState;
  layer: string;
  status: AnnotationStatus;
  pin: boolean;
}

export interface LayerVisibility {
  contours?: boolean;
  parcels?: boolean;
  driveway?: boolean;
  buildings?: boolean;
  trees?: boolean;
  crowns?: boolean;
  neighbor_trees?: boolean;
  polebarn?: boolean;
  pumphouse?: boolean;
  pole?: boolean;
  buffer6?: boolean;
  buffer20?: boolean;
  labels?: boolean;
  aerial?: boolean;
  annotations?: boolean;
}

export type MapViewState = { cx: number; cy: number; k: number };

export interface MapView2DProps {
  propertyStateMode: PropertyStateMode;
  swipeCompare: boolean;
  swipePosition?: number;
  onSwipePositionChange?: (t: number) => void;
  layerVisibility: LayerVisibility;
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  solarActive: boolean;
  annotations: AnnotationShape[];
  onAnnotationsChange: (next: AnnotationShape[]) => void;
  tool: MapTool;
  proposedHouse?: boolean;
  poleBarn?: boolean;
  aerialYear?: "2022" | "2024";
  ghostCurrentAnnotations?: boolean;
  browseMode?: boolean;
  editVertices?: XY[] | null;
  editVerticesClosed?: boolean;
  onEditVerticesChange?: (pts: XY[]) => void;
  onDeselect?: () => void;
  className?: string;
  style?: CSSProperties;
}

const W_FT = PROPERTY_WIDTH_FT;
const H_FT = PROPERTY_HEIGHT_FT;
const CONTOURS = contours2d as [number, number, number[]][];
const AERIAL = aerialUrls as Record<string, string>;
const PALETTE = ["#ff9f1c", "#2ec4b6", "#e71d36", "#7b61ff", "#3a86ff", "#f72585", "#8ac926", "#ffd60a", "#00bbf9", "#b5651d"];

const ORDER: Record<string, number> = {
  parcels: 0,
  driveway: 2,
  easement: 3,
  flag: 4,
  ditch: 5,
  house: 6,
  outbuilding: 6,
  garage: 7,
  polebarn: 8,
  pumphouse: 8,
  pole: 9,
  trees: 20,
  neighbor_trees: 25,
};

type View = MapViewState;
type PenDrag =
  | { kind: "new"; idx: number; sx: number; sy: number; moved: boolean }
  | { kind: "close"; sx: number; sy: number; moved: boolean };
type EditDrag =
  | { kind: "anchor"; id: string; idx: number; start: XY; orig: PenAnchor; before: AnnotationShape[]; moved: boolean; sx: number; sy: number }
  | { kind: "handle"; id: string; idx: number; which: "in" | "out"; before: AnnotationShape[]; moved: boolean; sx: number; sy: number }
  | { kind: "shape"; id: string; start: XY; before: AnnotationShape[]; moved: boolean; sx: number; sy: number }
  | { kind: "pan"; sx: number; sy: number; cx: number; cy: number; moved: boolean }
  | { kind: "pinch"; d0: number; k0: number; moved: boolean }
  | { kind: "click"; id: string; sx: number; sy: number; cx: number; cy: number; moved: boolean; t0: number }
  | { kind: "feat-vertex"; idx: number; start: XY; orig: XY; moved: boolean; sx: number; sy: number };

function layerOn(vis: LayerVisibility, key: string, fallback = true): boolean {
  const v = vis[key as keyof LayerVisibility];
  return v === undefined ? fallback : v;
}

function featureColor(f: MapFeature): string {
  return STRUCTURE_COLORS[f.type] ?? TREE_COLORS[f.type] ?? STRUCTURE_COLORS["unknown tree"] ?? "#ccc";
}

function isFutureOnlyFeature(f: MapFeature): boolean {
  return f.layer === "polebarn" || f.layer === "pumphouse";
}

function isCurrentOnlyFeature(f: MapFeature): boolean {
  return f.layer === "pole" || f.id === "OUTBUILDING_RED_ROOF";
}

const cloneShapes = (s: AnnotationShape[]) => JSON.parse(JSON.stringify(s)) as AnnotationShape[];

export function MapView2D({
  propertyStateMode: mode,
  swipeCompare,
  swipePosition = 0.5,
  onSwipePositionChange,
  layerVisibility: show,
  selectedId: sel,
  onSelectId: setSel,
  solarActive,
  annotations: shapes,
  onAnnotationsChange,
  tool,
  proposedHouse = true,
  poleBarn = true,
  aerialYear = "2024",
  ghostCurrentAnnotations = true,
  browseMode = false,
  editVertices = null,
  editVerticesClosed = true,
  onEditVerticesChange,
  onDeselect,
  className,
  style,
}: MapView2DProps) {
  const [view, setView] = useState<View>(MAP_ARRIVAL_VIEW);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [draft, setDraft] = useState<PenAnchor[]>([]);
  const [cursor, setCursor] = useState<XY | null>(null);
  const [snapClose, setSnapClose] = useState(false);
  const [, setAsel] = useState(-1);
  const [spaceDown, setSpaceDown] = useState(false);
  const [measurePts, setMeasurePts] = useState<XY[]>([]);
  const [solar, setSolar] = useState<SolarBundle | null>(null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const worldGroupRef = useRef<SVGGElement>(null);
  const pointers = useRef(new Map<number, XY>());
  const penDrag = useRef<PenDrag | null>(null);
  const editDrag = useRef<EditDrag | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const shapesRef = useRef(shapes);
  shapesRef.current = shapes;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const lastClick = useRef({ t: 0, x: 0, y: 0 });
  const finishedAt = useRef({ t: 0, x: 0, y: 0 });
  const swipeDrag = useRef(false);

  const sy = useCallback((y: number) => mapToSvgY(y), []);
  const worldTransform = worldGroupTransform();
  const k = view.k;
  const px = (n: number) => n / k;

  useEffect(() => {
    if (!solarActive) return;
    loadSolarData().then(setSolar).catch(() => setSolar(null));
  }, [solarActive]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(200, r.width), h: Math.max(200, r.height) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const shapeView = useCallback(
    (s: AnnotationShape): "" | "edit" | "ghost" => {
      if (mode === "compare") return "edit";
      if (s.state === (mode === "current" ? "current" : "proposed")) return "edit";
      if (mode === "future" && s.state === "current" && ghostCurrentAnnotations) return "ghost";
      return "";
    },
    [mode, ghostCurrentAnnotations],
  );

  const visibleShapes = useMemo(() => shapes.filter((s) => shapeView(s) !== ""), [shapes, shapeView]);
  const canEditShape = (s: AnnotationShape) => shapeView(s) === "edit";
  const selected = shapes.find((s) => s.id === sel) ?? null;

  const commitShapes = useCallback(
    (next: AnnotationShape[]) => {
      onAnnotationsChange(next);
    },
    [onAnnotationsChange],
  );

  const opts = useMemo(() => ({ proposedHouse, poleBarn }), [proposedHouse, poleBarn]);

  const baseFeatures = useMemo(() => {
    return BASE_FEATURES.filter((f) => featureVisibleInMode(f, mode === "compare" ? "future" : mode, opts))
      .sort((a, b) => (ORDER[a.layer] ?? (a.geom === "poly" ? 8 : 20)) - (ORDER[b.layer] ?? (b.geom === "poly" ? 8 : 20)));
  }, [mode, opts]);

  const currentFeatures = useMemo(
    () => BASE_FEATURES.filter((f) => featureVisibleInMode(f, "current", opts)).sort((a, b) => (ORDER[a.layer] ?? 8) - (ORDER[b.layer] ?? 8)),
    [opts],
  );

  const futureFeatures = useMemo(
    () => BASE_FEATURES.filter((f) => featureVisibleInMode(f, "future", opts)).sort((a, b) => (ORDER[a.layer] ?? 8) - (ORDER[b.layer] ?? 8)),
    [opts],
  );

  const showLayer = (layer: string): boolean => {
    if (layer === "trees") return layerOn(show, "trees", true);
    if (layer === "neighbor_trees") return layerOn(show, "neighbor_trees", false);
    if (layer === "parcels") return layerOn(show, "parcels", true);
    if (layer === "polebarn") return layerOn(show, "polebarn", true) && poleBarn;
    if (layer === "pumphouse") return layerOn(show, "pumphouse", true) && poleBarn;
    if (layer === "pole") return layerOn(show, "pole", true);
    if (layer === "driveway" || layer === "easement" || layer === "ditch") return layerOn(show, "driveway", true);
    if (layer === "house" || layer === "garage" || layer === "outbuilding") return layerOn(show, "buildings", true);
    return true;
  };

  const clientToMap = useCallback((clientX: number, clientY: number): XY => {
    const svg = svgRef.current;
    const world = worldGroupRef.current;
    if (!svg || !world) return [0, 0];
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = world.getScreenCTM();
    if (!ctm) return [0, 0];
    const local = pt.matrixTransform(ctm.inverse());
    return [local.x, HEIGHT_2D_FT - local.y];
  }, []);

  const setViewNow = (v: View) => setView(v);

  const finishDraft = (closed: boolean) => {
    const A = draftRef.current;
    if (A.length < 2) return;
    const st = modeRef.current === "current" ? "current" : "proposed";
    const id = `s${Date.now().toString(36)}`;
    const s: AnnotationShape = {
      id,
      label: "",
      notes: "",
      color: PALETTE[shapesRef.current.length % PALETTE.length],
      closed: closed && A.length > 2,
      anchors: cloneShapes([{ id: "x", label: "", notes: "", color: "", closed: false, anchors: A, state: st, layer: "general", status: "note", pin: false }])[0].anchors,
      state: st,
      layer: "general",
      status: st === "current" ? "existing" : "note",
      pin: false,
    };
    commitShapes([...shapesRef.current, s]);
    setDraft([]);
    penDrag.current = null;
    setSel(id);
    setAsel(-1);
  };

  const hitFeatureAt = (m: XY): string | null => {
    const polyTol = pxTol(10);
    for (const f of baseFeatures) {
      if (!showLayer(f.layer)) continue;
      if (f.geom !== "point") continue;
      const [x, y] = f.pts[0];
      const hitR = Math.max(pxTol(14), f.dia ? f.dia / 3 : 6);
      if (Math.hypot(x - m[0], y - m[1]) < hitR) return f.id;
    }
    for (const f of [...baseFeatures].reverse()) {
      if (!showLayer(f.layer)) continue;
      if (f.geom !== "poly") continue;
      const poly = f.pts as XY[];
      if (inPoly(m[0], m[1], poly)) return f.id;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        if (segDist(m[0], m[1], a, b) < polyTol) return f.id;
      }
    }
    return null;
  };

  const pxTol = (n: number) => n / viewRef.current.k;

  const hitShape = (m: XY): string => {
    const list = [...shapesRef.current].reverse().filter(canEditShape);
    for (const s of list) {
      if (s.pin) {
        if (Math.hypot(s.anchors[0].x - m[0], s.anchors[0].y - m[1]) < pxTol(12)) return s.id;
        continue;
      }
      const p = sampleShape(s);
      for (let i = 0; i < p.length - 1; i++) {
        if (segDist(m[0], m[1], p[i], p[i + 1]) < pxTol(8)) return s.id;
      }
      if (s.closed && p.length > 2 && inPoly(m[0], m[1], p)) return s.id;
    }
    return "";
  };

  const hitEditVertex = (m: XY): number => {
    if (!editVertices?.length) return -1;
    const tol = pxTol(22);
    for (let i = 0; i < editVertices.length; i++) {
      if (Math.hypot(editVertices[i][0] - m[0], editVertices[i][1] - m[1]) < tol) return i;
    }
    return -1;
  };

  const onDown = (ev: ReactPointerEvent<SVGSVGElement>) => {
    ev.preventDefault();
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      /* unsupported */
    }
    pointers.current.set(ev.pointerId, [ev.clientX, ev.clientY]);
    if (pointers.current.size === 2) {
      const pts = [...pointers.current.values()];
      penDrag.current = null;
      editDrag.current = { kind: "pinch", d0: Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]), k0: viewRef.current.k, moved: true };
      return;
    }
    const m = clientToMap(ev.clientX, ev.clientY);
    if (tool === "edit-shape" && editVertices?.length && onEditVerticesChange) {
      const vi = hitEditVertex(m);
      if (vi >= 0) {
        editDrag.current = { kind: "feat-vertex", idx: vi, start: m, orig: [...editVertices[vi]] as XY, moved: false, sx: ev.clientX, sy: ev.clientY };
        return;
      }
    }
    const pan = tool === "hand" || spaceDown || ev.button === 1;
    if (pan) {
      const v = viewRef.current;
      editDrag.current = { kind: "pan", sx: ev.clientX, sy: ev.clientY, cx: v.cx, cy: v.cy, moved: false };
      return;
    }

    if (tool === "measure") {
      setMeasurePts((prev) => (prev.length >= 2 ? [[m[0], m[1]]] : [...prev, [m[0], m[1]]]));
      return;
    }

    if (tool === "pin") {
      const st: AnnotationState = modeRef.current === "current" ? "current" : "proposed";
      const id = `p${Date.now().toString(36)}`;
      commitShapes([
        ...shapesRef.current,
        {
          id,
          label: "",
          notes: "",
          color: PALETTE[shapesRef.current.length % PALETTE.length],
          closed: false,
          anchors: [{ x: r2(m[0]), y: r2(m[1]), hin: null, hout: null }],
          state: st,
          layer: "general",
          status: "note",
          pin: true,
        },
      ]);
      setSel(id);
      setAsel(-1);
      return;
    }

    if (tool === "pen") {
      if (!draftRef.current.length && Date.now() - finishedAt.current.t < 450 && Math.hypot(ev.clientX - finishedAt.current.x, ev.clientY - finishedAt.current.y) < 8) {
        finishedAt.current = { t: 0, x: 0, y: 0 };
        return;
      }
      const D = draftRef.current;
      if (D.length >= 2 && Math.hypot(D[0].x - m[0], D[0].y - m[1]) < pxTol(12)) {
        penDrag.current = { kind: "close", sx: ev.clientX, sy: ev.clientY, moved: false };
        return;
      }
      const now = Date.now();
      const lc = lastClick.current;
      if (D.length >= 2 && now - lc.t < 350 && Math.hypot(ev.clientX - lc.x, ev.clientY - lc.y) < 6) {
        lastClick.current = { t: 0, x: 0, y: 0 };
        penDrag.current = null;
        finishDraft(true);
        finishedAt.current = { t: Date.now(), x: ev.clientX, y: ev.clientY };
        return;
      }
      lastClick.current = { t: now, x: ev.clientX, y: ev.clientY };
      const next = [...D, { x: r2(m[0]), y: r2(m[1]), hin: null, hout: null }];
      setDraft(next);
      penDrag.current = { kind: "new", idx: next.length - 1, sx: ev.clientX, sy: ev.clientY, moved: false };
      setSel(null);
      return;
    }

    if (tool === "select") {
      const id = hitShape(m) || hitFeatureAt(m);
      const v = viewRef.current;
      editDrag.current = {
        kind: "click",
        id: id ?? "",
        sx: ev.clientX,
        sy: ev.clientY,
        cx: v.cx,
        cy: v.cy,
        moved: false,
        t0: performance.now(),
      };
    }
  };

  const onMove = (ev: ReactPointerEvent<SVGSVGElement>) => {
    if (pointers.current.has(ev.pointerId)) pointers.current.set(ev.pointerId, [ev.clientX, ev.clientY]);
    const m = clientToMap(ev.clientX, ev.clientY);
    setCursor(m);
    const ed = editDrag.current;
    if (ed?.kind === "pinch") {
      const pts = [...pointers.current.values()];
      if (pts.length < 2) return;
      const d = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
      const r = svgRef.current!.getBoundingClientRect();
      const cx = (pts[0][0] + pts[1][0]) / 2;
      const cy = (pts[0][1] + pts[1][1]) / 2;
      const kn = Math.max(0.3, Math.min(40, ed.k0 * (ed.d0 ? d / ed.d0 : 1)));
      const v = viewRef.current;
      const mx = v.cx + (cx - r.left - r.width / 2) / v.k;
      const my = v.cy + (cy - r.top - r.height / 2) / v.k;
      setViewNow({ cx: mx + (v.cx - mx) * (v.k / kn), cy: my + (v.cy - my) * (v.k / kn), k: kn });
      return;
    }
    if (ed?.kind === "feat-vertex" && onEditVerticesChange && editVertices) {
      if (Math.hypot(ev.clientX - ed.sx, ev.clientY - ed.sy) > 3) ed.moved = true;
      if (!ed.moved) return;
      const dx = m[0] - ed.start[0];
      const dy = m[1] - ed.start[1];
      const next = editVertices.map((p, i) => (i === ed.idx ? ([r2(ed.orig[0] + dx), r2(ed.orig[1] + dy)] as XY) : p));
      onEditVerticesChange(next);
      return;
    }
    if (ed?.kind === "click") {
      const travel = Math.hypot(ev.clientX - ed.sx, ev.clientY - ed.sy);
      if (travel > 6) {
        editDrag.current = {
          kind: "pan",
          sx: ed.sx,
          sy: ed.sy,
          cx: ed.cx,
          cy: ed.cy,
          moved: true,
        };
        const panEd = editDrag.current;
        const v = viewRef.current;
        setViewNow({
          cx: panEd.cx - ((ev.clientX - panEd.sx) / size.w) * (size.w / v.k),
          cy: panEd.cy - ((ev.clientY - panEd.sy) / size.h) * (size.h / v.k),
          k: v.k,
        });
        return;
      }
    }
    if (ed?.kind === "pan") {
      if (Math.hypot(ev.clientX - ed.sx, ev.clientY - ed.sy) > 4) ed.moved = true;
      const v = viewRef.current;
      setViewNow({
        cx: ed.cx - ((ev.clientX - ed.sx) / size.w) * (size.w / v.k),
        cy: ed.cy - ((ev.clientY - ed.sy) / size.h) * (size.h / v.k),
        k: v.k,
      });
      return;
    }
    if (penDrag.current?.kind === "new") {
      const pd = penDrag.current;
      if (Math.hypot(ev.clientX - pd.sx, ev.clientY - pd.sy) > 3) pd.moved = true;
      if (!pd.moved) return;
      const D = [...draftRef.current];
      const i = pd.idx;
      const dx = m[0] - D[i].x;
      const dy = m[1] - D[i].y;
      D[i] = { ...D[i], hout: [dx, dy], hin: [-dx, -dy] };
      setDraft(D);
      if (D.length >= 2) setSnapClose(Math.hypot(D[0].x - m[0], D[0].y - m[1]) < pxTol(12));
    }
  };

  const onUp = (ev: ReactPointerEvent<SVGSVGElement>) => {
    const ed = editDrag.current;
    pointers.current.delete(ev.pointerId);
    if (penDrag.current?.kind === "close") finishDraft(true);
    penDrag.current = null;
    editDrag.current = null;
    if (!ed) return;
    if (ed.kind === "pinch" || ed.kind === "pan") return;
    if (ed.kind === "feat-vertex") return;
    if (ed.kind === "click") {
      const dt = performance.now() - ed.t0;
      const dist = Math.hypot(ev.clientX - ed.sx, ev.clientY - ed.sy);
      if (!ed.moved && dist < 8 && dt < 350) {
        if (ed.id) {
          setSel(ed.id);
          setAsel(-1);
        } else {
          setSel(null);
          onDeselect?.();
        }
      }
    }
  };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      const kn = Math.max(0.3, Math.min(40, v.k * Math.exp(-e.deltaY * 0.0012)));
      const r = svgRef.current?.getBoundingClientRect();
      if (!r) return;
      const mx = v.cx + ((e.clientX - r.left - r.width / 2) / r.width) * (size.w / v.k);
      const my = v.cy + ((e.clientY - r.top - r.height / 2) / r.height) * (size.h / v.k);
      setViewNow({ cx: mx + (v.cx - mx) * (v.k / kn), cy: my + (v.cy - my) * (v.k / kn), k: kn });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [size.w, size.h]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === " " && !(e.target as HTMLElement)?.matches("input,textarea,select")) {
        setSpaceDown(true);
        e.preventDefault();
      }
      if (e.key === "Escape") {
        setDraft([]);
        setMeasurePts([]);
        setSel(null);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === " ") setSpaceDown(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [setSel]);

  const rectD = (x0: number, x1: number, y0: number, y1: number) =>
    `M${x0} ${sy(y0)}H${x1}V${sy(y1)}H${x0}Z`;

  const renderContours = (aerialOn: boolean) =>
    layerOn(show, "contours", true)
      ? CONTOURS.map((c, i) => {
          const pts: string[] = [];
          for (let j = 0; j + 1 < c[2].length; j += 2) pts.push(`${c[2][j]} ${sy(c[2][j + 1])}`);
          return (
            <polyline
              key={`c${i}`}
              points={pts.join(" ")}
              fill="none"
              stroke={aerialOn ? (c[1] ? "#ffe08a" : "#fff3c4") : c[1] ? "#9a7b2f" : "#b89a55"}
              strokeOpacity={aerialOn ? (c[1] ? 0.85 : 0.5) : 0.9}
              strokeWidth={px(c[1] ? 1.6 : 0.8)}
              pointerEvents="none"
            />
          );
        })
      : null;

  const renderFeature = (f: MapFeature, tone: "normal" | "current" | "future") => {
    if (!showLayer(f.layer)) return null;
    const treeVis = isTreeFeature(f) ? treeVisibleInMode(f.id, mode === "compare" ? "compare" : mode) : "show";
    if (treeVis === "hide") return null;

    let c = featureColor(f);
    let stroke = c;
    let fillOpacity = layerOn(show, "aerial", true) ? 0.22 : 0.35;
    if (tone === "current") {
      c = SEMANTIC.current;
      stroke = SEMANTIC.current;
      fillOpacity = 0.25;
    } else if (tone === "future" && isFutureOnlyFeature(f)) {
      c = SEMANTIC.futureAdd;
      stroke = SEMANTIC.futureAdd;
      fillOpacity = 0.4;
    } else if (tone === "future" && isCurrentOnlyFeature(f)) {
      return null;
    }

    if (f.geom === "poly") {
      const d = `M${f.pts.map((p) => `${p[0]} ${sy(p[1])}`).join("L")}Z`;
      const line = f.layer === "parcels";
      const isSel = f.id === sel;
      if (f.id === "POLE_BARN_ROOF") {
        return (
          <path
            key={f.id}
            data-id={f.id}
            d={d}
            fill={solarActive ? SEMANTIC.solar : "none"}
            fillOpacity={solarActive ? 0.35 : 0}
            stroke="#ffffff"
            strokeDasharray={`${px(4)} ${px(3)}`}
            strokeWidth={px(1.2)}
            style={{ cursor: browseMode && tool === "select" ? "grab" : tool === "select" ? "pointer" : undefined }}
          />
        );
      }
      if (f.layer === "polebarn" || f.layer === "pumphouse") {
        return (
          <path
            key={f.id}
            data-id={f.id}
            d={d}
            fill={c}
            fillOpacity={0.55}
            stroke={isSel ? "#fff" : "#fff"}
            strokeWidth={px(isSel ? 2.4 : 1.8)}
            style={{ cursor: browseMode && tool === "select" ? "grab" : tool === "select" ? "pointer" : undefined }}
          />
        );
      }
      return (
        <path
          key={f.id}
          data-id={f.id}
          d={d}
          fill={line ? "none" : c}
          fillOpacity={line ? 0 : fillOpacity}
          stroke={line ? (layerOn(show, "aerial", true) ? "#ff3b3b" : "#c00") : stroke}
          strokeWidth={px(line ? 2 : isSel ? 2.2 : 1.6)}
          style={{ cursor: browseMode && tool === "select" ? "grab" : tool === "select" ? "pointer" : undefined }}
        />
      );
    }

    const x = f.pts[0][0];
    const y = sy(f.pts[0][1]);
    const removed = FUTURE_REMOVED_TREE_IDS.has(f.id);
    const showRemoval =
      (mode === "compare" || tone === "current") && removed && (mode === "compare" || tone === "current");

    if (f.type === "utility pole") {
      const fade = mode === "future" || tone === "future";
      if (fade && mode !== "compare") return null;
      return (
        <g key={f.id} data-id={f.id} opacity={fade ? 0.5 : 1} style={{ cursor: browseMode && tool === "select" ? "grab" : tool === "select" ? "pointer" : undefined }}>
          <rect x={x - px(6)} y={y - px(6)} width={px(12)} height={px(12)} fill="#fff" stroke={SEMANTIC.removal} strokeWidth={px(2)} strokeDasharray={fade ? `${px(3)} ${px(2)}` : undefined} />
          {fade ? (
            <g stroke={SEMANTIC.removal} strokeWidth={px(2)}>
              <line x1={x - px(8)} y1={y - px(8)} x2={x + px(8)} y2={y + px(8)} />
              <line x1={x - px(8)} y1={y + px(8)} x2={x + px(8)} y2={y - px(8)} />
            </g>
          ) : null}
        </g>
      );
    }

    if (showRemoval) {
      return (
        <g key={f.id} data-id={f.id} data-removed-tree={f.id} opacity={0.85}>
          <circle cx={x} cy={y} r={px((f.large ? 5 : 3.8) + 2)} fill="none" stroke={SEMANTIC.removal} strokeWidth={px(2)} strokeDasharray={`${px(4)} ${px(3)}`} />
          <g stroke={SEMANTIC.removal} strokeWidth={px(2)}>
            <line x1={x - px(8)} y1={y - px(8)} x2={x + px(8)} y2={y + px(8)} />
            <line x1={x - px(8)} y1={y + px(8)} x2={x + px(8)} y2={y - px(8)} />
          </g>
        </g>
      );
    }

    const tc = TREE_COLORS[f.type] ?? c;
    const isSel = f.id === sel;
    return (
      <g key={f.id} data-id={f.id} style={{ cursor: browseMode && tool === "select" ? "grab" : tool === "select" ? "pointer" : undefined }}>
        {layerOn(show, "crowns", false) && f.dia ? (
          <circle cx={x} cy={y} r={f.dia / 2} fill={tc} fillOpacity={0.12} stroke={tc} strokeWidth={px(1)} />
        ) : null}
        <circle cx={x} cy={y} r={px(f.large ? 5 : 3.8)} fill={tc} stroke={isSel ? "#fff" : "#000"} strokeWidth={px(isSel ? 2 : 1.2)} />
      </g>
    );
  };

  const renderBuffers = () =>
    mode !== "current" && poleBarn ? (
      <>
        {layerOn(show, "buffer6", true) ? (
          <path
            data-buffer="6"
            d={rectD(POLE_SLAB.x0 - 6, POLE_SLAB.x1 + 6, POLE_SLAB.y0 - 6, POLE_SLAB.y1 + 6)}
            fill="none"
            stroke="#00f0ff"
            strokeWidth={px(1.6)}
            strokeDasharray={`${px(6)} ${px(4)}`}
            pointerEvents="none"
          />
        ) : null}
        {layerOn(show, "buffer20", false) ? (
          <path
            data-buffer="20"
            d={rectD(POLE_SLAB.x0 - 20, POLE_SLAB.x1 + 20, POLE_SLAB.y0 - 20, POLE_SLAB.y1 + 20)}
            fill="none"
            stroke="#00f0ff"
            strokeOpacity={0.7}
            strokeWidth={px(1.2)}
            strokeDasharray={`${px(2)} ${px(4)}`}
            pointerEvents="none"
          />
        ) : null}
      </>
    ) : null;

  const renderSolarFields = () => {
    if (!solarActive || !solar?.field?.cands) return null;
    const top = [...solar.field.cands].sort((a, b) => b.kwh - a.kwh).slice(0, 3);
    return top.map((cand) => (
      <rect
        key={cand.label}
        x={cand.x0}
        y={sy(cand.y1)}
        width={cand.x1 - cand.x0}
        height={cand.y1 - cand.y0}
        fill={SEMANTIC.solar}
        fillOpacity={0.28}
        stroke={SEMANTIC.solarDeep}
        strokeWidth={px(1.2)}
        pointerEvents="none"
      />
    ));
  };

  const renderAnnotations = () => {
    if (!layerOn(show, "annotations", true)) return null;
    const cmp = mode === "compare";
    return (
      <>
        {visibleShapes.map((s) => {
          const isSel = s.id === sel;
          const ghosted = shapeView(s) === "ghost";
          const removed = s.status === "remove";
          const added = s.status === "add";
          const dash = removed
            ? `${px(7)} ${px(5)}`
            : ghosted || (cmp && s.state === "current" && !added)
              ? `${px(4)} ${px(3)}`
              : undefined;
          const op = ghosted ? 0.45 : removed ? 0.75 : 1;
          if (s.pin) {
            const a = s.anchors[0];
            return (
              <g key={s.id} data-shape={s.id} opacity={op} pointerEvents="none">
                <path
                  d={`M${a.x} ${sy(a.y)} m${-px(7)} 0 a${px(7)} ${px(7)} 0 1 0 ${px(14)} 0 a${px(7)} ${px(7)} 0 1 0 ${-px(14)} 0`}
                  fill={s.color}
                  stroke={isSel ? "#fff" : "#000"}
                  strokeWidth={px(isSel ? 2.5 : 1.5)}
                  strokeDasharray={removed ? `${px(3)} ${px(2)}` : undefined}
                />
              </g>
            );
          }
          const strokeColor = added ? SEMANTIC.futureAdd : removed ? SEMANTIC.removal : s.color;
          return (
            <path
              key={s.id}
              data-shape={s.id}
              d={pathD(s, sy)}
              fill={s.closed ? s.color : "none"}
              fillOpacity={s.closed ? (ghosted ? 0.12 : removed ? 0.14 : isSel ? 0.42 : 0.3) : 0}
              stroke={strokeColor}
              strokeOpacity={op}
              strokeWidth={px(added ? (isSel ? 4 : 3.2) : isSel ? 3 : 2.2)}
              strokeDasharray={dash}
              strokeLinejoin="round"
              strokeLinecap="round"
              pointerEvents="none"
            />
          );
        })}
      </>
    );
  };

  const aerialOn = layerOn(show, "aerial", true);
  const aerialHref = AERIAL[aerialYear] ?? AERIAL["2024"];

  const draftPath = (() => {
    if (!draft.length) return "";
    let d = pathD({ anchors: draft, closed: false }, sy);
    if (cursor && !snapClose) {
      const a = draft[draft.length - 1];
      if (hasHandle(a.hout)) {
        const c1 = [a.x + a.hout![0], a.y + a.hout![1]];
        d += `C${r2(c1[0])} ${r2(sy(c1[1]))} ${r2(cursor[0])} ${r2(sy(cursor[1]))} ${r2(cursor[0])} ${r2(sy(cursor[1]))}`;
      } else {
        d += `L${r2(cursor[0])} ${r2(sy(cursor[1]))}`;
      }
    }
    return d;
  })();

  const measureDist =
    measurePts.length === 2 ? Math.hypot(measurePts[1][0] - measurePts[0][0], measurePts[1][1] - measurePts[0][1]) : null;

  const mapBody = (featureList: MapFeature[], tone: "normal" | "current" | "future") => (
    <>
      {renderContours(aerialOn)}
      {featureList.map((f) => renderFeature(f, tone))}
      {renderBuffers()}
      {tone !== "current" ? renderSolarFields() : null}
      {tone !== "current" ? renderAnnotations() : null}
    </>
  );

  const clipId = "oh-swipe-clip";
  const swipePct = Math.max(0.05, Math.min(0.95, swipePosition)) * 100;

  const onSwipeDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!swipeCompare || !onSwipePositionChange) return;
    swipeDrag.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onSwipeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!swipeDrag.current || !wrapRef.current || !onSwipePositionChange) return;
    const r = wrapRef.current.getBoundingClientRect();
    onSwipePositionChange(Math.max(0.05, Math.min(0.95, (e.clientX - r.left) / r.width)));
  };
  const onSwipeUp = () => {
    swipeDrag.current = false;
  };

  const cursorStyle = tool === "hand" || spaceDown ? "grab" : tool === "pen" || tool === "pin" || tool === "measure" ? "crosshair" : "default";

  return (
    <div ref={wrapRef} className={className} style={{ position: "relative", width: "100%", height: "100%", ...style }}>
      <svg
        ref={svgRef}
        data-map
        width="100%"
        height="100%"
        viewBox={[view.cx - size.w / 2 / k, view.cy - size.h / 2 / k, size.w / k, size.h / k].join(" ")}
        style={{
          display: "block",
          background: aerialOn ? "#222" : "#e9e6df",
          touchAction: "none",
          userSelect: "none",
          cursor: cursorStyle,
        }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onContextMenu={(e) => e.preventDefault()}
        onPointerLeave={() => setCursor(null)}
      >
        <g ref={worldGroupRef} data-world-group transform={worldTransform}>
          {aerialOn ? (
            <image href={aerialHref} x={0} y={0} width={W_FT} height={H_FT} preserveAspectRatio="none" />
          ) : null}

          {mode === "compare" && swipeCompare ? (
            <>
              <g opacity={0.92}>{mapBody(currentFeatures, "current")}</g>
              <defs>
                <clipPath id={clipId} clipPathUnits="userSpaceOnUse">
                  <rect x={0} y={0} width={(W_FT * swipePct) / 100} height={H_FT} />
                </clipPath>
              </defs>
              <g clipPath={`url(#${clipId})`}>{mapBody(futureFeatures, "future")}</g>
            </>
          ) : mode === "compare" ? (
            <>
              <g opacity={0.85}>{mapBody(currentFeatures, "current")}</g>
              <g>{mapBody(futureFeatures, "future")}</g>
            </>
          ) : (
            mapBody(baseFeatures, "normal")
          )}

          {tool === "pen" && draft.length ? (
            <path data-draft d={draftPath} fill="none" stroke={PALETTE[shapes.length % PALETTE.length]} strokeWidth={px(2.2)} pointerEvents="none" />
          ) : null}

          {tool === "measure" && measurePts.map((p, i) => (
            <circle key={i} cx={p[0]} cy={sy(p[1])} r={px(4)} fill="#1e90ff" stroke="#fff" strokeWidth={px(1.5)} pointerEvents="none" />
          ))}
          {measureDist != null && measurePts.length === 2 ? (
            <text
              x={(measurePts[0][0] + measurePts[1][0]) / 2}
              y={sy((measurePts[0][1] + measurePts[1][1]) / 2) - px(8)}
              fontSize={px(14)}
              fontWeight={700}
              fill="#fff"
              stroke="#000"
              strokeWidth={px(3)}
              paintOrder="stroke"
              pointerEvents="none"
            >
              {Math.round(measureDist)} ft
            </text>
          ) : null}

          {sel && selected && !selected.pin && tool === "select" ? (
            <path d={pathD(selected, sy)} fill="none" stroke="#fff" strokeOpacity={0.8} strokeWidth={px(1)} strokeDasharray={`${px(3)} ${px(3)}`} pointerEvents="none" />
          ) : null}

          {editVertices?.length ? (
            <g data-edit-shape>
              <polyline
                points={editVertices.map((p) => `${p[0]},${sy(p[1])}`).join(" ")}
                fill="none"
                stroke="#e8a54b"
                strokeWidth={px(3)}
                strokeLinejoin="round"
                pointerEvents="none"
              />
              {editVerticesClosed ? (
                <line
                  x1={editVertices[editVertices.length - 1][0]}
                  y1={sy(editVertices[editVertices.length - 1][1])}
                  x2={editVertices[0][0]}
                  y2={sy(editVertices[0][1])}
                  stroke="#e8a54b"
                  strokeWidth={px(3)}
                  pointerEvents="none"
                />
              ) : null}
              {editVertices.map((p, i) => (
                <circle
                  key={i}
                  cx={p[0]}
                  cy={sy(p[1])}
                  r={px(12)}
                  fill="#e8a54b"
                  fillOpacity={0.35}
                  stroke="#fff"
                  strokeWidth={px(2)}
                  pointerEvents="none"
                />
              ))}
            </g>
          ) : null}

          {draft.length >= 2 ? (
            <text x={8} y={16} fontSize={12} fill="#ccc" pointerEvents="none">
              {draft.length > 2 && draft[draft.length - 1]
                ? `${Math.round(measureShape({ anchors: draft, closed: draft.length > 2 }).perim)} ft`
                : ""}
            </text>
          ) : null}
        </g>
      </svg>

      {mode === "compare" && swipeCompare ? (
        <div
          role="separator"
          aria-orientation="vertical"
          onPointerDown={onSwipeDown}
          onPointerMove={onSwipeMove}
          onPointerUp={onSwipeUp}
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${swipePct}%`,
            width: 4,
            marginLeft: -2,
            cursor: "col-resize",
            background: "linear-gradient(90deg, transparent, #fff, transparent)",
            boxShadow: "0 0 8px rgba(0,0,0,0.45)",
            zIndex: 2,
          }}
        />
      ) : null}
    </div>
  );
}