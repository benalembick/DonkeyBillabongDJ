import { useEffect, useReducer, useRef, useState } from "react";
import { useApp } from "../context";
import type { LayerDef, Wave } from "../../performance-keys/audio/types";
import { Knob, Seg } from "./widgets";
import { DEST_LABEL, LFO_DIVISIONS, LFO_WAVES, MAX_ROUTES, MOD_DESTS, MOD_SOURCES, SRC_LABEL, defaultMod, type LfoDivision, type ModDest, type ModMatrix, type ModSource } from "../../performance-keys/audio/mod";

const WAVES: { id: Wave; label: string; title?: string }[] = [{ id: "sine", label: "Sine" }, { id: "triangle", label: "Tri", title: "Triangle" }, { id: "sawtooth", label: "Saw" }, { id: "square", label: "Sq", title: "Square" }, { id: "noise", label: "Noise" }];
const FILTERS: { id: BiquadFilterType; label: string }[] = [{ id: "lowpass", label: "Low-pass" }, { id: "highpass", label: "High-pass" }, { id: "bandpass", label: "Band-pass" }];
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

/** Drag helper: calls back with 0..1 coordinates inside the svg while the pointer is down. */
function useSvgDrag(onMove: (x: number, y: number) => void) {
  const ref = useRef<SVGSVGElement>(null); const active = useRef(false);
  const handler = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); onMove(clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)); };
  return { ref, onPointerDown: (e: React.PointerEvent) => { active.current = true; (e.currentTarget as Element).setPointerCapture?.(e.pointerId); handler(e); }, onPointerMove: (e: React.PointerEvent) => { if (active.current) handler(e); }, onPointerUp: () => { active.current = false; } };
}

/** ADSR drawn as a curve with three draggable points: end of attack, end of decay (sets sustain), end of release. Times map to a quarter of the width each. */
export function EnvelopeGraph({ env, onChange }: { env: LayerDef["env"]; onChange: (e: LayerDef["env"]) => void }) {
  const W = 240, H = 110; const A = 3, D = 3, R = 4; // seconds shown per segment
  const tx = (t: number, max: number) => Math.sqrt(clamp(t / max, 0, 1)); // perceptual scale: fine control for short times
  const xa = tx(env.a, A) * W * 0.25, xd = W * 0.25 + tx(env.d, D) * W * 0.25, xs = W * 0.75, xr = W * 0.75 + tx(env.r, R) * W * 0.25;
  const ys = H - 8 - env.s * (H - 16);
  const drag = useRef<"a" | "d" | "r" | null>(null);
  const inv = (v: number, max: number) => v * v * max;
  const d = useSvgDrag((x, y) => {
    const m = drag.current; if (!m) return;
    if (m === "a") onChange({ ...env, a: clamp(inv(clamp(x / 0.25, 0, 1), A), 0.001, 8) });
    else if (m === "d") onChange({ ...env, d: clamp(inv(clamp((x - 0.25) / 0.25, 0, 1), D), 0.001, 8), s: clamp(1 - (y * H - 8) / (H - 16), 0, 1) });
    else onChange({ ...env, r: clamp(inv(clamp((x - 0.75) / 0.25, 0, 1), R), 0.005, 8) });
  });
  const path = `M0 ${H - 8} L${xa} 8 L${xd} ${ys} L${xs} ${ys} L${xr} ${H - 8}`;
  const pt = (m: "a" | "d" | "r", x: number, y: number, label: string) => <circle key={m} cx={x} cy={y} r={7} className="pt" tabIndex={0} role="slider" aria-label={label} onPointerDown={() => { drag.current = m; }}
    onKeyDown={(e) => { const s = e.shiftKey ? 0.1 : 0.02; if (e.key === "ArrowRight") onChange({ ...env, [m === "a" ? "a" : m === "d" ? "d" : "r"]: clamp(env[m === "a" ? "a" : m === "d" ? "d" : "r"] + s, 0.001, 8) }); else if (e.key === "ArrowLeft") onChange({ ...env, [m === "a" ? "a" : m === "d" ? "d" : "r"]: clamp(env[m === "a" ? "a" : m === "d" ? "d" : "r"] - s, 0.001, 8) }); else if (m === "d" && e.key === "ArrowUp") onChange({ ...env, s: clamp(env.s + s, 0, 1) }); else if (m === "d" && e.key === "ArrowDown") onChange({ ...env, s: clamp(env.s - s, 0, 1) }); else return; e.preventDefault(); }} />;
  return (
    <div className="pkx-graph">
      <svg ref={d.ref} viewBox={`0 0 ${W} ${H}`} width="100%" onPointerDown={d.onPointerDown} onPointerMove={d.onPointerMove} onPointerUp={() => { d.onPointerUp(); drag.current = null; }} aria-label="Amplitude envelope">
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={W * f} x2={W * f} y1={0} y2={H} className="grid" />)}
        <path d={`${path} L${xr} ${H - 8} L0 ${H - 8} Z`} className="area" /><path d={path} className="line" fill="none" />
        {pt("a", xa, 8, "Attack time")}{pt("d", xd, ys, "Decay time and sustain level")}{pt("r", xr, H - 8, "Release time")}
      </svg>
      <div className="pkx-graph-vals"><span>Attack {Math.round(env.a * 1000)} ms</span><span>Decay {Math.round(env.d * 1000)} ms</span><span>Sustain {Math.round(env.s * 100)}%</span><span>Release {Math.round(env.r * 1000)} ms</span></div>
    </div>
  );
}

