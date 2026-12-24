import type { LayerVisibility } from "../map/MapView2D";
import { FUTURE_REMOVED_TREE_IDS, type PropertyStateMode } from "../../data/propertyState";
import { sheetSnapClass, useSheetGesture, type SheetSnap } from "../../hooks/useSheetGesture";

export type LayerTreeVariant = "desktop-drawer" | "mobile-sheet";

interface Props {
  variant: LayerTreeVariant;
  visibility: LayerVisibility;
  onVisibility: (patch: Partial<LayerVisibility>) => void;
  propertyStateMode: PropertyStateMode;
  treeFilter: "all" | "kept" | "removed";
  onTreeFilter: (f: "all" | "kept" | "removed") => void;
  treeSearch: string;
  onTreeSearch: (s: string) => void;
  treeIds: string[];
  onFocusTree: (id: string) => void;
  annotationCount: number;
  proposedHouse: boolean;
  onProposedHouse: (v: boolean) => void;
  hasUnsavedAnnotations?: boolean;
  onClose?: () => void;
  snap?: SheetSnap;
  onSnap?: (s: SheetSnap) => void;
}

const TOGGLE_ROWS: [keyof LayerVisibility, string][] = [
  ["aerial", "Aerial backdrop"],
  ["contours", "2 ft contours"],
  ["parcels", "Parcel lines"],
  ["driveway", "Driveways"],
  ["buildings", "Structures"],
  ["polebarn", "40×80 pole barn"],
  ["buffer6", "6 ft barn buffer"],
  ["buffer20", "20 ft parking guide"],
  ["pumphouse", "Pump house"],
  ["pole", "Utility pole (current)"],
  ["trees", "Trees (property)"],
  ["neighbor_trees", "Neighbor trees"],
  ["annotations", "My annotations"],
];

export function LayerTree({
  variant,
  visibility,
  onVisibility,
  propertyStateMode,
  treeFilter,
  onTreeFilter,
  treeSearch,
  onTreeSearch,
  treeIds,
  onFocusTree,
  annotationCount,
  proposedHouse,
  onProposedHouse,
  hasUnsavedAnnotations,
  onClose,
  snap = "half",
  onSnap,
}: Props) {
  const settleSnap = snap === "closed" ? "half" : snap;
  const { sheetRef, sheetStyle, isDragging, headerProps } = useSheetGesture(settleSnap, onSnap ?? (() => {}), {
    allowFull: true,
    onClose,
  });
  const q = treeSearch.trim().toUpperCase();
  const filteredTrees = treeIds.filter((id) => {
    if (q && !id.toUpperCase().includes(q)) return false;
    const removed = FUTURE_REMOVED_TREE_IDS.has(id);
    if (treeFilter === "removed") return removed;
    if (treeFilter === "kept") return !removed;
    return true;
  });

  const rootClass =
    variant === "mobile-sheet"
      ? `mobile-sheet panel-layers ${isDragging ? "sheet-dragging" : sheetSnapClass(settleSnap)}`
      : "drawer drawer-left layers-drawer";

  return (
    <aside
      ref={variant === "mobile-sheet" ? sheetRef : undefined}
      style={variant === "mobile-sheet" ? sheetStyle : undefined}
      className={`glass ${rootClass}`}
      data-hud="layers"
      aria-label="Layers"
    >
      {variant === "mobile-sheet" ? (
        <header className="sheet-header" {...headerProps}>
          <div className="grabber" aria-hidden />
          <div className="sheet-header-row">
            <h2>
              Orchard Heights
              {hasUnsavedAnnotations ? <span className="dot" title="Unsaved annotations" /> : null}
            </h2>
            <button type="button" className="icon-btn close-btn" onClick={onClose} aria-label="Close">
              ×
            </button>
          </div>
        </header>
      ) : (
        <h2>Layers</h2>
      )}
      <div className="sheet-body">
        <section>
          <h3>Base &amp; terrain</h3>
          {TOGGLE_ROWS.slice(0, 3).map(([k, label]) => (
            <label key={k} className="row-check">
              <input type="checkbox" checked={visibility[k] !== false} onChange={(e) => onVisibility({ [k]: e.target.checked })} />
              <span>{label}</span>
            </label>
          ))}
        </section>
        <section>
          <h3>Structures</h3>
          {TOGGLE_ROWS.slice(3, 10).map(([k, label]) => {
            if (k === "pole" && propertyStateMode === "future") return null;
            if ((k === "polebarn" || k === "pumphouse" || k === "buffer6" || k === "buffer20") && propertyStateMode === "current")
              return null;
            return (
              <label key={k} className="row-check">
                <input type="checkbox" checked={visibility[k] !== false} onChange={(e) => onVisibility({ [k]: e.target.checked })} />
                <span>{label}</span>
              </label>
            );
          })}
          {propertyStateMode !== "current" ? (
            <label className="row-check">
              <input type="checkbox" checked={proposedHouse} onChange={(e) => onProposedHouse(e.target.checked)} />
              <span>Proposed house (3D)</span>
            </label>
          ) : null}
        </section>
        <section>
          <h3>
            Trees <span className="mono">({treeIds.length})</span>
          </h3>
          <div className="seg tiny">
            {(["all", "kept", "removed"] as const).map((f) => (
              <button key={f} type="button" className={treeFilter === f ? "active" : ""} onClick={() => onTreeFilter(f)}>
                {f}
              </button>
            ))}
          </div>
          <input className="search" placeholder="T-043…" value={treeSearch} onChange={(e) => onTreeSearch(e.target.value)} />
          <ul className="tree-list">
            {filteredTrees.slice(0, 80).map((id) => (
              <li key={id}>
                <button type="button" className="linkish mono" onClick={() => onFocusTree(id)}>
                  {id}
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h3>My annotations ({annotationCount})</h3>
          <label className="row-check">
            <input
              type="checkbox"
              checked={visibility.annotations !== false}
              onChange={(e) => onVisibility({ annotations: e.target.checked })}
            />
            <span>Show sketches</span>
          </label>
        </section>
      </div>
    </aside>
  );
}