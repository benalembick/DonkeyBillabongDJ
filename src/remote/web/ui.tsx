/** Small touch primitives + hooks shared by the remote screens. */
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Capability } from "../protocol";
import type { ClientState, RemoteClient } from "./client";
import { classify, type LayoutMode } from "./layout";
import { prefsStore, type Prefs } from "./prefs";

export const ClientCtx = createContext<RemoteClient | null>(null);
export const useClient = (): RemoteClient => { const c = useContext(ClientCtx); if (!c) throw new Error("client missing"); return c; };
export function useRemote(): ClientState { const c = useClient(); return useSyncExternalStore(c.subscribe, c.getState); }
export function useCan(cap: Capability): boolean { const c = useClient(); useRemote(); return c.canControl(cap); }

export function useViewport() {
  const [v, setV] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const f = () => setV({ w: innerWidth, h: innerHeight });
    addEventListener("resize", f); addEventListener("orientationchange", f);
    return () => { removeEventListener("resize", f); removeEventListener("orientationchange", f); };
  }, []);
  return { ...v, portrait: v.h >= v.w, phoneLandscape: v.w > v.h && v.h < 520 };
}

export function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const p = useSyncExternalStore(prefsStore.subscribe, prefsStore.get);
  return [p, (patch) => prefsStore.set(patch)];
}

/** The current layout class, recomputed on resize / rotation. */
export function useLayoutMode(): LayoutMode {
  const vp = useViewport();
  const fine = typeof matchMedia === "function" && matchMedia("(pointer:fine)").matches;
  return classify(vp.w, vp.h, fine);
}

/** Re-render every animation frame while mounted (playheads and meters only; never the whole app). */
export function useFrame(fn: () => void): void {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => { let id = 0; const loop = () => { ref.current(); id = requestAnimationFrame(loop); }; id = requestAnimationFrame(loop); return () => cancelAnimationFrame(id); }, []);
}

export const fmtTime = (s: number): string => { if (!Number.isFinite(s) || s < 0) s = 0; const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`; };

interface SliderProps { value: number; onChange: (v: number) => void; onEnd: (v: number) => void; vertical?: boolean; disabled?: boolean; label: string; center?: boolean; color?: string; className?: string; text?: string }
/** Pointer-driven slider: stays under the finger while dragging, ignores host echoes until released. */
export function Slider({ value, onChange, onEnd, vertical, disabled, label, center, color, className = "", text }: SliderProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const val = (e: React.PointerEvent): number => {
    const r = ref.current!.getBoundingClientRect();
    let v = vertical ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    v = Math.min(1, Math.max(0, v));
    if (center && Math.abs(v - 0.5) < 0.03) v = 0.5;
    return v;
  };
  const shown = drag ?? value;
  // Horizontal sliders sit on scrolling pages: a touch that starts away from the thumb only engages after a deliberate
  // sideways move, and the page may take a vertical swipe (touch-action: pan-y), so scrolling never moves a control.
  const pend = useRef<{ x: number; y: number } | null>(null);
  const engage = (e: React.PointerEvent) => { const v = val(e); setDrag(v); onChange(v); };
  return (
    <div ref={ref} role="slider" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(shown * 100)} aria-valuetext={text ?? `${Math.round(shown * 100)} percent`} aria-orientation={vertical ? "vertical" : "horizontal"} aria-disabled={disabled} tabIndex={disabled ? -1 : 0}
      className={`slider ${vertical ? "v" : "h"} ${disabled ? "off" : ""} ${drag !== null ? "drag" : ""} ${className}`} style={color ? ({ "--c": color } as React.CSSProperties) : undefined}
      onPointerDown={(e) => {
        if (disabled) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        if (!vertical) {
          const r = ref.current!.getBoundingClientRect();
          if (Math.abs(e.clientX - (r.left + shown * r.width)) > 26) { pend.current = { x: e.clientX, y: e.clientY }; return; }
        }
        engage(e);
      }}
      onPointerMove={(e) => {
        if (pend.current) {
          const dx = Math.abs(e.clientX - pend.current.x), dy = Math.abs(e.clientY - pend.current.y);
          if (dx > 8 && dx > dy) { pend.current = null; engage(e); }
          return;
        }
        if (drag === null) return; const v = val(e); setDrag(v); onChange(v);
      }}
      onPointerUp={(e) => { pend.current = null; if (drag === null) return; const v = val(e); setDrag(null); onEnd(v); }}
      onPointerCancel={() => { pend.current = null; if (drag !== null) { onEnd(drag); setDrag(null); } }}
      onKeyDown={(e) => { if (disabled) return; const step = e.key === "ArrowUp" || e.key === "ArrowRight" ? 0.02 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -0.02 : e.key === "PageUp" ? 0.1 : e.key === "PageDown" ? -0.1 : 0; if (step) { e.preventDefault(); const v = Math.min(1, Math.max(0, value + step)); onChange(v); onEnd(v); } }}>
      <div className="track" />
      {center && <div className="detent" />}
      <div className="fill" style={vertical ? { height: `${shown * 100}%` } : center ? { left: `${Math.min(shown, 0.5) * 100}%`, width: `${Math.abs(shown - 0.5) * 100}%` } : { width: `${shown * 100}%` }} />
      <div className="thumb" style={vertical ? { bottom: `${shown * 100}%` } : { left: `${shown * 100}%` }} />
      {text && <span className="stext">{text}</span>}
    </div>
  );
}

/** Button that sends 1 on press and 0 on release (CUE, hot cues): the host also releases it if the phone disappears. */
export function HoldButton({ action, className = "", children, disabled, style, title }: { action: string; className?: string; children: ReactNode; disabled?: boolean; style?: React.CSSProperties; title?: string }) {
  const c = useClient();
  const [down, setDown] = useState(false);
  const end = () => { if (down) { setDown(false); c.release(action); } };
  return (
    <button className={`${className} ${down ? "down" : ""}`} disabled={disabled} style={style} title={title}
      onPointerDown={(e) => { if (disabled) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setDown(true); c.press(action); }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onContextMenu={(e) => e.preventDefault()}>
      {children}
    </button>
  );
}

export function Toast({ text }: { text: string | null }) { return text ? <div className="toast" role="status">{text}</div> : null; }
export function useToast(): [string | null, (t: string) => void] {
  const [t, setT] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  return [t, (x: string) => { setT(x); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setT(null), 3200); }];
}

export function Art({ id, size = 56, label }: { id: string | null; size?: number; label?: string }) {
  const [bad, setBad] = useState(false);
  return id && !bad
    ? <img className="art" width={size} height={size} src={`/api/art/${id}`} alt="" loading="lazy" onError={() => setBad(true)} />
    : <div className="art blank" style={{ width: size, height: size }} aria-hidden>{label ?? "♪"}</div>;
}
