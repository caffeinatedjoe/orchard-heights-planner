export type PoleRoofSide = "W" | "E" | "EW";

export interface MonthlyYield {
  month: number[];
  yield_: number;
  access?: number;
  summer?: number;
  winter?: number;
  winter_novfeb?: number;
}

export interface ShadingTreeRow {
  id: string;
  pctGain: number;
  heightFt: number;
  x: number;
  y: number;
  large: boolean;
  /** Optional: West roof specific yield after removing this tree (kWh/kW-yr). */
  westKwhKwAfter?: number;
}

export interface SolarBundle {
  scenarios: typeof import("../../public/data/solar_scenarios.json");
  poleRoof: typeof import("../../public/data/pole_roof_results.json");
  field: typeof import("../../public/data/results.json");
  shadingTrees: ShadingTreeRow[];
  poleWest: MonthlyYield;
  poleEast: MonthlyYield;
  poleCombined: MonthlyYield;
  poleDcKwWest: number;
  poleDcKwEast: number;
  backFieldBest: {
    label: string;
    kwh: number;
    kw: number;
    sqft: number;
    access: number;
  };
  pge: {
    annualUsageKwh: number;
    modeledProductionKwh: number;
    offsetPct: number;
    simplePaybackYrs: number | null;
  };
}

import { publicAssetUrl } from "../lib/assetUrl";

/** Pole barn half-roof DC size used with per-kW yields in `solar_scenarios.json` scenario A. */
const POLE_ROOF_DC_KW_PER_PLANE = 6.75;

const PGE_ANNUAL_KWH = 14_159;

/** Scenario A — pole barn roofs after removals T-025, T-033, T-037, T-041, T-042 (matches study). */
const POLE_SCENARIO_KEY = "A";

let cache: Promise<SolarBundle> | null = null;

export function loadSolarData(): Promise<SolarBundle> {
  if (!cache) {
    cache = (async () => {
      const [scenarios, poleRoof, field] = await Promise.all([
        fetch(publicAssetUrl("data/solar_scenarios.json")).then((r) => r.json()),
        fetch(publicAssetUrl("data/pole_roof_results.json")).then((r) => r.json()),
        fetch(publicAssetUrl("data/results.json")).then((r) => r.json()),
      ]);

      const attrib = (poleRoof.attrib ?? []) as [string, number, string, string, string, string][];
      const scenarioA = scenarios[POLE_SCENARIO_KEY] as Record<string, MonthlyYield>;

      const baseWest = scenarioA.W.yield_;
      const shadingTrees: ShadingTreeRow[] = attrib.slice(0, 12).map((row) => {
        const id = row[0];
        const pctGain = row[1];
        const westKwhKwAfter =
          id === "T-043"
            ? 730
            : id === "T-046"
              ? 614
              : Math.round(baseWest * (1 + pctGain / 100));
        return {
          id,
          pctGain,
          heightFt: Number(row[2]),
          x: Number(row[3]),
          y: Number(row[4]),
          large: row[5] === "True",
          westKwhKwAfter,
        };
      });

      const buildOnly = scenarios.build_only as Record<string, MonthlyYield>;
      const poleWest = scenarioA?.W ?? buildOnly.W;
      const poleEast = scenarioA?.E ?? buildOnly.E;
      const poleCombined = scenarioA?.EW ?? buildOnly.EW;

      const bestField = [...(field.cands as { label: string; kwh: number; kw: number; sqft: number; access: number }[])].sort(
        (a, b) => b.kwh - a.kwh,
      )[0];

      const poleAnnual =
        poleWest.yield_ * POLE_ROOF_DC_KW_PER_PLANE + poleEast.yield_ * POLE_ROOF_DC_KW_PER_PLANE;
      const modeledProductionKwh = Math.round(poleAnnual + (bestField?.kwh ?? 0));
      const offsetPct = Math.min(100, Math.round((modeledProductionKwh / PGE_ANNUAL_KWH) * 100));

      return {
        scenarios,
        poleRoof,
        field,
        shadingTrees,
        poleWest,
        poleEast,
        poleCombined,
        poleDcKwWest: POLE_ROOF_DC_KW_PER_PLANE,
        poleDcKwEast: POLE_ROOF_DC_KW_PER_PLANE,
        backFieldBest: {
          label: bestField?.label ?? "base25",
          kwh: bestField?.kwh ?? 0,
          kw: bestField?.kw ?? 0,
          sqft: bestField?.sqft ?? 0,
          access: bestField?.access ?? 0,
        },
        pge: {
          annualUsageKwh: PGE_ANNUAL_KWH,
          modeledProductionKwh,
          offsetPct,
          simplePaybackYrs: offsetPct > 75 ? 11 : null,
        },
      };
    })();
  }
  return cache;
}