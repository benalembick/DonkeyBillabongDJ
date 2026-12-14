import { useRef } from "react";

/**
 * Vertical drag handle between library panels. Drag, or focus it and use ←/→ (Shift = larger step,
 * Home/End = limits). `grow` says which way increases the panel it resizes: "right" for the left
 * sidebar (drag right = wider), "left" for the right-hand queue (drag left = wider).
 */
export function ResizeHandle({ label, value, min, max, grow, onChange, onDoubleClick }: { label: string; value: number; min: number; max: number; grow: "right" | "left"; onChange: (width: number) => void; onDoubleClick?: () => void }) {
  const drag = useRef<{ x: number; start: number } | null>(null);
  const clamp = (n: number) => Math.round(Math.min(max, Math.max(min, n)));
  return (
    <div
      className="library-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      title={`${label} — drag, or use the arrow keys${onDoubleClick ? " · double-click to reset" : ""}`}
      onDoubleClick={onDoubleClick}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, start: value };
        document.body.classList.add("library-resizing");
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        onChange(clamp(d.start + (grow === "right" ? dx : -dx)));
      }}
      onPointerUp={(e) => {
        drag.current = null;
        document.body.classList.remove("library-resizing");
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={() => { drag.current = null; document.body.classList.remove("library-resizing"); }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 12, sign = grow === "right" ? 1 : -1;
        if (e.key === "ArrowRight") onChange(clamp(value + sign * step));
        else if (e.key === "ArrowLeft") onChange(clamp(value - sign * step));
        else if (e.key === "Home") onChange(min);
        else if (e.key === "End") onChange(max);
        else return;
        e.preventDefault();
      }}
    />
  );
}
