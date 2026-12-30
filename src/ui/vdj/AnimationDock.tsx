/** Creative Studio: keyframe timeline, curve editor and animation / effect presets for the selected layer. Edits go through LayerStudio (undo/redo, audience sync). */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { LayerStudio } from "../../vdj/layers/LayerStudio";
import { ANIM_PROPS, LOOPS, QUANTS, TRIGGERS, TRIGGER_LABELS, isColorProp, moveKey, neighbourKey, propLabel, propsFor, removeKey, upsertKey, valueAt, type Keyframe, type LayerAnim, type TrackProp } from "../../vdj/layers/animation";
import { DEFAULT_BEZIER, EASE_IDS, EASE_LABELS, clampBezier, ease, type EaseId } from "../../vdj/layers/easing";
import { readProp } from "../../vdj/layers/animBind";
import { findLayer, updateLayer, type Layer } from "../../vdj/layers/types";

const kid = (p: string, t: number) => `${p}@${Math.round(t * 1000)}`;
let easeClip: { ease: EaseId; bez?: number[] } | null = null;
let keyClip: { prop: TrackProp; dt: number; key: Keyframe }[] = [];
const RULE_H = 18, ROW_H = 22, LABEL_W = 108;

function TempoSource({ studio }: { studio: LayerStudio }) {
  const ts = studio.tempoStatus();
  return (
    <span className="cs-tempo" title="Where beat-unit animations take their tempo from. This only reads the DJ deck's existing beat grid — it never changes the audio.">
      Tempo <select aria-label="Tempo source" data-testid="cs-tempo-mode" value={studio.tempoMode} onChange={(e) => studio.setTempoSource(e.target.value as "master" | "manual" | "free")}>
        <option value="master">Master deck</option><option value="manual">Manual BPM</option><option value="free">Free-running</option>
      </select>
      {studio.tempoMode === "manual" && <input aria-label="Manual BPM" type="number" min={30} max={300} step={1} value={studio.manualBpm} onChange={(e) => studio.setTempoSource("manual", +e.target.value)} style={{ width: 56 }} />}
      <em data-testid="cs-tempo-status">{ts.source === "master" ? `following master ${ts.bpm.toFixed(1)} BPM` : ts.source === "manual" ? `manual ${ts.bpm} BPM` : ts.source === "fallback" ? "no usable beat grid — using each animation's fallback BPM" : "free-running"}</em>
    </span>
  );
}

export function AnimationDock({ studio }: { studio: LayerStudio }) {
  const st = useSyncExternalStore(studio.subscribe, studio.getState);
  const lib = useSyncExternalStore(studio.presets.subscribe, studio.presets.getVersion);
  void lib;
  const [tab, setTab] = useState<"keys" | "presets" | "effects">("keys");
  const [, tick] = useState(0);
  const layer = st.selectedId ? findLayer(st.comp, st.selectedId) : null;
  // Poll the playhead (it moves with the shared transport; the studio snapshot is deliberately not re-emitted for it).
  useEffect(() => { const t = setInterval(() => tick((n) => (n + 1) % 1e6), 80); return () => clearInterval(t); }, []);
  if (!layer) return <div className="cs-dock empty" data-testid="cs-dock">Select a layer to animate it.</div>;
  const a = layer.anim;
  return (
    <div className="cs-dock" data-testid="cs-dock">
      <nav className="cs-dock-tabs" role="tablist">
        {(["keys", "presets", "effects"] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)} data-testid={`cs-dock-${t}`}>{t === "keys" ? "Animation" : t === "presets" ? "Animation presets" : "Effect presets"}</button>)}
        <span className="cs-dock-name">{layer.name}</span>
        <TempoSource studio={studio} />
      </nav>
      {tab === "keys" && (a ? <Keys studio={studio} layer={layer} anim={a} /> : <div className="cs-dock-start"><p>This layer is static. Animation is optional and never changes existing scenes.</p><button onClick={() => studio.startAnim(layer.id)} data-testid="cs-anim-start">Add animation</button></div>)}
      {tab === "presets" && <AnimPresets studio={studio} layer={layer} />}
      {tab === "effects" && <FxPresets studio={studio} layer={layer} />}
    </div>
  );
}

