# Orchard Heights Spatial Property Planner

Unified Vite + React + TypeScript + Three.js workspace for Orchard Heights: **2D plan**, **3D LiDAR terrain**, **Current / Future plan states**, **ephemeral annotation feedback**, and **solar feasibility** layers.

## Quick start

```bash
npm install
npm run dev
```

For local dev at repo root (optional): `VITE_BASE_PATH=/ npm run dev`

Production build targets GitHub Pages at `https://joecoffey.me/orchard-heights-planner/` (`base: /orchard-heights-planner/`).

```bash
npm run build
npm run preview
npm run smoke
```

## Canonical data

- `src/data/propertyState.ts` / `propertyState.json` — state model (current vs future, removed trees, colors)
- `src/data/raw/` — terrain mesh payload, 2D base features, contours, aerial, Onshape meshes (extracted from canvas prototypes)
- `public/data/` — solar scenario JSON + GeoJSON layers
- Re-extract from uploaded prototypes: `node scripts/extract-data.mjs`

## Product notes

- **Annotations** are assistant feedback only (localStorage + Share JSON). They do not mutate terrain.
- **Share Annotations** uses Web Share with a `.json` file when available; otherwise copy or download.