import type { CSSProperties } from "react";

interface Props {
  /** Radians: 3D camera azimuth; 2D arrival uses flip bearing. */
  bearingRad: number;
  onReset: () => void;
  variant: "mobile" | "desktop";
  hidden?: boolean;
}

export function CompassRose({ bearingRad, onReset, variant, hidden }: Props) {
  const deg = (-bearingRad * 180) / Math.PI + 180;
  const style: CSSProperties =
    variant === "mobile"
      ? { bottom: 76, right: 12, position: "fixed", zIndex: 18 }
      : { bottom: 20, right: 16, position: "fixed", zIndex: 18 };

  if (hidden) return null;

  return (
    <button
      type="button"
      className="compass-rose glass"
      aria-label="Reset to arrival orientation"
      onClick={onReset}
      style={style}
      data-hud="compass"
    >
      <span className="compass-n">N</span>
      <span className="compass-arrow" style={{ transform: `rotate(${deg}deg)` }} aria-hidden />
    </button>
  );
}