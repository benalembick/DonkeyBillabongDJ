import { useEffect, useReducer, useState } from "react";
import { useApp } from "./context";
import type { InstrumentCategory, LayerDef } from "../performance-keys/audio/types";
import { runInstrumentBenchmark, type BenchReport } from "../performance-keys/audio/benchmark";
import { adviseLatency } from "../performance-keys/audio/latencyTest";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };
const CATS: (InstrumentCategory | "favourites" | "")[] = ["", "favourites", "piano", "keys", "organ", "lead", "pluck", "bass", "pad", "strings", "percussion", "fx", "toolkit"];

function useTick(ms: number): () => void {
  const { performanceSound: s } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const id = setInterval(tick, ms); const off = s.on("change", () => tick()); const off2 = s.library.subscribe(() => tick()); return () => { clearInterval(id); off(); off2(); }; }, [s, ms]);
  return tick;
}

/** Instrument chooser, layer sub-mixer and the performance mixer strip. */
export function SoundPanel() {
  const { performanceSound: s, performanceKeys: pk } = useApp();
  useTick(120);
  const [query, setQuery] = useState(""); const [cat, setCat] = useState<InstrumentCategory | "favourites" | "">("");
  const [layersOpen, setLayersOpen] = useState(false);
  useEffect(() => { void s.prepare(); }, [s]);
  const st = s.getStatus(); const lib = s.library; const active = lib.active();
  const results = lib.search(query, cat || undefined);
  const lv = s.pollLevel();
  const vol = pk.getParam("pk.volume") ?? 0.5;
  const editLayer = (l: LayerDef, patch: Partial<LayerDef>) => { lib.edit(active.id, (p) => { const t = p.layers.find((x) => x.id === l.id); if (t) Object.assign(t, patch); }); s.refreshPreset(); };

  return (
    <div style={box}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
        <b>Instrument</b>
        <span role="status" className="hint">{st.state === "ready" ? "● ready" : st.state === "preparing" ? "… preparing" : st.state === "fault" ? "✖ stopped" : st.state === "unavailable" ? "✖ audio unavailable" : "○ idle"}</span>
        {st.state === "fault" && <button onClick={() => void s.reset()}>Reset sound</button>}
        {st.message && st.state !== "ready" && <span className="hint">{st.message}</span>}
        {st.state === "ready" && st.message !== "Ready" && <span className="hint">{st.message}</span>}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input placeholder="Search instruments" aria-label="Search instruments" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value as typeof cat)} aria-label="Category">{CATS.map((c) => <option key={c} value={c}>{c === "" ? "All categories" : c === "favourites" ? "★ Favourites" : c}</option>)}</select>
        <select value={active.id} onChange={(e) => s.selectPreset(e.target.value)} aria-label="Instrument">
          {results.some((p) => p.id === active.id) ? null : <option value={active.id}>{active.name}</option>}
          {results.map((p) => <option key={p.id} value={p.id}>{p.favourite ? "★ " : ""}{p.name}{p.factory ? "" : " (yours)"}</option>)}
        </select>
        <button aria-pressed={active.favourite} aria-label={active.favourite ? "Remove from favourites" : "Add to favourites"} onClick={() => lib.setFavourite(active.id, !active.favourite)}>{active.favourite ? "★" : "☆"}</button>
        <button onClick={() => { const c = lib.duplicate(active.id); if (c) s.selectPreset(c.id); }}>Duplicate</button>
        {!active.factory && <button onClick={() => { if (window.confirm(`Delete “${active.name}”?`)) { lib.delete(active.id); s.refreshPreset(); } }}>Delete</button>}
      </div>
      <p className="hint" style={{ margin: "6px 0" }}>{active.description} · {active.layers.length} layer{active.layers.length > 1 ? "s" : ""} · up to {active.maxVoices} notes{active.mono ? " · monophonic" : ""}</p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(200px,1fr))", gap: 8, alignItems: "end" }}>
        <label>Volume {Math.round(vol * 100)}%<input type="range" min={0} max={100} value={Math.round(vol * 100)} onChange={(e) => pk.setParam("pk.volume", Number(e.target.value) / 100)} style={{ width: "100%" }} /></label>
        <label>Pan {st.pan.toFixed(2)}<input type="range" min={-100} max={100} value={Math.round(st.pan * 100)} onChange={(e) => s.setPan(Number(e.target.value) / 100)} style={{ width: "100%" }} /></label>
        <label>Bass {lib.prefs.lowDb.toFixed(0)} dB<input type="range" min={-12} max={12} value={lib.prefs.lowDb} onChange={(e) => s.setTone(Number(e.target.value), lib.prefs.highDb)} style={{ width: "100%" }} /></label>
        <label>Treble {lib.prefs.highDb.toFixed(0)} dB<input type="range" min={-12} max={12} value={lib.prefs.highDb} onChange={(e) => s.setTone(lib.prefs.lowDb, Number(e.target.value))} style={{ width: "100%" }} /></label>
        <label>Output <select value={st.routing} onChange={(e) => void s.setRouting(e.target.value as "master" | "cue" | "both")} aria-label="Output routing">
          <option value="master">Master (the room)</option><option value="cue">Headphones only (audition)</option><option value="both">Master + headphones</option></select></label>
        <div>
          <button aria-pressed={st.muted} onClick={() => s.setMuted(!st.muted)} style={{ fontWeight: st.muted ? 700 : 400 }}>{st.muted ? "MUTED" : "Mute"}</button>{" "}
          <span aria-label="Level">Level <meter min={0} max={1} value={Math.min(1, lv.peak)} /> {lv.clipped && <b role="alert">CLIP</b>}</span>
        </div>
      </div>
      <p className="hint" style={{ margin: "6px 0" }}>Notes sounding: {st.voices} (layers {st.layerVoices}){st.stolen ? ` · ${st.stolen} stolen` : ""}{st.droppedNotes ? ` · ${st.droppedNotes} played before sound was ready` : ""}. The crossfader does not affect this channel. A fast limiter protects the output.{st.cueAvailable === false ? " Headphone-only needs a 4-channel output such as the DDJ-SB." : ""}</p>

      <button onClick={() => setLayersOpen(!layersOpen)} aria-expanded={layersOpen}>{layersOpen ? "▾" : "▸"} Layers ({active.layers.length})</button>
      {layersOpen && <table style={{ width: "100%", marginTop: 6 }}>
        <thead><tr style={{ textAlign: "left" }}><th>On</th><th>Layer</th><th>Level</th><th>Pan</th><th>Octave</th><th>Transpose</th></tr></thead>
        <tbody>{active.layers.map((l) => <tr key={l.id}>
          <td><input type="checkbox" checked={l.enabled} aria-label={`${l.name} enabled`} onChange={(e) => editLayer(l, { enabled: e.target.checked })} /></td>
          <td>{l.name}{l.keyLow > 0 || l.keyHigh < 127 ? <span className="hint"> (keys {l.keyLow}–{l.keyHigh})</span> : null}</td>
          <td><input type="range" min={0} max={100} value={Math.round(l.gain * 100)} aria-label={`${l.name} level`} onChange={(e) => editLayer(l, { gain: Number(e.target.value) / 100 })} /></td>
          <td><input type="range" min={-100} max={100} value={Math.round(l.pan * 100)} aria-label={`${l.name} pan`} onChange={(e) => editLayer(l, { pan: Number(e.target.value) / 100 })} /></td>
          <td><input type="number" min={-3} max={3} value={l.octave} style={{ width: 50 }} aria-label={`${l.name} octave`} onChange={(e) => editLayer(l, { octave: Number(e.target.value) })} /></td>
          <td><input type="number" min={-12} max={12} value={l.transpose} style={{ width: 50 }} aria-label={`${l.name} transpose`} onChange={(e) => editLayer(l, { transpose: Number(e.target.value) })} /></td>
        </tr>)}</tbody>
      </table>}
      {layersOpen && active.factory && <p className="hint">Editing a factory instrument makes your own copy; the factory sound never changes.</p>}
    </div>
  );
}