function Keys({ studio, layer, anim }: { studio: LayerStudio; layer: Layer; anim: LayerAnim }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(520);
  const [zoom, setZoom] = useState(1); const [scroll, setScroll] = useState(0);
  const [selKeys, setSelKeys] = useState<Set<string>>(new Set());
  const [snap, setSnap] = useState<"off" | "grid" | "beat">("grid");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const drag = useRef<{ prop: TrackProp; t: number; moved: boolean } | null>(null);
  useEffect(() => { const el = wrap.current; if (!el) return; const ro = new ResizeObserver(() => setWidth(Math.max(200, el.clientWidth - LABEL_W))); ro.observe(el); setWidth(Math.max(200, el.clientWidth - LABEL_W)); return () => ro.disconnect(); }, []);
  const bpm = studio.clock.tempo.bpm;
  const units = anim.units; const dur = anim.dur;
  const pxPer = (width / Math.max(1, dur)) * zoom;
  const x = (t: number) => (t - scroll) * pxPer; const tAt = (px: number) => px / pxPer + scroll;
  const stepGrid = units === "beats" ? 0.25 : dur > 20000 ? 1000 : dur > 6000 ? 500 : dur > 2500 ? 250 : 100;
  const snapT = (t: number) => (snap === "off" ? t : snap === "beat" && units === "ms" && bpm > 0 ? Math.round(t / (60000 / bpm)) * (60000 / bpm) : Math.round(t / stepGrid) * stepGrid);
  const props = propsFor(layer.kind);
  const head = studio.animPlayhead(layer.id);
  const recording = studio.recordId === layer.id;
  const set = (a: LayerAnim, record = true) => studio.setAnim(layer.id, a, record);
  const ticks: number[] = []; for (let t = Math.floor(scroll / stepGrid) * stepGrid; t <= scroll + width / pxPer && ticks.length < 200; t += stepGrid) ticks.push(t);
  const selList = [...selKeys];
  const selOne = selList.length === 1 ? (() => { for (const tr of anim.tracks) for (const k of tr.keys) if (kid(tr.prop, k.t) === selList[0]) return { tr, k }; return null; })() : null;
  const fmt = (t: number) => (units === "ms" ? `${(t / 1000).toFixed(2)}s` : `${t.toFixed(2)}b`);

  const addKey = (prop: TrackProp, t: number) => {
    const cur = valueAt(anim, prop, t) ?? readProp(layer, prop) ?? (isColorProp(prop) ? "#ffffff" : ANIM_PROPS[prop].lo);
    set(upsertKey(anim, prop, typeof cur === "string" ? { t, v: 0, c: cur, ease: "linear" } : { t, v: cur, ease: "linear" }));
  };
  const delSel = () => { let a = anim; for (const id of selKeys) { const [p, ms] = id.split("@"); a = removeKey(a, p as TrackProp, Number(ms) / 1000); } set(a); setSelKeys(new Set()); };
  const dupSel = () => { let a = anim; const off = units === "beats" ? 1 : 500; const next = new Set<string>(); for (const tr of anim.tracks) for (const k of tr.keys) if (selKeys.has(kid(tr.prop, k.t))) { a = upsertKey(a, tr.prop, { ...k, t: k.t + off }); next.add(kid(tr.prop, k.t + off)); } set(a); setSelKeys(next); };
  const copySel = () => { keyClip = []; const base = Math.min(...anim.tracks.flatMap((tr) => tr.keys.filter((k) => selKeys.has(kid(tr.prop, k.t))).map((k) => k.t))); for (const tr of anim.tracks) for (const k of tr.keys) if (selKeys.has(kid(tr.prop, k.t))) keyClip.push({ prop: tr.prop, dt: k.t - base, key: { ...k } }); };
  const pasteKeys = () => { if (!keyClip.length) return; let a = anim; const next = new Set<string>(); for (const c of keyClip) if (propsFor(layer.kind).includes(c.prop)) { a = upsertKey(a, c.prop, { ...c.key, t: head + c.dt }); next.add(kid(c.prop, head + c.dt)); } set(a); setSelKeys(next); };
  const onKey = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (k === "delete" || k === "backspace") { e.preventDefault(); delSel(); } else if (mod && k === "d") { e.preventDefault(); dupSel(); } else if (mod && k === "c") { e.preventDefault(); copySel(); } else if (mod && k === "v") { e.preventDefault(); pasteKeys(); }
    else if (k === "arrowleft" || k === "arrowright") { e.preventDefault(); const d = (k === "arrowleft" ? -1 : 1) * (units === "beats" ? 0.25 : 50) * (e.shiftKey ? 10 : 1); let a = anim; const next = new Set<string>(); for (const id of [...selKeys].sort((p, q) => (d > 0 ? Number(q.split("@")[1]) - Number(p.split("@")[1]) : Number(p.split("@")[1]) - Number(q.split("@")[1])))) { const [p, ms] = id.split("@"); const t = Number(ms) / 1000; a = moveKey(a, p as TrackProp, t, Math.max(0, t + d)); next.add(kid(p, Math.max(0, t + d))); } set(a); setSelKeys(next); }
  };
  const rulerDown = (e: React.PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); const t = Math.max(0, Math.min(dur, snapT(tAt(e.clientX - r.left)))); studio.scrubAnim(layer.id, t); (e.target as Element).setPointerCapture?.(e.pointerId); const mv = (ev: PointerEvent) => studio.scrubAnim(layer.id, Math.max(0, Math.min(dur, snapT(tAt(ev.clientX - r.left))))); const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); }; window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up); };
  const keyDown = (e: React.PointerEvent, prop: TrackProp, k: Keyframe) => {
    e.stopPropagation(); const id = kid(prop, k.t);
    if (e.shiftKey || e.ctrlKey || e.metaKey) setSelKeys((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); else if (!selKeys.has(id)) setSelKeys(new Set([id]));
    const svg = (e.currentTarget as SVGElement).ownerSVGElement!; const r0 = svg.getBoundingClientRect(); const startT = k.t; drag.current = { prop, t: startT, moved: false };
    studio.beginGesture(); const startAnim = anim; const group = selKeys.has(id) ? [...selKeys] : [id];
    const mv = (ev: PointerEvent) => {
      const dt = snapT(tAt(ev.clientX - r0.left)) - startT; if (!drag.current) return; drag.current.moved = true;
      let a = startAnim; for (const gid of group) { const [p, ms] = gid.split("@"); const t = Number(ms) / 1000; a = moveKey(a, p as TrackProp, t, Math.max(0, Math.min(dur, t + dt))); }
      studio.liveEdit((c) => updateLayer(c, layer.id, { ...(findLayer(c, layer.id) as Layer), anim: a } as Layer));
      setSelKeys(new Set(group.map((gid) => { const [p, ms] = gid.split("@"); return kid(p, Math.max(0, Math.min(dur, Number(ms) / 1000 + dt))); }))); studio.scrubAnim(layer.id, Math.max(0, Math.min(dur, startT + dt)));
    };
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); studio.endGesture(); drag.current = null; };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  };
  const num = (label: string, v: number, min: number, max: number, step: number, on: (v: number) => void) => <label className="cs-f"><span>{label}</span><input type="number" min={min} max={max} step={step} value={v} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) on(Math.max(min, Math.min(max, n))); }} aria-label={label} /></label>;
  const sel = (label: string, v: string, opts: readonly string[], on: (v: string) => void, names?: Record<string, string>) => <label className="cs-f"><span>{label}</span><select value={v} onChange={(e) => on(e.target.value)} aria-label={label}>{opts.map((o) => <option key={o} value={o}>{names?.[o] ?? o}</option>)}</select></label>;
  const free = props.filter((p) => !anim.tracks.some((t) => t.prop === p));
  const dispDur = units === "ms" ? dur / 1000 : dur;

  return (
    <div className="cs-keys" ref={wrap} tabIndex={0} onKeyDown={onKey} data-testid="cs-keys">
      <div className="cs-krow">
        <button onClick={() => studio.triggerAnim(layer.id)} title="Play the animation from the start" data-testid="cs-anim-play">▶ Play</button>
        <button onClick={() => studio.playAnimFrom(layer.id)} title="Resume from the playhead">⏵ Resume</button>
        <button onClick={() => studio.scrubAnim(layer.id, head)} title="Hold at the playhead">⏸ Hold</button>
        <button className={recording ? "rec on" : "rec"} onClick={() => studio.setRecording(!recording)} aria-pressed={recording} title="Auto-key: while on, property changes become keyframes at the playhead" data-testid="cs-record">● Record</button>
        <button onClick={() => { const p = neighbourKey(anim, head, -1); if (p !== null) studio.scrubAnim(layer.id, p); }} title="Previous keyframe">⏮</button>
        <button onClick={() => { const p = neighbourKey(anim, head, 1); if (p !== null) studio.scrubAnim(layer.id, p); }} title="Next keyframe">⏭</button>
        <span className="cs-time" data-testid="cs-playhead">{fmt(head)} / {fmt(dur)}</span>
        {sel("Snap", snap, ["off", "grid", "beat"], (v) => setSnap(v as typeof snap), { off: "Off", grid: "Time grid", beat: "Beats" })}
        <button onClick={() => setZoom((z) => Math.min(16, z * 1.5))} title="Zoom in">＋</button><button onClick={() => setZoom((z) => Math.max(1, z / 1.5))} title="Zoom out">－</button>
        <input type="range" min={0} max={Math.max(0, dur - dur / zoom)} step={dur / 200} value={scroll} onChange={(e) => setScroll(Number(e.target.value))} disabled={zoom <= 1} aria-label="Timeline scroll" style={{ width: 90 }} />
        <button onClick={() => { studio.setAnim(layer.id, null); setSelKeys(new Set()); }} title="Remove all animation from this layer">Clear</button>
      </div>
      <div className="cs-krow cs-params">
        {num(units === "ms" ? "Duration (s)" : "Duration (beats)", dispDur, units === "ms" ? 0.1 : 0.25, units === "ms" ? 3600 : 512, units === "ms" ? 0.1 : 0.25, (v) => set({ ...anim, dur: units === "ms" ? v * 1000 : v }))}
        {sel("Units", units, ["ms", "beats"], (v) => set({ ...anim, units: v as "ms" | "beats", dur: v === "beats" ? 4 : 2000, tracks: [] }), { ms: "Seconds", beats: "Beats" })}
        {sel("Loop", anim.loop, LOOPS, (v) => set({ ...anim, loop: v as LayerAnim["loop"] }), { once: "Once", loop: "Loop", pingpong: "Ping-pong" })}
        {num("Repeat (0=∞)", anim.repeat, 0, 1000, 1, (v) => set({ ...anim, repeat: v }))}
        {num(units === "ms" ? "Delay (ms)" : "Delay (beats)", anim.delay, 0, 1e6, units === "ms" ? 50 : 0.25, (v) => set({ ...anim, delay: v }))}
        {num("Speed", anim.speed, 0.1, 8, 0.1, (v) => set({ ...anim, speed: v }))}
        {sel("At end", anim.hold, ["final", "reset"], (v) => set({ ...anim, hold: v as "final" | "reset" }), { final: "Hold final value", reset: "Reset to start" })}
        {sel("Trigger", anim.trigger, TRIGGERS, (v) => set({ ...anim, trigger: v as LayerAnim["trigger"] }), TRIGGER_LABELS)}
        {sel("Quantise", anim.quant, QUANTS, (v) => set({ ...anim, quant: v as LayerAnim["quant"] }), { off: "Free", beat: "To beat", bar: "To bar" })}
      </div>
      <div className="cs-tl" data-testid="cs-timeline">
        <div className="cs-labels" style={{ width: LABEL_W }}>
          <div style={{ height: RULE_H }} />
          {anim.tracks.map((tr) => <div key={tr.prop} className="cs-lab" style={{ height: ROW_H }} title={propLabel(tr.prop)}><button onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(tr.prop)) n.delete(tr.prop); else n.add(tr.prop); return n; })} aria-label={`Expand ${propLabel(tr.prop)}`}>{open.has(tr.prop) ? "▾" : "▸"}</button><span>{propLabel(tr.prop)}</span></div>)}
          <select aria-label="Add animated property" value="" onChange={(e) => { if (e.target.value) addKey(e.target.value as TrackProp, head); e.target.value = ""; }} data-testid="cs-add-track"><option value="">+ property…</option>{free.map((p) => <option key={p} value={p}>{propLabel(p)}</option>)}</select>
        </div>
        <svg width={width} height={RULE_H + anim.tracks.length * ROW_H + 4} onPointerDown={rulerDown} data-testid="cs-tl-svg">
          <rect x={0} y={0} width={width} height={RULE_H} fill="#1d1d28" />
          {ticks.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={RULE_H - 5} y2={RULE_H} stroke="#8a8aa8" /><line x1={x(t)} x2={x(t)} y1={RULE_H} y2={RULE_H + anim.tracks.length * ROW_H} stroke="rgba(255,255,255,0.05)" /><text x={x(t) + 2} y={10} fontSize={8} fill="#8a8aa8">{units === "ms" ? (t / 1000).toFixed(t % 1000 ? 2 : 0) : t}</text></g>)}
          {anim.tracks.map((tr, i) => (
            <g key={tr.prop} transform={`translate(0,${RULE_H + i * ROW_H})`} onDoubleClick={(e) => { const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect(); addKey(tr.prop, Math.max(0, Math.min(dur, snapT(tAt(e.clientX - r.left))))); }}>
              <rect x={0} y={0} width={width} height={ROW_H - 1} fill={i % 2 ? "#191924" : "#1c1c29"} />
              {open.has(tr.prop) && !isColorProp(tr.prop) && <polyline fill="none" stroke="rgba(76,201,255,.35)" points={Array.from({ length: 80 }, (_, j) => { const t = (j / 79) * dur; const sp = ANIM_PROPS[tr.prop as keyof typeof ANIM_PROPS]; const v = valueAt(anim, tr.prop, t) as number; return `${x(t)},${ROW_H - 3 - ((v - sp.lo) / Math.max(1e-9, sp.hi - sp.lo)) * (ROW_H - 6)}`; }).join(" ")} />}
              {tr.keys.map((k) => { const on = selKeys.has(kid(tr.prop, k.t)); return <rect key={k.t} x={x(k.t) - 5} y={ROW_H / 2 - 5} width={10} height={10} transform={`rotate(45 ${x(k.t)} ${ROW_H / 2})`} fill={on ? "#ffd04a" : isColorProp(tr.prop) ? "#ff7ad9" : "#4cc9ff"} stroke="#0b0b12" onPointerDown={(e) => keyDown(e, tr.prop, k)} style={{ cursor: "ew-resize" }} data-testid="cs-key" />; })}
            </g>
          ))}
          <line x1={x(head)} x2={x(head)} y1={0} y2={RULE_H + anim.tracks.length * ROW_H} stroke="#ff4f6a" strokeWidth={1.5} data-testid="cs-playline" />
        </svg>
      </div>
      {selOne && <KeyEditor studio={studio} layer={layer} anim={anim} prop={selOne.tr.prop} k={selOne.k} next={selOne.tr.keys[selOne.tr.keys.indexOf(selOne.k) + 1] ?? null} set={set} fmt={fmt} onMoved={(t) => setSelKeys(new Set([kid(selOne.tr.prop, t)]))} />}
      {!anim.tracks.length && <p className="cs-hint">Pick “+ property…” to add the first keyframe at the playhead, or switch Record on and move the layer. Double-click a row to add a key; drag keys to move them; Ctrl+C/V copies keys.</p>}
      <div className="cs-krow"><button onClick={delSel} disabled={!selKeys.size}>Delete key</button><button onClick={dupSel} disabled={!selKeys.size}>Duplicate</button><button onClick={copySel} disabled={!selKeys.size}>Copy</button><button onClick={pasteKeys} disabled={!keyClip.length}>Paste at playhead</button></div>
    </div>
  );
}

