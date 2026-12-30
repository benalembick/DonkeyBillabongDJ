import { useEffect, useReducer, useState } from "react";
import { useApp } from "./context";
import { PLAY_MODES, type SmartConfig } from "../performance-keys/music/smartplay";
import type { ChangeTiming, FollowMode } from "../performance-keys/music/context";
import { CHORD_QUALITIES, CHORD_SUFFIX, keyName, NOTE_NAMES, toCamelot, type Voicing } from "../performance-keys/music/theory";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };
const badge = (c: "known" | "low" | "unknown"): React.CSSProperties => ({ padding: "1px 8px", borderRadius: 10, fontSize: 12, background: c === "known" ? "#1f6f3f" : c === "low" ? "#8a6a00" : "#7a2a2a", color: "#fff" });
const ORIGIN: Record<string, string> = { analysed: "detected by analysis", imported: "imported from the file's tags", manual: "set by you in the library", performer: "chosen by you here (not detected)", none: "unknown" };
const KEY_CHOICES = [...NOTE_NAMES.flatMap((n, i) => [{ text: `${n}`, label: `${n} major` }, { text: `${n}m`, label: `${n} minor` }].map((x) => ({ ...x, i })))];

function useSmartTick(): void {
  const { smartPlay, musicalContext } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const id = setInterval(() => { musicalContext.tick(); tick(); }, 250); const off = smartPlay.on("change", () => tick()); return () => { clearInterval(id); off(); }; }, [smartPlay, musicalContext]);
}

/** What the performer is following, and how sure the app is. Nothing inferred is shown as verified analysis. */
export function MusicalContextCard() {
  const { musicalContext: mc } = useApp();
  useSmartTick();
  const c = mc.get(); const f = mc.getFollow(); const decks = mc.availableDecks(); const pending = mc.pendingChange();
  const followValue = f.kind === "deck" ? `deck:${f.deck}` : f.kind;
  const setFollow = (v: string) => { const m: FollowMode = v.startsWith("deck:") ? { kind: "deck", deck: Number(v.slice(5)) } : ({ kind: v } as FollowMode); mc.setFollow(m); };
  return (
    <div style={box} aria-label="Musical context">
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <b>Following</b>
        <select value={followValue} onChange={(e) => setFollow(e.target.value)} aria-label="Which music to follow">
          <option value="master">Master deck</option>
          {decks.map((d) => <option key={d} value={`deck:${d}`}>Deck {String.fromCharCode(65 + d)}</option>)}
          <option value="manual">My own key</option>
          <option value="free">Free (no key)</option>
        </select>
        {f.kind === "manual" && <select value={c.key ? `${NOTE_NAMES[c.key.root]}${c.key.mode === "minor" ? "m" : ""}` : ""} onChange={(e) => mc.setManualKey(e.target.value || null)} aria-label="My key">
          <option value="">Choose a key…</option>{KEY_CHOICES.map((k) => <option key={k.text} value={k.text}>{k.label}</option>)}</select>}
        {(f.kind === "master" || f.kind === "deck") && <label>Change when <select value={mc.getTiming()} onChange={(e) => mc.setTiming(e.target.value as ChangeTiming)} aria-label="When to change key">
          <option value="immediate">straight away</option><option value="beat">on the next beat</option><option value="bar">on the next bar</option><option value="phrase">on the next phrase</option><option value="hold">only when I release it</option></select></label>}
        {mc.getTiming() === "hold" && <button onClick={() => mc.release()}>Release hold</button>}
      </div>
      <div style={{ marginTop: 8, display: "flex", gap: 12, alignItems: "baseline", flexWrap: "wrap" }}>
        <span style={{ fontSize: 22, fontWeight: 700 }} aria-label="Audible key">{c.keyLabel}</span>
        <span style={badge(c.certainty)} role="status">{c.certainty === "known" ? "key known" : c.certainty === "low" ? "low confidence" : "unknown"}</span>
        <span className="hint">{c.following}</span>
      </div>
      {c.key && <p className="hint" style={{ margin: "4px 0" }}>
        Key {ORIGIN[c.origin]}{c.originalKey && c.shiftSemitones !== 0 ? ` · original ${keyName(c.originalKey)} (${toCamelot(c.originalKey)}), shifted ${c.shiftSemitones > 0 ? "+" : ""}${c.shiftSemitones} semitones` : ""}
        {c.originalConfidence !== null && c.origin === "analysed" ? ` · ${Math.round(c.originalConfidence * 100)}% sure` : ""}{c.keyLock ? " · key lock on" : ""}{c.bpm ? ` · ${c.bpm.toFixed(1)} BPM` : ""}
      </p>}
      {c.compatible.length > 0 && <p className="hint" style={{ margin: "4px 0" }}>Tracks that mix well with this key: {c.compatible.join(", ")}</p>}
      {pending && <p role="status" className="hint">Key change waiting for the next {pending.timing}: Deck {pending.toDeck === null ? "–" : String.fromCharCode(65 + pending.toDeck)}. Notes you are holding keep their pitch.</p>}
      {c.warnings.map((w) => <p key={w} role="alert" style={{ margin: "4px 0", color: "#e0b050" }}>⚠ {w}</p>)}
      <p className="hint" style={{ margin: "4px 0" }}>Playing in the key of a track keeps your notes in key, but it does not guarantee every chord in the song agrees. Trust your ears.</p>
    </div>
  );
}

