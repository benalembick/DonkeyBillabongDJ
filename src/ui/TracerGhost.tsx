/**
 * Arrangement overlay for the Production Studio timeline: the project's section markers, and the Track Tracer
 * reference as a "ghost arrangement" (sections, instrument-role dots, energy curve, phrase lines). It is drawing only —
 * no audio, no clip, never exported or recorded — and it ignores the pointer so it never gets in the way of editing.
 */
import { useMemo, useSyncExternalStore } from "react";
import { useApp } from "./context";
import { colorFor } from "../tracer/timing";
import { roleInfo } from "../tracer/arrangement/types";
import { planFromReference } from "../tracer/arrangement/plan";
import { analysisStatus } from "../tracer/analysis/status";

export function ArrangementOverlay({ zoom }: { zoom: number }) {
  const app = useApp(); const tracer = app.tracer; const studio = app.production;
  const t = useSyncExternalStore(tracer.subscribe, tracer.getState); const s = useSyncExternalStore(studio.subscribe, studio.getState, studio.getState);
  const doc = t.doc; const g = t.ghost; const markers = s.project.markers;
  const roles = useMemo(() => { if (!doc || !g.lanes) return new Map<string, string[]>(); const plan = planFromReference(doc, { includeSuggested: true }); return new Map(plan.sections.map((p) => [p.fromId ?? "", p.roles as string[]])); }, [doc, g.lanes]);
  const showGhost = !!doc && g.show && g.view !== "production";
  const a = doc?.analysis && doc.grid.bpm > 0 && analysisStatus(doc.analysis, { bpm: doc.grid.bpm, firstBeat: doc.grid.firstBeat, beatsPerBar: doc.grid.beatsPerBar || 4 }).state === "current" ? doc.analysis : null;
  const energy = useMemo(() => {
    if (!a || !g.energy) return null; const rms = a.curves.rms; const bars = a.novelty.length; const per = a.beatsPerBar; const v: number[] = [];
    for (let b = 0; b < bars; b++) { let sum = 0, n = 0; for (let i = b * per; i < Math.min(rms.length, (b + 1) * per); i++) { sum += rms[i]; n++; } v.push(n ? sum / n : -90); }
    const sorted = [...v].sort((x, y) => x - y); const lo = sorted[Math.floor(sorted.length * .1)] ?? 0, hi = sorted[Math.floor(sorted.length * .95)] ?? 1; return { v, lo, span: Math.max(1e-6, hi - lo) };
  }, [a, g.energy]);
  const off = doc?.offset ?? 0; const solid = g.view === "reference";
  return <div className="tt-ghost-layer" aria-hidden>
    {markers.map((m) => <div key={m.id} className="tt-pmarker" style={{ left: m.time * zoom }}><span>{m.label}</span></div>)}
    {showGhost && doc && <div className={`tt-ghost${solid ? " solid" : ""}`} style={{ opacity: solid ? 1 : g.opacity }}>
      {doc.sections.filter((x) => x.review !== "rejected").map((x) => <div key={x.id} className={`tt-gsec${x.review === "suggested" ? " suggested" : ""}`} style={{ left: (x.start + off) * zoom, width: Math.max(3, (x.end - x.start) * zoom), ["--c" as string]: colorFor(x) }} title={`Reference: ${x.name}`}>
        <b>{x.name}</b>{g.lanes && <span className="tt-groles">{(roles.get(x.id) ?? []).map((r) => <i key={r} style={{ background: roleInfo(r as never).color }} title={roleInfo(r as never).label} />)}</span>}</div>)}
      {a && g.phrases && a.phrase.bars && Array.from({ length: Math.ceil(a.novelty.length / a.phrase.bars) + 1 }, (_, k) => { const bar = a.phrase.offset + k * a.phrase.bars!; if (bar < 0 || bar > a.novelty.length) return null; return <i key={k} className="tt-gphrase" style={{ left: (a.t0 + bar * a.beat * a.beatsPerBar + off) * zoom }} />; })}
      {energy && <svg className="tt-genergy" width={Math.ceil((doc.duration + off) * zoom)} height={44} preserveAspectRatio="none"><polyline fill="none" stroke="#9fd0ff" strokeWidth="1.6" points={energy.v.map((v, i) => `${(a!.t0 + (i + .5) * a!.beat * a!.beatsPerBar + off) * zoom},${42 - Math.max(0, Math.min(1, (v - energy.lo) / energy.span)) * 38}`).join(" ")} /></svg>}
    </div>}
  </div>;
}
