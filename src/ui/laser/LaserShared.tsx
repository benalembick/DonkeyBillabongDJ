/** Shared Laser Studio UI: numeric fields that commit on blur, the rehearsal (music) bar, animated effect thumbnails, stand-in resolver. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useApp, useLibraryState } from "../context";
import type { EffectDoc } from "../../laser/effects/model";
import { evaluateEffect } from "../../laser/effects/evaluator";
import { drawState } from "../../laser/effects/render";
import { ThumbnailScheduler, type ThumbMode } from "../../laser/thumbnails";
import type { LaserStudio } from "../../laser/LaserStudio";
import type { LaserPath } from "../../laser/patterns";

/** Fixture slots draw nothing unless the operator chose an approximate virtual stand-in. */
export function standInResolver(studio: LaserStudio): (ref: string) => string | LaserPath[] | null {
  return (ref) => {
    if (ref.startsWith("virtual/")) return studio.tracedShape(studio.selectedProfileId(), ref) ?? ref; // the laser's own version when one is chosen
    const [profileId] = ref.split("#");
    const traced = studio.tracedShape(profileId, ref);
    if (traced) return traced;
    const v = studio.views(profileId).find((x) => x.entry.id === ref);
    return v?.meta.observed?.virtualApproximation ?? null;
  };
}

/** A number input that edits a local draft and commits on blur / Enter — one undo step per edit, not per keystroke. */
export function Num({ value, onCommit, min, max, step = 0.01, label, width = 70, disabled, title }: { value: number; onCommit: (v: number) => void; min?: number; max?: number; step?: number; label?: string; width?: number; disabled?: boolean; title?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => { if (draft === null) return; const v = Number(draft); setDraft(null); if (Number.isFinite(v) && v !== value) onCommit(min !== undefined && max !== undefined ? Math.max(min, Math.min(max, v)) : v); };
  const shown = draft ?? String(Math.round(value * 1000) / 1000);
  const input = <input type="number" style={{ width }} min={min} max={max} step={step} value={shown} disabled={disabled} title={title} aria-label={label} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setDraft(null); }} />;
  return label ? <label className="ls-num">{label}{input}</label> : input;
}

export function useStudioChange(subscribe: (cb: () => void) => () => void): void {
  const [, set] = useState(0);
  useEffect(() => subscribe(() => set((x) => x + 1)), [subscribe]);
}

// ───────────── thumbnails ─────────────
let scheduler: ThumbnailScheduler | null = null;
export function thumbScheduler(): ThumbnailScheduler {
  if (!scheduler) {
    scheduler = new ThumbnailScheduler({ raf: (cb) => requestAnimationFrame(cb), caf: (h) => cancelAnimationFrame(h), hidden: () => typeof document !== "undefined" && document.hidden });
    try { const m = localStorage.getItem("dbdj.laser.thumbs") as ThumbMode | null; if (m === "static" || m === "hover" || m === "visible") scheduler.setMode(m); } catch { /* default */ }
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => scheduler?.setActive(!document.hidden));
  }
  return scheduler;
}
export function setThumbMode(m: ThumbMode): void { thumbScheduler().setMode(m); try { localStorage.setItem("dbdj.laser.thumbs", m); } catch { /* ignore */ } }