function KeyEditor({ layer, anim, prop, k, next, set, fmt, onMoved }: { studio: LayerStudio; layer: Layer; anim: LayerAnim; prop: TrackProp; k: Keyframe; next: Keyframe | null; set: (a: LayerAnim) => void; fmt: (t: number) => string; onMoved: (t: number) => void }) {
  void layer;
  const upd = (p: Partial<Keyframe>) => set(upsertKey(anim, prop, { ...k, ...p }));
  const sp = isColorProp(prop) ? null : ANIM_PROPS[prop as keyof typeof ANIM_PROPS];
  const bez = clampBezier(k.bez ?? DEFAULT_BEZIER);
  return (
    <div className="cs-keyed" data-testid="cs-key-editor">
      <b>{propLabel(prop)} @ {fmt(k.t)}</b>
      <label className="cs-f"><span>Time</span><input type="number" step={anim.units === "ms" ? 10 : 0.05} value={k.t} onChange={(e) => { const t = Math.max(0, Number(e.target.value) || 0); set(moveKey(anim, prop, k.t, t)); onMoved(t); }} aria-label="Key time" /></label>
      {sp ? <label className="cs-f"><span>Value</span><input type="number" min={sp.lo} max={sp.hi} step={sp.step} value={k.v} onChange={(e) => upd({ v: Math.max(sp.lo, Math.min(sp.hi, Number(e.target.value) || 0)) })} aria-label="Key value" /></label>
        : <label className="cs-f"><span>Colour</span><input type="color" value={k.c ?? "#ffffff"} onChange={(e) => upd({ c: e.target.value })} aria-label="Key colour" /></label>}
      <label className="cs-f"><span>Easing →{next ? "" : " (last key)"}</span><select value={k.ease} onChange={(e) => upd({ ease: e.target.value as EaseId, ...(e.target.value === "bezier" ? { bez } : {}) })} aria-label="Easing" data-testid="cs-ease">{EASE_IDS.map((id) => <option key={id} value={id}>{EASE_LABELS[id]}</option>)}</select></label>
      <CurveEditor ease={k.ease} bez={bez} onBez={(b) => upd({ ease: "bezier", bez: b })} />
      <button onClick={() => { easeClip = { ease: k.ease, bez: k.bez }; }} title="Copy this easing">Copy ease</button>
      <button onClick={() => { if (easeClip) upd({ ease: easeClip.ease, bez: easeClip.bez }); }} disabled={!easeClip} title="Paste the copied easing">Paste ease</button>
      <button onClick={() => upd({ ease: "linear", bez: undefined })} title="Reset the curve to linear">Reset curve</button>
    </div>
  );
}

