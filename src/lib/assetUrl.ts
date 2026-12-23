/** Resolve a public/ asset path for the current Vite `base` (GitHub Pages subpath). */
export function publicAssetUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL;
  const clean = relativePath.replace(/^\//, "");
  return `${base}${clean}`;
}