export function drawEffectCanvas(c: HTMLCanvasElement, e: EffectDoc, seconds: number, resolve: (r: string) => string | LaserPath[] | null): void {
  const g = c.getContext("2d"); if (!g) return;
  const W = c.width;
  g.fillStyle = "#0b0d12"; g.fillRect(0, 0, W, W);
  const st = evaluateEffect(e, { seconds, bpm: e.previewBpm });
  const paths = drawState(st, resolve);
  g.strokeStyle = typeof st.params.colour === "string" ? st.params.colour : "#40ff70"; g.lineWidth = Math.max(1.2, W / 48); g.lineJoin = "round"; g.lineCap = "round";
  for (const p of paths) { if (!p.pts.length) continue; g.beginPath(); p.pts.forEach(([x, y], i) => { const X = ((x + 1) / 2) * W, Y = ((1 - y) / 2) * W; if (i) g.lineTo(X, Y); else g.moveTo(X, Y); }); if (p.closed) g.closePath(); g.stroke(); }
}
/** Seconds of a representative still frame (a third into the effect) for static thumbnails. */
export function stillSeconds(e: EffectDoc): number { const per = e.timing.mode === "time" ? 1 : e.timing.mode === "beats" ? 60 / e.previewBpm : e.timing.mode === "bars" ? 240 / e.previewBpm : 1920 / e.previewBpm; return e.timing.duration * per * 0.35; }

export function EffectThumb({ effect, size = 72, resolve }: { effect: EffectDoc; size?: number; resolve: (r: string) => string | LaserPath[] | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const eff = useRef(effect); eff.current = effect;
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const sch = thumbScheduler();
    const id = `${effect.id}:${Math.random().toString(36).slice(2, 7)}`;
    const un = sch.register({ id, visible: false, hover: false, draw: (t) => drawEffectCanvas(c, eff.current, t === 0 ? stillSeconds(eff.current) : t, resolve) });
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") { io = new IntersectionObserver((en) => sch.update(id, { visible: en[0]?.isIntersecting ?? false })); io.observe(c); } else sch.update(id, { visible: true });
    const enter = () => sch.update(id, { hover: true }), leave = () => { sch.update(id, { hover: false }); drawEffectCanvas(c, eff.current, stillSeconds(eff.current), resolve); };
    c.addEventListener("pointerenter", enter); c.addEventListener("pointerleave", leave);
    return () => { un(); io?.disconnect(); c.removeEventListener("pointerenter", enter); c.removeEventListener("pointerleave", leave); };
  }, [effect.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const c = ref.current; if (c) drawEffectCanvas(c, effect, stillSeconds(effect), resolve); }, [effect, resolve]);
  return <canvas ref={ref} width={size * 2} height={size * 2} style={{ width: size, height: size }} className="ls-thumb" aria-hidden="true" />;
}