/** Beginner-first Smart Play controls. */
export function SmartPlayPanel() {
  const { smartPlay: sp } = useApp();
  useSmartTick();
  const [custom, setCustom] = useState(""); const [name, setName] = useState("");
  const st = sp.state(); const c = st.config; const mode = PLAY_MODES.find((m) => m.id === c.mode)!;
  const set = (patch: Partial<SmartConfig>) => sp.update(patch);
  const chordish = c.mode === "one-finger" || c.mode === "progression";
  return (
    <div style={box} aria-label="Smart Play">
      <b>Smart Play</b>
      <div role="radiogroup" aria-label="Play mode" style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "6px 0" }}>
        {PLAY_MODES.map((m) => <button key={m.id} role="radio" aria-checked={c.mode === m.id} onClick={() => set({ mode: m.id })} style={{ fontWeight: c.mode === m.id ? 700 : 400, outline: c.mode === m.id ? "2px solid #4a9eff" : "none" }}>{m.label}</button>)}
      </div>
      <p className="hint" style={{ margin: "4px 0" }}>{mode.help}</p>
      {c.mode !== "traditional" && !st.assistActive && st.reason && <p role="alert" style={{ color: "#e0b050", margin: "4px 0" }}>Assistance is off: {st.reason} Keys play their own notes{c.fallback === "silent" ? " — or stay silent, as you chose" : ""}.</p>}

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 6 }}>
        {c.mode === "scale-lock" && <label>Out-of-key notes <select value={c.snap} onChange={(e) => set({ snap: e.target.value as SmartConfig["snap"] })}><option value="nearest">move to nearest</option><option value="down">move down</option><option value="up">move up</option><option value="block">stay silent</option></select></label>}
        {(c.mode === "easy-play" || c.mode === "pentatonic") && <label>Black keys <select value={c.blackKeys} onChange={(e) => set({ blackKeys: e.target.value as SmartConfig["blackKeys"] })}><option value="octave">play the note an octave up</option><option value="chord">play a chord</option><option value="silent">silent</option></select></label>}
        {c.mode === "one-finger" && <>
          <label>Chords <select value={c.chordBank} onChange={(e) => set({ chordBank: e.target.value as SmartConfig["chordBank"] })}><option value="diatonic">fit the track's key</option><option value="simple">common chords only</option><option value="by-key">I choose the type</option></select></label>
          {c.chordBank === "by-key" && <label>Type <select value={c.quality} onChange={(e) => set({ quality: e.target.value as SmartConfig["quality"] })}>{CHORD_QUALITIES.map((q) => <option key={q} value={q}>{q === "maj" ? "major" : q === "min" ? "minor" : `${q} (${CHORD_SUFFIX[q] || "major"})`}</option>)}</select></label>}
          {c.chordBank !== "by-key" && <label><input type="checkbox" checked={c.sevenths} onChange={(e) => set({ sevenths: e.target.checked })} /> sevenths</label>}
          {c.chordBank !== "by-key" && <label>Black keys <select value={c.blackChord} onChange={(e) => set({ blackChord: e.target.value as SmartConfig["blackChord"] })}><option value="seventh">seventh chord</option><option value="sus4">suspended</option><option value="silent">silent</option></select></label>}
        </>}
        {chordish && <>
          <label>Voicing <select value={c.voicing} onChange={(e) => set({ voicing: e.target.value as Voicing })}><option value="close">close</option><option value="open">open</option><option value="spread">spread</option><option value="bass">with bass</option></select></label>
          <label><input type="checkbox" checked={c.bass} onChange={(e) => set({ bass: e.target.checked })} /> add bass note</label>
          <label><input type="checkbox" checked={c.voiceLeading} onChange={(e) => set({ voiceLeading: e.target.checked })} /> smooth chord changes</label>
        </>}
        <label>If the key is unknown <select value={c.fallback} onChange={(e) => set({ fallback: e.target.value as SmartConfig["fallback"] })}><option value="chromatic">play normally</option><option value="silent">stay silent</option></select></label>
      </div>

      {(c.mode === "progression" || c.mode === "chord-tone") && (
        <div style={{ marginTop: 8 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <label>Progression <select value={c.progressionId ?? ""} onChange={(e) => set({ progressionId: e.target.value || null })} aria-label="Chord progression"><option value="">None</option>{st.progressions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label>Change <select value={c.advance} onChange={(e) => set({ advance: e.target.value as SmartConfig["advance"] })} aria-label="Advance progression"><option value="manual">when I press Next</option><option value="press">on every key press</option><option value="beat">every beat</option><option value="bar">every bar</option><option value="bars">every few bars</option></select></label>
            {c.advance === "bars" && <label>bars <input type="number" min={1} max={16} value={c.advanceBars} onChange={(e) => set({ advanceBars: Number(e.target.value) })} style={{ width: 56 }} /></label>}
          </div>
          {st.progression ? (
            <div style={{ marginTop: 6 }}>
              <div style={{ display: "flex", gap: 6, alignItems: "baseline", flexWrap: "wrap" }} aria-label="Progression position">
                {st.progression.chords.map((n, i) => <span key={i} style={{ padding: "2px 10px", borderRadius: 4, border: "1px solid #666", fontWeight: i === st.progression!.index ? 700 : 400, background: i === st.progression!.index ? "#2a5f9e" : "transparent" }}>{n}</span>)}
                <span className="hint">now {st.progression.current} · next {st.progression.upcoming}{st.progression.paused ? " · paused" : ""}</span>
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                <button onClick={() => sp.advance(-1)}>◀ Back</button><button onClick={() => sp.advance(1)}>Next ▶</button><button onClick={() => sp.restart()}>Restart</button>
                <button aria-pressed={st.progression.paused} onClick={() => sp.setPaused(!st.progression!.paused)}>{st.progression.paused ? "Resume" : "Pause"}</button>
              </div>
            </div>
          ) : c.mode === "progression" && <p className="hint">Pick a progression and follow a track with a known key.</p>}
          <details style={{ marginTop: 6 }}><summary>Make your own progression</summary>
            <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Progression name" />
              <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Degrees, e.g. 1 5 6 4  or  i v vi iv7" aria-label="Progression degrees" style={{ minWidth: 220 }} />
              <button onClick={() => { if (sp.addCustomProgression(name, custom)) { setName(""); setCustom(""); } }}>Add</button>
              {c.custom.length > 0 && c.progressionId?.startsWith("custom.") && <button onClick={() => sp.deleteCustomProgression(c.progressionId!)}>Delete this one</button>}
            </div>
          </details>
        </div>
      )}

      <div style={{ marginTop: 8 }} aria-label="What each key plays">
        <span className="hint">Last played: </span>
        <b aria-label="Last played">{st.last ? `${st.last.label}` : "–"}</b>
        {st.last?.chord && <span className="hint"> · chord {st.last.chord}</span>}
      </div>
      {Object.keys(st.preview).length > 0 && <div style={{ display: "flex", gap: 2, marginTop: 6, flexWrap: "wrap" }} aria-label="Key preview">
        {Object.entries(st.preview).map(([n, l]) => <span key={n} title={`key ${n}`} style={{ minWidth: 38, textAlign: "center", padding: "3px 4px", border: "1px solid #555", borderRadius: 3, fontSize: 12, background: [1, 3, 6, 8, 10].includes(Number(n) % 12) ? "#222" : "#ddd", color: [1, 3, 6, 8, 10].includes(Number(n) % 12) ? "#fff" : "#000" }}>{l}</span>)}
      </div>}
    </div>
  );
}
