/**
 * Waveforms (R3A). The host's own analysis, repacked and cached (see ../waveform.ts), drawn on Canvas 2D.
 *
 *  - OverviewWave : whole track, played/unplayed, cues, loop, planned Auto DJ transition; tap or drag to seek (guarded).
 *  - LiveWave     : smooth scrolling waveform with a fixed centre playhead, beat/bar/phrase grid, zoom (pinch, buttons).
 *  - WaveformSlot : a deck's waveform area for the single-deck, dual-deck and four-deck layouts.
 *
 * Playback position always comes from the host (client.position / wavePosition, smoothed by playhead.ts). Until the host
 * has analysed a track the basic playback progress bar is shown instead, so deck controls never move when a waveform arrives.
 * There is no second analysis engine here and no audio transfer. Dragging the live waveform scratches: the finger movement goes to the
 * host's own on-screen scratch (engine.beginScratch/scratchBy/endScratch), so the scratched sound is heard on the host and on Remote Audio.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { RemoteDeck } from "../protocol";
import { fmtTime, useCan, useClient, useFrame, usePrefs, useRemote } from "./ui";
import { useWave, type WaveState } from "./waveStore";
import { HOTCUE_FALLBACK, drawLive, drawOverview, type DrawCommon, type Marker, type Region } from "./waveDraw";
import { waveSched } from "./waveSched";
import { useScratch } from "./scratch";

export type WaveKind = "overview" | "live" | "dual" | "quad";
const deckVar = (i: number) => `var(--deck-${"abcd"[i] ?? "a"})`;
const ZOOMS = [4, 8, 16, 32] as const;
const HEIGHTS = { small: 34, medium: 48, large: 72 } as const;

/** Everything the canvas needs besides the clock: derived from the host's deck state only. */
function useView(d: RemoteDeck, w: WaveState): { common: Omit<DrawCommon, "w" | "h" | "dpr" | "pos" | "scrub">; sig: string } {
  const { remote } = useRemote();
  const plan = remote?.autodj.plan;
  const regions: Region[] = (plan?.regions ?? []).filter((r) => r.deck === d.index).map((r) => ({ start: r.start, end: r.end, role: r.role }));
  const cues: Marker[] = d.cues.filter((q) => q.time !== null).map((q) => ({ t: q.time as number, color: q.color ?? HOTCUE_FALLBACK[(q.n - 1) % 8] ?? "#ffc233", label: String(q.n) }));
  const grid = d.originalBpm && d.beatOffset !== null && d.grid !== "none" ? { bpm: d.originalBpm, first: d.beatOffset, phrase: d.phrase ?? null, reliable: d.grid !== "unreliable" && (d.gridConf ?? 2) >= 1.4 } : null;
  const common = { deck: d.index, wave: w.wave, duration: d.duration, grid, cues, loop: d.loop, regions, sections: w.wave?.sections ?? [], playing: d.playing, onAir: d.audible && d.playing };
  const sig = [d.track?.id, d.wave, d.duration, grid ? `${grid.bpm}|${grid.first}|${grid.phrase}|${grid.reliable}` : "-", cues.map((c) => `${c.t}${c.color}`).join(), d.loop ? `${d.loop.start}-${d.loop.end}` : "-", regions.map((r) => `${r.role}${r.start}${r.end}`).join(), d.playing, d.audible, w.wave ? "w" : "n"].join("~");
  return { common, sig };
}

