/** Draw a polygon mask in the surface's own square: click to add, drag to move, double-click a point to delete. */
import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import { MAX_MASK_POINTS, type Pt } from "../../mapping/model";
import { mappingStore } from "../../mapping/store";

export const starterMask = (): Pt[] => [{ x: 0.5, y: 0.05 }, { x: 0.95, y: 0.4 }, { x: 0.78, y: 0.95 }, { x: 0.22, y: 0.95 }, { x: 0.05, y: 0.4 }];

export function MaskEditor({ points, onChange }: { points: Pt[]; onChange: (p: Pt[]) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef(-1);
  const at = (e: ReactPointerEvent): Pt => { const r = svg.current!.getBoundingClientRect(); const c = (v: number) => Math.max(0, Math.min(1, v)); return { x: c((e.clientX - r.left) / r.width), y: c((e.clientY - r.top) / r.height) }; };
  const insert = (p: Pt) => {
    if (points.length >= MAX_MASK_POINTS) return;
    // Put the new point into the nearest edge, so clicking refines the shape rather than tangling it.
    let best = points.length, d = Infinity;
    points.forEach((a, i) => { const b = points[(i + 1) % points.length]!; const dx = b.x - a.x, dy = b.y - a.y; const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))); const dist = Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t); if (dist < d) { d = dist; best = i + 1; } });
    const next = points.slice(); next.splice(best, 0, p); onChange(next);
  };
  return (
    <svg ref={svg} className="pm-mask" viewBox="0 0 100 100" aria-label="Polygon mask editor"
      onPointerDown={(e) => { if (e.target === svg.current || (e.target as Element).tagName === "polygon") insert(at(e)); }}
      onPointerMove={(e) => { if (drag.current >= 0) { const p = at(e); onChange(points.map((v, i) => (i === drag.current ? p : v))); } }}
      onPointerUp={() => { if (drag.current >= 0) mappingStore().end(); drag.current = -1; }}>
      <polygon points={points.map((p) => `${p.x * 100},${p.y * 100}`).join(" ")} />
      {points.map((p, i) => <circle key={i} cx={p.x * 100} cy={p.y * 100} r="4"
        onPointerDown={(e) => { e.stopPropagation(); mappingStore().begin(); drag.current = i; svg.current!.setPointerCapture(e.pointerId); }}
        onDoubleClick={() => { if (points.length > 3) onChange(points.filter((_, j) => j !== i)); }} />)}
    </svg>
  );
}
