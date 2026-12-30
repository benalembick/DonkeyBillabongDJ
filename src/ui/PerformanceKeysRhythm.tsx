import { useEffect, useReducer, useState } from "react";
import { useApp } from "./context";
import { ARP_MODES, DIVISION_LABEL, DIVISIONS, FACTORY_PATTERNS, STYLES, defaultStep, MAX_STEPS, type Division, type Pattern, type PatternStep } from "../performance-keys/rhythm/patterns";
import { QUANT_BEATS, type RhythmConfig } from "../performance-keys/rhythm/engine";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };

function useRhythmTick(): void {
  const { rhythm } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const id = setInterval(tick, 200); const off = rhythm.on("change", () => tick()); return () => { clearInterval(id); off(); }; }, [rhythm]);
}

const MODES: { id: RhythmConfig["mode"]; label: string; help: string }[] = [
  { id: "off", label: "Off", help: "Each key sounds its own note." },
  { id: "arp", label: "Arpeggiator", help: "Hold a note or chord and it plays the notes one by one in time with the track." },
  { id: "pattern", label: "Pattern", help: "A rhythm pattern (bass, stabs, a gate) plays on the chord you hold." },
  { id: "accompaniment", label: "Auto Accompaniment", help: "One held key plays a bass line and chords in a style. You start and stop it." },
];

