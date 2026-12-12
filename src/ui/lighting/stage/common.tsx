/** Small shared pieces for the Phase 2B stage dialogs. */
import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { StageImagePoint } from "../../../lighting/stage/types";

export const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function StageDialog({ title, subtitle, close, closeLabel = "Close", children, wide }: { title: string; subtitle?: string; close: () => void; closeLabel?: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="capture-wizard" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`l9-dialog${wide ? " wide" : ""}`} ref={ref} tabIndex={-1}>
        <header>
          <div><b>{title}</b>{subtitle && <span>{subtitle}</span>}</div>
          <button onClick={close}>{closeLabel}</button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function NumberField({ label, value, onChange, step = .1, min, max }: { label: string; value: number; onChange: (value: number) => void; step?: number; min?: number; max?: number }) {
  return <label>{label}<input type="number" step={step} min={min} max={max} value={Number.isFinite(value) ? Math.round(value * 1000) / 1000 : ""} onChange={(e) => { const n = Number(e.target.value); if (e.target.value !== "" && Number.isFinite(n)) onChange(n); }} /></label>;
}

/**
 * An image with a normalised (0..1) SVG overlay. Children draw in a 1000×1000 space; pointer events are
 * reported as normalised points.
 */
export function PhotoCanvas({ src, aspect, opacity = 1, onDown, onMove, onUp, onDoubleClick, children }: {
  src: string | undefined;
  aspect: number;
  opacity?: number;
  onDown?: (point: StageImagePoint, event: ReactPointerEvent<SVGSVGElement>) => void;
  onMove?: (point: StageImagePoint, event: ReactPointerEvent<SVGSVGElement>) => void;
  onUp?: () => void;
  onDoubleClick?: () => void;
  children?: ReactNode;
}) {
  const point = (event: ReactPointerEvent<SVGSVGElement>): StageImagePoint => {
    const r = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (event.clientY - r.top) / r.height)) };
  };
  return (
    <div className="l9-photo-frame">
      <div className="l9-photo" style={{ aspectRatio: String(aspect), width: `min(100%, calc(var(--l9-photo-height, 52vh) * ${aspect}))` }}>
        <img src={src} alt="Reference" draggable={false} style={{ opacity }} />
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" onPointerDown={(e) => onDown?.(point(e), e)} onPointerMove={(e) => onMove?.(point(e), e)} onPointerUp={onUp} onDoubleClick={onDoubleClick}>
          {children}
        </svg>
      </div>
    </div>
  );
}

export const svgPoints = (points: StageImagePoint[]) => points.map((p) => `${p.x * 1000},${p.y * 1000}`).join(" ");
