import type { AnnotationShape } from "../map/MapView2D";
import { BASE_FEATURES, FUTURE_REMOVED_TREE_IDS, isTreeFeature } from "../../data/propertyState";
import type { SolarBundle } from "../../data/solarData";
import { measureShape } from "../../lib/bezier";

interface Props {
  open: boolean;
  selectedId: string | null;
  selectedAnnotation: AnnotationShape | null;
  solarActive: boolean;
  solar: SolarBundle | null;
  onFocusTree: (id: string) => void;
}

export function ContextInspector({ open, selectedId, selectedAnnotation, solarActive, solar, onFocusTree }: Props) {
  if (!open) return null;

  if (solarActive && solar) {
    return (
      <aside className="drawer drawer-right glass" aria-label="Solar inspector">
        <h2>☀ Solar</h2>
        <div className="metric-grid">
          <SolarCard title="Pole barn — West roof" kwh={solar.poleWest.yield_} access={solar.poleWest.access} kw={solar.panelKwAssumption} />
          <SolarCard title="Pole barn — East roof" kwh={solar.poleEast.yield_} access={solar.poleEast.access} kw={solar.panelKwAssumption} />
          <SolarCard title="Pole barn — both roofs" kwh={solar.poleCombined.yield_} access={solar.poleCombined.access} kw={solar.panelKwAssumption * 2} />
          <SolarCard
            title={`Back field (${solar.backFieldBest.label})`}
            kwh={Math.round(solar.backFieldBest.kwh)}
            access={solar.backFieldBest.access}
            kw={solar.backFieldBest.kw}
          />
        </div>
        <p className="hint">
          PGE offset ~<span className="mono">{solar.pge.offsetPct}%</span> · modeled{" "}
          <span className="mono">{solar.pge.annualKwh.toLocaleString()}</span> kWh/yr
        </p>
        <h3>Top shading trees</h3>
        <ol className="shade-list">
          {solar.shadingTrees.map((t) => (
            <li key={t.id}>
              <button type="button" className="linkish mono" onClick={() => onFocusTree(t.id)}>
                {t.id}
              </button>{" "}
              <span className="mono">+{t.pctGain.toFixed(1)}%</span> if removed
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
      <aside className="drawer drawer-right glass" aria-label="Annotation inspector">
        <h2>Annotation</h2>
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
      </aside>
    );
  }

  if (feat && isTreeFeature(feat)) {
    const removed = FUTURE_REMOVED_TREE_IDS.has(feat.id);
    const pt = feat.pts[0];
    return (
      <aside className="drawer drawer-right glass" aria-label="Tree inspector">
        <h2 className="mono">{feat.id}</h2>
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
      </aside>
    );
  }

  if (feat) {
    return (
      <aside className="drawer drawer-right glass" aria-label="Feature inspector">
        <h2>{feat.name}</h2>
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
      </aside>
    );
  }

  return (
    <aside className="drawer drawer-right glass dim" aria-label="Inspector">
      <p className="hint">Select a tree, structure, or annotation—or toggle ☀ Solar.</p>
    </aside>
  );
}

function SolarCard({ title, kwh, access, kw }: { title: string; kwh: number; access?: number; kw: number }) {
  const kwhKw = kw > 0 ? Math.round((kwh / kw) * 10) / 10 : 0;
  return (
    <article className="solar-card">
      <h4>{title}</h4>
      <p className="mono big">{kwh.toLocaleString()} kWh/yr</p>
      <p className="mono subtle">
        {kwhKw} kWh/kW-yr · {kw} kW · access {access?.toFixed(1) ?? "—"}%
      </p>
    </article>
  );
}