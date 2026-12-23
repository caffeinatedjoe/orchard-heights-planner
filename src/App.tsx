import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapView2D, type AnnotationShape, type LayerVisibility, type MapTool } from "./components/map/MapView2D";
import { ContextInspector } from "./components/hud/ContextInspector";
import { LayerTree } from "./components/hud/LayerTree";
import {
  TerrainView3D,
  type CameraPresetId,
  type TerrainView3DHandle,
} from "./components/terrain/TerrainView3D";
import { BASE_FEATURES, type PropertyStateMode, type ViewLayout, isTreeFeature } from "./data/propertyState";
import { loadSolarData, type SolarBundle } from "./data/solarData";
import { useAnnotations } from "./hooks/useAnnotations";
import {
  annotationExportJson,
  buildAnnotationExport,
  copyAnnotationExport,
  downloadAnnotationExport,
  shareAnnotationExport,
} from "./lib/exportAnnotations";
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
  select: "Click to select trees, structures, or sketches.",
  pen: "Click to place anchors · Shift locks 45°/90° · Alt disables snap · double-click anchor toggles corner/curve.",
  pin: "Click to drop a pin / note for assistant feedback.",
  hand: "Drag to pan · scroll or pinch to zoom.",
  measure: "Click two points for distance (ft) and grade %.",
};