/** A canvas that registers with the shared render loop and sizes itself (device pixel ratio capped at 2). */
function WaveCanvas({ height, paint, dep, label, className = "", onReady }: { height: number; paint: (g: CanvasRenderingContext2D, w: number, h: number, dpr: number, now: number) => boolean; dep: string; label: string; className?: string; onReady?: (el: HTMLCanvasElement) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useRef({ w: 0, h: height, dpr: 1 });
  const last = useRef("");
  const paintRef = useRef(paint); paintRef.current = paint;
  const depRef = useRef(dep); depRef.current = dep;
  useEffect(() => {
    const el = ref.current; if (!el) return;
    onReady?.(el);
    const g = el.getContext("2d"); if (!g) return;
    const fit = () => {
      const r = el.getBoundingClientRect(); const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (Math.abs(r.width - size.current.w) < 0.5 && size.current.dpr === dpr) return;
      size.current = { w: r.width, h: height, dpr };
      el.width = Math.max(1, Math.round(r.width * dpr)); el.height = Math.max(1, Math.round(height * dpr)); last.current = ""; waveSched.poke();
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null; ro?.observe(el);
    const off = waveSched.register({ el, draw: (now) => {
      const s = size.current; if (!s.w) return false;
      const wantsEveryFrame = paintRef.current(g, s.w, s.h, s.dpr, now);
      return wantsEveryFrame;
    } });
    return () => { off(); ro?.disconnect(); };
  }, [height, onReady]);
  useEffect(() => { last.current = ""; waveSched.poke(); }, [dep]);
  return <canvas ref={ref} className={`wcanvas ${className}`} style={{ height }} aria-label={label} role="img" />;
}

/** Hook: the "when did anything change" gate. Returns true when the canvas must repaint this frame. */
function useGate() {
  const k = useRef("");
  return useCallback((key: string) => { if (k.current === key) return false; k.current = key; return true; }, []);
}

// ── overview ──────────────────────────────────────────────────────────────────

function useSeek(d: RemoteDeck) {
  const c = useClient();
  const can = useCan("decks");
  const [prefs, setPrefs] = usePrefs();
  const [note, setNote] = useState<{ text: string; unlock?: boolean } | null>(null);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 4500); return () => clearTimeout(t); }, [note]);
  const ready = d.status === "ready" && d.duration > 0;
  const disabled = !can || !ready;
  const why = !can ? "This device cannot control decks" : !ready ? "Load a track first" : d.autoOwned ? `Auto DJ is controlling deck ${d.letter}` : d.playing && prefs.seekLock ? "Seeking a playing deck is locked" : "";
  const go = (frac: number): void => {
    if (disabled) return;
    if (d.autoOwned) { setNote({ text: `Auto DJ is controlling deck ${d.letter}. Pause Auto DJ to seek.` }); return; }
    if (d.playing && prefs.seekLock) { setNote({ text: `Deck ${d.letter} is playing. Seeking is locked.`, unlock: true }); return; }
    void c.bus(`deck${d.index + 1}.seek`, Math.min(1, Math.max(0, frac)), d.playing).then((r) => { if (!r.ok) setNote({ text: r.reason ?? "The host did not seek" }); });
  };
  return { disabled, why, go, note, setNote, unlock: () => { setPrefs({ seekLock: false }); setNote(null); } };
}

