import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

export type SheetSnap = "closed" | "peek" | "half" | "full";

const THRESH = 48;
const FLICK_V = 0.45;

export function useSheetGesture(snap: SheetSnap, onSnap: (s: SheetSnap) => void, opts?: { allowFull?: boolean }) {
  const allowFull = opts?.allowFull !== false;
  const startY = useRef(0);
  const startSnap = useRef(snap);
  const lastY = useRef(0);
  const lastT = useRef(0);
  const dragging = useRef(false);

  const stepDown = useCallback(
    (from: SheetSnap): SheetSnap => {
      if (from === "full") return "half";
      if (from === "half") return "peek";
      return "closed";
    },
    [],
  );

  const stepUp = useCallback(
    (from: SheetSnap): SheetSnap => {
      if (from === "peek") return "half";
      if (from === "half" && allowFull) return "full";
      return from;
    },
    [allowFull],
  );

  const onHeaderPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      if (e.button !== 0) return;
      dragging.current = true;
      startY.current = e.clientY;
      startSnap.current = snap;
      lastY.current = e.clientY;
      lastT.current = performance.now();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    },
    [snap],
  );

  const onHeaderPointerMove = useCallback((e: ReactPointerEvent) => {
    if (!dragging.current) return;
    lastY.current = e.clientY;
    lastT.current = performance.now();
  }, []);

  const onHeaderPointerUp = useCallback(
    (e: ReactPointerEvent) => {
      if (!dragging.current) return;
      dragging.current = false;
      const dy = e.clientY - startY.current;
      const dt = Math.max(1, performance.now() - lastT.current);
      const vy = (e.clientY - lastY.current) / dt;
      if (dy > THRESH || vy > FLICK_V) {
        onSnap(stepDown(startSnap.current));
        return;
      }
      if (dy < -THRESH || vy < -FLICK_V) {
        onSnap(stepUp(startSnap.current));
      }
    },
    [onSnap, stepDown, stepUp],
  );

  const togglePeekHalf = useCallback(() => {
    onSnap(snap === "peek" ? "half" : snap === "half" ? "peek" : snap === "full" ? "half" : "peek");
  }, [onSnap, snap]);

  return {
    onHeaderPointerDown,
    onHeaderPointerMove,
    onHeaderPointerUp,
    togglePeekHalf,
    headerProps: {
      onPointerDown: onHeaderPointerDown,
      onPointerMove: onHeaderPointerMove,
      onPointerUp: onHeaderPointerUp,
      onPointerCancel: onHeaderPointerUp,
      style: { touchAction: "none" as const },
    },
  };
}

/** CSS class for sheet snap height. */
export function sheetSnapClass(snap: SheetSnap): string {
  return `sheet-snap-${snap}`;
}

export function useSheetSnapState(initial: SheetSnap = "closed") {
  const [snap, setSnap] = useState<SheetSnap>(initial);
  return [snap, setSnap] as const;
}