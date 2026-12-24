import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

export type SheetSnap = "closed" | "peek" | "half" | "full";

const TAP_DY = 6;
const FLICK_V = 0.45;
const TRANSITION_MS = 220;
const SAMPLE_MS = 80;

function viewH(): number {
  if (typeof window === "undefined") return 800;
  return window.visualViewport?.height ?? window.innerHeight;
}

export function detentHeightsPx(vh = viewH()) {
  return {
    closed: 0,
    peek: Math.max(160, vh * 0.22),
    half: vh * 0.48,
    full: vh * 0.84,
  };
}

function heightForSnap(snap: SheetSnap): number {
  const d = detentHeightsPx();
  if (snap === "closed") return 0;
  return d[snap];
}

function pickSnapFromRelease(
  heightPx: number,
  vy: number,
  allowFull: boolean,
): SheetSnap {
  const d = detentHeightsPx();
  const order: SheetSnap[] = allowFull ? ["closed", "peek", "half", "full"] : ["closed", "peek", "half"];

  if (vy > FLICK_V) {
    if (heightPx < d.peek * 0.55) return "closed";
    if (heightPx < d.half * 0.75) return "peek";
    if (allowFull && heightPx < d.full * 0.85) return "half";
    return allowFull ? "peek" : "half";
  }
  if (vy < -FLICK_V) {
    if (heightPx > d.half * 1.1 && allowFull) return "full";
    if (heightPx > d.peek * 1.15) return "half";
    if (heightPx > d.closed + 40) return "peek";
    return "peek";
  }

  let best: SheetSnap = "peek";
  let bestDist = Infinity;
  for (const s of order) {
    const h = s === "closed" ? 0 : d[s];
    const dist = Math.abs(heightPx - h);
    if (dist < bestDist) {
      bestDist = dist;
      best = s;
    }
  }
  return best;
}

export function useSheetGesture(
  snap: SheetSnap,
  onSnap: (s: SheetSnap) => void,
  opts?: { allowFull?: boolean; onClose?: () => void },
) {
  const allowFull = opts?.allowFull !== false;
  const onClose = opts?.onClose;

  const sheetRef = useRef<HTMLElement | null>(null);
  const startY = useRef(0);
  const startHeightPx = useRef(0);
  const startSnap = useRef(snap);
  const grabberTap = useRef(false);
  const dragging = useRef(false);
  const samples = useRef<{ y: number; t: number }[]>([]);

  const [liveHeightPx, setLiveHeightPx] = useState<number | null>(null);
  const liveHeightRef = useRef<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const maxFullPx = () => detentHeightsPx().full;

  const commitSnap = useCallback(
    (next: SheetSnap) => {
      onSnap(next);
      if (next === "closed") onClose?.();
    },
    [onClose, onSnap],
  );

  const togglePeekHalf = useCallback(() => {
    if (snap === "full") commitSnap("half");
    else if (snap === "half") commitSnap("peek");
    else commitSnap("half");
  }, [commitSnap, snap]);

  const settleStyle: CSSProperties = {
    transition: `height ${TRANSITION_MS}ms cubic-bezier(0.22, 1, 0.36, 1), max-height ${TRANSITION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`,
  };

  const sheetStyle: CSSProperties =
    liveHeightPx !== null
      ? {
          height: `${liveHeightPx}px`,
          maxHeight: `${liveHeightPx}px`,
          transition: "none",
        }
      : settleStyle;

  const onHeaderPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if ((e.target as HTMLElement).closest("button")) return;

      const header = e.currentTarget;
      const sheet = sheetRef.current;
      if (!sheet) return;

      dragging.current = true;
      setIsDragging(true);
      startY.current = e.clientY;
      startSnap.current = snap;
      grabberTap.current = Boolean((e.target as HTMLElement).closest(".grabber"));

      const h = sheet.getBoundingClientRect().height;
      startHeightPx.current = h > 0 ? h : heightForSnap(snap === "closed" ? "peek" : snap);
      samples.current = [{ y: e.clientY, t: performance.now() }];
      liveHeightRef.current = startHeightPx.current;
      setLiveHeightPx(startHeightPx.current);

      try {
        header.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    },
    [snap],
  );

  const onHeaderPointerMove = useCallback((e: ReactPointerEvent) => {
    if (!dragging.current) return;
    const now = performance.now();
    samples.current.push({ y: e.clientY, t: now });
    const cutoff = now - SAMPLE_MS;
    samples.current = samples.current.filter((s) => s.t >= cutoff);

    const dy = e.clientY - startY.current;
    const nextH = Math.max(0, Math.min(maxFullPx(), startHeightPx.current - dy));
    liveHeightRef.current = nextH;
    setLiveHeightPx(nextH);
  }, []);

  const onHeaderPointerUp = useCallback(
    (e: ReactPointerEvent) => {
      if (!dragging.current) return;
      dragging.current = false;
      setIsDragging(false);

      const dy = e.clientY - startY.current;
      const now = performance.now();
      const buf = samples.current.filter((s) => s.t >= now - SAMPLE_MS);
      let vy = 0;
      if (buf.length >= 2) {
        const a = buf[0];
        const b = buf[buf.length - 1];
        const dt = Math.max(1, b.t - a.t);
        vy = (b.y - a.y) / dt;
      }

      const releaseH =
        liveHeightRef.current ??
        Math.max(0, Math.min(maxFullPx(), startHeightPx.current - dy));

      liveHeightRef.current = null;
      setLiveHeightPx(null);

      if (grabberTap.current && Math.abs(dy) < TAP_DY) {
        togglePeekHalf();
        return;
      }

      const target = pickSnapFromRelease(releaseH, vy, allowFull);
      commitSnap(target);
    },
    [allowFull, commitSnap, togglePeekHalf],
  );

  return {
    sheetRef,
    sheetStyle,
    isDragging,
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
  if (snap === "closed") return "sheet-snap-peek";
  return `sheet-snap-${snap}`;
}

export function useSheetSnapState(initial: SheetSnap = "closed") {
  const [snap, setSnap] = useState<SheetSnap>(initial);
  return [snap, setSnap] as const;
}