export default function App() {
  const [layout, setLayout] = useState<ViewLayout>(() =>
    typeof window !== "undefined" && window.innerWidth >= 1200 ? "split" : "2d",
  );
  const [propertyStateMode, setPropertyStateMode] = useState<PropertyStateMode>("future");
  const [swipeCompare, setSwipeCompare] = useState(false);
  const [swipePosition, setSwipePosition] = useState(0.5);
  const [layersOpen, setLayersOpen] = useState(true);
  const [layerVisibility, setLayerVisibility] = useState<LayerVisibility>(DEFAULT_LAYERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<MapTool>("select");
  const [solarActive, setSolarActive] = useState(false);
  const [solar, setSolar] = useState<SolarBundle | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [feedbackNote, setFeedbackNote] = useState("");
  const [shareMsg, setShareMsg] = useState("");
  const [treeFilter, setTreeFilter] = useState<"all" | "kept" | "removed">("all");
  const [treeSearch, setTreeSearch] = useState("");
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>("overview");
  const [proposedHouse, setProposedHouse] = useState(true);
  const [history, setHistory] = useState<AnnotationShape[][]>([]);
  const [future, setFuture] = useState<AnnotationShape[][]>([]);

  const terrainRef = useRef<TerrainView3DHandle>(null);
  const { annotations, setAnnotations, hasUnsavedAnnotations, clearAnnotations, importAnnotationsJson } = useAnnotations();

  const treeIds = useMemo(
    () => BASE_FEATURES.filter((f) => isTreeFeature(f) && f.layer === "trees").map((f) => f.id),
    [],
  );

  useEffect(() => {
    loadSolarData().then(setSolar);
  }, []);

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

  const focusTree = useCallback((id: string) => {
    setSelectedId(id);
    terrainRef.current?.focusOnTree(id);
  }, []);

  const exportTarget: "current" | "future" =
    propertyStateMode === "current" ? "current" : "future";

  const exportDoc = useMemo(
    () => buildAnnotationExport(annotations, exportTarget, feedbackNote),
    [annotations, exportTarget, feedbackNote],
  );

  const onSharePrimary = async () => {
    const result = await shareAnnotationExport(exportDoc);
    if (result === "shared") setShareMsg("Shared via system sheet.");
    else if (result === "clipboard") setShareMsg("Copied JSON to clipboard.");
    else setShareMsg("Downloaded .json file.");
  };

  const selectedAnnotation = annotations.find((a) => a.id === selectedId) ?? null;
  const inspectorOpen = solarActive || selectedId !== null || selectedAnnotation !== null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      if (k === "l") setLayersOpen((v) => !v);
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
      if (k === "?") setHelpOpen((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [redo, undo]);

  const showSplit = layout === "split" && typeof window !== "undefined" && window.innerWidth >= 1200;

  return (
    <div className="app-root">
      <div className={`viewport ${showSplit ? "split" : ""}`}>
        {(layout === "2d" || showSplit) && (
          <MapView2D
            className="pane"
            propertyStateMode={propertyStateMode}
            swipeCompare={propertyStateMode === "compare" && swipeCompare}
            swipePosition={swipePosition}
            onSwipePositionChange={setSwipePosition}
            layerVisibility={layerVisibility}
            selectedId={selectedId}
            onSelectId={setSelectedId}
            solarActive={solarActive}
            annotations={annotations}
            onAnnotationsChange={pushHistory}
            tool={tool}
            proposedHouse={proposedHouse}
            poleBarn={layerVisibility.polebarn !== false}
          />
        )}
        {(layout === "3d" || showSplit) && (
          <TerrainView3D
            ref={terrainRef}
            className="pane"
            propertyStateMode={propertyStateMode}
            selectedId={selectedId}
            cameraPreset={cameraPreset}
            solarActive={solarActive}
            proposedHouse={proposedHouse}
            exaggeration={1}
          />
        )}
      </div>

      <header className="hud hud-tl glass">
        <div className="title-row">
          <h1>Orchard Heights</h1>
          {hasUnsavedAnnotations ? <span className="dot" title="Annotations in local storage" /> : null}
        </div>
        <button type="button" className="ghost" onClick={() => setLayersOpen((v) => !v)}>
          Layers (L)
        </button>
      </header>

      <div className="hud hud-tc glass">
        <div className="seg">
          {(["2d", "3d", "split"] as ViewLayout[]).map((v) => (
            <button
              key={v}
              type="button"
              className={layout === v ? "active" : ""}
              onClick={() => setLayout(v)}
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
            2D Swipe Curtain
          </button>
        ) : null}
        <button
          type="button"
          className={`pill solar ${solarActive ? "active" : ""}`}
          onClick={() => setSolarActive((v) => !v)}
        >
          ☀ Solar
        </button>
        <label className="tiny inline">
          <input type="checkbox" checked={proposedHouse} onChange={(e) => setProposedHouse(e.target.checked)} />
          Proposed house (3D)
        </label>
      </div>

      <div className="hud hud-tr glass">
        <div className="share-wrap">
          <button type="button" className="primary" onClick={() => setShareOpen((v) => !v)}>
            Share Annotations
          </button>
          {shareOpen ? (
            <div className="popover glass">
              <p className="hint">Feedback for assistant · target: <span className="mono">{exportTarget}</span></p>
              <textarea
                rows={2}
                placeholder="Overall note (e.g. I moved dirt here—update current state)"
                value={feedbackNote}
                onChange={(e) => setFeedbackNote(e.target.value)}
              />
              <div className="btn-row">
                <button type="button" onClick={onSharePrimary}>
                  {typeof navigator.share === "function" ? "Share…" : "Copy JSON"}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await copyAnnotationExport(exportDoc);
                    setShareMsg("Copied.");
                  }}
                >
                  Copy JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadAnnotationExport(exportDoc);
                    setShareMsg("Downloaded.");
                  }}
                >
                  Download .json
                </button>
              </div>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  const t = prompt("Paste annotation JSON");
                  if (t) {
                    try {
                      importAnnotationsJson(t);
                      setShareMsg("Imported.");
                    } catch (e) {
                      setShareMsg(String(e));
                    }
                  }
                }}
              >
                Import JSON
              </button>
              <button type="button" className="ghost danger" onClick={clearAnnotations}>
                Clear all
              </button>
              {shareMsg ? <p className="toast">{shareMsg}</p> : null}
              <details>
                <summary className="mono">Preview</summary>
                <pre className="mono tiny">{annotationExportJson(exportDoc)}</pre>
              </details>
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            setSelectedId(null);
            setCameraPreset("overview");
            terrainRef.current?.setCameraPreset("overview");
          }}
        >
          Reset View
        </button>
        <button type="button" className="ghost" onClick={() => setHelpOpen((v) => !v)}>
          Shortcuts (?)
        </button>
      </div>

      {layout !== "2d" ? (
        <div className="hud hud-bl glass presets">
          {(
            [
              ["overview", "Overview"],
              ["proposed-porch", "Proposed Porch"],
              ["barn-pad", "Barn Pad"],
              ["driveway", "Driveway"],
              ["south-sun", "South Sun"],
              ["eye-level", "5.5 ft Eye"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={cameraPreset === id ? "active" : ""}
              onClick={() => {
                setCameraPreset(id);
                terrainRef.current?.setCameraPreset(id);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="dock-wrap">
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

      <LayerTree
        open={layersOpen}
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
      />

      <ContextInspector
        open={Boolean(inspectorOpen || solarActive)}
        selectedId={selectedId}
        selectedAnnotation={selectedAnnotation}
        solarActive={solarActive}
        solar={solar}
        onFocusTree={focusTree}
      />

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