/** Magnitude response of a 2-pole filter (RBJ biquad), evaluated analytically at `f` Hz. */
function response(type: BiquadFilterType, fc: number, q: number, f: number, fs = 48000): number {
  const w0 = (2 * Math.PI * fc) / fs, alpha = Math.sin(w0) / (2 * q), cw = Math.cos(w0);
  let b0 = 0, b1 = 0, b2 = 0;
  if (type === "highpass") { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; } else if (type === "bandpass") { b0 = alpha; b1 = 0; b2 = -alpha; } else { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; }
  const a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha; const w = (2 * Math.PI * f) / fs;
  const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2), dr = a0 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
  return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
}

/** Filter response curve; drag the point sideways for cutoff and up/down for resonance. */
export function FilterGraph({ filter, onChange }: { filter: LayerDef["filter"]; onChange: (f: LayerDef["filter"]) => void }) {
  const W = 240, H = 110; const LO = 30, HI = 18000;
  const fx = (hz: number) => (Math.log(hz / 20) / Math.log(20000 / 20)) * W;
  const hz = (x: number) => clamp(20 * Math.pow(20000 / 20, x), LO, HI);
  const db = (m: number) => clamp(20 * Math.log10(Math.max(m, 1e-4)), -36, 24);
  const yy = (d: number) => H - ((d + 36) / 60) * H;
  const pts: string[] = []; for (let i = 0; i <= 120; i++) { const f = 20 * Math.pow(1000, i / 120); pts.push(`${i ? "L" : "M"}${fx(f).toFixed(1)} ${yy(db(response(filter.type, filter.cutoff, filter.q, f))).toFixed(1)}`); }
  const peak = db(response(filter.type, filter.cutoff, filter.q, filter.cutoff));
  const d = useSvgDrag((x, y) => onChange({ ...filter, cutoff: hz(x), q: clamp(0.1 + (1 - y) * 17.9 * (1 - y), 0.1, 18) }));
  return (
    <div className="pkx-graph">
      <svg ref={d.ref} viewBox={`0 0 ${W} ${H}`} width="100%" onPointerDown={d.onPointerDown} onPointerMove={d.onPointerMove} onPointerUp={d.onPointerUp} aria-label="Filter response">
        {[100, 1000, 10000].map((f) => <line key={f} x1={fx(f)} x2={fx(f)} y1={0} y2={H} className="grid" />)}<line x1={0} x2={W} y1={yy(0)} y2={yy(0)} className="grid" />
        <path d={pts.join(" ") + ` L${W} ${H} L0 ${H} Z`} className="area" /><path d={pts.join(" ")} className="line" fill="none" />
        <circle cx={fx(filter.cutoff)} cy={yy(peak)} r={7} className="pt" tabIndex={0} role="slider" aria-label="Cutoff frequency and resonance"
          onKeyDown={(e) => { if (e.key === "ArrowRight") onChange({ ...filter, cutoff: clamp(filter.cutoff * 1.06, LO, HI) }); else if (e.key === "ArrowLeft") onChange({ ...filter, cutoff: clamp(filter.cutoff / 1.06, LO, HI) }); else if (e.key === "ArrowUp") onChange({ ...filter, q: clamp(filter.q + 0.3, 0.1, 18) }); else if (e.key === "ArrowDown") onChange({ ...filter, q: clamp(filter.q - 0.3, 0.1, 18) }); else return; e.preventDefault(); }} />
      </svg>
      <div className="pkx-graph-vals"><span>Cutoff {filter.cutoff >= 1000 ? (filter.cutoff / 1000).toFixed(2) + " kHz" : Math.round(filter.cutoff) + " Hz"}</span><span>Resonance {filter.q.toFixed(1)}</span></div>
    </div>
  );
}

