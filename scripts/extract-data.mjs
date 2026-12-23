#!/usr/bin/env node
/**
 * Extract embedded DATA/LAYERS/ONSHAPE/BASE/AERIAL/CONTOURS from canvas prototypes.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploads = "/home/ubuntu/.cursor/projects/workspace/uploads";
const outDir = path.join(__dirname, "..", "src", "data", "raw");

fs.mkdirSync(outDir, { recursive: true });

function extractConst(src, name) {
  const re = new RegExp(`const ${name}(?::[^=]+)?\\s*=\\s*`);
  const m = src.match(re);
  if (!m) throw new Error(`Missing ${name}`);
  const startIdx = m.index + m[0].length;
  let j = startIdx;
  const start = src[j];
  if (start !== "{" && start !== "[") throw new Error(`Bad start for ${name}`);
  const open = start;
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (; j < src.length; j++) {
    const ch = src[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        j++;
        break;
      }
    }
  }
  const jsonText = src.slice(startIdx, j);
  return JSON.parse(jsonText);
}

const viewer = fs.readFileSync(path.join(uploads, "viewer_pub_cfc5.tsx"), "utf8");
const map = fs.readFileSync(path.join(uploads, "map_after_7d6c.tsx"), "utf8");

const DATA = extractConst(viewer, "DATA");
const LAYERS_3D = extractConst(viewer, "LAYERS");
const ONSHAPE = extractConst(viewer, "ONSHAPE");
const BASE = extractConst(map, "BASE");
const AERIAL = extractConst(map, "AERIAL");

// CONTOURS is huge — extract via regex to line before POLE_SLAB
const contoursMatch = map.match(/const CONTOURS[^=]*=\s*(\[[\s\S]*?\]);\s*\nconst POLE_SLAB/);
if (!contoursMatch) throw new Error("CONTOURS extract failed");
const CONTOURS = JSON.parse(contoursMatch[1]);

fs.writeFileSync(path.join(outDir, "terrain.json"), JSON.stringify(DATA));
fs.writeFileSync(path.join(outDir, "layers3d.json"), JSON.stringify(LAYERS_3D));
fs.writeFileSync(path.join(outDir, "onshape.json"), JSON.stringify(ONSHAPE));
fs.writeFileSync(path.join(outDir, "base2d.json"), JSON.stringify(BASE));
fs.writeFileSync(path.join(outDir, "contours2d.json"), JSON.stringify(CONTOURS));

// Aerial is separate — write as TS module importing paths or embed
const aerialOut = path.join(outDir, "aerial.json");
fs.writeFileSync(aerialOut, JSON.stringify(AERIAL));

// Copy solar + geojson
const copyFiles = [
  ["solar_scenarios_b9b4.json", "solar_scenarios.json"],
  ["pole_roof_results_014c.json", "pole_roof_results.json"],
  ["results_7926.json", "results.json"],
  ["orchard-heights-trees_0f05.geojson", "orchard-heights-trees.geojson"],
  ["orchard-heights-buildings-drives_c58c.geojson", "orchard-heights-buildings-drives.geojson"],
  ["orchard-heights-parcels_a0cd.geojson", "orchard-heights-parcels.geojson"],
  ["orchard-heights-contours-1ft_197b.geojson", "orchard-heights-contours-1ft.geojson"],
];
const publicData = path.join(__dirname, "..", "public", "data");
fs.mkdirSync(publicData, { recursive: true });
for (const [src, dst] of copyFiles) {
  fs.copyFileSync(path.join(uploads, src), path.join(publicData, dst));
}

console.log("Extracted to", outDir, "and public/data");
console.log("Trees in BASE:", BASE.features.filter((f) => f.layer === "trees").length);