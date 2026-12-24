import type React from "react";
import type { AnnotationShape } from "../map/MapView2D";
import { BASE_FEATURES, FUTURE_REMOVED_TREE_IDS, isTreeFeature, type MapFeature } from "../../data/propertyState";
import type { FeatureEdit, TreeDisposition } from "../../hooks/useRedlineBatch";
import { sheetSnapClass, useSheetGesture } from "../../hooks/useSheetGesture";
import type { SolarBundle } from "../../data/solarData";
import { measureShape } from "../../lib/bezier";

export type SheetSnap = "closed" | "peek" | "half" | "full";

type Variant = "desktop-drawer" | "mobile-sheet";

interface Props {
  variant: Variant;
  selectedId: string | null;
  selectedAnnotation: AnnotationShape | null;
  featureEdit?: FeatureEdit | null;
  editShapeActive: boolean;
  treeOverride?: TreeDisposition;
  onTreeDisposition?: (d: TreeDisposition) => void;
  onStartEditShape: () => void;
  onStartMoveRotate: () => void;
  onNoteChange: (note: string) => void;
  onResetFeature: () => void;
  onClose: () => void;
  snap: SheetSnap;
  onSnap: (s: SheetSnap) => void;
  solarActive?: boolean;
  solar?: SolarBundle | null;
  onFocusTree?: (id: string) => void;
}

function humanLabel(f: MapFeature): string {
  if (f.layer === "driveway" || f.id.includes("DRIVEWAY")) return "Main Driveway";
  if (f.layer === "polebarn") return "40×80 Pole Barn";
  if (f.id.includes("HOUSE") || f.layer === "house") return f.name || "House";
  if (isTreeFeature(f)) return `Tree ${f.id}`;
  return f.name || f.id;
}