/** Oscillators, envelope and filter of the active instrument's layers. Edits go through the preset library (a factory instrument is copied first, so shipped sounds never change). */
const ROUTE_AMOUNT_FMT = (v: number) => `${v >= 0.5 ? "+" : "−"}${Math.round(Math.abs(v * 2 - 1) * 100)}%`;
/** Modulation matrix: two LFOs and up to eight routes from LFOs, velocity, mod wheel or key pitch to cutoff, resonance, pitch, loudness or pan. */
function ModMatrixEditor() {
  const { performanceSound: s } = useApp();
  const active = s.library.active(); const mod = active.mod ?? defaultMod();
  const edit = (patch: (m: ModMatrix) => void) => { s.library.edit(s.library.active().id, (p) => { const m = p.mod ?? defaultMod(); patch(m); p.mod = m; }); s.refreshPreset(); };
  return (
    <div className="pkx-modmx" aria-label="Modulation matrix">
      <h4>Modulation</h4>
      <div className="pkx-row">
        {mod.lfos.map((l, i) => (
          <span key={i} className="pkx-lfo"><b>LFO {i + 1}</b>
            <Seg value={l.wave} label={`LFO ${i + 1} waveform`} options={LFO_WAVES.map((w) => ({ id: w, label: w === "sawtooth" ? "saw" : w }))} onChange={(w) => edit((m) => { m.lfos[i]!.wave = w; })} tone="purple" />
            <select value={l.sync ?? "free"} aria-label={`LFO ${i + 1} timing`} title="Free (Hz) or locked to the beat engine's tempo" onChange={(e) => edit((m) => { const v = e.target.value; if (v === "free") delete m.lfos[i]!.sync; else m.lfos[i]!.sync = v as LfoDivision; })}><option value="free">Free (Hz)</option>{LFO_DIVISIONS.map((d) => <option key={d} value={d}>Synced {d}</option>)}</select>
            {!l.sync && <Knob label="Rate" value={Math.log(l.rate / 0.05) / Math.log(20 / 0.05)} def={0.4} onChange={(v) => edit((m) => { m.lfos[i]!.rate = 0.05 * Math.pow(20 / 0.05, v); })} format={(v) => `${(0.05 * Math.pow(20 / 0.05, v)).toFixed(2)}Hz`} size={30} />}
          </span>))}
        <small className="hint">LFOs run freely, so every held note moves together. Synced LFOs follow the beat engine's tempo (120 BPM when there is none).</small>
      </div>
      <table className="pkx-table"><thead><tr><th>From</th><th>To</th><th>Amount</th><th /></tr></thead><tbody>
        {mod.routes.map((r) => (
          <tr key={r.id}>
            <td><select value={r.src} aria-label="Modulation source" onChange={(e) => edit((m) => { m.routes.find((x) => x.id === r.id)!.src = e.target.value as ModSource; })}>{MOD_SOURCES.map((x) => <option key={x} value={x}>{SRC_LABEL[x]}</option>)}</select></td>
            <td><select value={r.dst} aria-label="Modulation destination" onChange={(e) => edit((m) => { m.routes.find((x) => x.id === r.id)!.dst = e.target.value as ModDest; })}>{MOD_DESTS.map((x) => <option key={x} value={x}>{DEST_LABEL[x]}</option>)}</select></td>
            <td><input type="range" min={-100} max={100} value={Math.round(r.amount * 100)} aria-label="Modulation amount" onChange={(e) => edit((m) => { m.routes.find((x) => x.id === r.id)!.amount = Number(e.target.value) / 100; })} /> {ROUTE_AMOUNT_FMT((r.amount + 1) / 2)}</td>
            <td><button onClick={() => edit((m) => { m.routes = m.routes.filter((x) => x.id !== r.id); })} aria-label="Remove route">✕</button></td>
          </tr>))}
        {mod.routes.length === 0 && <tr><td colSpan={4} className="hint">No routes yet: this instrument is not modulated.</td></tr>}
      </tbody></table>
      <button disabled={mod.routes.length >= MAX_ROUTES} onClick={() => edit((m) => { m.routes.push({ id: `r${Date.now().toString(36)}`, src: "lfo1", dst: "cutoff", amount: 0.5 }); })}>Add a route</button>
      {active.factory && <small className="hint"> Editing makes your own copy of the factory sound.</small>}
    </div>
  );
}