/** Beat-synchronised performance: arpeggiator, patterns, accompaniment and note quantising. */
export function RhythmPanel() {
  const { rhythm: r, musicalContext: mc } = useApp();
  useRhythmTick();
  const st = r.state(); const c = st.config; const set = (p: Partial<RhythmConfig>) => r.update(p);
  const mode = MODES.find((m) => m.id === c.mode)!;
  const ctx = mc.get();
  return (
    <div style={box} aria-label="Beat synchronised performance">
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <b>Rhythm</b>
        <span role="status" className="hint">{st.status === "running" ? `● running${st.bpm ? ` · ${st.bpm.toFixed(1)} BPM` : ""}` : st.status === "paused" ? `⏸ ${st.message}` : st.status === "waiting" ? "… waiting for the beat" : "○ idle"}</span>
        <button onClick={() => r.stopAll()} disabled={!st.running && st.queued.length === 0}>Stop rhythm</button>
      </div>
      <div role="radiogroup" aria-label="Rhythm mode" style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "6px 0" }}>
        {MODES.map((m) => <button key={m.id} role="radio" aria-checked={c.mode === m.id} onClick={() => set({ mode: m.id })} style={{ fontWeight: c.mode === m.id ? 700 : 400, outline: c.mode === m.id ? "2px solid #4a9eff" : "none" }}>{m.label}</button>)}
      </div>
      <p className="hint" style={{ margin: "4px 0" }}>{mode.help}</p>
      {c.mode !== "off" && c.tempoSource === "follow" && ctx.deck === null && <p role="alert" style={{ color: "#e0b050", margin: "4px 0" }}>⚠ No deck is being followed, so there is no beat to play on. Follow a deck, or switch the tempo to “My own tempo”.</p>}

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <label>Tempo <select value={c.tempoSource} onChange={(e) => set({ tempoSource: e.target.value as RhythmConfig["tempoSource"] })} aria-label="Tempo source"><option value="follow">follow the deck</option><option value="manual">my own tempo</option></select></label>
        {c.tempoSource === "manual" && <label>BPM <input type="number" min={40} max={220} value={c.manualBpm} onChange={(e) => set({ manualBpm: Number(e.target.value) })} style={{ width: 64 }} aria-label="Manual BPM" /></label>}
        {c.tempoSource === "follow" && <label>If the beat grid is lost <select value={c.onNoGrid} onChange={(e) => set({ onNoGrid: e.target.value as RhythmConfig["onNoGrid"] })}><option value="pause">pause</option><option value="free-run">keep going at my tempo</option></select></label>}
        <label>Single notes land on <select value={c.quantise} onChange={(e) => set({ quantise: e.target.value as RhythmConfig["quantise"] })} aria-label="Quantise notes"><option value="off">the moment I press</option><option value="1/16">the next 16th</option><option value="1/8">the next 8th</option><option value="beat">the next beat</option><option value="bar">the next bar</option><option value="phrase">the next phrase</option></select></label>
      </div>

      {c.mode === "off" && <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
        <label>Keys <select value={c.noteStyle} onChange={(e) => set({ noteStyle: e.target.value as RhythmConfig["noteStyle"] })} aria-label="Note behaviour"><option value="hold">sound while held</option><option value="toggle">press to start, press again to stop</option><option value="oneshot">play for a set time</option></select></label>
        {c.noteStyle === "oneshot" && <label>Length {c.oneShotMs} ms <input type="range" min={50} max={4000} step={50} value={c.oneShotMs} onChange={(e) => set({ oneShotMs: Number(e.target.value) })} /></label>}
      </div>}
      {c.mode === "arp" && (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
          <label>Pattern <select value={c.arpMode} onChange={(e) => set({ arpMode: e.target.value as RhythmConfig["arpMode"] })} aria-label="Arpeggio pattern">{ARP_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
          <label>Rate <select value={c.arpDivision} onChange={(e) => set({ arpDivision: e.target.value as Division })} aria-label="Arpeggio rate">{DIVISIONS.map((d) => <option key={d} value={d}>{d} ({DIVISION_LABEL[d]})</option>)}</select></label>
          <label>Octaves <input type="number" min={1} max={4} value={c.arpOctaves} onChange={(e) => set({ arpOctaves: Number(e.target.value) })} style={{ width: 48 }} /></label>
          <label>Gate {Math.round(c.arpGate * 100)}% <input type="range" min={5} max={200} value={Math.round(c.arpGate * 100)} onChange={(e) => set({ arpGate: Number(e.target.value) / 100 })} /></label>
          <label>Swing {Math.round(c.arpSwing * 100)}% <input type="range" min={0} max={100} value={Math.round(c.arpSwing * 100)} onChange={(e) => set({ arpSwing: Number(e.target.value) / 100 })} /></label>
          <label>Length <input type="number" min={0} max={64} value={c.arpLength} onChange={(e) => set({ arpLength: Number(e.target.value) })} style={{ width: 52 }} aria-label="Pattern length (0 = automatic)" /></label>
          <label>Velocity <select value={c.arpVelocity} onChange={(e) => set({ arpVelocity: e.target.value as RhythmConfig["arpVelocity"] })}><option value="played">as I play</option><option value="fixed">fixed</option></select></label>
          {c.arpVelocity === "fixed" && <input type="range" min={1} max={127} value={c.arpFixedVel} onChange={(e) => set({ arpFixedVel: Number(e.target.value) })} aria-label="Fixed velocity" />}
          <label>New chord <select value={c.retrigger} onChange={(e) => set({ retrigger: e.target.value as RhythmConfig["retrigger"] })}><option value="restart">restarts on the beat</option><option value="continue">continues</option></select></label>
        </div>
      )}
      {c.mode === "pattern" && (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
          <label>Pattern <select value={c.patternId} onChange={(e) => set({ patternId: e.target.value })} aria-label="Pattern">{r.allPatterns().map((p) => <option key={p.id} value={p.id}>{p.name}{p.factory ? "" : " (yours)"}</option>)}</select></label>
        </div>
      )}
      {c.mode === "accompaniment" && (
        <div style={{ marginTop: 8 }}>
          <label>Style <select value={c.styleId} onChange={(e) => set({ styleId: e.target.value })} aria-label="Accompaniment style">{STYLES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <span className="hint"> {STYLES.find((s) => s.id === c.styleId)?.note} · suits about {STYLES.find((s) => s.id === c.styleId)?.bpm.join("–")} BPM</span>
          <div style={{ marginTop: 6 }} aria-label="Key ranges">
            <span className="hint">Single-Key Performance: a different style for different parts of the keyboard (MIDI note numbers, middle C is 60).</span>
            {c.ranges.map((x, i) => (
              <div key={i} style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4 }}>
                <label>from <input type="number" min={0} max={127} value={x.low} onChange={(e) => set({ ranges: c.ranges.map((y, j) => (j === i ? { ...y, low: Number(e.target.value) } : y)) })} style={{ width: 56 }} aria-label={`Range ${i + 1} lowest note`} /></label>
                <label>to <input type="number" min={0} max={127} value={x.high} onChange={(e) => set({ ranges: c.ranges.map((y, j) => (j === i ? { ...y, high: Number(e.target.value) } : y)) })} style={{ width: 56 }} aria-label={`Range ${i + 1} highest note`} /></label>
                <select value={x.styleId} onChange={(e) => set({ ranges: c.ranges.map((y, j) => (j === i ? { ...y, styleId: e.target.value } : y)) })} aria-label={`Range ${i + 1} style`}>{STYLES.map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}</select>
                <button onClick={() => set({ ranges: c.ranges.filter((_, j) => j !== i) })} aria-label={`Remove range ${i + 1}`}>Remove</button>
              </div>
            ))}
            {c.ranges.length < 8 && <button onClick={() => set({ ranges: [...c.ranges, { low: 36, high: 59, styleId: c.styleId }] })} style={{ marginTop: 4 }}>Add a key range</button>}
          </div>
          <p className="hint" style={{ margin: "4px 0" }}>All parts play on the current instrument. Hold one key (or a chord) to start; release to stop, or turn on Latch to keep it going.</p>
        </div>
      )}
      {c.mode !== "off" && (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
          <label><input type="checkbox" checked={c.latch} onChange={(e) => set({ latch: e.target.checked })} /> Latch (keeps playing after you let go; press the same key again to stop)</label>
          <label>Starts on <select value={c.startAt} onChange={(e) => set({ startAt: e.target.value as RhythmConfig["startAt"] })}><option value="step">the next step</option><option value="beat">the next beat</option><option value="bar">the next bar</option></select></label>
          <label>Humanise {Math.round(c.humanise * 100)}% <input type="range" min={0} max={100} value={Math.round(c.humanise * 100)} onChange={(e) => set({ humanise: Number(e.target.value) / 100 })} /></label>
          <label>Swing {Math.round(c.swing * 100)}% <input type="range" min={0} max={100} value={Math.round(c.swing * 100)} onChange={(e) => set({ swing: Number(e.target.value) / 100 })} /></label>
          <label>Note length ×{c.gateScale.toFixed(2)} <input type="range" min={25} max={200} value={Math.round(c.gateScale * 100)} onChange={(e) => set({ gateScale: Number(e.target.value) / 100 })} /></label>
        </div>
      )}

      {(st.running || st.queued.length > 0) && (
        <div style={{ marginTop: 8 }} aria-label="Queue">
          {st.running && <div className="hint">Playing on: {st.held.length ? st.held.map((n) => ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][n % 12]).join(" ") : "–"}{st.step !== null ? ` · step ${st.step + 1}` : ""}</div>}
          {st.queued.map((q) => <div key={q.id} role="status" style={{ display: "flex", gap: 8, alignItems: "center" }}>⏳ {q.label} on the next {q.unit === "beat" || q.unit === "bar" || q.unit === "phrase" ? q.unit : q.unit + " note"} <span className="hint">({q.beatsAway.toFixed(1)} beats)</span><button onClick={() => r.cancel(q.id)} aria-label={`Cancel ${q.label}`}>Cancel</button></div>)}
          {c.quantise !== "off" && QUANT_BEATS[c.quantise] > 0 && st.queued.length === 0 && <span className="hint">Notes you press will wait for the {c.quantise === "beat" || c.quantise === "bar" || c.quantise === "phrase" ? c.quantise : `${c.quantise} note`} line. Let go before it arrives to cancel.</span>}
        </div>
      )}
      {c.mode === "off" && c.quantise !== "off" && <p className="hint" style={{ margin: "6px 0 0" }}>Notes you press wait for the next {c.quantise === "beat" || c.quantise === "bar" || c.quantise === "phrase" ? c.quantise : `${c.quantise} note`} line (when a deck is playing with a reliable beat grid). Let go before it arrives to cancel.</p>}
      {st.stats.resyncs > 0 && <p className="hint" style={{ margin: "4px 0 0" }}>Re-aligned to the beat {st.stats.resyncs} time{st.stats.resyncs > 1 ? "s" : ""} (seek, loop, deck change or stop).</p>}
    </div>
  );
}