/** Audio diagnostics + the offline benchmark. */
export function SoundDiagnostics() {
  const { performanceSound: s } = useApp();
  useTick(500);
  const st = s.getStatus();
  const [report, setReport] = useState<BenchReport | null>(null); const [running, setRunning] = useState(false); const [err, setErr] = useState("");
  const run = async () => { setRunning(true); setErr(""); try { setReport(await runInstrumentBenchmark()); } catch (e) { setErr(String(e)); } finally { setRunning(false); } };
  const f = (n: number) => n.toFixed(3);
  const [lb, setLb] = useState<Awaited<ReturnType<typeof s.measureLoopback>> | null>(null); const [lbBusy, setLbBusy] = useState(false); const [lbErr, setLbErr] = useState("");
  const loop = async () => { setLbBusy(true); setLbErr(""); setLb(null); try { setLb(await s.measureLoopback()); } catch (e) { setLbErr(e instanceof Error ? e.message : String(e)); } finally { setLbBusy(false); } };
  return (
    <div style={box}>
      <b>Instrument audio</b>
      <div>State: {st.state} · sample rate {st.sampleRate || "—"} Hz · audio buffer latency {st.baseLatencyMs === null ? "n/a" : `${st.baseLatencyMs.toFixed(1)} ms`} · reported output latency {st.outputLatencyMs === null ? "n/a" : `${st.outputLatencyMs.toFixed(1)} ms`} <span className="hint">(as reported by the browser; not a measured speaker latency)</span></div>
      <div>Note-on cost on the main thread: median {f(st.noteOnP50)} ms · p95 {f(st.noteOnP95)} ms · max {f(st.noteOnMax)} ms · voices {st.voices} · stolen {st.stolen} · dropped {st.droppedNotes} · faults {st.faults}</div>
      <div style={{ marginTop: 6 }}><button onClick={() => void loop()} disabled={lbBusy}>{lbBusy ? "Measuring… (5 clicks)" : "Measure real latency (loopback)"}</button>
        <span className="hint"> Plays 5 short clicks through the Keys output and listens on your default input. Put a microphone next to a speaker, or run a cable from the output to a line input. The clicks are audible, so keep the room volume low.</span>
        {lbErr && <div role="alert">{lbErr}</div>}
        {lb && <div role="status">{lb.roundTripMs ? <>Round trip: median <b>{lb.roundTripMs.median.toFixed(1)} ms</b> (min {lb.roundTripMs.min.toFixed(1)}, max {lb.roundTripMs.max.toFixed(1)}; {lb.found}/{lb.trials} clicks heard). One-way estimate ≈ {lb.oneWayEstimateMs!.toFixed(1)} ms (half of the round trip, an estimate). </> : null}<span className="hint">{lb.note}</span>{(() => { const a = adviseLatency(lb, (st.baseLatencyMs ?? 0) + (st.outputLatencyMs ?? 0) || null); return <><div><b>{a.headline}</b></div><ul style={{ margin: "2px 0 0 18px" }}>{a.steps.map((t, i) => <li key={i}>{t}</li>)}</ul></>; })()}</div>}</div>
      <button onClick={() => void run()} disabled={running}>{running ? "Running benchmark…" : "Run offline benchmark"}</button> <span className="hint">Renders instruments offline: it does not use or disturb the live audio.</span>
      {err && <div role="alert">{err}</div>}
      {report && <>
        <table style={{ width: "100%", marginTop: 6, fontSize: 12 }}>
          <thead><tr style={{ textAlign: "left" }}><th>Instrument</th><th>Notes held</th><th>Peak layers</th><th>noteOn p50 / p95 / max (ms)</th><th>Render × real time</th></tr></thead>
          <tbody>{report.rows.map((r, i) => <tr key={i}><td>{r.preset}</td><td>{r.polyphony}</td><td>{r.layerVoicesPeak}</td><td>{f(r.noteOnP50Ms)} / {f(r.noteOnP95Ms)} / {f(r.noteOnMaxMs)}</td><td>{r.renderRealtimeFactor.toFixed(3)}</td></tr>)}</tbody>
        </table>
        <div>Onset trials: {report.onset.trials} notes at fractional times · constant offset {f(report.onset.meanOffsetMs)} ms · jitter (max deviation) {f(report.onset.jitterMaxMs)} ms · missed {report.onset.missed}</div>
        <div className="hint">{report.note}</div>
      </>}
    </div>
  );
}