export function OverviewWave({ d, w, height, readOnly = false }: { d: RemoteDeck; w: WaveState; height?: number; /** Display only (Auto DJ monitor): no seeking. */ readOnly?: boolean }) {
  const c = useClient();
  const [prefs] = usePrefs();
  const { common, sig } = useView(d, w);
  const seek0 = useSeek(d);
  const seek = readOnly ? { ...seek0, disabled: true, why: "", note: null } : seek0;
  const h = height ?? HEIGHTS[prefs.waveHeight];
  const gate = useGate();
  const scrub = useRef<number | null>(null);
  const [scrubT, setScrubT] = useState<number | null>(null);
  const down = useRef<{ x: number; y: number; id: number; drag: boolean } | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const timing = prefs.waveTiming;
  const paint = (g: CanvasRenderingContext2D, W: number, H: number, dpr: number): boolean => {
    const pos = Math.min(d.duration || Infinity, c.wavePosition(d.index, timing));
    const px = d.duration ? Math.round((pos / d.duration) * W * dpr) : 0;
    if (!gate(`${sig}|${W}|${dpr}|${px}|${scrub.current ?? ""}|${H}`)) return false;
    drawOverview(g, { ...common, w: W, h: H, dpr, pos, scrub: scrub.current });
    return true;
  };
  const frac = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  const end = () => { down.current = null; scrub.current = null; setScrubT(null); };
  return (
    <div className="overview" ref={el}>
      <div className={`bar ${seek.disabled ? "off" : ""} ${seek.why ? "guarded" : ""}`} role="slider" tabIndex={seek.disabled ? -1 : 0} aria-label={`Seek deck ${d.letter}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(d.duration ? (c.position(d.index) / d.duration) * 100 : 0)} aria-disabled={seek.disabled} title={seek.why || undefined}
        onPointerDown={(e) => { if (seek.disabled) return; down.current = { x: e.clientX, y: e.clientY, id: e.pointerId, drag: false }; }}
        onPointerMove={(e) => {
          const s = down.current; if (!s || s.id !== e.pointerId) return;
          if (!s.drag && Math.abs(e.clientX - s.x) > 6 && Math.abs(e.clientX - s.x) > Math.abs(e.clientY - s.y)) { s.drag = true; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not capturable */ } }
          if (s.drag) { const f = frac(e); scrub.current = f * d.duration; setScrubT(scrub.current); waveSched.poke(); }
        }}
        onPointerUp={(e) => { const s = down.current; if (!s) return; const f = frac(e); end(); seek.go(f); }}
        onPointerCancel={end}
        onKeyDown={(e) => { if (seek.disabled) return; const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (dir && d.duration) { e.preventDefault(); seek.go(c.position(d.index) / d.duration + dir * 0.02); } }}>
        <WaveCanvas height={h} paint={paint} dep={`${sig}|${h}`} label={`Track overview, deck ${d.letter}`} className="ov" />
        {scrubT !== null && <span className="scrubtip">{fmtTime(scrubT)}</span>}
      </div>
      {seek.note && <div className="seeknote" role="status">{seek.note.text}{seek.note.unlock && <button className="ghost small" onClick={seek.unlock}>Unlock seeking</button>}</div>}
    </div>
  );
}

// ── live scrolling waveform ──────────────────────────────────────────────────

export function LiveWave({ d, w, height = 76, onZoom }: { d: RemoteDeck; w: WaveState; height?: number; onZoom?: (z: 4 | 8 | 16 | 32) => void }) {
  const c = useClient();
  const [prefs, setPrefs] = usePrefs();
  const { common, sig } = useView(d, w);
  const gate = useGate();
  const pointers = useRef(new Map<number, number>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const lastTap = useRef(0);
  const scr = useScratch(d);
  const drag = useRef<{ x: number; w: number; pos0: number; moved: boolean; last: number } | null>(null);
  const finishDrag = () => {
    const dg = drag.current; drag.current = null; if (!dg) return;
    scr.end();
    if (dg.moved) setTimeout(() => { scrub.current = null; waveSched.poke(); }, 200);
  };
  const scrub = useRef<number | null>(null);
  const zoom = prefs.waveZoom;
  const setZoom = (z: 4 | 8 | 16 | 32) => { if (z !== zoom) { setPrefs({ waveZoom: z }); onZoom?.(z); } };
  const paint = (g: CanvasRenderingContext2D, W: number, H: number, dpr: number): boolean => {
    const pos = scrub.current ?? c.wavePosition(d.index, prefs.waveTiming);
    const key = `${sig}|${W}|${H}|${dpr}|${zoom}|${d.rate}|${d.playing ? "p" : Math.round(pos * 50)}`;
    if (d.playing ? false : !gate(key)) return false;
    drawLive(g, { ...common, w: W, h: H, dpr, pos, zoomSec: zoom, rate: d.rate });
    return true;
  };
  const dist = () => { const v = [...pointers.current.values()]; return v.length === 2 ? Math.abs(v[0]! - v[1]!) : 0; };
  return (
    <div className="live" onWheel={(e) => { if (!e.ctrlKey && Math.abs(e.deltaY) < 4) return; const i = ZOOMS.indexOf(zoom); const n = ZOOMS[Math.max(0, Math.min(3, i + (e.deltaY > 0 ? 1 : -1)))]!; setZoom(n); }}
      onPointerDown={(e) => {
        pointers.current.set(e.pointerId, e.clientX);
        if (pointers.current.size === 2) { pinch.current = { dist: dist(), zoom }; finishDrag(); scrub.current = null; }
        else if (pointers.current.size === 1 && d.duration > 0) drag.current = { x: e.clientX, w: e.currentTarget.getBoundingClientRect().width || 1, pos0: c.position(d.index), moved: false, last: 0 };
        if (pointers.current.size === 2) { /* pinch */ } else if (e.timeStamp - lastTap.current < 320) { setZoom(8); lastTap.current = 0; } else lastTap.current = e.timeStamp;
      }}
      onPointerMove={(e) => {
        if (!pointers.current.has(e.pointerId)) return;
        pointers.current.set(e.pointerId, e.clientX);
        const dg = drag.current;
        if (dg && pointers.current.size === 1) {
          const dx = e.clientX - dg.x;
          if (!dg.moved && Math.abs(dx) > 6) {
            dg.moved = true; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
            dg.last = dx; scr.begin(); // host-guarded: never Auto DJ's decks; a playing deck needs Seek lock off
          }
          if (dg.moved) {
            // The waveform under the finger moves with it, like a record under your hand: dragging left plays forward.
            const span = zoom * Math.max(0.01, d.rate);
            scrub.current = Math.min(d.duration, Math.max(0, dg.pos0 - (dx / dg.w) * span));
            scr.add(-((dx - dg.last) / dg.w) * span); dg.last = dx;
            waveSched.poke();
          }
        }
        const p = pinch.current; if (!p || pointers.current.size !== 2 || p.dist < 10) return;
        const ratio = dist() / p.dist; // spreading fingers zooms IN (fewer seconds on screen)
        const want = p.zoom / ratio;
        const best = ZOOMS.reduce((a, b) => (Math.abs(Math.log(b / want)) < Math.abs(Math.log(a / want)) ? b : a));
        setZoom(best);
      }}
      onPointerUp={(e) => { pointers.current.delete(e.pointerId); if (pointers.current.size < 2) pinch.current = null; finishDrag(); }}
      onPointerCancel={(e) => { pointers.current.delete(e.pointerId); pinch.current = null; finishDrag(); }}>
      <WaveCanvas height={height} paint={paint} dep={`${sig}|${zoom}|${height}`} label={`Scrolling waveform, deck ${d.letter}, ${zoom} seconds`} className="lv" />
      {scr.note && <div className="seeknote" role="status">{scr.note.text}{scr.note.unlock && <button className="ghost small" onClick={scr.unlock}>Unlock</button>}</div>}
    </div>
  );
}

// ── readouts and controls ────────────────────────────────────────────────────

function Times({ d }: { d: RemoteDeck }) {
  const c = useClient();
  const time = useRef<HTMLSpanElement>(null), rem = useRef<HTMLSpanElement>(null);
  useFrame(() => {
    const pos = Math.min(d.duration, c.position(d.index));
    if (time.current) time.current.textContent = fmtTime(pos);
    if (rem.current) rem.current.textContent = `-${fmtTime(Math.max(0, d.duration - pos))}`;
  });
  return <div className="times"><span ref={time}>0:00</span><span className="muted">{fmtTime(d.duration)}</span><span ref={rem}>-0:00</span></div>;
}

/** Zoom, collapse, timing view and seek lock for the single-deck waveform. */
function WaveTools({ d, collapsed }: { d: RemoteDeck; collapsed: boolean }) {
  const c = useClient();
  const [prefs, setPrefs] = usePrefs();
  const delay = c.audioDelayS();
  const i = ZOOMS.indexOf(prefs.waveZoom);
  return (
    <div className="wtools" role="group" aria-label={`Waveform controls, deck ${d.letter}`}>
      <button className="ghost small" aria-label="Zoom out" disabled={collapsed || i >= 3} onClick={() => setPrefs({ waveZoom: ZOOMS[Math.min(3, i + 1)]! })}>−</button>
      <span className="muted small zoomlbl">{prefs.waveZoom}s</span>
      <button className="ghost small" aria-label="Zoom in" disabled={collapsed || i <= 0} onClick={() => setPrefs({ waveZoom: ZOOMS[Math.max(0, i - 1)]! })}>+</button>
      <button className={`ghost small ${prefs.seekLock ? "on" : ""}`} aria-pressed={prefs.seekLock} title="Locked: a deck that is playing cannot be seeked or scratched from this screen (a paused deck always can). Unlocked: a playing deck can be seeked and scratched." onClick={() => setPrefs({ seekLock: !prefs.seekLock })}>{prefs.seekLock ? "🔒 Playing decks locked" : "🔓 Playing decks unlocked"}</button>
      <button className={`ghost small ${prefs.waveTiming === "listening" ? "on" : ""}`} aria-pressed={prefs.waveTiming === "listening"} disabled={prefs.waveTiming === "host" && delay === null}
        title={delay === null && prefs.waveTiming === "host" ? "Start Remote Audio on this device to use the listening view" : "Host: the host's position. Listening: shifted by the estimated Remote Audio delay (drawing only)"}
        onClick={() => setPrefs({ waveTiming: prefs.waveTiming === "host" ? "listening" : "host" })}>{prefs.waveTiming === "host" ? "View: Host" : "View: Listening"}</button>
      <button className="ghost small" aria-expanded={!collapsed} onClick={() => setPrefs({ waveCollapsed: !collapsed })}>{collapsed ? "Show waveform" : "Hide"}</button>
    </div>
  );
}

function Notes({ d, w }: { d: RemoteDeck; w: WaveState }) {
  const [prefs] = usePrefs();
  const c = useClient();
  const warn = d.track && (d.grid === "unreliable" || (d.gridConf !== null && d.gridConf !== undefined && d.gridConf < 1.4 && d.grid !== "manual"));
  const delay = c.audioDelayS();
  return (
    <div className="wnotes small">
      {w.state === "loading" && <span className="muted">Loading waveform…</span>}
      {w.state === "none" && d.status === "ready" && <span className="muted">Waveform not ready: the host is still analysing this track. Showing playback progress.</span>}
      {w.state === "error" && <span className="warn">Waveform unavailable. Showing playback progress.</span>}
      {warn && <span className="warn">⚠ Beat grid is not trusted for this track, so grid lines are dashed.</span>}
      {prefs.waveTiming === "listening" && <span className="muted">{delay === null ? "No audio delay estimate: showing the host view." : `Listening view: shifted ${Math.round(delay * 1000)} ms for the Remote Audio delay (estimate; excludes your device's output delay).`}</span>}
    </div>
  );
}

// ── deck waveform areas ──────────────────────────────────────────────────────

/** One deck's waveform area. `full` = the single-deck portrait layout (live + overview + controls). */
export function WaveformSlot({ d, kind = "overview", showTimes = true, full = false, detail }: { d: RemoteDeck; kind?: WaveKind; showTimes?: boolean; full?: boolean; detail?: boolean }) {
  const [prefs] = usePrefs();
  const live = full ? !prefs.waveCollapsed : !!detail;
  const w = useWave(d);
  return (
    <div className={`wslot ${kind} ${full ? "full" : ""}`} data-waveform-slot={kind} data-wave-state={w.state} style={{ "--deck": deckVar(d.index) } as React.CSSProperties}>
      {kind !== "overview" && <span className="wlabel" aria-hidden>{d.letter}</span>}
      {live && d.status === "ready" && w.wave && <LiveWave d={d} w={w} height={full ? 84 : kind === "dual" ? 64 : 56} />}
      <OverviewWave d={d} w={w} height={full ? undefined : kind === "quad" ? 26 : kind === "dual" ? 30 : undefined} />
      {showTimes && <Times d={d} />}
      {full && <WaveTools d={d} collapsed={prefs.waveCollapsed} />}
      {(full || kind === "dual") && <Notes d={d} w={w} />}
    </div>
  );
}

/** Beat-phase readout between two decks: only what the host engine can compare (both playing, the follower on SYNC). */
function PhaseRow({ decks }: { decks: RemoteDeck[] }) {
  const c = useClient();
  const el = useRef<HTMLSpanElement>(null);
  useFrame(() => {
    if (!el.current) return;
    const [a, b] = decks; const parts: string[] = [];
    for (const x of decks) { const ph = c.phase(x.index); if (ph !== null) parts.push(`${x.letter} is ${Math.abs(ph) < 0.02 ? "in phase" : `${ph > 0 ? "late" : "early"} by ${Math.abs(ph).toFixed(2)} beat`}`); }
    const dbpm = a?.bpm && b?.bpm ? Math.abs(a.bpm - b.bpm) : null;
    el.current.textContent = (parts.length ? `Phase (host sync): ${parts.join(" · ")}` : "Phase: needs both decks playing with SYNC on") + (dbpm !== null ? ` · BPM Δ ${dbpm.toFixed(2)}` : "");
  });
  return <div className="phaserow small muted" title="Visual monitoring only. The host's sync engine is the authority; this phone does not calculate phase."><span ref={el} /></div>;
}

/** One slot per shown deck, stacked: the dual-deck landscape view and the compact four-deck view. */
export function WaveformStack({ decks }: { decks: RemoteDeck[] }) {
  const kind: WaveKind = decks.length > 2 ? "quad" : "dual";
  const [prefs, setPrefs] = usePrefs();
  const { remote } = useRemote();
  const detailed = new Set(kind === "dual" ? decks.map((d) => d.index) : prefs.waveDetail.length ? prefs.waveDetail : [prefs.deck]);
  const toggle = (i: number) => { const s = new Set(detailed); if (s.has(i)) s.delete(i); else s.add(i); setPrefs({ waveDetail: [...s] }); };
  const autoDeck = remote && remote.autodj.status !== "OFF" ? remote.autodj.deck : -1;
  return (
    <div className={`wstack ${kind}`} aria-label="Waveforms">
      {decks.map((d) => (
        <div key={d.index} className={`wrow ${d.audible && d.playing ? "air" : ""} ${autoDeck === d.index ? "auto" : ""}`} style={{ "--deck": deckVar(d.index) } as React.CSSProperties}>
          {kind === "quad" && (
            <div className="wrowhead">
              <b>{d.letter}</b><span className="small muted wtitle">{d.track?.title ?? "Empty"}</span>
              {d.audible && d.playing && <span className="chip air">ON AIR</span>}
              {autoDeck === d.index && <span className="chip tag">⟳ AUTO</span>}
              <button className="ghost small" aria-expanded={detailed.has(d.index)} onClick={() => toggle(d.index)}>{detailed.has(d.index) ? "Collapse" : "Expand"}</button>
            </div>
          )}
          <WaveformSlot d={d} kind={kind} showTimes={decks.length <= 2} detail={detailed.has(d.index)} />
        </div>
      ))}
      {decks.length === 2 && <PhaseRow decks={decks} />}
    </div>
  );
}

/** Auto DJ monitor (R3A): the playing and incoming tracks with the planned mix points, from Auto DJ's own plan (no second transition engine). */
export function AutoMonitor() {
  const { remote } = useRemote();
  const a = remote?.autodj;
  const out = a && remote ? remote.decks[a.deck] : undefined;
  const inn = a && remote ? remote.decks[1 - a.deck] : undefined;
  const wo = useWave(out ?? ({ index: 0, track: null, wave: null } as unknown as RemoteDeck));
  const wi = useWave(inn ?? ({ index: 1, track: null, wave: null } as unknown as RemoteDeck));
  if (!a || !remote || a.status === "OFF" || !out || !inn) return null;
  const tr = a.status === "TRANSITIONING" ? a.transition : null;
  const row = (d: RemoteDeck, w: WaveState, role: string) => (
    <div className="amrow" style={{ "--deck": deckVar(d.index) } as React.CSSProperties}>
      <b title={role}>{d.letter}</b>
      {d.status === "ready" ? <OverviewWave d={d} w={w} height={40} readOnly /> : <span className="muted small">{d.status === "loading" ? "Loading the next track…" : "Waiting for the next track"}</span>}
    </div>
  );
  return (
    <div className="automon" aria-label="Auto DJ waveform monitor" data-testid="auto-monitor">
      <h3>Waveform monitor</h3>
      {row(out, wo, "Playing")}
      {row(inn, wi, "Incoming")}
      {tr && <div className="prog" role="progressbar" aria-valuenow={Math.round(tr.progress * 100)} style={{ "--p": tr.progress } as React.CSSProperties}><i /></div>}
      <div className="chips small">
        {a.plan ? <span className="chip tag">{a.plan.kind}{a.plan.seconds ? ` · ${Math.round(a.plan.seconds)} s` : ""}</span> : <span className="chip">No transition planned yet</span>}
        {a.plan?.prepared && <span className="chip tag">Prepared: {a.plan.prepared}</span>}
        {a.plan?.regions?.length ? <span className="chip">Orange = mix out · green = mix in</span> : null}
        {a.nextSeconds !== null && !tr && <span className="chip">Mix out in {fmtTime(a.nextSeconds)}</span>}
        <span className="chip">{a.preparing ? "Loading incoming…" : a.upcoming.length ? "Incoming ready" : "Queue empty"}</span>
      </div>
    </div>
  );
}
