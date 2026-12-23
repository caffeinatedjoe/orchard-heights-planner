import type { AnnotationShape } from "../map/MapView2D";
import { BASE_FEATURES, FUTURE_REMOVED_TREE_IDS, isTreeFeature } from "../../data/propertyState";
import type { SolarBundle } from "../../data/solarData";
import { measureShape } from "../../lib/bezier";

export type InspectorVariant = "desktop-drawer" | "mobile-sheet";

interface Props {
  variant: InspectorVariant;
  solarActive: boolean;
  solar: SolarBundle | null;
  selectedId: string | null;
  selectedAnnotation: AnnotationShape | null;
  onFocusTree: (id: string) => void;
  onClose?: () => void;
  inspectExpanded?: boolean;
  onToggleInspectExpanded?: () => void;
}

export function ContextInspector({
  variant,
  solarActive,
  solar,
  selectedId,
  selectedAnnotation,
  onFocusTree,
  onClose,
  inspectExpanded,
  onToggleInspectExpanded,
}: Props) {
  const sheetClass = variant === "mobile-sheet" ? "mobile-sheet panel-inspect" : "drawer drawer-right";
  const solarClass = variant === "mobile-sheet" ? "mobile-sheet panel-solar" : "drawer drawer-right";

  if (solarActive && solar) {
    const westAnnual = Math.round(solar.poleWest.yield_ * solar.poleDcKwWest);
    const eastAnnual = Math.round(solar.poleEast.yield_ * solar.poleDcKwEast);
    const bothAnnual = westAnnual + eastAnnual;

    return (
      <aside className={`glass ${solarClass}`} data-hud="solar" aria-label="Solar inspector">
        {variant === "mobile-sheet" ? (
          <SheetHeader title="☀ Solar" onClose={onClose} />
        ) : (
          <h2>☀ Solar</h2>
        )}
        <div className="sheet-body metric-grid">
          <SolarCard
            title="Pole barn — West roof"
            specificYield={solar.poleWest.yield_}
            access={solar.poleWest.access}
            dcKw={solar.poleDcKwWest}
            annualKwh={westAnnual}
          />
          <SolarCard
            title="Pole barn — East roof"
            specificYield={solar.poleEast.yield_}
            access={solar.poleEast.access}
            dcKw={solar.poleDcKwEast}
            annualKwh={eastAnnual}
          />
          <SolarCard
            title="Pole barn — both roofs"
            specificYield={solar.poleCombined.yield_}
            access={solar.poleCombined.access}
            dcKw={solar.poleDcKwWest + solar.poleDcKwEast}
            annualKwh={bothAnnual}
          />
          <SolarCard
            title={`Back field (${solar.backFieldBest.label})`}
            specificYield={
              solar.backFieldBest.kw > 0
                ? Math.round(solar.backFieldBest.kwh / solar.backFieldBest.kw)
                : solar.backFieldBest.kwh
            }
            access={solar.backFieldBest.access}
            dcKw={solar.backFieldBest.kw}
            annualKwh={Math.round(solar.backFieldBest.kwh)}
          />
        </div>
        <p className="hint sheet-body">
          PGE ~<span className="mono">{solar.pge.annualUsageKwh.toLocaleString()}</span> kWh/yr · modeled{" "}
          <span className="mono">{solar.pge.modeledProductionKwh.toLocaleString()}</span> kWh/yr · offset{" "}
          <span className="mono">{solar.pge.offsetPct}%</span>
        </p>
        <h3 className="sheet-body">Top shading trees</h3>
        <ol className="shade-list sheet-body">
          {solar.shadingTrees.map((t) => (
            <li key={t.id}>
              <button type="button" className="linkish mono" onClick={() => onFocusTree(t.id)}>
                {t.id}
              </button>{" "}
              <span className="mono">+{t.pctGain.toFixed(1)}%</span>
              {t.westKwhKwAfter ? (
                <span className="mono subtle">
                  {" "}
                  → {t.westKwhKwAfter} kWh/kW-yr (W roof)
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      </aside>
    );
  }

  const feat = selectedId ? BASE_FEATURES.find((f) => f.id === selectedId) : null;

  if (selectedAnnotation) {
    const m = measureShape(selectedAnnotation);
    return (
      <aside className={`glass ${sheetClass}`} data-hud="inspect" aria-label="Annotation inspector">
        {variant === "mobile-sheet" ? (
          <SheetHeader title="Annotation" onClose={onClose} expanded={inspectExpanded} onToggleExpand={onToggleInspectExpanded} />
        ) : (
          <h2>Annotation</h2>
        )}
        <div className={variant === "mobile-sheet" ? "sheet-body" : undefined}>
          <p className="mono">{selectedAnnotation.label || "Sketch"}</p>
          <p>{selectedAnnotation.notes || "—"}</p>
          <dl className="kv">
            <dt>State</dt>
            <dd className="mono">{selectedAnnotation.state}</dd>
            <dt>Area</dt>
            <dd className="mono">{selectedAnnotation.closed ? `${Math.round(m.area)} sq ft` : "—"}</dd>
            <dt>Length</dt>
            <dd className="mono">{Math.round(m.perim)} ft</dd>
          </dl>
        </div>
      </aside>
    );
  }

  if (feat && isTreeFeature(feat)) {
    const removed = FUTURE_REMOVED_TREE_IDS.has(feat.id);
    const pt = feat.pts[0];
    return (
      <aside
        className={`glass ${sheetClass} ${variant === "mobile-sheet" && inspectExpanded ? "inspect-expanded" : ""}`}
        data-hud="inspect"
        aria-label="Tree inspector"
      >
        {variant === "mobile-sheet" ? (
          <SheetHeader
            title={feat.id}
            onClose={onClose}
            expanded={inspectExpanded}
            onToggleExpand={onToggleInspectExpanded}
          />
        ) : (
          <h2 className="mono">{feat.id}</h2>
        )}
        <div className="sheet-body">
          <dl className="kv">
            <dt>Type</dt>
            <dd>{feat.type}</dd>
            <dt>Diameter</dt>
            <dd className="mono">{feat.dia} in</dd>
            <dt>Height</dt>
            <dd className="mono">{feat.h} ft</dd>
            <dt>Position</dt>
            <dd className="mono">
              {pt[0].toFixed(1)}, {pt[1].toFixed(1)} ft
            </dd>
            <dt>Future</dt>
            <dd>{removed ? "Marked removed" : "Kept"}</dd>
          </dl>
        </div>
      </aside>
    );
  }

  if (feat) {
    return (
      <aside className={`glass ${sheetClass}`} data-hud="inspect" aria-label="Feature inspector">
        {variant === "mobile-sheet" ? (
          <SheetHeader title={feat.name} onClose={onClose} expanded={inspectExpanded} onToggleExpand={onToggleInspectExpanded} />
        ) : (
          <h2>{feat.name}</h2>
        )}
        <div className="sheet-body">
          <dl className="kv">
            <dt>Layer</dt>
            <dd>{feat.layer}</dd>
            <dt>ID</dt>
            <dd className="mono">{feat.id}</dd>
            {feat.note ? (
              <>
                <dt>Note</dt>
                <dd>{feat.note}</dd>
              </>
            ) : null}
          </dl>
        </div>
      </aside>
    );
  }

  return null;
}

function SheetHeader({
  title,
  onClose,
  expanded,
  onToggleExpand,
}: {
  title: string;
  onClose?: () => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
}) {
  return (
    <header className="sheet-header">
      <div className="grabber" aria-hidden />
      <div className="sheet-header-row">
        <h2>{title}</h2>
        <div className="sheet-header-actions">
          {onToggleExpand ? (
            <button type="button" className="icon-btn" onClick={onToggleExpand} aria-label={expanded ? "Collapse" : "Expand"}>
              {expanded ? "▾" : "▴"}
            </button>
          ) : null}
          <button type="button" className="icon-btn close-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
      </div>
    </header>
  );
}

function SolarCard({
  title,
  specificYield,
  access,
  dcKw,
  annualKwh,
}: {
  title: string;
  specificYield: number;
  access?: number;
  dcKw: number;
  annualKwh: number;
}) {
  return (
    <article className="solar-card">
      <h4>{title}</h4>
      <p className="mono big">{specificYield.toLocaleString()} kWh/kW-yr</p>
      <p className="mono subtle">
        {annualKwh.toLocaleString()} kWh/yr · {dcKw} kW DC · access {access?.toFixed(1) ?? "—"}%
      </p>
    </article>
  );
}