import { measureShape, r2, sampleShape, type PenAnchor } from "./bezier";
import type { AnnotationShape } from "../components/map/MapView2D";

export interface AnnotationExportDoc {
  format: "orchard-heights-annotation-feedback";
  summary: {
    targetState: "current" | "future";
    timestamp: string;
    note: string;
    annotationCount: number;
  };
  annotations: {
    label: string;
    note: string;
    geometryType: "pin" | "open_path" | "closed_region";
    targetState: "current" | "future";
    color: string;
    coordinates_local_ft: { anchors: PenAnchor[] };
    sampled_points_ft: [number, number][];
    area_sqft: number | null;
    length_or_perimeter_ft: number;
  }[];
}

function geometryType(s: AnnotationShape): AnnotationExportDoc["annotations"][0]["geometryType"] {
  if (s.pin || s.anchors.length === 1) return "pin";
  if (s.closed) return "closed_region";
  return "open_path";
}

function mapState(s: AnnotationShape): "current" | "future" {
  return s.state === "current" ? "current" : "future";
}

export function buildAnnotationExport(
  shapes: AnnotationShape[],
  targetState: "current" | "future",
  feedbackNote: string,
): AnnotationExportDoc {
  const filtered = shapes.filter((s) => {
    const st = mapState(s);
    if (targetState === "future") return st === "future";
    return st === "current";
  });
  return {
    format: "orchard-heights-annotation-feedback",
    summary: {
      targetState,
      timestamp: new Date().toISOString(),
      note: feedbackNote,
      annotationCount: filtered.length,
    },
    annotations: filtered.map((s) => {
      const m = measureShape(s);
      return {
        label: s.label || "(unlabeled)",
        note: s.notes,
        geometryType: geometryType(s),
        targetState: mapState(s),
        color: s.color,
        coordinates_local_ft: { anchors: s.anchors },
        sampled_points_ft: sampleShape(s).map((p) => [r2(p[0]), r2(p[1])]),
        area_sqft: s.closed && !s.pin ? Math.round(m.area) : null,
        length_or_perimeter_ft: Math.round(m.perim * 10) / 10,
      };
    }),
  };
}

export function annotationExportJson(doc: AnnotationExportDoc, pretty = true): string {
  return JSON.stringify(doc, null, pretty ? 2 : 0);
}

export async function copyAnnotationExport(doc: AnnotationExportDoc): Promise<void> {
  await navigator.clipboard.writeText(annotationExportJson(doc));
}

export function downloadAnnotationExport(doc: AnnotationExportDoc, filename?: string): void {
  const blob = new Blob([annotationExportJson(doc)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename ?? `orchard-heights-annotations-${doc.summary.targetState}-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function shareAnnotationExport(doc: AnnotationExportDoc): Promise<"shared" | "clipboard" | "download"> {
  const text = annotationExportJson(doc, false);
  const fileName = `orchard-heights-annotations-${doc.summary.targetState}.json`;
  const file = new File([text], fileName, { type: "application/json" });
  if (typeof navigator.share === "function") {
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: "Orchard Heights annotation feedback",
          text: doc.summary.note || `Annotations for ${doc.summary.targetState} state`,
          files: [file],
        });
        return "shared";
      }
      await navigator.share({
        title: "Orchard Heights annotation feedback",
        text,
      });
      return "shared";
    } catch {
      /* fall through */
    }
  }
  try {
    await copyAnnotationExport(doc);
    return "clipboard";
  } catch {
    downloadAnnotationExport(doc);
    return "download";
  }
}