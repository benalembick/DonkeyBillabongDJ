import { useEffect, useReducer, useRef, useState } from "react";
import { useApp } from "./context";
import { DRUM_PATTERNS, LAYERS } from "../performance-keys/sampler/drums";
import { beatSlices, equalSlices, transientSlices, waveformPeaks } from "../performance-keys/sampler/slicing";
import type { SamplerKind, SamplerSetup, SampleData } from "../performance-keys/sampler/types";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };
function useTick(on: (cb: () => void) => () => void): void {
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const id = setInterval(tick, 250); const off = on(() => tick()); return () => { clearInterval(id); off(); }; }, [on]);
}

/** Drum machine: starts only when you press Start, follows the deck tempo, layers on/off, fills on the next bar. */
export function DrumMachinePanel() {
  const { rhythm: r } = useApp();
  useTick((cb) => r.on("change", cb));
  const st = r.state(); const c = st.config; const on = st.drums.on;
  const layers = new Set(c.drumLayers);
  return (
    <div style={box} aria-label="Drum machine">
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <b>Drum machine</b>
        <span role="status" className="hint">{on ? (st.status === "running" ? "● playing on the beat" : st.status === "paused" ? `⏸ ${st.message}` : "… waiting for the next bar") : "○ stopped"}</span>
        <button onClick={() => r.toggleDrums()} aria-pressed={on} style={{ fontWeight: 700 }}>{on ? "Stop drums" : "Start drums"}</button>
      </div>
      <p className="hint" style={{ margin: "4px 0" }}>Plays original drum patterns at the followed deck's tempo, starting on a bar line. Nothing plays until you press Start.</p>
      <label>Pattern{" "}
        <select value={c.drumPattern} onChange={(e) => r.update({ drumPattern: e.target.value })}>
          {DRUM_PATTERNS.filter((p) => !p.fill).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.bpm[0]}–{p.bpm[1]} BPM)</option>)}
        </select>
      </label>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "6px 0" }} role="group" aria-label="Drum layers">
        {LAYERS.map((l) => <button key={l.id} aria-pressed={layers.has(l.id)} onClick={() => r.toggleLayer(l.id)} style={{ fontWeight: layers.has(l.id) ? 700 : 400, outline: layers.has(l.id) ? "2px solid #4a9eff" : "none" }}>{l.label}</button>)}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }} role="group" aria-label="Fills">
        <span>Fill on next bar:</span>
        {DRUM_PATTERNS.filter((p) => p.fill).map((p) => <button key={p.id} disabled={!on || st.drums.fillPending !== null} onClick={() => r.fill(p.id)}>{p.name.replace("Fill: ", "")}</button>)}
        {st.drums.fillPending && <span className="hint">queued</span>}
      </div>
      <label style={{ display: "block", marginTop: 6 }}>Level{" "}
        <input type="range" min={0} max={1} step={0.01} value={c.drumLevel} onChange={(e) => r.update({ drumLevel: Number(e.target.value) })} />
      </label>
    </div>
  );
}

const KINDS: { id: SamplerKind; label: string; help: string }[] = [
  { id: "kit", label: "Drum / sample kit", help: "Each key plays its own sound." },
  { id: "pitch", label: "Pitch Play", help: "One sound, played at different pitches across the keys. Pitch changes speed as well (no time-stretch)." },
  { id: "slicer", label: "Slicer", help: "A sound cut into pieces, one piece per key." },
];

async function decodeFile(f: File): Promise<SampleData> {
  const ctx = new AudioContext();
  try {
    const b = await ctx.decodeAudioData(await f.arrayBuffer());
    return { id: "new", name: f.name.replace(/\.[^.]+$/, ""), rate: b.sampleRate, source: "imported", origin: "Imported file", channels: Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, i) => b.getChannelData(i).slice()) };
  } finally { void ctx.close(); }
}

