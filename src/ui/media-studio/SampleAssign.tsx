/** Where a newly exported sample goes in Performance Keys: just the sample list, across the keys, or onto one pad. */
import { useState } from "react";
import { DEFAULT_PAD } from "../../performance-keys/sampler/types";
import { useApp } from "../context";

const NOTES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
export const noteName = (n: number) => `${NOTES[n % 12]}${Math.floor(n / 12) - 1}`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const NEW_KIT = "new";

export function useSampleAssign() {
  const app = useApp();
  const [mode, setMode] = useState<"none" | "keys" | "pad">("none");
  const [rootNote, setRootNote] = useState(60);
  const [loop, setLoop] = useState(false);
  const [kit, setKit] = useState(NEW_KIT);
  const [padNote, setPadNote] = useState(48);
  const kits = app.samplerLibrary.allSetups().filter((s) => s.kind === "kit" && !s.factory);

  /** Returns what was done, for the confirmation message. */
  const apply = (sampleId: string, name: string): string => {
    const lib = app.samplerLibrary;
    if (mode === "keys") {
      const setup = lib.create("pitch", name, sampleId);
      lib.edit(setup.id, (s) => { s.rootNote = rootNote; s.loop = loop; });
      lib.select(setup.id);
      return `Performance Keys: playable across the keys (root ${noteName(rootNote)})`;
    }
    if (mode === "pad") {
      const target = kits.find((k) => k.id === kit) ?? lib.create("kit", "Online Media pads", null);
      lib.edit(target.id, (s) => {
        s.pads = [...s.pads.filter((p) => p.note !== padNote), { ...DEFAULT_PAD, note: padNote, sampleId }].sort((a, b) => a.note - b.note);
      });
      lib.select(target.id);
      setKit(target.id);
      return `Performance Keys: pad ${noteName(padNote)} of “${target.name}”`;
    }
    return "Performance Keys samples";
  };
  return { mode, setMode, rootNote, setRootNote, loop, setLoop, kit, setKit, padNote, setPadNote, kits, apply };
}

export function SampleAssign({ assign: a }: { assign: ReturnType<typeof useSampleAssign> }) {
  return (
    <div className="ms-form ms-form-row">
      <label>In Performance Keys
        <select value={a.mode} onChange={(e) => a.setMode(e.target.value as "none" | "keys" | "pad")}>
          <option value="none">Add to the sample list only</option>
          <option value="keys">Play it across the keys</option>
          <option value="pad">Put it on a pad</option>
        </select>
      </label>
      {a.mode === "keys" && (
        <>
          <label>Root note<select value={a.rootNote} onChange={(e) => a.setRootNote(Number(e.target.value))}>{range(24, 96).map((n) => <option key={n} value={n}>{noteName(n)}</option>)}</select></label>
          <label className="ms-check"><input type="checkbox" checked={a.loop} onChange={(e) => a.setLoop(e.target.checked)} /> Loop while held</label>
        </>
      )}
      {a.mode === "pad" && (
        <>
          <label>Kit<select value={a.kit} onChange={(e) => a.setKit(e.target.value)}><option value={NEW_KIT}>New kit</option>{a.kits.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select></label>
          <label>Pad (MIDI note)<select value={a.padNote} onChange={(e) => a.setPadNote(Number(e.target.value))}>{range(36, 84).map((n) => <option key={n} value={n}>{noteName(n)} ({n})</option>)}</select></label>
        </>
      )}
    </div>
  );
}
