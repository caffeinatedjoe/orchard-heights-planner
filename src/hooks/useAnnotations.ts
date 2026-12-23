import { useCallback, useEffect, useMemo, useState } from "react";
import type { AnnotationShape } from "../components/map/MapView2D";

const KEY = "orchard-planner-annotations-v1";

function load(): AnnotationShape[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(raw) ? (raw as AnnotationShape[]) : [];
  } catch {
    return [];
  }
}

export function useAnnotations() {
  const [annotations, setAnnotations] = useState<AnnotationShape[]>(load);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(annotations));
    setDirty(annotations.length > 0);
  }, [annotations]);

  const clear = useCallback(() => {
    setAnnotations([]);
  }, []);

  const importJson = useCallback((text: string) => {
    const parsed = JSON.parse(text) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { annotations?: unknown }).annotations)
        ? (parsed as { annotations: AnnotationShape[] }).annotations
        : null;
    if (!arr) throw new Error("Expected a JSON array of shapes or an export doc with annotations[]");
    setAnnotations(arr as AnnotationShape[]);
  }, []);

  return useMemo(
    () => ({
      annotations,
      setAnnotations,
      hasUnsavedAnnotations: dirty,
      clearAnnotations: clear,
      importAnnotationsJson: importJson,
    }),
    [annotations, dirty, clear, importJson],
  );
}