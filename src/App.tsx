import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapView2D, type AnnotationShape, type LayerVisibility, type MapTool } from "./components/map/MapView2D";
import { CompassRose } from "./components/hud/CompassRose";
import { FeatureRedlineSheet, type SheetSnap } from "./components/hud/FeatureRedlineSheet";
import { LayerTree } from "./components/hud/LayerTree";
import {
  TerrainView3D,
  type CameraPresetId,
  type TerrainView3DHandle,
} from "./components/terrain/TerrainView3D";
import { BASE_FEATURES, type PropertyStateMode, type ViewLayout, isTreeFeature } from "./data/propertyState";
import { loadSolarData, type SolarBundle } from "./data/solarData";
import { useMediaQuery } from "./hooks/useMediaQuery";
import { stateToContext, summarizeBatch, useRedlineBatch } from "./hooks/useRedlineBatch";
import { sheetSnapClass, useSheetGesture } from "./hooks/useSheetGesture";
import { MAP_ARRIVAL_FLIP } from "./lib/coordFrame";
import { buildRedlineExport, shareRedlineExport } from "./lib/redlineExport";
import type { XY } from "./lib/bezier";
import "./App.css";

const DEFAULT_LAYERS: LayerVisibility = {
  aerial: true,
  contours: true,
  parcels: true,
  driveway: true,
  buildings: true,
  trees: true,
  neighbor_trees: false,
  polebarn: true,
  pumphouse: true,
  pole: true,
  buffer6: true,
  buffer20: false,
  labels: true,
  annotations: true,
};

const TOOL_HINTS: Record<MapTool, string> = {
  select: "Drag to pan · clean tap to select.",
  pen: "Click to place anchors · double-click to close.",
  pin: "Click to drop a pin / note.",
  hand: "Drag to pan · scroll or pinch to zoom.",
  measure: "Click two points for distance (ft).",
  "edit-shape": "Drag handles to reshape · drag map to pan.",
};

type UiMode = "browse" | "draw" | "edit-shape";
type ActiveSheet = null | "layers" | "solar" | "inspect" | "cameras" | "share";
type RightDrawer = null | "solar" | "inspect";

const CAMERA_PRESETS: [CameraPresetId, string][] = [
  ["overview", "Overview"],
  ["proposed-porch", "Proposed Porch"],
  ["barn-pad", "Barn Pad"],
  ["driveway", "Driveway"],
  ["south-sun", "South Sun"],
  ["eye-level", "5.5 ft Eye"],
];

