import { useEffect, useMemo, useReducer, useRef } from "react";
import { useApp } from "../context";
import type { SamplerSetup } from "../../performance-keys/sampler/types";
import { beatSlices, equalSlices, transientSlices } from "../../performance-keys/sampler/slicing";
import { noteName } from "../../performance-keys";

const BINS = 900;
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

/** Large waveform of the active sampler setup's sample, with draggable slice markers (slicer setups). Edits go through the sampler library like the small panel does. */
export function WaveformEditor() {
  const { samplerLibrary: lib, performanceSound: snd } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  const drag = useRef<number | null>(null); const svg = useRef<SVGSVGElement>(null);
  useEffect(() => { const id = setInterval(tick, 700); return () => clearInterval(id); }, []);
  const active = lib.active();
  const data = active?.sampleId ? lib.getSample(active.sampleId) : null;
  const peaks = useMemo(() => {
    if (!data) return null; const ch = data.channels[0]; if (!ch?.length) return null;
    const out = new Float32Array(BINS); const per = ch.length / BINS;
    for (let b = 0; b < BINS; b++) { let m = 0; const a = Math.floor(b * per), z = Math.min(ch.length, Math.floor((b + 1) * per)); const step = Math.max(1, Math.floor((z - a) / 64)); for (let i = a; i < z; i += step) { const v = Math.abs(ch[i]!); if (v > m) m = v; } out[b] = m; }
    return out;
  }, [data]);
  if (!active || (active.kind !== "slicer" && active.kind !== "pitch")) return <p className="hint">Choose a Slicer or Pitch Play sampler setup in the browser (or make one from a sample below) to see its waveform and cut it into pieces.</p>;
  if (!data || !peaks) return <p className="hint">“{active.name}” has no sample loaded yet. Pick a sample in the list below and press “Make a sound set from the selected sample”.</p>;
  const slicer = active.kind === "slicer"; const seconds = data.channels[0]!.length / data.rate;
  const edit = (fn: (s: SamplerSetup) => void) => { const r = lib.edit(active.id, fn); if (r && r.id !== active.id) lib.select(r.id); snd.refreshSampler(); tick(); };
  const setSlices = (next: number[]) => edit((s) => { s.slices = [...next].sort((a, b) => a - b); s.order = undefined; });
  const frac = (e: React.PointerEvent): number => { const r = svg.current!.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 0.999); };
  const W = BINS, H = 150;
  return (
    <div className="pkx-wave">
      <div className="pkx-row">
        <b>{data.name}</b><small className="hint">{seconds.toFixed(2)} s · {Math.round(data.rate / 100) / 10} kHz{data.bpm ? ` · ${Math.round(data.bpm)} BPM` : ""}{slicer ? ` · ${active.slices.length} pieces from key ${noteName(active.firstNote)}` : ` · plays at its own pitch on ${noteName(active.rootNote)}`}</small>
        <span className="pkx-grow" />
        {slicer && <>
          {[4, 8, 16, 32].map((n) => <button key={n} onClick={() => setSlices(equalSlices(n))}>{n} equal</button>)}
          <button onClick={() => setSlices(transientSlices(data.channels[0]!, data.rate, 16))} title="Cut at the loudest hits">Hits</button>
          <button disabled={!data.bpm} onClick={() => data.bpm && setSlices(beatSlices(seconds, data.bpm, 1))} title={data.bpm ? "One piece per beat" : "This sample has no known tempo"}>Beats</button>
          <button onClick={() => setSlices([0])}>Clear</button></>}
      </div>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} className="pkx-wavesvg" aria-label={`Waveform of ${data.name}`}
        onPointerDown={(e) => { if (!slicer || drag.current !== null) return; const f = frac(e); if (active.slices.every((s) => Math.abs(s - f) > 0.006) && active.slices.length < 64) setSlices([...active.slices, f]); }}
        onPointerMove={(e) => { if (drag.current === null) return; const i = drag.current; const f = frac(e); const next = [...active.slices]; next[i] = clamp(f, i > 0 ? next[i - 1]! + 0.004 : 0, i < next.length - 1 ? next[i + 1]! - 0.004 : 0.999); edit((s) => { s.slices = next; }); }}
        onPointerUp={() => { drag.current = null; }} onPointerLeave={() => { drag.current = null; }}>
        <line x1={0} x2={W} y1={H / 2} y2={H / 2} className="axis" />
        {Array.from(peaks).map((p, i) => <line key={i} x1={i + 0.5} x2={i + 0.5} y1={H / 2 - p * (H / 2 - 4)} y2={H / 2 + p * (H / 2 - 4)} className="peak" />)}
        {slicer && active.slices.map((s, i) => (
          <g key={i} className="mark" transform={`translate(${s * W} 0)`}>
            <line x1={0} x2={0} y1={0} y2={H} />
            <rect x={-3} y={0} width={14} height={16} rx={2} role="slider" tabIndex={0} aria-label={`Slice ${i + 1} start`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s * 100)}
              onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture?.(e.pointerId); drag.current = i; }}
              onDoubleClick={() => { if (active.slices.length > 1) setSlices(active.slices.filter((_, k) => k !== i)); }}
              onKeyDown={(e) => { if ((e.key === "Delete" || e.key === "Backspace") && active.slices.length > 1) { setSlices(active.slices.filter((_, k) => k !== i)); e.preventDefault(); } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const next = [...active.slices]; next[i] = clamp(next[i]! + (e.key === "ArrowRight" ? 0.004 : -0.004), 0, 0.999); setSlices(next); e.preventDefault(); } }} />
            <text x={7} y={12} textAnchor="middle">{i + 1}</text>
          </g>))}
      </svg>
      <small className="hint">{slicer ? "Click the waveform to add a cut. Drag a numbered marker to move it; double-click it (or press Delete) to remove it. Each piece plays on its own key." : "Pitch Play plays this whole sound at different pitches across the keys; switch to a Slicer setup to cut it into pieces."}</small>
    </div>
  );
}