export function FeatureRedlineSheet({
  variant,
  selectedId,
  selectedAnnotation,
  featureEdit,
  editShapeActive,
  treeOverride,
  onTreeDisposition,
  onStartEditShape,
  onStartMoveRotate,
  onNoteChange,
  onResetFeature,
  onClose,
  snap,
  onSnap,
  solarActive,
  solar,
  onFocusTree,
}: Props) {
  const settleSnap = snap === "closed" ? "peek" : snap;
  const { sheetRef, sheetStyle, isDragging, headerProps, togglePeekHalf } = useSheetGesture(settleSnap, onSnap, {
    allowFull: true,
    onClose,
  });
  const feat = selectedId ? BASE_FEATURES.find((f) => f.id === selectedId) : null;

  const mobileAsideProps = variant === "mobile-sheet" ? { ref: sheetRef, style: sheetStyle } : {};
  const mobileSnapClass = isDragging ? "sheet-dragging" : sheetSnapClass(settleSnap);

  const edited = Boolean(featureEdit?.geometry || featureEdit?.transform || featureEdit?.note);
  const note = featureEdit?.note ?? "";

  const isPath =
    feat && (feat.layer === "driveway" || feat.layer === "easement" || feat.layer === "ditch" || feat.geom === "poly");
  const isBuilding = feat && (feat.layer === "polebarn" || feat.layer === "house" || feat.layer === "garage" || feat.layer === "outbuilding" || feat.layer === "pumphouse");

  const rootClass =
    variant === "mobile-sheet" ? `mobile-sheet panel-inspect ${mobileSnapClass}` : "drawer drawer-right";
  const solarRoot =
    variant === "mobile-sheet" ? `mobile-sheet panel-solar ${mobileSnapClass}` : "drawer drawer-right";

  if (solarActive && solar && !selectedId) {
    return (
      <aside {...mobileAsideProps} className={`glass ${solarRoot}`} data-hud="solar">
        <SheetHeader title="☀ Solar" onClose={onClose} headerProps={variant === "mobile-sheet" ? headerProps : undefined} onToggle={variant === "mobile-sheet" ? togglePeekHalf : undefined} />
        <div className="sheet-body">
          <p className="mono big">{solar.poleWest.yield_} / {solar.poleEast.yield_} kWh/kW-yr</p>
        </div>
      </aside>
    );
  }

  if (!feat && !selectedAnnotation) return null;

  if (selectedAnnotation) {
    const m = measureShape(selectedAnnotation);
    return (
      <aside {...mobileAsideProps} className={`glass ${rootClass}`} data-hud="inspect">
        <SheetHeader title={selectedAnnotation.label || "Sketch"} subtitle={selectedAnnotation.id} onClose={onClose} headerProps={variant === "mobile-sheet" ? headerProps : undefined} onToggle={variant === "mobile-sheet" ? togglePeekHalf : undefined} />
        <div className="sheet-body">
          <p>{selectedAnnotation.notes || "—"}</p>
          <dl className="kv">
            <dt>Length</dt>
            <dd className="mono">{Math.round(m.perim)} ft</dd>
          </dl>
        </div>
      </aside>
    );
  }

  if (!feat) return null;

  if (isTreeFeature(feat)) {
    const removedBaseline = FUTURE_REMOVED_TREE_IDS.has(feat.id);
    const disposition = treeOverride ?? (removedBaseline ? "remove" : "keep");
    const shade = solar?.shadingTrees.find((t) => t.id === feat.id);

    return (
      <aside {...mobileAsideProps} className={`glass ${rootClass}`} data-hud="inspect">
        <SheetHeader
          title={humanLabel(feat)}
          subtitle={feat.id}
          edited={edited}
          onClose={onClose}
          headerProps={variant === "mobile-sheet" ? headerProps : undefined}
          onToggle={variant === "mobile-sheet" ? togglePeekHalf : undefined}
        />
        <div className="sheet-body">
          <p className="label-quiet">Tree</p>
          <ul className="sheet-actions" role="group">
            <li>
              <button type="button" className={disposition === "keep" ? "active" : ""} onClick={() => onTreeDisposition?.("keep")}>
                Keep
              </button>
            </li>
            <li>
              <button type="button" className={disposition === "remove" ? "active" : ""} onClick={() => onTreeDisposition?.("remove")}>
                Remove in Future
              </button>
            </li>
          </ul>
          {shade ? (
            <p className="hint">
              Solar if removed: <span className="mono">+{shade.pctGain.toFixed(1)}%</span>
            </p>
          ) : null}
          {onFocusTree ? (
            <button type="button" className="ghost" onClick={() => onFocusTree(feat.id)}>
              Focus in 3D
            </button>
          ) : null}
          <label className="quick-note">
            <span>Note</span>
            <textarea rows={2} value={note} onChange={(e) => onNoteChange(e.target.value)} placeholder="Redline note (auto-saved)" />
          </label>
        </div>
      </aside>
    );
  }

  return (
    <aside {...mobileAsideProps} className={`glass ${rootClass}`} data-hud="inspect">
      <SheetHeader
        title={humanLabel(feat)}
        subtitle={feat.id}
        edited={edited || editShapeActive}
        onClose={onClose}
        headerProps={variant === "mobile-sheet" ? headerProps : undefined}
        onToggle={variant === "mobile-sheet" ? togglePeekHalf : undefined}
      />
      <div className="sheet-body">
        <p className="label-quiet mono">{feat.layer}</p>
        <ul className="sheet-actions" role="group">
          {isPath ? (
            <li>
              <button type="button" className={editShapeActive ? "active" : ""} onClick={onStartEditShape}>
                Edit Shape
              </button>
            </li>
          ) : null}
          {isBuilding ? (
            <li>
              <button type="button" onClick={onStartMoveRotate}>
                Move / Rotate
              </button>
            </li>
          ) : null}
          <li>
            <button type="button">Add Note</button>
          </li>
          {edited ? (
            <li>
              <button type="button" className="ghost" onClick={onResetFeature}>
                Reset
              </button>
            </li>
          ) : null}
        </ul>
        <label className="quick-note">
          <span>Note</span>
          <textarea rows={2} value={note} onChange={(e) => onNoteChange(e.target.value)} placeholder="Redline note (auto-saved)" />
        </label>
      </div>
    </aside>
  );
}

function SheetHeader({
  title,
  subtitle,
  edited,
  onClose,
  headerProps,
  onToggle,
}: {
  title: string;
  subtitle?: string;
  edited?: boolean;
  onClose?: () => void;
  headerProps?: React.HTMLAttributes<HTMLElement>;
  onToggle?: () => void;
}) {
  return (
    <header className="sheet-header" {...headerProps}>
      <div
        className="grabber"
        aria-hidden
        role={onToggle ? "button" : undefined}
        tabIndex={onToggle ? 0 : undefined}
        onKeyDown={onToggle ? (e) => e.key === "Enter" && onToggle() : undefined}
      />
      <div className="sheet-header-row">
        <div>
          <h2>{title}</h2>
          {subtitle ? <p className="subtitle mono">{subtitle}</p> : null}
        </div>
        <div className="sheet-header-actions">
          {edited ? <span className="edited-pill">Edited</span> : null}
          <button type="button" className="icon-btn close-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
      </div>
    </header>
  );
}