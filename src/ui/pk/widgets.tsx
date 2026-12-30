import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePkLayout, type FloatRect, type LayoutStore } from "./layout";

export type Tone = "blue" | "green" | "amber" | "purple" | "pink" | "red" | "grey";

/** A workspace panel: titled, collapsible (remembered), with the section's colour as an accent. */
export function PkPanel({ id, title, tone = "blue", actions, children, className, fill }: { id: string; title: ReactNode; tone?: Tone; actions?: ReactNode; children: ReactNode; className?: string; fill?: boolean }) {
  const [lay, store] = usePkLayout();
  const closed = !!lay.collapsed[id]; const fl = lay.floating[id];
  const name = typeof title === "string" ? title : id;
  const head = (floating: boolean) => (
    <header className="pkx-panel-head" onPointerDown={floating ? (e) => startDrag(e, id, fl!, store) : undefined}>
      {!floating && <button className="pkx-collapse" aria-expanded={!closed} aria-label={`${closed ? "Expand" : "Collapse"} ${name}`} onClick={() => store.toggleCollapsed(id)}>{closed ? "▸" : "▾"}</button>}
      <h3>{title}</h3>
      <span className="pkx-grow" />
      {(!closed || floating) && actions}
      <button className="pkx-collapse" aria-label={floating ? `Dock ${name} back into the workspace` : `Detach ${name} into a floating window`} title={floating ? "Dock back into the workspace" : "Detach into a floating, resizable window"} onPointerDown={(e) => e.stopPropagation()}
        onClick={() => store.setFloating(id, floating ? null : { x: 60 + Object.keys(lay.floating).length * 28, y: 60 + Object.keys(lay.floating).length * 28, w: 460, h: 320 })}>{floating ? "⤓" : "⧉"}</button>
    </header>
  );
  if (fl) {
    const host = typeof document !== "undefined" ? document.querySelector(".pkx") : null;
    return (
      <>
        <section className={`pkx-panel tone-${tone} closed pkx-docked-stub`} aria-label={`${name} (floating)`} data-panel={id}><header className="pkx-panel-head"><h3>{title}</h3><span className="pkx-grow" /><small className="hint">floating</small>
          <button className="pkx-collapse" aria-label={`Dock ${name} back into the workspace`} onClick={() => store.setFloating(id, null)}>⤓</button></header></section>
        {host && createPortal(
          <section className={`pkx-panel pkx-float tone-${tone} ${className ?? ""}`} aria-label={name} data-panel={id} data-floating="true" style={{ left: fl.x, top: fl.y, width: fl.w, height: fl.h }} ref={(el) => watchSize(el, id, store)}>
            {head(true)}<div className="pkx-panel-body">{children}</div>
          </section>, host)}
      </>
    );
  }
  return (
    <section className={`pkx-panel tone-${tone} ${closed ? "closed" : ""} ${fill ? "fill" : ""} ${className ?? ""}`} aria-label={name} data-panel={id}>
      {head(false)}
      {!closed && <div className="pkx-panel-body">{children}</div>}
    </section>
  );
}

/** Drag a floating panel by its header; the rectangle is kept inside the workspace and remembered. */
function startDrag(e: React.PointerEvent, id: string, r: FloatRect, store: LayoutStore): void {
  if ((e.target as HTMLElement).closest("button,select,input,a")) return;
  const sx = e.clientX, sy = e.clientY; const host = document.querySelector(".pkx") as HTMLElement | null; const max = host ? { w: host.clientWidth, h: host.clientHeight } : { w: 4000, h: 3000 };
  const move = (ev: PointerEvent) => store.setFloating(id, { ...r, x: Math.max(0, Math.min(max.w - 80, r.x + ev.clientX - sx)), y: Math.max(0, Math.min(max.h - 40, r.y + ev.clientY - sy)) });
  const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); e.preventDefault();
}
/** CSS resize handle → remember the new size when the pointer is released. */
const watching = new WeakSet<HTMLElement>();
function watchSize(el: HTMLElement | null, id: string, store: LayoutStore): void {
  if (!el || watching.has(el)) return; watching.add(el);
  el.addEventListener("pointerup", () => { const cur = store.get().floating[id]; const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight); if (cur && (Math.abs(cur.w - w) > 1 || Math.abs(cur.h - h) > 1)) store.setFloating(id, { ...cur, w, h }); });
}

