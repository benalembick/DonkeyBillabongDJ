import { useEffect, useReducer, useState } from "react";
import { useApp } from "./context";
import { KEYS_TAPS, type KeysTapId } from "../performance-keys/audio/PerformanceSound";
import type { Take } from "../performance-keys/record/recorder";
import { PUBLISH_KINDS } from "../performance-keys/record/production";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };
const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const WET = { dry: "no effects", wet: "with effects", mixed: "with effects" } as const;

/** Record the Keys' audio (one or several sources) together with a take. Nothing records until you press the button. */
export function AudioRecordPanel() {
  const { keysAudio: ka, recorder: r } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const id = setInterval(tick, 300); const off = ka.on("change", () => tick()); const off2 = r.on(() => tick()); return () => { clearInterval(id); off(); off2(); }; }, [ka, r]);
  const [sel, setSel] = useState<Set<KeysTapId>>(new Set(["keys-post"])); const [msg, setMsg] = useState("");
  const st = ka.state(); const na = ka.available(); const busy = st.state === "starting" || st.state === "stopping";
  const toggle = (id: KeysTapId) => setSel((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const start = async () => {
    setMsg(""); const e = await ka.start([...sel], "Performance Keys"); if (e) { setMsg(e); return; }
    r.start(); ka.markTake();
  };
  const stop = async () => {
    const t = r.stop(); const s = await ka.stop();
    if (t && s) { r.attachAudio(t.id, s); setMsg(s.files.length ? `Saved ${s.files.length} audio ${s.files.length === 1 ? "file" : "files"} with “${t.name}”.${s.warnings.length ? " " + s.warnings.join(" ") : ""}` : (s.warnings.join(" ") || "No audio was saved.")); }
    else if (s) setMsg(s.warnings.join(" "));
  };
  return (
    <div style={box} aria-label="Record audio">
      <b>Record audio with a take</b>
      <p className="hint" style={{ margin: "4px 0" }}>Pick what to record. Each choice is saved as its own WAV file, all starting together, with the MIDI take. The DJ master recording already includes the Keys; this records them on their own. Nothing records until you press the button.</p>
      <div role="group" aria-label="Audio sources" style={{ display: "grid", gap: 2, margin: "6px 0" }}>
        {KEYS_TAPS.map((t) => (
          <label key={t.id} title={t.includes}><input type="checkbox" disabled={st.state !== "idle"} checked={sel.has(t.id)} onChange={() => toggle(t.id)} /> {t.label} <span className="hint">· {WET[t.wet]} · {t.fader === "pre" ? "before" : "after"} the Keys fader</span></label>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        {st.state === "recording" ? <><span role="status" style={{ color: "#e05050", fontWeight: 700 }}>● Recording {st.taps.length} {st.taps.length === 1 ? "source" : "sources"} · {mmss(st.elapsedMs)}</span><button onClick={() => void stop()}>Stop and keep</button></>
          : <button disabled={busy || !!na || sel.size === 0 || r.isRecording()} onClick={() => void start()} style={{ fontWeight: 700 }}>● Record take and audio</button>}
        {na && <span className="hint">{na}</span>}
        {st.state === "recording" && st.taps.map((t) => <span key={t.id} className="hint" title={t.label}>{t.label.split(" (")[0]}: {"▮".repeat(Math.round(t.level * 8)).padEnd(8, "▯")}{t.droppedSamples ? ` ⚠ ${t.droppedSamples} dropped` : ""}</span>)}
      </div>
      {(msg || st.message !== "Not recording audio") && <p role="status" className="hint">{msg || st.message}</p>}
    </div>
  );
}

/** Per-take hand-off: open in Production Studio with MIDI and audio choices, and say what could not be carried. */
export function StudioOpen({ take }: { take: Take }) {
  const { openTakeInStudio } = useApp();
  const [open, setOpen] = useState(false); const [mode, setMode] = useState<"new" | "add">("new"); const [midi, setMidi] = useState<"sounded" | "pressed" | "both" | "none">("sounded"); const [audio, setAudio] = useState(true);
  const [res, setRes] = useState<{ created: string[]; notTransferred: string[]; warnings: string[]; ok: boolean } | null>(null); const [busy, setBusy] = useState(false);
  return (
    <span>
      <button onClick={() => setOpen(!open)}>{open ? "Hide" : "Open in Production Studio"}</button>
      {open && (
        <div style={{ ...box, marginTop: 4 }}>
          <label>Into <select value={mode} onChange={(e) => setMode(e.target.value as "new" | "add")}><option value="new">a new project</option><option value="add">the current project (after what's there)</option></select></label>{" "}
          <label>MIDI <select value={midi} onChange={(e) => setMidi(e.target.value as typeof midi)}><option value="sounded">what sounded</option><option value="pressed">keys pressed</option><option value="both">both (pressed is muted)</option><option value="none">none</option></select></label>{" "}
          {take.audio && <label><input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} /> Audio ({take.audio.files.length} {take.audio.files.length === 1 ? "file" : "files"})</label>}{" "}
          <button disabled={busy} onClick={async () => { setBusy(true); setRes(await openTakeInStudio(take.id, { mode, midi, audio: audio && take.audio ? "all" : "none" })); setBusy(false); }}>Open</button>
          {mode === "new" && <span className="hint"> A new project replaces the open one (undo is available in Production Studio).</span>}
          {res && <div role="status" className="hint"><b>{res.ok ? "Opened. Switch to Production Studio to see it." : "Nothing was brought across."}</b>
            {res.created.map((c, i) => <div key={i}>✓ {c}</div>)}
            {res.notTransferred.map((c, i) => <div key={i} style={{ color: "#e0b050" }}>Not carried over: {c}</div>)}
            {res.warnings.map((c, i) => <div key={i} style={{ color: "#e0b050" }}>{c}</div>)}</div>}
        </div>
      )}
    </span>
  );
}

/** Resources published from Production Studio, ready to load into the keys. */
export function PublishedPanel() {
  const { published: lib, loadPublishedResource } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0); useEffect(() => lib.on(() => tick()), [lib]);
  const [msg, setMsg] = useState(""); const items = lib.list();
  return (
    <div style={box} aria-label="Published from Production Studio">
      <b>Published from Production Studio</b>
      <p className="hint" style={{ margin: "4px 0" }}>In Production Studio, select a clip and use “Publish to Performance Keys”. Published patterns, loops, kits and instruments appear here and in the matching Keys lists.</p>
      {items.length === 0 && <p className="hint">Nothing published yet.</p>}
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {items.map((i) => (
          <li key={i.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "2px 0" }}>
            <b>{i.name}</b><span className="hint">{PUBLISH_KINDS.find((k) => k.id === i.kind)?.label}{i.bpm ? ` · ${Math.round(i.bpm)} BPM` : ""}{i.key ? ` · ${i.key}` : ""} · from “{i.provenance.project}”</span>
            <button onClick={() => setMsg(loadPublishedResource(i.id).message)}>Load</button><button onClick={() => lib.remove(i.id)}>Remove</button>
          </li>
        ))}
      </ul>
      {msg && <p role="status" className="hint">{msg}</p>}
    </div>
  );
}
