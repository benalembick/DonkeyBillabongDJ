import { useEffect, useState } from "react";
import { useApp } from "../context";
import { chordName, chordNotes, diatonicChords, pc, type Chord } from "../../performance-keys/music/theory";
import { isBlackKey } from "../../performance-keys";
import { useInterval } from "./widgets";

/** One-octave-plus mini keyboard that shows which keys a chord uses (fingering). */
export function Fingering({ notes, low = 48, count = 25 }: { notes: number[]; low?: number; count?: number }) {
  const all = Array.from({ length: count }, (_, i) => low + i);
  const whites = all.filter((n) => !isBlackKey(n)); const w = 100 / whites.length;
  const pos = (n: number) => whites.filter((x) => x < n).length;
  const set = new Set(notes);
  return (
    <div className="pkx-finger" role="img" aria-label={`Chord keys: ${notes.length ? notes.join(", ") : "none"}`}>
      {whites.map((n) => <i key={n} className={`w ${set.has(n) ? "on" : ""}`} style={{ left: `${pos(n) * w}%`, width: `${w}%` }} />)}
      {all.filter(isBlackKey).map((n) => <i key={n} className={`b ${set.has(n) ? "on" : ""}`} style={{ left: `${pos(n) * w - w * 0.3}%`, width: `${w * 0.6}%` }} />)}
    </div>
  );
}

const invert = (notes: number[], inv: number): number[] => { const n = [...notes]; for (let i = 0; i < inv && i < n.length - 1; i++) n.push(n.shift()! + 12); return n; };

/** Chord pads for the followed key: seven diatonic chords. Pressing a pad plays the chord through the keys channel (same engine as the keyboard). */
export function ChordPads({ compact }: { compact?: boolean }) {
  const { musicalContext: mc, performanceKeys: pk, performanceSound: snd } = useApp();
  useInterval(500);
  const [sev, setSev] = useState(false); const [inv, setInv] = useState(0); const [bass, setBass] = useState(true); const [last, setLast] = useState<number | null>(null);
  const key = mc.get().key;
  const chords: Chord[] = key ? diatonicChords(key, sev) : [];
  const voice = (c: Chord): number[] => { const n = invert(chordNotes(c, 55), inv); return bass ? [chordNotes(c, 36)[0]!, ...n] : n; };
  useEffect(() => { void snd.prepare(); }, [snd]);
  const play = (c: Chord, i: number) => { setLast(i); pk.playGenerated({ pitches: voice(c), velocity: 96, delayMs: 0, durMs: 1400, tag: "chord-pad" }); };
  const sel = last !== null && chords[last] ? voice(chords[last]!) : [];
  const degrees = ["I", "II", "III", "IV", "V", "VI", "VII"];
  if (!key) return <p className="hint">Follow a deck with a known key, or choose “Manual” in the key source, to get chord pads. Nothing is guessed.</p>;
  return (
    <div className="pkx-chords">
      <div className="pkx-padrow" role="group" aria-label="Chord pads">
        {chords.map((c, i) => (
          <button key={i} className={`pkx-pad tone-green ${last === i ? "hit" : ""}`} onPointerDown={() => play(c, i)} aria-label={`Play ${chordName(c)}`}>
            <b>{chordName(c)}</b><small>{key.mode === "minor" ? degrees[i]!.toLowerCase() : degrees[i]}</small>
          </button>
        ))}
      </div>
      {!compact && <div className="pkx-row">
        <label><input type="checkbox" checked={sev} onChange={(e) => setSev(e.target.checked)} /> sevenths</label>
        <label><input type="checkbox" checked={bass} onChange={(e) => setBass(e.target.checked)} /> bass note</label>
        <label>Inversion <select value={inv} onChange={(e) => setInv(Number(e.target.value))}><option value={0}>root</option><option value={1}>1st</option><option value={2}>2nd</option></select></label>
      </div>}
      {!compact && <Fingering notes={sel} />}
      {!compact && <small className="hint">{last !== null && chords[last] ? `${chordName(chords[last]!)}: ${sel.map((n) => ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][pc(n)]).join(" – ")}` : "Press a pad to hear the chord and see its keys."} Pads follow the key shown in the bar above.</small>}
    </div>
  );
}
