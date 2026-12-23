import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnnotationShape } from "../components/map/MapView2D";
import type { PropertyStateMode } from "../data/propertyState";
import type { XY } from "../lib/bezier";

const DB_NAME = "orchard_heights_redlines_v2";
const STORE = "batch";
const KEY = "main";

export type TreeDisposition = "keep" | "remove";

export interface FeatureEdit {
  sourceFeatureId: string;
  label?: string;
  layer?: string;
  geometry?: XY[];
  closed?: boolean;
  transform?: { dx: number; dy: number; rotation: number };
  note?: string;
  stateContext: "current" | "future";
}

export interface RedlineBatch {
  treeChanges: Record<string, TreeDisposition>;
  featureEdits: Record<string, FeatureEdit>;
  annotations: AnnotationShape[];
}

const EMPTY: RedlineBatch = { treeChanges: {}, featureEdits: {}, annotations: [] };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onerror = () => reject(req.error);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
  });
}

async function readBatch(): Promise<RedlineBatch> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const g = tx.objectStore(STORE).get(KEY);
      g.onerror = () => reject(g.error);
      g.onsuccess = () => {
        const v = g.result as RedlineBatch | undefined;
        resolve(v ? { ...EMPTY, ...v, treeChanges: v.treeChanges ?? {}, featureEdits: v.featureEdits ?? {}, annotations: v.annotations ?? [] } : EMPTY);
      };
    });
  } catch {
    return EMPTY;
  }
}

async function writeBatch(batch: RedlineBatch): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(batch, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function countBatchItems(batch: RedlineBatch): number {
  return Object.keys(batch.treeChanges).length + Object.keys(batch.featureEdits).length + batch.annotations.length;
}

export function summarizeBatch(batch: RedlineBatch): string {
  const parts: string[] = [];
  const drive = Object.values(batch.featureEdits).filter((e) => e.layer === "driveway" || e.sourceFeatureId.includes("DRIVEWAY")).length;
  const treeNotes = Object.values(batch.featureEdits).filter((e) => e.note).length + Object.keys(batch.treeChanges).length;
  const sketches = batch.annotations.length;
  const edits = Object.keys(batch.featureEdits).length;
  if (edits) parts.push(`${edits} feature edit${edits === 1 ? "" : "s"}${drive ? ` (${drive} driveway reshape)` : ""}`);
  if (treeNotes) parts.push(`${treeNotes} tree${treeNotes === 1 ? "" : "s"} noted`);
  if (sketches) parts.push(`${sketches} sketch${sketches === 1 ? "" : "es"}`);
  return parts.length ? parts.join(", ") : "saved items";
}

export function stateToContext(mode: PropertyStateMode): "current" | "future" {
  return mode === "current" ? "current" : "future";
}

export function useRedlineBatch() {
  const [batch, setBatch] = useState<RedlineBatch>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [showResume, setShowResume] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    readBatch().then((b) => {
      setBatch(b);
      setLoaded(true);
      if (countBatchItems(b) > 0) setShowResume(true);
    });
  }, []);

  const persist = useCallback((next: RedlineBatch) => {
    setBatch(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      writeBatch(next).catch(() => {});
    }, 300);
  }, []);

  const clearAll = useCallback(() => {
    const empty = { ...EMPTY, treeChanges: {}, featureEdits: {}, annotations: [] };
    setBatch(empty);
    writeBatch(empty).catch(() => {});
    setShowResume(false);
  }, []);

  const continuePrevious = useCallback(() => setShowResume(false), []);

  const setTreeDisposition = useCallback(
    (treeId: string, disposition: TreeDisposition) => {
      persist({
        ...batch,
        treeChanges: { ...batch.treeChanges, [treeId]: disposition },
      });
    },
    [batch, persist],
  );

  const upsertFeatureEdit = useCallback(
    (id: string, patch: Partial<FeatureEdit> & { sourceFeatureId: string; stateContext: "current" | "future" }) => {
      const prev = batch.featureEdits[id] ?? { sourceFeatureId: patch.sourceFeatureId, stateContext: patch.stateContext };
      persist({
        ...batch,
        featureEdits: {
          ...batch.featureEdits,
          [id]: { ...prev, ...patch },
        },
      });
    },
    [batch, persist],
  );

  const removeFeatureEdit = useCallback(
    (id: string) => {
      const { [id]: _, ...rest } = batch.featureEdits;
      persist({ ...batch, featureEdits: rest });
    },
    [batch, persist],
  );

  const setAnnotations = useCallback(
    (annotations: AnnotationShape[]) => {
      persist({ ...batch, annotations });
    },
    [batch, persist],
  );

  const deleteAnnotation = useCallback(
    (id: string) => {
      persist({ ...batch, annotations: batch.annotations.filter((a) => a.id !== id) });
    },
    [batch, persist],
  );

  const batchCount = useMemo(() => countBatchItems(batch), [batch]);

  return {
    batch,
    batchCount,
    loaded,
    showResume,
    continuePrevious,
    clearAll,
    setTreeDisposition,
    upsertFeatureEdit,
    removeFeatureEdit,
    setAnnotations,
    deleteAnnotation,
    persist,
  };
}