// ───────────── rehearsal (music) bar ─────────────
export function useRehearsal() {
  const { laserRehearsal: r } = useApp();
  const state = useSyncExternalStore((cb) => r.on("change", cb), () => r.getState());
  return { r, state };
}
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function RehearsalBar({ compact = false }: { compact?: boolean }) {
  const { r, state } = useRehearsal();
  const lib = useLibraryState();
  const tracks = useMemo(() => lib.tracks.filter((t) => t.source === "local" && !t.unavailableReason), [lib.tracks]);
  const [ref, setRef] = useState("");
  const [pos, setPos] = useState(0);
  useEffect(() => { let id = 0; const loop = () => { setPos(r.position()); id = requestAnimationFrame(loop); }; if (state.playing) id = requestAnimationFrame(loop); else setPos(r.position()); return () => cancelAnimationFrame(id); }, [r, state.playing, state.status]);
  const mt = r.timing(pos);
  return (
    <div className="ls-rehearsal" role="group" aria-label="Rehearsal playback">
      <span className="ls-chip" title="Rehearsal plays on the speakers-only reference channel. It never uses or changes a DJ deck.">REHEARSAL · not a deck</span>
      {!compact && <select value={ref} onChange={(e) => setRef(e.target.value)} aria-label="Rehearsal track"><option value="">Choose a library track…</option>{tracks.map((t) => <option key={t.ref} value={t.ref}>{t.artist ? `${t.artist} — ` : ""}{t.title}</option>)}</select>}
      {!compact && <button disabled={!ref} onClick={() => { const t = tracks.find((x) => x.ref === ref); if (t) void r.load({ ref: t.ref, trackId: t.trackId, title: t.title, artist: t.artist, bpm: t.bpm, durationMs: t.durationMs }); }}>Load</button>}
      <button onClick={() => r.useSynthetic(state.grid?.bpm ?? 120, state.duration > 1 ? state.duration : 240)} title="No audio — a tempo-only clock for rehearsing without a track">Simulated clock</button>
      <button disabled={state.status !== "ready"} onClick={() => (state.playing ? r.pause() : void r.play())}>{state.playing ? "Pause" : "Play"}</button>
      <button disabled={state.status !== "ready"} onClick={() => r.stop()}>Stop</button>
      <button disabled={state.status !== "ready"} onClick={() => r.seek(0)}>Restart</button>
      <label><input type="checkbox" checked={state.loop.enabled} disabled={state.status !== "ready"} onChange={(e) => r.setLoop(e.target.checked ? { enabled: true, start: Math.max(0, pos - 0.001), end: Math.min(state.duration, pos + 16 * 60 / (state.grid?.bpm ?? 120)) } : { enabled: false })} /> Loop 16 beats</label>
      {state.status === "ready" && <input type="range" min={0} max={Math.max(1, state.duration)} step={0.01} value={pos} aria-label="Position" style={{ flex: 1, minWidth: 120 }} onChange={(e) => r.seek(Number(e.target.value))} />}
      <span className="ls-time">{fmt(pos)} / {fmt(state.duration)}</span>
      <span className="ls-time" title={state.grid ? `Tempo source: ${state.grid.source}` : "No tempo"}>{state.grid ? `${state.grid.bpm.toFixed(1)} BPM · ${state.grid.source}${mt.reliable ? "" : " (not beat-exact)"}` : "no tempo"}</span>
      <Num value={state.manualBpm ?? state.grid?.bpm ?? 120} min={40} max={240} step={0.1} label="BPM" width={64} onCommit={(v) => r.setManualBpm(v)} title="Manual BPM — used when no beat grid is available" />
      <span className="ls-time">bar {state.grid ? Math.floor(mt.bar) + 1 : "–"} · beat {state.grid ? mt.beatInBar + 1 : "–"}</span>
      {state.error && <span className="ls-warn" role="alert">{state.error}</span>}
      {!compact && <small className="ls-note">{state.message}. Constant tempo, 4/4 only.</small>}
    </div>
  );
}

// ───────────── export text (clipboard may be denied; the text stays selectable on screen) ─────────────
export async function copyText(text: string): Promise<boolean> { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } }
export function ExportBox({ title, text, onClose }: { title: string; text: string; onClose: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div className="ls-exportbox" role="region" aria-label={title}>
      <div className="ls-row"><b>{title}</b>
        <button onClick={() => void copyText(text).then(setCopied)}>Copy to clipboard</button>
        <button onClick={onClose}>Close</button>
        {copied === true && <span className="ls-note" role="status">Copied.</span>}
        {copied === false && <span className="ls-warn" role="status">The clipboard is unavailable — select the text below and copy it manually.</span>}
      </div>
      <textarea readOnly rows={6} value={text} aria-label={`${title} text`} onFocus={(e) => e.currentTarget.select()} />
    </div>
  );
}

/** LS5: put every patched laser on the active Virtual Stage (if missing) and open the floating stage window. Returns a status line. */
export function showLasersOnStage(stage: { addPatchedToActive(ids: string[]): number; setDemoOpen(open: boolean): void }, studio: LaserStudio): string {
  const ids = studio.liveDriver().fixtures().map((f) => f.id);
  if (ids.length === 0) { stage.setDemoOpen(true); return "Stage window opened. No laser is patched yet (Lighting → Fixtures & Patch)."; }
  const added = stage.addPatchedToActive(ids);
  stage.setDemoOpen(true);
  return added ? `Stage window opened; ${added} laser${added === 1 ? "" : "s"} added to the stage. It follows the real DMX output.` : "Stage window opened. The lasers are already on the stage; it follows the real DMX output.";
}