/** Sampler: kits, Pitch Play and slicer, sample library with import and capture from a deck. */
export function SamplerPanel() {
  const { samplerLibrary: lib, performanceSound: snd, captureSample, musicalContext: mc } = useApp();
  useTick((cb) => lib.on("change", cb));
  const [msg, setMsg] = useState(""); const [q, setQ] = useState(""); const [beats, setBeats] = useState(4); const [deck, setDeck] = useState(0);
  const [newKind, setNewKind] = useState<SamplerKind>("pitch"); const [sel, setSel] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null); const importFile = useRef<HTMLInputElement>(null);
  const active = lib.active(); const activeId = lib.activeId();
  const samples = lib.listSamples(q);
  const sampleId = sel ?? active?.sampleId ?? null;
  const edit = (fn: (s: SamplerSetup) => void) => { if (!activeId) return; lib.edit(activeId, fn); snd.refreshSampler(); };
  const peaks = (() => { const s = sampleId ? lib.getSample(sampleId) : null; return s ? waveformPeaks(s, 160) : null; })();
  const choose = (id: string | null) => { snd.selectSource(id); setMsg(id ? "" : "Back to the synth instruments."); };
  return (
    <div style={box} aria-label="Sampler">
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <b>Sampler</b>
        <span className="hint">{active ? `Playing: ${active.name}` : "Off: keys play the synth instrument"}</span>
        {active && <button onClick={() => choose(null)}>Back to synth</button>}
      </div>
      <label>Sound set{" "}
        <select value={activeId ?? ""} onChange={(e) => choose(e.target.value || null)}>
          <option value="">Synth instrument</option>
          {lib.allSetups().map((s) => <option key={s.id} value={s.id}>{s.name}{s.factory ? "" : " (mine)"}</option>)}
        </select>
      </label>
      {active && <p className="hint" style={{ margin: "4px 0" }}>{KINDS.find((k) => k.id === active.kind)?.help} {active.description}</p>}

      {active && active.kind !== "kit" && (
        <div style={{ margin: "6px 0" }}>
          {active.kind === "pitch" && <label>Root key (plays the original pitch){" "}<input type="number" min={0} max={127} value={active.rootNote} onChange={(e) => edit((s) => { s.rootNote = Number(e.target.value); })} style={{ width: 60 }} /></label>}
          {active.kind === "pitch" && <label style={{ marginLeft: 10 }}><input type="checkbox" checked={active.mono} onChange={(e) => edit((s) => { s.mono = e.target.checked; })} /> One note at a time</label>}
          <label style={{ marginLeft: 10 }}><input type="checkbox" checked={active.reverse} onChange={(e) => edit((s) => { s.reverse = e.target.checked; })} /> Reverse</label>
          <label style={{ marginLeft: 10 }}><input type="checkbox" checked={active.loop} onChange={(e) => edit((s) => { s.loop = e.target.checked; s.hold = e.target.checked || s.hold; })} /> Loop while held</label>
          {active.kind === "slicer" && (
            <div style={{ marginTop: 6, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <span>Cut into:</span>
              {[4, 8, 16].map((n) => <button key={n} onClick={() => edit((s) => { s.slices = equalSlices(n); s.order = undefined; })}>{n} equal</button>)}
              <button onClick={() => { const d = active.sampleId ? lib.getSample(active.sampleId) : null; if (d) edit((s) => { s.slices = transientSlices(d.channels[0]!, d.rate, 16); s.order = undefined; }); }}>Find hits</button>
              <button onClick={() => { const d = active.sampleId ? lib.getSample(active.sampleId) : null; if (d?.bpm) edit((s) => { s.slices = beatSlices(d.channels[0]!.length / d.rate, d.bpm!, 1); s.order = undefined; }); else setMsg("This sample has no tempo. Capture from a deck to get beat slices."); }}>Per beat</button>
              <button onClick={() => edit((s) => { const n = s.slices.length; const o = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j]!, o[i]!]; } s.order = o; })}>Shuffle order</button>
              <button onClick={() => edit((s) => { s.order = undefined; })}>In order</button>
              <label><input type="checkbox" checked={active.altReverse} onChange={(e) => edit((s) => { s.altReverse = e.target.checked; })} /> Every other one backwards</label>
              <label>Pitch variation ±{active.pitchVar} <input type="range" min={0} max={12} step={1} value={active.pitchVar} onChange={(e) => edit((s) => { s.pitchVar = Number(e.target.value); })} /></label>
              <span className="hint">{active.slices.length} pieces from key {active.firstNote}</span>
            </div>
          )}
        </div>
      )}

      <details open>
        <summary>Sample library ({samples.length})</summary>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", margin: "6px 0" }}>
          <input aria-label="Search samples" placeholder="Search samples" value={q} onChange={(e) => setQ(e.target.value)} />
          <button onClick={() => file.current?.click()}>Import audio file…</button>
          <input ref={file} type="file" accept="audio/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; try { const d = await lib.addSample(await decodeFile(f)); setSel(d.id); setMsg(`Imported “${d.name}”.`); } catch (err) { setMsg(`Could not read that file: ${String(err)}`); } }} />
          <span>Capture last</span>
          <select value={beats} onChange={(e) => setBeats(Number(e.target.value))}>{[1, 2, 4, 8, 16].map((n) => <option key={n} value={n}>{n} beats</option>)}</select>
          <span>of deck</span>
          <select value={deck} onChange={(e) => setDeck(Number(e.target.value))}>{mc.availableDecks().map((d) => <option key={d} value={d}>{String.fromCharCode(65 + d)}</option>)}</select>
          <button onClick={async () => { const r = await captureSample(deck, beats); setMsg(r.ok ? "Captured. It is a copy; the deck is untouched." : r.error); if (r.ok) setSel(r.id); }}>Capture</button>
        </div>
        {msg && <p role="status" className="hint">{msg}</p>}
        {lib.loadIssues.map((m, i) => <p key={i} role="alert" style={{ color: "#e0b050" }}>{m}</p>)}
        <ul style={{ listStyle: "none", padding: 0, margin: 0, maxHeight: 180, overflow: "auto" }}>
          {samples.map((s) => (
            <li key={s.id} style={{ display: "flex", gap: 6, alignItems: "center", padding: "2px 0", background: s.id === sampleId ? "rgba(74,158,255,.15)" : undefined }}>
              <button aria-label={s.favourite ? "Remove favourite" : "Favourite"} onClick={() => lib.setFavourite(s.id, !s.favourite)}>{s.favourite ? "★" : "☆"}</button>
              <button onClick={() => setSel(s.id)} style={{ flex: 1, textAlign: "left" }}>{s.name}{s.seconds ? ` · ${s.seconds.toFixed(1)}s` : ""}{s.bpm ? ` · ${Math.round(s.bpm)} BPM` : ""}</button>
              {s.source !== "factory" && <button onClick={() => { void lib.deleteSample(s.id); snd.refreshSampler(s.id); if (sel === s.id) setSel(null); }}>Delete</button>}
            </li>
          ))}
        </ul>
        {peaks && <svg width="100%" height="40" viewBox="0 0 160 40" preserveAspectRatio="none" aria-label="Waveform">{Array.from(peaks).map((p, i) => <line key={i} x1={i} x2={i} y1={20 - p * 19} y2={20 + p * 19} stroke="#4a9eff" />)}{active?.kind === "slicer" && active.slices.map((p, i) => <line key={`s${i}`} x1={p * 160} x2={p * 160} y1={0} y2={40} stroke="#e0b050" />)}</svg>}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
          <select value={newKind} onChange={(e) => setNewKind(e.target.value as SamplerKind)}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
          <button disabled={!sampleId} onClick={() => { const s = lib.create(newKind, `${samples.find((x) => x.id === sampleId)?.name ?? "Sample"} (${newKind})`, sampleId); snd.selectSource(s.id); }}>Make a sound set from the selected sample</button>
          {active && !active.factory && <button onClick={() => { lib.delete(active.id); snd.selectSource(null); }}>Delete this sound set</button>}
          {active && <button onClick={() => { const t = lib.export(active.id); if (t) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([t], { type: "application/json" })); a.download = `${active.name}.pk-sampler.json`; a.click(); } }}>Export</button>}
          <button onClick={() => importFile.current?.click()}>Import sound set…</button>
          <input ref={importFile} type="file" accept=".json,application/json" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; const r = lib.import(await f.text()); setMsg(r.ok ? `Imported “${r.setup.name}”.` : r.error); }} />
        </div>
      </details>
    </div>
  );
}