/** Small curve preview; Bézier handles are draggable. Control values are clamped (x 0..1, y −0.5..1.5) so the curve can't produce unsafe values. */
function CurveEditor({ ease: id, bez, onBez }: { ease: EaseId; bez: number[]; onBez: (b: number[]) => void }) {
  const S = 96, pad = 10, toX = (v: number) => pad + v * (S - 2 * pad), toY = (v: number) => S - pad - ((v + 0.5) / 2) * (S - 2 * pad);
  const pts = Array.from({ length: 41 }, (_, i) => { const p = i / 40; return `${toX(p)},${toY(ease(id, p, bez))}`; }).join(" ");
  const drag = (which: 0 | 1) => (e: React.PointerEvent<SVGCircleElement>) => {
    const svg = e.currentTarget.ownerSVGElement!; const r = svg.getBoundingClientRect(); (e.target as Element).setPointerCapture?.(e.pointerId);
    const mv = (ev: PointerEvent) => { const x = Math.max(0, Math.min(1, (ev.clientX - r.left - pad) / (S - 2 * pad))); const y = ((S - pad - (ev.clientY - r.top)) / (S - 2 * pad)) * 2 - 0.5; const b = [...bez]; b[which * 2] = Math.round(x * 100) / 100; b[which * 2 + 1] = Math.max(-0.5, Math.min(1.5, Math.round(y * 100) / 100)); onBez(b); };
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); }; window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  };
  return (
    <svg width={S} height={S} className="cs-curve" data-testid="cs-curve" aria-label="Easing curve">
      <rect x={toX(0)} y={toY(1)} width={toX(1) - toX(0)} height={toY(0) - toY(1)} fill="none" stroke="#3a3a52" />
      <polyline points={pts} fill="none" stroke="#4cc9ff" strokeWidth={1.5} />
      {id === "bezier" && <><line x1={toX(0)} y1={toY(0)} x2={toX(bez[0])} y2={toY(bez[1])} stroke="#ff7ad9" /><line x1={toX(1)} y1={toY(1)} x2={toX(bez[2])} y2={toY(bez[3])} stroke="#ff7ad9" />
        <circle cx={toX(bez[0])} cy={toY(bez[1])} r={4} fill="#ff7ad9" onPointerDown={drag(0)} style={{ cursor: "grab" }} /><circle cx={toX(bez[2])} cy={toY(bez[3])} r={4} fill="#ff7ad9" onPointerDown={drag(1)} style={{ cursor: "grab" }} /></>}
    </svg>
  );
}

