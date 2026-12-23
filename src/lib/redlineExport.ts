import type { AnnotationShape } from "../components/map/MapView2D";
import { BASE_FEATURES } from "../data/propertyState";
import type { FeatureEdit, RedlineBatch } from "../hooks/useRedlineBatch";

export interface RedlineExportDoc {
  format: "orchard-heights-redline-batch-v2";
  summary: {
    timestamp: string;
    itemCount: number;
    human: string;
  };
  current: { treeChanges: RedlineBatch["treeChanges"]; featureEdits: Record<string, FeatureEdit>; annotations: AnnotationShape[] };
  future: { treeChanges: RedlineBatch["treeChanges"]; featureEdits: Record<string, FeatureEdit>; annotations: AnnotationShape[] };
}

function splitByState(batch: RedlineBatch) {
  const curEdits: Record<string, FeatureEdit> = {};
  const futEdits: Record<string, FeatureEdit> = {};
  for (const [k, v] of Object.entries(batch.featureEdits)) {
    if (v.stateContext === "current") curEdits[k] = v;
    else futEdits[k] = v;
  }
  const curAnn = batch.annotations.filter((a) => a.state === "current");
  const futAnn = batch.annotations.filter((a) => a.state !== "current");
  return {
    current: { treeChanges: batch.treeChanges, featureEdits: curEdits, annotations: curAnn },
    future: { treeChanges: batch.treeChanges, featureEdits: futEdits, annotations: futAnn },
  };
}

export function buildRedlineExport(batch: RedlineBatch): RedlineExportDoc {
  const split = splitByState(batch);
  const lines: string[] = ["Orchard Heights — redline feedback", ""];
  for (const edit of Object.values(batch.featureEdits)) {
    const feat = BASE_FEATURES.find((f) => f.id === edit.sourceFeatureId);
    const name = feat?.name ?? edit.sourceFeatureId;
    lines.push(`• [${edit.stateContext}] ${name}${edit.note ? `: ${edit.note}` : ""}`);
  }
  for (const [tid, d] of Object.entries(batch.treeChanges)) {
    lines.push(`• Tree ${tid}: ${d}`);
  }
  for (const a of batch.annotations) {
    lines.push(`• Sketch (${a.state}): ${a.label || a.notes || a.id}`);
  }
  return {
    format: "orchard-heights-redline-batch-v2",
    summary: {
      timestamp: new Date().toISOString(),
      itemCount: Object.keys(batch.featureEdits).length + Object.keys(batch.treeChanges).length + batch.annotations.length,
      human: lines.join("\n"),
    },
    ...split,
  };
}

export async function shareRedlineExport(doc: RedlineExportDoc): Promise<"shared" | "clipboard" | "download"> {
  const text = `${doc.summary.human}\n\n${JSON.stringify(doc, null, 2)}`;
  const file = new File([text], "orchard-heights-redlines.json", { type: "application/json" });
  if (typeof navigator.share === "function") {
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: "Orchard Heights redlines", files: [file] });
        return "shared";
      }
      await navigator.share({ title: "Orchard Heights redlines", text: doc.summary.human });
      return "shared";
    } catch {
      /* fall through */
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return "clipboard";
  } catch {
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "orchard-heights-redlines.json";
    a.click();
    URL.revokeObjectURL(url);
    return "download";
  }
}