const TONE_LABEL = (t: number[]) => t.join("+");

/** A small step editor for reusable patterns. */
export function PatternEditor() {
  const { rhythm: r } = useApp();
  useRhythmTick();
  const [draft, setDraft] = useState<Pattern | null>(null); const [msg, setMsg] = useState(""); const [importText, setImportText] = useState("");
  const all = r.allPatterns(); const current = all.find((p) => p.id === r.config().patternId) ?? all[0]!;
  const open = draft ?? current;
  const editing = draft !== null;
  const patch = (fn: (p: Pattern) => void) => { const copy: Pattern = JSON.parse(JSON.stringify(open)) as Pattern; fn(copy); setDraft(copy); };
  const patchStep = (i: number, fn: (s: PatternStep) => void) => patch((p) => { fn(p.steps[i]!); });
  return (
    <details style={box}><summary><b>Pattern editor</b> <span className="hint">create and reuse your own rhythms</span></summary>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "8px 0" }}>
        <select value={open.id} onChange={(e) => { setDraft(null); r.update({ patternId: e.target.value }); }} aria-label="Pattern to edit">{all.map((p) => <option key={p.id} value={p.id}>{p.name}{p.factory ? "" : " (yours)"}</option>)}</select>
        <input value={open.name} onChange={(e) => patch((p) => { p.name = e.target.value; })} aria-label="Pattern name" />
        <label>Step <select value={open.division} onChange={(e) => patch((p) => { p.division = e.target.value as Division; })}>{DIVISIONS.map((d) => <option key={d} value={d}>{d}</option>)}</select></label>
        <label>Steps <input type="number" min={1} max={MAX_STEPS} value={open.steps.length} onChange={(e) => patch((p) => { const n = Math.max(1, Math.min(MAX_STEPS, Number(e.target.value) || 1)); while (p.steps.length < n) p.steps.push(defaultStep()); p.steps.length = n; })} style={{ width: 56 }} /></label>
        <label>Swing {Math.round(open.swing * 100)}% <input type="range" min={0} max={100} value={Math.round(open.swing * 100)} onChange={(e) => patch((p) => { p.swing = Number(e.target.value) / 100; })} /></label>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }} aria-label="Steps">
        {open.steps.map((s, i) => (
          <div key={i} style={{ border: "1px solid #555", borderRadius: 4, padding: 4, width: 92, background: s.rest ? "transparent" : "#1d3550" }}>
            <button aria-pressed={!s.rest} onClick={() => patchStep(i, (x) => { x.rest = !x.rest; })} style={{ width: "100%" }}>{i + 1}: {s.rest ? "rest" : "play"}</button>
            <label className="hint">notes <input value={TONE_LABEL(s.tones)} onChange={(e) => patchStep(i, (x) => { const t = e.target.value.split("+").map((v) => Number(v.trim())).filter((v) => Number.isFinite(v)); x.tones = t.length ? t.slice(0, 8) : [0]; })} style={{ width: 60 }} aria-label={`Step ${i + 1} notes`} /></label>
            <label className="hint">oct <input type="number" min={-3} max={3} value={s.oct} onChange={(e) => patchStep(i, (x) => { x.oct = Number(e.target.value); })} style={{ width: 40 }} /></label>
            <label className="hint">vel <input type="range" min={0} max={100} value={Math.round(s.vel * 100)} onChange={(e) => patchStep(i, (x) => { x.vel = Number(e.target.value) / 100; })} style={{ width: 70 }} /></label>
            <label className="hint">gate <input type="range" min={5} max={200} value={Math.round(s.gate * 100)} onChange={(e) => patchStep(i, (x) => { x.gate = Number(e.target.value) / 100; })} style={{ width: 70 }} /></label>
            <label className="hint">chance <input type="range" min={0} max={100} value={Math.round(s.prob * 100)} onChange={(e) => patchStep(i, (x) => { x.prob = Number(e.target.value) / 100; })} style={{ width: 70 }} /></label>
            <label className="hint"><input type="checkbox" checked={!!s.accent} onChange={(e) => patchStep(i, (x) => { x.accent = e.target.checked; })} /> accent</label>
          </div>
        ))}
      </div>
      <p className="hint">“notes” are chord-note numbers: 0 is the lowest note you hold, 1 the next, and so on (several joined with + make a chord). Patterns follow the key and chord you play, so they always fit.</p>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button disabled={!editing} onClick={() => { const saved = r.savePattern(open); setMsg(saved ? `Saved “${saved.name}”` : "Could not save"); setDraft(null); }}>{open.factory ? "Save as my own" : "Save"}</button>
        <button disabled={!editing} onClick={() => setDraft(null)}>Discard changes</button>
        <button onClick={() => { const d = r.duplicatePattern(open.id); setMsg(d ? `Duplicated as “${d.name}”` : ""); setDraft(null); }}>Duplicate</button>
        {!open.factory && <button onClick={() => { if (window.confirm(`Delete “${open.name}”?`)) { r.deletePattern(open.id); setDraft(null); } }}>Delete</button>}
        <button onClick={() => { const t = r.exportPattern(open.id); if (t) { void navigator.clipboard?.writeText(t); setMsg("Pattern copied to the clipboard"); } }}>Export</button>
      </div>
      <textarea rows={3} value={importText} onChange={(e) => setImportText(e.target.value)} placeholder="Paste an exported pattern here" aria-label="Pattern JSON" style={{ width: "100%", marginTop: 6 }} />
      <button onClick={() => { const res = r.importPattern(importText); setMsg(res.ok ? `Imported “${res.pattern.name}”` : res.error); if (res.ok) setImportText(""); }}>Import</button>
      {msg && <span role="status" className="hint"> {msg}</span>}
      <p className="hint">{FACTORY_PATTERNS.length} built-in patterns; yours are saved on this computer.</p>
    </details>
  );
}