function AnimPresets({ studio, layer }: { studio: LayerStudio; layer: Layer }) {
  useSyncExternalStore(studio.presets.subscribe, studio.presets.getVersion);
  const [q, setQ] = useState(""); const [name, setName] = useState(""); const [msg, setMsg] = useState("");
  const all = studio.presets.allAnim().filter((p) => !q || `${p.name} ${p.category} ${p.tags.join(" ")}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => Number(b.favourite) - Number(a.favourite));
  const cats = [...new Set(all.map((p) => p.category))];
  const ids = studio.getState().selectedIds;
  const prev = (pid: string) => { const r = studio.presets.resolveAnim(pid, layer); return r ? `${r.anim.tracks.map((t) => propLabel(t.prop)).join(", ")} · ${r.anim.units === "beats" ? `${r.anim.dur} beats` : `${(r.anim.dur / 1000).toFixed(1)} s`}${r.anim.loop !== "once" ? ` · ${r.anim.loop}` : ""}${r.dropped ? ` · ${r.dropped} track(s) don’t fit this layer` : ""}` : ""; };
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="cs-presets" data-testid="cs-anim-presets">
      <div className="cs-krow"><input placeholder="Search animation presets…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search presets" />
        <input placeholder="Name for a new preset" value={name} onChange={(e) => setName(e.target.value)} aria-label="Preset name" /><button disabled={!layer.anim?.tracks.length || !name.trim()} onClick={() => { studio.presets.saveAnim(name, layer.anim!); setName(""); setMsg("Saved."); }} data-testid="cs-save-preset">Save this animation as preset</button>
        <button onClick={() => { const blob = new Blob([studio.presets.exportJson()], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "dbdj-presets.json"; a.click(); URL.revokeObjectURL(a.href); }}>Export</button>
        <button onClick={() => fileRef.current?.click()}>Import</button><input ref={fileRef} type="file" accept="application/json" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const r = studio.presets.importJson(await f.text()); setMsg(r ? `Imported ${r.anim} animation and ${r.fx} effect presets.` : "That file is not a preset file."); } e.target.value = ""; }} /></div>
      {msg && <p className="cs-hint" role="status">{msg}</p>}
      {cats.map((c) => <section key={c}><h4>{c}</h4><ul>{all.filter((p) => p.category === c).map((p) => (
        <li key={p.id} data-testid="cs-preset"><button className="star" onClick={() => studio.presets.toggleFavourite("anim", p.id)} aria-pressed={p.favourite} title="Favourite" disabled={p.builtin}>{p.favourite ? "★" : "☆"}</button>
          <span className="nm" title={prev(p.id)}>{p.name}</span><small>{prev(p.id)}</small>
          <button onClick={() => setMsg(studio.applyAnimPreset(ids, p.id))} data-testid="cs-apply-preset">Apply</button>
          {!p.builtin && <><button onClick={() => { const n = prompt("Rename preset", p.name); if (n) studio.presets.rename("anim", p.id, n); }}>Rename</button><button onClick={() => studio.presets.duplicate("anim", p.id)}>Duplicate</button><button onClick={() => studio.presets.remove("anim", p.id)}>Delete</button></>}
        </li>))}</ul></section>)}
    </div>
  );
}

function FxPresets({ studio, layer }: { studio: LayerStudio; layer: Layer }) {
  useSyncExternalStore(studio.presets.subscribe, studio.presets.getVersion);
  const [name, setName] = useState(""); const [msg, setMsg] = useState("");
  const all = useMemo(() => studio.presets.allFx(), [studio.presets.getVersion()]);   // eslint-disable-line react-hooks/exhaustive-deps
  const ids = studio.getState().selectedIds;
  return (
    <div className="cs-presets" data-testid="cs-fx-presets">
      <div className="cs-krow"><input placeholder="Name for a new effect preset" value={name} onChange={(e) => setName(e.target.value)} aria-label="Effect preset name" /><button disabled={!name.trim()} onClick={() => { studio.presets.saveFx(name, layer); setName(""); setMsg("Saved the layer’s current effects as a preset."); }}>Save current effects as preset</button>
        <button onClick={() => studio.resetFx(layer.id)} title="Remove all effects, filter and masks from the layer">Reset effects</button></div>
      {msg && <p className="cs-hint" role="status">{msg}</p>}
      <ul>{all.map((p) => (<li key={p.id} data-testid="cs-fxpreset"><button className="star" onClick={() => studio.presets.toggleFavourite("fx", p.id)} aria-pressed={p.favourite} disabled={p.builtin}>{p.favourite ? "★" : "☆"}</button><span className="nm">{p.name}</span><small>{p.category}{p.kinds ? ` · ${p.kinds.join("/")}` : ""}</small>
        <button onClick={() => setMsg(studio.applyFxPresetTo(ids, p.id))}>Apply</button>{!p.builtin && <><button onClick={() => studio.presets.duplicate("fx", p.id)}>Duplicate</button><button onClick={() => studio.presets.remove("fx", p.id)}>Delete</button></>}</li>))}</ul>
      <p className="cs-hint">All effects stay subject to the final-output safety guard.</p>
    </div>
  );
}
