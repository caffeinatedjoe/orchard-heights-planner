import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

function normalizeBase(path: string): string {
  const p = path || "/orchard-heights-planner/";
  return p.endsWith("/") ? p : `${p}/`;
}

const base = normalizeBase(process.env.VITE_BASE_PATH ?? "");

// https://vite.dev/config/
export default defineConfig({
  base,
  plugins: [react()],
});
