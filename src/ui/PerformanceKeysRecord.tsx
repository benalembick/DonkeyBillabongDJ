import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useApp } from "./context";
import { GRID_BEATS, NoteHistory, addNote, bakeGenerated, deleteNotes, loopNotes, moveNotes, notesToPattern, quantiseLengths, quantiseNotes, scaleVelocity, transposeNotes, type Take, type TakeNote } from "../performance-keys/record/recorder";
import { noteName } from "../performance-keys";
import { StudioOpen } from "./PerformanceKeysAudio";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };
const download = (name: string, bytes: Uint8Array | string, type: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** Piano roll for one take: shows what sounded, edits notes with undo, and hands the result on. */
function PianoRoll({ take, onClose }: { take: Take; onClose: () => void }) {
  const { recorder, rhythm } = useApp();
  const hist = useRef(new NoteHistory(take.notes.map((n) => ({ ...n }))));
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const [sel, setSel] = useState<Set<number>>(new Set()); const [grid, setGrid] = useState("1/16"); const [msg, setMsg] = useState(""); const [gen, setGen] = useState(true);
  const notes = hist.current.notes; const g = GRID_BEATS[grid]!;
  const apply = (n: TakeNote[]) => { hist.current.apply(n); bump(); };
  const ids = sel.size ? sel : undefined;
  const { lo, hi, beats } = useMemo(() => ({ lo: Math.min(48, ...notes.map((n) => n.pitch)) - 1, hi: Math.max(72, ...notes.map((n) => n.pitch)) + 1, beats: Math.max(8, Math.ceil(Math.max(0, ...notes.map((n) => n.start + n.len)) / 4) * 4) }), [notes]);
  const W = 640, H = Math.min(260, (hi - lo + 1) * 8), px = W / beats, ph = H / (hi - lo + 1);
  const save = () => { recorder.update(take.id, hist.current.notes); setMsg("Saved."); };
  const toPattern = () => { const r = notesToPattern(hist.current.notes, take.name); if (!r) { setMsg("Nothing to turn into a pattern."); return; } const saved = rhythm.savePattern(r.pattern); setMsg(saved ? `Added to Rhythm as “${saved.name}”. Choose Pattern mode and hold a chord.${r.truncated ? " The clip was cut at 64 steps." : ""}${r.dropped ? ` ${r.dropped} overlapping note(s) were left out.` : ""}` : "Could not save the pattern."); };
  return (
    <div style={{ ...box, background: "rgba(128,128,128,.08)" }} aria-label="Piano roll">
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <b>{take.name}</b><span className="hint">{notes.length} notes · {take.bpm.toFixed(0)} BPM{take.key ? ` · ${take.key}` : ""} · {sel.size ? `${sel.size} selected` : "all notes"}</span>
        <button onClick={onClose}>Close</button>
      </div>
      <svg width={W} height={H} style={{ background: "#111", display: "block", margin: "6px 0", maxWidth: "100%" }} onDoubleClick={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const x = (e.clientX - r.left) * (W / r.width), y = (e.clientY - r.top) * (H / r.height); apply(addNote(notes, Math.round((x / px) / g) * g, hi - Math.floor(y / ph), g * 2)); }} role="application" aria-label="Notes (double-click to add)">
        {Array.from({ length: Math.floor(beats) + 1 }, (_, b) => <line key={b} x1={b * px} x2={b * px} y1={0} y2={H} stroke={(b + Math.round(take.barOffset)) % 4 === 0 ? "#555" : "#2a2a2a"} />)}
        {notes.map((n) => <rect key={n.id} x={n.start * px} y={(hi - n.pitch) * ph} width={Math.max(2, n.len * px - 1)} height={Math.max(2, ph - 1)} fill={n.src === "generated" ? "#e0b050" : "#4a9eff"} opacity={0.4 + (n.vel / 127) * 0.6} stroke={sel.has(n.id) ? "#fff" : "none"} onClick={(e) => { e.stopPropagation(); setSel((s) => { const t = new Set(e.shiftKey ? s : []); if (s.has(n.id) && e.shiftKey) t.delete(n.id); else t.add(n.id); return t; }); }}><title>{noteName(n.pitch)} · vel {n.vel} · {n.src}</title></rect>)}
      </svg>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <button disabled={!hist.current.canUndo()} onClick={() => { hist.current.undo(); bump(); }}>Undo</button><button disabled={!hist.current.canRedo()} onClick={() => { hist.current.redo(); bump(); }}>Redo</button>
        <select value={grid} onChange={(e) => setGrid(e.target.value)} aria-label="Grid">{Object.keys(GRID_BEATS).map((k) => <option key={k}>{k}</option>)}</select>
        <button onClick={() => apply(quantiseNotes(notes, g, 1, ids))}>Quantise</button><button onClick={() => apply(quantiseNotes(notes, g, 0.5, ids))}>Half-way</button><button onClick={() => apply(quantiseLengths(notes, g, ids))}>Lengths</button>
        <button onClick={() => apply(transposeNotes(notes, 1, ids))}>+1</button><button onClick={() => apply(transposeNotes(notes, -1, ids))}>−1</button><button onClick={() => apply(transposeNotes(notes, 12, ids))}>+oct</button><button onClick={() => apply(transposeNotes(notes, -12, ids))}>−oct</button>
        <button onClick={() => apply(scaleVelocity(notes, 1.15, ids))}>Louder</button><button onClick={() => apply(scaleVelocity(notes, 0.87, ids))}>Softer</button>
        <button disabled={!sel.size} onClick={() => apply(moveNotes(notes, g, sel))}>Later</button><button disabled={!sel.size} onClick={() => apply(moveNotes(notes, -g, sel))}>Earlier</button>
        <button disabled={!sel.size} onClick={() => { apply(deleteNotes(notes, sel)); setSel(new Set()); }}>Delete</button>
        <button onClick={() => apply(bakeGenerated(notes))} title="Make generated notes ordinary notes">Bake generated</button>
        <button onClick={() => apply(loopNotes(notes, 4, 4))} title="Repeat the first bar four times">Loop first bar ×4</button>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 6 }}>
        <button onClick={save} style={{ fontWeight: 700 }}>Save edits</button>
        <label><input type="checkbox" checked={gen} onChange={(e) => setGen(e.target.checked)} /> Include generated notes in exports</label>
        <button onClick={() => { recorder.update(take.id, hist.current.notes); const b = recorder.exportMidi(take.id, { generated: gen }); if (b) download(`${take.name}.mid`, b, "audio/midi"); }}>Export MIDI (for Production Studio or any editor)</button>
        <button onClick={() => { recorder.update(take.id, hist.current.notes); const b = recorder.exportMidi(take.id, { generated: true, source: "input" }); if (b) download(`${take.name} (keys pressed).mid`, b, "audio/midi"); }}>Export keys pressed</button>
        <button onClick={toPattern}>Use as a live pattern</button>
      </div>
      {msg && <p role="status" className="hint">{msg}</p>}
      <p className="hint" style={{ margin: "4px 0" }}>Blue notes were played; amber notes were generated by the arpeggiator, pattern or accompaniment. Double-click the grid to add a note. Click a note to select (Shift adds).</p>
    </div>
  );
}