/** Save and recall whole performing setups. */
export function LivePresetsPanel() {
  const { livePresets: lp } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => lp.subscribe(() => tick()), [lp]);
  const [name, setName] = useState(""); const [sel, setSel] = useState(""); const [msg, setMsg] = useState(""); const [text, setText] = useState("");
  const list = lp.list();
  return (
    <details style={box}><summary><b>Saved setups</b> <span className="hint">bring back a whole performance setup with one click</span></summary>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8, alignItems: "center" }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this setup" aria-label="Setup name" />
        <button onClick={() => { const p = lp.save(name); setName(""); setSel(p.id); setMsg(`Saved “${p.name}”`); }}>Save current setup</button>
        <select value={sel} onChange={(e) => setSel(e.target.value)} aria-label="Saved setups"><option value="">Choose…</option>{list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <button disabled={!sel} onClick={() => setMsg(lp.apply(sel) ? "Setup loaded. Nothing sounds until you play." : "Could not load that setup")}>Load</button>
        <button disabled={!sel} onClick={() => { if (lp.overwrite(sel)) setMsg("Updated with the current setup"); }}>Update</button>
        <button disabled={!sel} onClick={() => { if (window.confirm("Delete this setup?")) { lp.delete(sel); setSel(""); } }}>Delete</button>
        <button disabled={!sel} onClick={() => { const t = lp.export(sel); if (t) { void navigator.clipboard?.writeText(t); setMsg("Copied to the clipboard"); } }}>Export</button>
      </div>
      <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste an exported setup here" aria-label="Setup JSON" style={{ width: "100%", marginTop: 6 }} />
      <button onClick={() => { const r = lp.import(text); setMsg(r.ok ? `Imported “${r.preset.name}”` : r.error); if (r.ok) setText(""); }}>Import</button>
      {msg && <span role="status" className="hint"> {msg}</span>}
    </details>
  );
}
