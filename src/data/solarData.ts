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
}

export interface SolarBundle {
  scenarios: typeof import("../../public/data/solar_scenarios.json");
  poleRoof: typeof import("../../public/data/pole_roof_results.json");
  field: typeof import("../../public/data/results.json");
  shadingTrees: ShadingTreeRow[];
  poleWest: MonthlyYield;
  poleEast: MonthlyYield;
  poleCombined: MonthlyYield;
  backFieldBest: {
    label: string;
    kwh: number;
    kw: number;
    sqft: number;
    access: number;
  };
  panelKwAssumption: number;
  pge: {
    annualKwh: number;
    offsetPct: number;
    simplePaybackYrs: number | null;
  };
}

import { publicAssetUrl } from "../lib/assetUrl";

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
      const shadingTrees: ShadingTreeRow[] = attrib.slice(0, 12).map((row) => ({
        id: row[0],
        pctGain: row[1],
        heightFt: Number(row[2]),
        x: Number(row[3]),
        y: Number(row[4]),
        large: row[5] === "True",
      }));

      const buildOnly = scenarios.build_only as Record<string, MonthlyYield>;
      const bestField = [...(field.cands as { label: string; kwh: number; kw: number; sqft: number; access: number }[])].sort(
        (a, b) => b.kwh - a.kwh,
      )[0];

      const annualKwh = (buildOnly.EW?.yield_ ?? 0) * 10 + (bestField?.kwh ?? 0);
      const pgeUse = 12500;
      const offsetPct = Math.min(100, Math.round((annualKwh / pgeUse) * 100));

      return {
        scenarios,
        poleRoof,
        field,
        shadingTrees,
        poleWest: buildOnly.W,
        poleEast: buildOnly.E,
        poleCombined: buildOnly.EW,
        backFieldBest: {
          label: bestField?.label ?? "base25",
          kwh: bestField?.kwh ?? 0,
          kw: bestField?.kw ?? 0,
          sqft: bestField?.sqft ?? 0,
          access: bestField?.access ?? 0,
        },
        panelKwAssumption: 10,
        pge: {
          annualKwh: Math.round(annualKwh),
          offsetPct,
          simplePaybackYrs: offsetPct > 80 ? 11 : null,
        },
      };
    })();
  }
  return cache;
}