/** Drag handle between two regions. Reports the pixel delta while dragging; keyboard arrows nudge by 16px. */
export function Resizer({ axis, onDelta, label }: { axis: "x" | "y"; onDelta: (d: number) => void; label: string }) {
  const start = useRef<number | null>(null);
  const move = useCallback((e: PointerEvent) => { if (start.current === null) return; const p = axis === "x" ? e.clientX : e.clientY; onDelta(p - start.current); start.current = p; }, [axis, onDelta]);
  const up = useCallback(() => { start.current = null; window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); }, [move]);
  useEffect(() => () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); }, [move, up]);
  return <div className={`pkx-resizer ${axis}`} role="separator" aria-orientation={axis === "x" ? "vertical" : "horizontal"} aria-label={label} tabIndex={0}
    onPointerDown={(e) => { start.current = axis === "x" ? e.clientX : e.clientY; window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); e.preventDefault(); }}
    onKeyDown={(e) => { const k = axis === "x" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"]; if (e.key === k[0]) { onDelta(-16); e.preventDefault(); } else if (e.key === k[1]) { onDelta(16); e.preventDefault(); } }} />;
}

/** Rotary control 0..1. Drag up/down, wheel, or arrow keys; double-click resets. A real <input type=range> underneath for assistive tech. */
export function Knob({ label, value, onChange, tone = "blue", format, def, size = 38 }: { label: string; value: number; onChange: (v: number) => void; tone?: Tone; format?: (v: number) => string; def?: number; size?: number }) {
  const drag = useRef<{ y: number; v: number } | null>(null);
  const v = Math.max(0, Math.min(1, value));
  const ang = -135 + v * 270;
  const r = size / 2 - 4;
  const pt = (a: number) => { const t = ((a - 90) * Math.PI) / 180; return [size / 2 + r * Math.cos(t), size / 2 + r * Math.sin(t)] as const; };
  const arc = (a0: number, a1: number) => { const [x0, y0] = pt(a0), [x1, y1] = pt(a1); return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
  const [px, py] = pt(ang);
  return (
    <div className={`pkx-knob tone-${tone}`} title={`${label}: ${format ? format(v) : Math.round(v * 100) + "%"} (drag, scroll or arrow keys; double-click resets)`}>
      <svg width={size} height={size} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}
        onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); drag.current = { y: e.clientY, v }; }}
        onPointerMove={(e) => { if (!drag.current) return; onChange(Math.max(0, Math.min(1, drag.current.v + (drag.current.y - e.clientY) / 140))); }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
        onWheel={(e) => { onChange(Math.max(0, Math.min(1, v - Math.sign(e.deltaY) * 0.03))); }}
        onDoubleClick={() => { if (def !== undefined) onChange(def); }}
        onKeyDown={(e) => { const d = e.shiftKey ? 0.1 : 0.02; if (e.key === "ArrowUp" || e.key === "ArrowRight") { onChange(Math.min(1, v + d)); e.preventDefault(); } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") { onChange(Math.max(0, v - d)); e.preventDefault(); } }}>
        <path d={arc(-135, 135)} className="trk" fill="none" strokeWidth={3} strokeLinecap="round" />
        {v > 0.004 && <path d={arc(-135, ang)} className="val" fill="none" strokeWidth={3} strokeLinecap="round" />}
        <line x1={size / 2} y1={size / 2} x2={px} y2={py} className="ptr" strokeWidth={2} strokeLinecap="round" />
      </svg>
      <span className="lbl">{label}</span><span className="num">{format ? format(v) : `${Math.round(v * 100)}%`}</span>
    </div>
  );
}

/** Vertical fader 0..1. */
export function VFader({ value, onChange, label, height = 90 }: { value: number; onChange: (v: number) => void; label: string; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const set = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); onChange(Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height))); };
  const v = Math.max(0, Math.min(1, value));
  return (
    <div ref={ref} className="pkx-fader" style={{ height }} role="slider" tabIndex={0} aria-label={label} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}
      onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); set(e); }} onPointerMove={(e) => { if (e.buttons) set(e); }}
      onWheel={(e) => onChange(Math.max(0, Math.min(1, v - Math.sign(e.deltaY) * 0.03)))}
      onKeyDown={(e) => { const d = e.shiftKey ? 0.1 : 0.02; if (e.key === "ArrowUp") { onChange(Math.min(1, v + d)); e.preventDefault(); } else if (e.key === "ArrowDown") { onChange(Math.max(0, v - d)); e.preventDefault(); } }}>
      <i className="fill" style={{ height: `${v * 100}%` }} /><b className="cap" style={{ bottom: `calc(${v * 100}% - 5px)` }} />
    </div>
  );
}

/** Level bar. `value` is a real measured peak 0..1 supplied by the caller. */
export function LevelBar({ value, clip, height = 90 }: { value: number; clip?: boolean; height?: number }) {
  const db = value > 0.0005 ? Math.max(-60, 20 * Math.log10(value)) : -60;
  const pct = Math.max(0, Math.min(1, (db + 60) / 60));
  return <div className={`pkx-meter ${clip ? "clip" : ""}`} style={{ height }} role="meter" aria-label="Level" aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.round(db)}><i style={{ height: `${pct * 100}%` }} /></div>;
}

/** Re-render on an interval (meters, beat position). */
export function useInterval(ms: number): number {
  const [n, set] = useState(0);
  useEffect(() => { const id = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(id); }, [ms]);
  return n;
}

export function Seg<T extends string>({ value, options, onChange, label, tone }: { value: T; options: { id: T; label: string; title?: string }[]; onChange: (v: T) => void; label: string; tone?: Tone }) {
  return <div className={`pkx-seg ${tone ? `tone-${tone}` : ""}`} role="radiogroup" aria-label={label}>{options.map((o) => <button key={o.id} role="radio" aria-checked={value === o.id} title={o.title} className={value === o.id ? "on" : ""} onClick={() => onChange(o.id)}>{o.label}</button>)}</div>;
}

export const grid = (cols: string): CSSProperties => ({ display: "grid", gridTemplateColumns: cols, gap: 10, alignItems: "start" });