export function SynthEditor() {
  const { performanceSound: s } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  const [sel, setSel] = useState(0);
  useEffect(() => { const o1 = s.library.subscribe(() => tick()); return o1; }, [s]);
  const active = s.library.active();
  const idx = Math.min(sel, active.layers.length - 1); const layer = active.layers[idx]!;
  const edit = (patch: (l: LayerDef) => void) => { const id = s.library.active().id; const lid = layer.id; s.library.edit(id, (p) => { const t = p.layers.find((x) => x.id === lid); if (t) patch(t); }); s.refreshPreset(); };
  return (
    <div className="pkx-synth">
      <div className="pkx-row">
        {active.layers.map((l, i) => <button key={l.id} className={`pkx-tabbtn ${i === idx ? "on" : ""}`} onClick={() => setSel(i)}>{String.fromCharCode(65 + i)} · {l.name}</button>)}
        <label className="pkx-inline"><input type="checkbox" checked={layer.enabled} onChange={(e) => edit((l) => { l.enabled = e.target.checked; })} /> on</label>
        {active.factory && <small className="hint">Editing makes your own copy; the factory sound never changes.</small>}
      </div>
      <div className="pkx-synth-grid">
        <div>
          <h4>Oscillator 1</h4>
          <Seg value={layer.wave} label="Oscillator 1 waveform" options={WAVES} onChange={(w) => edit((l) => { l.wave = w; })} tone="blue" />
          <div className="pkx-knobs">
            <Knob label="Octave" value={(layer.octave + 3) / 6} def={0.5} onChange={(v) => edit((l) => { l.octave = Math.round(v * 6 - 3); })} format={(v) => `${Math.round(v * 6 - 3)}`} />
            <Knob label="Level" value={layer.gain} def={0.8} onChange={(v) => edit((l) => { l.gain = v; })} />
            <Knob label="Pan" value={(layer.pan + 1) / 2} def={0.5} onChange={(v) => edit((l) => { l.pan = v * 2 - 1; })} format={(v) => (v - 0.5).toFixed(2)} />
            <Knob label="Sub" value={layer.sub} onChange={(v) => edit((l) => { l.sub = v; })} />
          </div>
          <h4>Oscillator 2</h4>
          <Seg value={layer.wave2} label="Oscillator 2 waveform" options={[{ id: "none" as const, label: "Off" }, ...WAVES]} onChange={(w) => edit((l) => { l.wave2 = w; })} tone="blue" />
          <div className="pkx-knobs">
            <Knob label="Mix" value={layer.mix2} onChange={(v) => edit((l) => { l.mix2 = v; })} />
            <Knob label="Detune" value={(layer.detune2 + 100) / 200} def={0.5} onChange={(v) => edit((l) => { l.detune2 = Math.round(v * 200 - 100); })} format={(v) => `${Math.round(v * 200 - 100)}c`} />
          </div>
        </div>
        <div><h4>Amplitude envelope</h4><EnvelopeGraph env={layer.env} onChange={(e) => edit((l) => { l.env = e; })} />
          <small className="hint">Drag the three points, or focus one and use the arrow keys.</small></div>
        <div><h4>Filter</h4>
          <Seg value={layer.filter.type} label="Filter type" options={FILTERS} onChange={(t) => edit((l) => { l.filter = { ...l.filter, type: t }; })} tone="blue" />
          <FilterGraph filter={layer.filter} onChange={(f) => edit((l) => { l.filter = f; })} />
          <div className="pkx-knobs">
            <Knob label="Env depth" value={(layer.filter.envOct + 6) / 12} def={0.5} onChange={(v) => edit((l) => { l.filter = { ...l.filter, envOct: v * 12 - 6 }; })} format={(v) => `${(v * 12 - 6).toFixed(1)}oct`} />
            <Knob label="Key track" value={layer.filter.keyTrack} onChange={(v) => edit((l) => { l.filter = { ...l.filter, keyTrack: v }; })} />
            <Knob label="Velocity" value={layer.filter.velToCutoff} onChange={(v) => edit((l) => { l.filter = { ...l.filter, velToCutoff: v }; })} />
          </div>
        </div>
      </div>
      <ModMatrixEditor />
    </div>
  );
}