export default function App() {
  const isMobile = useMediaQuery("(max-width: 768px)");
  const isWideDesktop = useMediaQuery("(min-width: 1280px)");

  const [layout, setLayout] = useState<ViewLayout>("2d");
  const [propertyStateMode, setPropertyStateMode] = useState<PropertyStateMode>("future");
  const [swipeCompare, setSwipeCompare] = useState(false);
  const [swipePosition, setSwipePosition] = useState(0.5);
  const [layersOpen, setLayersOpen] = useState(false);
  const [layerVisibility, setLayerVisibility] = useState<LayerVisibility>(DEFAULT_LAYERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<MapTool>("select");
  const [solarActive, setSolarActive] = useState(false);
  const [solar, setSolar] = useState<SolarBundle | null>(null);
  const [shareMsg, setShareMsg] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [treeFilter, setTreeFilter] = useState<"all" | "kept" | "removed">("all");
  const [treeSearch, setTreeSearch] = useState("");
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>("overview");
  const [proposedHouse, setProposedHouse] = useState(true);
  const [history, setHistory] = useState<AnnotationShape[][]>([]);
  const [future, setFuture] = useState<AnnotationShape[][]>([]);

  const [uiMode, setUiMode] = useState<UiMode>("browse");
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [rightDrawer, setRightDrawer] = useState<RightDrawer>(null);
  const [desktopShareOpen, setDesktopShareOpen] = useState(false);
  const [inspectSnap, setInspectSnap] = useState<SheetSnap>("peek");
  const [layersSnap, setLayersSnap] = useState<SheetSnap>("half");
  const [solarSnap, setSolarSnap] = useState<SheetSnap>("half");
  const [shareSnap, setShareSnap] = useState<SheetSnap>("half");
  const [compassAz, setCompassAz] = useState(0);

  const terrainRef = useRef<TerrainView3DHandle>(null);
  const {
    batch,
    batchCount,
    showResume,
    continuePrevious,
    clearAll,
    setTreeDisposition,
    upsertFeatureEdit,
    removeFeatureEdit,
    setAnnotations,
  } = useRedlineBatch();
  const annotations = batch.annotations;

  const treeIds = useMemo(
    () => BASE_FEATURES.filter((f) => isTreeFeature(f) && f.layer === "trees").map((f) => f.id),
    [],
  );

  useEffect(() => {
    loadSolarData().then(setSolar);
  }, []);

  useEffect(() => {
    if (!isMobile && isWideDesktop) setLayersOpen(true);
    if (isMobile) setLayersOpen(false);
  }, [isWideDesktop, isMobile]);

  useEffect(() => {
    if (!isMobile && window.innerWidth >= 1200) setLayout("split");
  }, [isMobile]);

  const openSheet = useCallback((sheet: Exclude<ActiveSheet, null>) => {
    setActiveSheet(sheet);
  }, []);

  const closeSheet = useCallback(() => setActiveSheet(null), []);

  const onLayersSnap = useCallback(
    (s: SheetSnap) => {
      setLayersSnap(s);
      if (s === "closed") closeSheet();
    },
    [closeSheet],
  );

  const onSolarSnap = useCallback(
    (s: SheetSnap) => {
      setSolarSnap(s);
      if (s === "closed") closeSheet();
    },
    [closeSheet],
  );

  const onShareSnap = useCallback(
    (s: SheetSnap) => {
      setShareSnap(s);
      if (s === "closed") closeSheet();
    },
    [closeSheet],
  );

  const shareGesture = useSheetGesture(shareSnap, onShareSnap, { allowFull: true, onClose: closeSheet });

  const enterDrawMode = useCallback(() => {
    setUiMode("draw");
    setActiveSheet(null);
    setTool("pen");
  }, []);

  const exitDrawMode = useCallback(() => {
    setUiMode("browse");
    setTool("select");
  }, []);

  useEffect(() => {
    if (uiMode === "draw") setActiveSheet(null);
  }, [uiMode]);

  const onSelectId = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      if (uiMode !== "browse") return;
      if (!id) {
        setActiveSheet(null);
        setRightDrawer(null);
        return;
      }
      setInspectSnap("peek");
      if (isMobile) openSheet("inspect");
      else setRightDrawer("inspect");
    },
    [isMobile, openSheet, uiMode],
  );

  const pushHistory = useCallback(
    (next: AnnotationShape[]) => {
      setHistory((h) => [...h.slice(-49), annotations]);
      setFuture([]);
      setAnnotations(next);
    },
    [annotations, setAnnotations],
  );

  const undo = useCallback(() => {
    setHistory((h) => {
      if (!h.length) return h;
      const prev = h[h.length - 1];
      setFuture((f) => [annotations, ...f]);
      setAnnotations(prev);
      return h.slice(0, -1);
    });
  }, [annotations, setAnnotations]);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length) return f;
      const [next, ...rest] = f;
      setHistory((h) => [...h, annotations]);
      setAnnotations(next);
      return rest;
    });
  }, [annotations, setAnnotations]);

  const focusTree = useCallback(
    (id: string) => {
      setSelectedId(id);
      terrainRef.current?.focusOnTree(id);
      if (uiMode === "browse") {
        if (isMobile) openSheet("inspect");
        else setRightDrawer("inspect");
      }
    },
    [isMobile, openSheet, uiMode],
  );

  const redlineDoc = useMemo(() => buildRedlineExport(batch), [batch]);

  const onSharePrimary = async () => {
    const result = await shareRedlineExport(redlineDoc);
    if (result === "shared") setShareMsg("Shared feedback batch.");
    else if (result === "clipboard") setShareMsg("Copied redlines to clipboard.");
    else setShareMsg("Downloaded redlines .json.");
  };

  const activeFeatureEdit = selectedId ? batch.featureEdits[selectedId] : null;
  const editVertices = useMemo(() => {
    if (uiMode !== "edit-shape" || !selectedId) return null;
    const edit = batch.featureEdits[selectedId];
    if (edit?.geometry?.length) return edit.geometry;
    const feat = BASE_FEATURES.find((f) => f.id === selectedId);
    if (feat?.geom === "poly") return feat.pts.map((p) => [p[0], p[1]] as XY);
    return null;
  }, [batch.featureEdits, selectedId, uiMode]);

  const startEditShape = useCallback(() => {
    if (!selectedId) return;
    const feat = BASE_FEATURES.find((f) => f.id === selectedId);
    if (!feat || feat.geom !== "poly") return;
    const geometry = feat.pts.map((p) => [p[0], p[1]] as XY);
    upsertFeatureEdit(selectedId, {
      sourceFeatureId: selectedId,
      stateContext: stateToContext(propertyStateMode),
      layer: feat.layer,
      geometry,
      closed: true,
    });
    setUiMode("edit-shape");
    setTool("edit-shape");
    setActiveSheet(null);
  }, [propertyStateMode, selectedId, upsertFeatureEdit]);

  const commitEditVertices = useCallback(
    (pts: XY[]) => {
      if (!selectedId) return;
      upsertFeatureEdit(selectedId, {
        sourceFeatureId: selectedId,
        stateContext: stateToContext(propertyStateMode),
        geometry: pts,
      });
    },
    [propertyStateMode, selectedId, upsertFeatureEdit],
  );

  const selectedAnnotation = annotations.find((a) => a.id === selectedId) ?? null;
  const hasInspectContent = Boolean(selectedId && (selectedAnnotation || BASE_FEATURES.find((f) => f.id === selectedId)));

  const toggleSolarDesktop = () => {
    setSolarActive((on) => {
      const next = !on;
      if (next) setRightDrawer("solar");
      else setRightDrawer((d) => (d === "solar" ? null : d));
      return next;
    });
  };

  const setLayoutSafe = (v: ViewLayout) => {
    if (isMobile) {
      if (v === "3d" || v === "2d") setLayout(v);
      return;
    }
    if (v === "split" && window.innerWidth < 1200) return;
    setLayout(v);
  };

  const showSplit = !isMobile && layout === "split" && window.innerWidth >= 1200;
  const mobileView: "2d" | "3d" = layout === "3d" ? "3d" : "2d";
  const show3dPane = (!isMobile && (layout === "3d" || showSplit)) || (isMobile && mobileView === "3d");
  const show2dPane = layout === "2d" || showSplit || (isMobile && mobileView === "2d");

  const applyCamera = (id: CameraPresetId) => {
    setCameraPreset(id);
    terrainRef.current?.setCameraPreset(id);
  };

  const resetView = () => {
    setSelectedId(null);
    if (show3dPane) terrainRef.current?.resetArrivalCamera();
    else applyCamera("overview");
    if (isMobile) closeSheet();
    else setRightDrawer(null);
  };

  const compassBearing = show3dPane ? compassAz : MAP_ARRIVAL_FLIP ? Math.PI : 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      if (!isMobile && k === "l") setLayersOpen((v) => !v);
      if (uiMode === "draw") {
        if (k === "v") setTool("select");
        if (k === "p") setTool("pen");
        if (k === "m") setTool("measure");
        if (k === "n") setTool("pin");
        if (k === "h") setTool("hand");
        if ((e.metaKey || e.ctrlKey) && k === "z") {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        }
      }
      if (!isMobile && k === "?") setHelpOpen((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isMobile, redo, uiMode, undo]);

  const sharePanel = (
    <div className="share-panel">
      <p className="hint">Redlines across Current and Future ({batchCount} items)</p>
      <ul className="redline-list">
        {Object.values(batch.featureEdits).map((e) => (
          <li key={e.sourceFeatureId}>
            <button type="button" className="linkish" onClick={() => onSelectId(e.sourceFeatureId)}>
              {e.sourceFeatureId}
            </button>
            <span className="mono subtle"> · {e.stateContext}</span>
          </li>
        ))}
        {batch.annotations.map((a) => (
          <li key={a.id}>
            {a.label || a.id}
            <span className="mono subtle"> · {a.state}</span>
          </li>
        ))}
      </ul>
      <div className="btn-row">
        <button type="button" className="primary" onClick={onSharePrimary}>
          Share / Copy Feedback
        </button>
        <button type="button" className="ghost danger" onClick={clearAll}>
          Clear All
        </button>
      </div>
      {shareMsg ? <p className="toast">{shareMsg}</p> : null}
    </div>
  );

  return (
    <div className="app-root" data-ui-mode={uiMode} data-active-sheet={activeSheet ?? "none"}>
      <div className={`viewport ${showSplit ? "split" : ""}`}>
        {show2dPane ? (
          <MapView2D
            className="pane"
            propertyStateMode={propertyStateMode}
            swipeCompare={propertyStateMode === "compare" && swipeCompare}
            swipePosition={swipePosition}
            onSwipePositionChange={setSwipePosition}
            layerVisibility={layerVisibility}
            selectedId={selectedId}
            onSelectId={onSelectId}
            solarActive={solarActive}
            annotations={annotations}
            onAnnotationsChange={pushHistory}
            tool={uiMode === "edit-shape" ? "edit-shape" : uiMode === "draw" ? tool : "select"}
            proposedHouse={proposedHouse}
            poleBarn={layerVisibility.polebarn !== false}
            browseMode={uiMode === "browse"}
            editVertices={editVertices}
            editVerticesClosed
            onEditVerticesChange={commitEditVertices}
            onDeselect={() => {
              setSelectedId(null);
              closeSheet();
            }}
          />
        ) : null}
        {show3dPane ? (
          <TerrainView3D
            ref={terrainRef}
            className="pane"
            propertyStateMode={propertyStateMode}
            selectedId={selectedId}
            cameraPreset={cameraPreset}
            solarActive={solarActive}
            proposedHouse={proposedHouse}
            layerVisibility={layerVisibility}
            onSelectId={onSelectId}
            onCompassBearing={setCompassAz}
          />
        ) : null}
      </div>

      {isMobile ? (
        <>
          <header className="top-bar glass" data-hud="top-bar">
            <div className="seg flex-1 state-seg" role="tablist">
              {(
                [
                  ["current", "Current"],
                  ["future", "Future"],
                  ["compare", "Compare"],
                ] as const
              ).map(([m, label]) => (
                <button key={m} type="button" className={propertyStateMode === m ? "active" : ""} onClick={() => setPropertyStateMode(m)}>
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="view-2d3d-pill"
              aria-label={mobileView === "2d" ? "Switch to 3D" : "Switch to 2D"}
              onClick={() => setLayoutSafe(mobileView === "2d" ? "3d" : "2d")}
            >
              <span className={mobileView === "2d" ? "active" : ""}>2D</span>
              <span className={mobileView === "3d" ? "active" : ""}>3D</span>
            </button>
          </header>

          <div className="right-controls" data-hud="right-controls">
            <button type="button" className="circle-btn" aria-label="Reset view" onClick={resetView}>
              ⊕
            </button>
            {mobileView === "3d" ? (
              <button
                type="button"
                className={`circle-btn ${activeSheet === "cameras" ? "active" : ""}`}
                aria-label="3D cameras"
                onClick={() => setActiveSheet((s) => (s === "cameras" ? null : "cameras"))}
              >
                📷
              </button>
            ) : null}
          </div>

          {activeSheet === "cameras" && mobileView === "3d" ? (
            <div className="camera-strip glass" data-hud="cameras">
              {CAMERA_PRESETS.map(([id, label]) => (
                <button key={id} type="button" className={cameraPreset === id ? "active" : ""} onClick={() => applyCamera(id)}>
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          {activeSheet === "layers" ? (
            <LayerTree
              variant="mobile-sheet"
              visibility={layerVisibility}
              onVisibility={(p) => setLayerVisibility((v) => ({ ...v, ...p }))}
              propertyStateMode={propertyStateMode}
              treeFilter={treeFilter}
              onTreeFilter={setTreeFilter}
              treeSearch={treeSearch}
              onTreeSearch={setTreeSearch}
              treeIds={treeIds}
              onFocusTree={focusTree}
              annotationCount={annotations.length}
              proposedHouse={proposedHouse}
              onProposedHouse={setProposedHouse}
              hasUnsavedAnnotations={batchCount > 0}
              onClose={closeSheet}
              snap={layersSnap}
              onSnap={onLayersSnap}
            />
          ) : null}

          {activeSheet === "solar" && solarActive ? (
            <FeatureRedlineSheet
              variant="mobile-sheet"
              selectedId={null}
              selectedAnnotation={null}
              featureEdit={null}
              editShapeActive={false}
              onStartEditShape={() => {}}
              onStartMoveRotate={() => {}}
              onNoteChange={() => {}}
              onResetFeature={() => {}}
              onClose={closeSheet}
              snap={solarSnap}
              onSnap={onSolarSnap}
              solarActive
              solar={solar}
            />
          ) : null}

          {activeSheet === "inspect" && hasInspectContent ? (
            <FeatureRedlineSheet
              variant="mobile-sheet"
              selectedId={selectedId}
              selectedAnnotation={selectedAnnotation}
              featureEdit={activeFeatureEdit}
              editShapeActive={uiMode === "edit-shape"}
              treeOverride={selectedId ? batch.treeChanges[selectedId] : undefined}
              onTreeDisposition={(d) => selectedId && setTreeDisposition(selectedId, d)}
              onStartEditShape={startEditShape}
              onStartMoveRotate={() => {}}
              onNoteChange={(note) =>
                selectedId &&
                upsertFeatureEdit(selectedId, {
                  sourceFeatureId: selectedId,
                  stateContext: stateToContext(propertyStateMode),
                  note,
                })
              }
              onResetFeature={() => selectedId && removeFeatureEdit(selectedId)}
              onFocusTree={focusTree}
              onClose={() => {
                closeSheet();
                setSelectedId(null);
              }}
              snap={inspectSnap}
              onSnap={setInspectSnap}
              solarActive={false}
              solar={solar}
            />
          ) : null}

          {activeSheet === "share" ? (
            <aside
              ref={shareGesture.sheetRef}
              style={shareGesture.sheetStyle}
              className={`glass mobile-sheet panel-share ${shareGesture.isDragging ? "sheet-dragging" : sheetSnapClass(shareSnap)}`}
              data-hud="share"
            >
              <header className="sheet-header" {...shareGesture.headerProps}>
                <div className="grabber" aria-hidden />
                <div className="sheet-header-row">
                  <h2>Share{batchCount ? ` (${batchCount})` : ""}</h2>
                  <button type="button" className="icon-btn close-btn" onClick={closeSheet} aria-label="Close">
                    ×
                  </button>
                </div>
              </header>
              <div className="sheet-body">{sharePanel}</div>
            </aside>
          ) : null}

          <nav
            className={`bottom-bar glass${uiMode === "draw" ? " draw-mode" : ""}`}
            data-hud="bottom-dock"
            aria-label="Main navigation"
          >
            {uiMode === "browse" ? (
              <>
                <button
                  type="button"
                  className={activeSheet === "layers" ? "active" : ""}
                  onClick={() => {
                    if (activeSheet === "layers") closeSheet();
                    else {
                      setLayersSnap("half");
                      openSheet("layers");
                    }
                  }}
                >
                  Layers
                </button>
                <button
                  type="button"
                  className={solarActive ? "active solar-tab" : ""}
                  onClick={() => {
                    if (!solarActive) {
                      setSolarActive(true);
                      openSheet("solar");
                    } else {
                      openSheet("solar");
                    }
                  }}
                >
                  Solar{solarActive ? <span className="tab-dot" aria-hidden /> : null}
                </button>
                <button type="button" onClick={enterDrawMode}>
                  Draw
                </button>
                <button
                  type="button"
                  className="share-tab"
                  onClick={() => {
                    if (activeSheet === "share") closeSheet();
                    else {
                      setShareSnap("half");
                      openSheet("share");
                    }
                  }}
                >
                  Share{batchCount ? ` (${batchCount})` : ""}
                </button>
              </>
            ) : uiMode === "edit-shape" ? (
              <>
                <button type="button" onClick={undo} disabled={!history.length}>
                  Undo
                </button>
                <button
                  type="button"
                  className="done-btn"
                  onClick={() => {
                    setUiMode("browse");
                    setTool("select");
                  }}
                >
                  Done
                </button>
              </>
            ) : (
              <>
                <button type="button" className={tool === "pen" ? "active" : ""} onClick={() => setTool("pen")}>
                  Pen
                </button>
                <button type="button" className={tool === "measure" ? "active" : ""} onClick={() => setTool("measure")}>
                  Measure
                </button>
                <button type="button" className={tool === "pin" ? "active" : ""} onClick={() => setTool("pin")}>
                  Pin
                </button>
                <button type="button" onClick={undo} disabled={!history.length}>
                  Undo
                </button>
                <button type="button" className="done-btn" onClick={exitDrawMode}>
                  Done
                </button>
              </>
            )}
          </nav>
          {uiMode === "draw" ? <p className="tool-hint glass">{TOOL_HINTS[tool]}</p> : null}
        </>
      ) : (
        <>
          <header className="desktop-header">
            <div className="header-pill glass">
              <div className="title-row">
                <h1>Orchard Heights</h1>
                {batchCount > 0 ? <span className="dot" title="Redlines saved" /> : null}
              </div>
              <button type="button" className="ghost" onClick={() => setLayersOpen((v) => !v)}>
                Layers (L)
              </button>
            </div>
            <div className="header-pill glass header-center" data-hud="top-bar">
              <div className="seg">
                {(["2d", "3d", "split"] as ViewLayout[]).map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={layout === v ? "active" : ""}
                    onClick={() => setLayoutSafe(v)}
                    disabled={v === "split" && window.innerWidth < 1200}
                  >
                    {v === "2d" ? "2D Plan" : v === "3d" ? "3D Terrain" : "Split"}
                  </button>
                ))}
              </div>
              <div className="seg">
                {(
                  [
                    ["current", "Current"],
                    ["future", "Future"],
                    ["compare", "Compare"],
                  ] as const
                ).map(([m, label]) => (
                  <button key={m} type="button" className={propertyStateMode === m ? "active" : ""} onClick={() => setPropertyStateMode(m)}>
                    {label}
                  </button>
                ))}
              </div>
              {propertyStateMode === "compare" ? (
                <button type="button" className={`pill ${swipeCompare ? "active" : ""}`} onClick={() => setSwipeCompare((v) => !v)}>
                  2D Swipe
                </button>
              ) : null}
              <button type="button" className={`pill solar ${solarActive ? "active" : ""}`} onClick={toggleSolarDesktop}>
                ☀ Solar
              </button>
            </div>
            <div className="header-pill glass header-right">
              <div className="share-wrap">
                <button type="button" className="primary compact-share" onClick={() => setDesktopShareOpen((v) => !v)}>
                  Share
                </button>
                {desktopShareOpen ? <div className="popover glass share-popover">{sharePanel}</div> : null}
              </div>
              <button type="button" className="icon-btn" title="Reset view" onClick={resetView}>
                ⟲
              </button>
              <button type="button" className="icon-btn" title="Shortcuts" onClick={() => setHelpOpen((v) => !v)}>
                ?
              </button>
            </div>
          </header>

          {layersOpen ? (
            <LayerTree
              variant="desktop-drawer"
              visibility={layerVisibility}
              onVisibility={(p) => setLayerVisibility((v) => ({ ...v, ...p }))}
              propertyStateMode={propertyStateMode}
              treeFilter={treeFilter}
              onTreeFilter={setTreeFilter}
              treeSearch={treeSearch}
              onTreeSearch={setTreeSearch}
              treeIds={treeIds}
              onFocusTree={focusTree}
              annotationCount={annotations.length}
              proposedHouse={proposedHouse}
              onProposedHouse={setProposedHouse}
            />
          ) : null}

          {rightDrawer === "solar" && solarActive ? (
            <FeatureRedlineSheet
              variant="desktop-drawer"
              selectedId={null}
              selectedAnnotation={null}
              featureEdit={null}
              editShapeActive={false}
              onStartEditShape={() => {}}
              onStartMoveRotate={() => {}}
              onNoteChange={() => {}}
              onResetFeature={() => {}}
              onClose={() => setRightDrawer(null)}
              snap="half"
              onSnap={() => {}}
              solarActive
              solar={solar}
            />
          ) : null}

          {rightDrawer === "inspect" && hasInspectContent ? (
            <FeatureRedlineSheet
              variant="desktop-drawer"
              selectedId={selectedId}
              selectedAnnotation={selectedAnnotation}
              featureEdit={activeFeatureEdit}
              editShapeActive={uiMode === "edit-shape"}
              treeOverride={selectedId ? batch.treeChanges[selectedId] : undefined}
              onTreeDisposition={(d) => selectedId && setTreeDisposition(selectedId, d)}
              onStartEditShape={startEditShape}
              onStartMoveRotate={() => {}}
              onNoteChange={(note) =>
                selectedId &&
                upsertFeatureEdit(selectedId, {
                  sourceFeatureId: selectedId,
                  stateContext: stateToContext(propertyStateMode),
                  note,
                })
              }
              onResetFeature={() => selectedId && removeFeatureEdit(selectedId)}
              onFocusTree={focusTree}
              onClose={() => {
                setRightDrawer(null);
                setSelectedId(null);
              }}
              snap={inspectSnap}
              onSnap={setInspectSnap}
              solarActive={false}
              solar={solar}
            />
          ) : null}

          {show3dPane ? (
            <div className={`camera-strip desktop-cameras glass ${layersOpen ? "layers-open" : ""}`} data-hud="cameras">
              {CAMERA_PRESETS.map(([id, label]) => (
                <button key={id} type="button" className={cameraPreset === id ? "active" : ""} onClick={() => applyCamera(id)}>
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          <div className="dock-wrap" data-hud="bottom-dock">
            <p className="whisper">{TOOL_HINTS[tool]}</p>
            <nav className="hud dock glass" aria-label="Tools">
              {(
                [
                  ["select", "V"],
                  ["pen", "P"],
                  ["measure", "M"],
                  ["pin", "N"],
                  ["hand", "H"],
                ] as const
              ).map(([t, key]) => (
                <button key={t} type="button" className={tool === t ? "active" : ""} onClick={() => setTool(t)}>
                  <span>{key}</span>
                  <small>{t}</small>
                </button>
              ))}
              <button type="button" onClick={undo} disabled={!history.length}>
                Undo
              </button>
              <button type="button" onClick={redo} disabled={!future.length}>
                Redo
              </button>
            </nav>
          </div>
        </>
      )}

      <CompassRose
        bearingRad={compassBearing}
        onReset={resetView}
        variant={isMobile ? "mobile" : "desktop"}
        hidden={Boolean(isMobile && activeSheet && activeSheet !== "cameras")}
      />

      {showResume ? (
        <dialog open className="modal glass resume-modal">
          <h2>Continue previous annotations?</h2>
          <p className="hint">{batchCount} saved edits ({summarizeBatch(batch)})</p>
          <div className="btn-row">
            <button type="button" className="primary" onClick={continuePrevious}>
              Continue
            </button>
            <button type="button" className="ghost" onClick={clearAll}>
              Start over
            </button>
          </div>
        </dialog>
      ) : null}

      {helpOpen ? (
        <dialog open className="modal glass">
          <h2>Shortcuts</h2>
          <ul className="mono">
            <li>L — toggle layers</li>
            <li>V / P / M / N / H — tools</li>
            <li>⌘/Ctrl+Z — undo · ⇧⌘Z redo</li>
          </ul>
          <button type="button" onClick={() => setHelpOpen(false)}>
            Close
          </button>
        </dialog>
      ) : null}
    </div>
  );
}