/** Recording controls and saved takes. Nothing records until Record is pressed. */
export function RecorderPanel() {
  const { recorder: r } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const id = setInterval(tick, 500); const off = r.on(() => tick()); return () => { clearInterval(id); off(); }; }, [r]);
  const [open, setOpen] = useState<string | null>(null); const [msg, setMsg] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const rec = r.isRecording(); const openTake = open ? r.get(open) : undefined;
  return (
    <div style={box} aria-label="Performance recording">
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <b>Record a performance</b>
        {rec ? <><span role="status" style={{ color: "#e05050", fontWeight: 700 }}>● Recording {mmss(r.elapsedMs())} · {r.noteCount()} notes</span><button onClick={() => { const t = r.stop(); if (t) { setOpen(t.id); setMsg(""); } }}>Stop and keep</button><button onClick={() => r.discard()}>Discard</button></>
          : <><button onClick={() => r.start()} style={{ fontWeight: 700 }}>● Record</button><span className="hint">Captures the keys you press, what sounded (played, generated), knob moves and markers. To record audio too, use “Record audio with a take” below.</span></>}
        <button onClick={() => file.current?.click()}>Import MIDI…</button>
        <input ref={file} type="file" accept=".mid,.midi,audio/midi" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; const res = r.importMidi(new Uint8Array(await f.arrayBuffer()), f.name.replace(/\.[^.]+$/, "")); if (res.ok) { setOpen(res.take.id); setMsg(""); } else setMsg(res.error); }} />
      </div>
      {msg && <p role="alert" style={{ color: "#e0b050" }}>{msg}</p>}
      {r.issues.map((m, i) => <p key={i} role="alert" style={{ color: "#e0b050" }}>{m}</p>)}
      <ul style={{ listStyle: "none", padding: 0, margin: "6px 0" }}>
        {r.list().map((t) => (
          <li key={t.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "2px 0" }}>
            <input defaultValue={t.name} onBlur={(e) => r.rename(t.id, e.target.value)} aria-label="Take name" style={{ width: 200 }} />
            <span className="hint">{mmss(t.durationMs)} · {t.notes.length} notes ({t.notes.filter((n) => n.src === "generated").length} generated){t.recovered ? " · recovered" : ""}</span>
            {t.audio && <span className="hint">+ {t.audio.files.length} audio</span>}<button onClick={() => setOpen(open === t.id ? null : t.id)}>{open === t.id ? "Close" : "Edit"}</button><StudioOpen take={t} /><button onClick={() => { r.remove(t.id); if (open === t.id) setOpen(null); }}>Delete</button>
          </li>
        ))}
        {r.list().length === 0 && <li className="hint">No takes yet.</li>}
      </ul>
      {openTake && <PianoRoll key={openTake.id} take={openTake} onClose={() => setOpen(null)} />}
    </div>
  );
}
