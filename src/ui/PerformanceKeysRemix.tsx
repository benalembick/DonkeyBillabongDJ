import { useEffect, useReducer, useState } from "react";
import { useApp } from "./context";
import { detectRoot } from "../performance-keys/sampler/stretch";
import { slicesToKit } from "../performance-keys/sampler/slicing";
import { DEFAULT_REMIX, type RemixSettings, type SamplerSetup } from "../performance-keys/sampler/types";
import type { StemPart } from "../production/stemTracks";
import type { CaptureRegion } from "../performance-keys/sampler/capture";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };
const NOTE = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const noteName = (n: number) => `${NOTE[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
const PARTS: { id: StemPart; label: string }[] = [{ id: "vocals", label: "Vocals" }, { id: "drums", label: "Drums" }, { id: "bass", label: "Bass" }, { id: "instruments", label: "Other" }];

/** Remix controls: pitch and tempo independent of each other, root note, formant option, and stem capture. */
export function RemixPanel() {
  const { samplerLibrary: lib, performanceSound: snd, captureSample, stemCaptureStatus, musicalContext: mc } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const id = setInterval(tick, 400); const off = lib.on("change", () => tick()); return () => { clearInterval(id); off(); }; }, [lib]);
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const [deck, setDeck] = useState(0); const [parts, setParts] = useState<StemPart[]>([]); const [region, setRegion] = useState<"beats" | "bars" | "loop">("beats"); const [n, setN] = useState(4);
  const active = lib.active(); const activeId = lib.activeId();
  const rx: RemixSettings = active?.remix ?? DEFAULT_REMIX;
  const edit = (fn: (s: SamplerSetup) => void) => { if (!activeId) return; lib.edit(activeId, fn); snd.refreshSampler(); };
  const patch = (p: Partial<RemixSettings>) => edit((s) => { s.remix = { ...(s.remix ?? DEFAULT_REMIX), ...p }; });
  const sample = active?.sampleId ? lib.getSample(active.sampleId) : null;
  const st = snd.remixStatus(); const stems = stemCaptureStatus(deck);
  const reg: CaptureRegion = region === "loop" ? { kind: "loop" } : region === "bars" ? { kind: "bars", bars: n } : { kind: "beats", beats: n };
  const togglePart = (p: StemPart) => setParts((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));
  return (
    <div style={box} aria-label="Remix">
      <b>Remix: pitch, tempo and stems</b>
      <p className="hint" style={{ margin: "4px 0" }}>Change pitch without changing speed, or speed without changing pitch. Capture a loop from a deck, or just one stem of it. Captures are copies of the track's own audio; the deck is untouched.</p>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
        <span>Capture from deck</span>
        <select value={deck} onChange={(e) => setDeck(Number(e.target.value))}>{mc.availableDecks().map((d) => <option key={d} value={d}>{String.fromCharCode(65 + d)}</option>)}</select>
        <select value={region} onChange={(e) => setRegion(e.target.value as "beats" | "bars" | "loop")}><option value="beats">last beats</option><option value="bars">last bars</option><option value="loop">the active loop</option></select>
        {region !== "loop" && <select value={n} onChange={(e) => setN(Number(e.target.value))}>{(region === "bars" ? [1, 2, 4, 8] : [1, 2, 4, 8, 16]).map((v) => <option key={v} value={v}>{v}</option>)}</select>}
        <span role="group" aria-label="Which parts">{PARTS.map((p) => <label key={p.id} style={{ marginRight: 6 }}><input type="checkbox" checked={parts.includes(p.id)} onChange={() => togglePart(p.id)} /> {p.label}</label>)}</span>
        <button disabled={busy} onClick={async () => { setBusy(true); const r = await captureSample(deck, n, { region: reg, parts }); setBusy(false); setMsg(r.ok ? `Captured ${parts.length ? parts.join(" + ") : "the full mix"} (source copy, before faders and effects).` : r.error); }}>Capture</button>
        <span className="hint">{parts.length === 0 ? "No parts ticked = the full mix." : stems === "complete" ? "Stems are ready for this track." : stems === "partial" ? "Stems are still being separated." : stems === "none" ? "This track has no stems yet. Switch STEMS on for the deck first." : "No track on this deck."}</span>
      </div>

      {active && (
        <div style={{ borderTop: "1px solid var(--border, #444)", paddingTop: 6 }}>
          <label><input type="checkbox" checked={rx.mode === "independent"} onChange={(e) => patch({ mode: e.target.checked ? "independent" : "classic" })} /> Keep speed when the pitch changes (and the other way round)</label>
          <span className="hint"> {rx.mode === "independent" ? "Notes use prepared copies; a note may play the old way for a moment while its copy is made." : "Classic: pitch and speed move together, instantly."}</span>
          {rx.mode === "independent" && (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 6 }}>
              <label>Sample tempo <input type="number" min={20} max={400} value={rx.sampleBpm ?? sample?.bpm ?? ""} placeholder="BPM" onChange={(e) => patch({ sampleBpm: e.target.value ? Number(e.target.value) : null })} style={{ width: 64 }} /></label>
              <label>Play at{" "}
                <select value={rx.targetBpm === "deck" ? "deck" : rx.targetBpm ? "fixed" : "none"} onChange={(e) => patch({ targetBpm: e.target.value === "deck" ? "deck" : e.target.value === "fixed" ? Math.round(rx.sampleBpm ?? sample?.bpm ?? 120) : null })}>
                  <option value="none">its own tempo</option><option value="deck">the deck's tempo</option><option value="fixed">a set tempo</option>
                </select>
              </label>
              {typeof rx.targetBpm === "number" && <input type="number" min={20} max={400} value={rx.targetBpm} onChange={(e) => patch({ targetBpm: Number(e.target.value) || null })} style={{ width: 64 }} aria-label="Set tempo" />}
              <label>Fine tune {rx.fineCents}¢ <input type="range" min={-100} max={100} value={rx.fineCents} onChange={(e) => patch({ fineCents: Number(e.target.value) })} /></label>
              <label>Stretch ×{rx.stretch.toFixed(2)} <input type="range" min={0.5} max={2} step={0.05} value={rx.stretch} onChange={(e) => patch({ stretch: Number(e.target.value) })} /></label>
              <label><input type="checkbox" checked={rx.formant} onChange={(e) => patch({ formant: e.target.checked })} /> Keep the voice sounding natural (single voice only)</label>
              <label title="Live: the stretch and pitch are computed while you play, so tempo and key changes take effect at once and nothing waits to be prepared. Prepared: the original engine, which makes stretched copies in the background.">Engine <select value={rx.engine ?? "prepared"} onChange={(e) => patch({ engine: e.target.value as "prepared" | "live" })} aria-label="Stretch engine"><option value="prepared">Prepared (background copies)</option><option value="live" disabled={!snd.liveStretch}>Live (streaming{snd.liveStretch ? "" : ", unavailable"})</option></select></label>
              <label>Quality <select value={rx.quality} onChange={(e) => patch({ quality: e.target.value as RemixSettings["quality"] })}><option value="fast">Fast</option><option value="balanced">Balanced</option><option value="high">High</option></select></label>
              <span className="hint" role="status">{st.livePlays ? `${st.livePlays} live notes · ` : ""}{st.pending ? `Preparing ${st.pending}…` : `${st.prepared} ready`} · {(st.bytes / 1048576).toFixed(0)} MB{st.fallbacks ? ` · ${st.fallbacks} notes played the quick way` : ""}</span>
            </div>
          )}
          {active.kind === "pitch" && sample && (
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
              <button disabled={busy} onClick={async () => {
                setBusy(true); const r = await detectRoot(sample.channels, sample.rate); setBusy(false);
                if (!r) { setMsg("No clear note found in this sample. Set the root key by hand."); return; }
                lib.setSampleInfo(sample.id, { root: { note: r.note, cents: r.cents, confidence: r.confidence, manual: false } });
                setMsg(`Heard ${noteName(r.note)} (${r.cents >= 0 ? "+" : ""}${r.cents}¢), confidence ${(r.confidence * 100).toFixed(0)}%. ${r.confidence < 0.5 ? "Low confidence: check it by ear." : ""}`);
                if (r.confidence >= 0.5) edit((s) => { s.rootNote = r.note; if (s.remix) s.remix = { ...s.remix, fineCents: -r.cents }; });
              }}>Find the note</button>
              <span>Root: {noteName(active.rootNote)}{sample.info?.root ? ` · ${sample.info.root.manual ? "set by you" : `detected ${(sample.info.root.confidence * 100).toFixed(0)}%`}` : ""}</span>
              <button aria-label="Root note down one semitone" title="Root note down one semitone" onClick={() => { edit((s) => { s.rootNote = Math.max(0, s.rootNote - 1); }); lib.setSampleInfo(sample.id, { root: { note: active.rootNote - 1, cents: 0, confidence: 1, manual: true } }); }}>−</button>
              <button aria-label="Root note up one semitone" title="Root note up one semitone" onClick={() => { edit((s) => { s.rootNote = Math.min(127, s.rootNote + 1); }); lib.setSampleInfo(sample.id, { root: { note: active.rootNote + 1, cents: 0, confidence: 1, manual: true } }); }}>+</button>
            </div>
          )}
          {active.kind === "slicer" && (
            <div style={{ marginTop: 6 }}>
              <button onClick={() => { const k = slicesToKit(active, `user.${Date.now().toString(36)}`, `${active.name} (pads)`); if (!k) { setMsg("Nothing to turn into pads yet."); return; } const made = lib.create("kit", k.name, k.sampleId); lib.edit(made.id, (s) => { s.pads = k.pads; s.fold = false; if (k.remix) s.remix = k.remix; }); snd.selectSource(made.id); setMsg(`Made ${k.pads.length} pads from the slices. The slicer is unchanged.`); }}>Turn slices into a pad kit</button>
              <span className="hint"> Each slice keeps pointing at the same audio, so nothing is cut or copied.</span>
            </div>
          )}
        </div>
      )}
      {msg && <p role="status" className="hint">{msg}</p>}
    </div>
  );
}
