/**
 * Laser Studio → Perform (LS6): 16 live effect slots (hold or latch), blackout, stop, beat/bar quantise, and recording into an editable show.
 * The same service the Launchpad "Laser Performance" profile drives. The pads only REQUEST: output reaches the real lasers only while
 * "Perform live to lasers" is on here AND Lighting output is armed. Blackout is not a safety function.
 */
import { useCallback, useState } from "react";
import { useApp } from "../context";
import { useStudioChange } from "./LaserShared";
import { SLOT_COUNT, type Quantise } from "../../laser/performance";

export function LaserPerform({ openShow }: { openShow?: (id: string) => void }) {
  const { laserPerformance: perf, laserEffects: effects, laserShows: shows, laserStudio: studio, lighting } = useApp();
  const sub = useCallback((cb: () => void) => { const a = perf.on("change", cb), b = effects.on("change", cb); const t = setInterval(cb, 500); return () => { a(); b(); clearInterval(t); }; }, [perf, effects]);
  useStudioChange(sub);
  const [msg, setMsg] = useState("");
  const st = perf.status();
  const list = effects.all().slice().sort((a, b) => a.name.localeCompare(b.name));
  const out = studio.outputStatus();
  const nameOf = (id: string | null) => (id ? effects.get(id)?.name ?? "(missing effect)" : "");
  const save = () => {
    const segs = perf.stopRecording();
    const doc = perf.toShow("tmp", `Live performance ${new Date().toLocaleTimeString()}`, null, Date.now());
    if (!doc) { setMsg(segs.length ? "Nothing could be saved (effects missing)." : "Nothing was recorded."); return; }
    const saved = shows.saveAs(doc, doc.name); setMsg(`Saved “${saved.name}” — ${doc.clips.length} clip(s). Open it in the Designer to edit.`); openShow?.(saved.id);
  };
  return (
    <section className="ls-perform" aria-label="Laser performance">
      <div className="ls-row">
        <label title="Off: pads and buttons drive the Virtual Stage only. On: they also drive the real lasers (Lighting output must be armed). Only this switch can turn it on — never a pad.">
          <input type="checkbox" checked={st.physical} onChange={(e) => { perf.setPhysical(e.target.checked); setMsg(e.target.checked ? (lighting.isArmed() ? "Performing live to the lasers." : "Live is on, but Lighting output is NOT armed — arm it to transmit.") : "Performance is virtual only."); }} /> <b>Perform live to lasers</b>
        </label>
        <label>Quantise <select aria-label="Quantise" value={st.quantise} onChange={(e) => perf.setQuantise(e.target.value as Quantise)}><option value="off">Immediate</option><option value="beat">Next beat</option><option value="bar">Next bar</option></select></label>
        <button onMouseDown={() => perf.blackout(true)} onMouseUp={() => perf.blackout(false)} onMouseLeave={() => perf.blackout(false)} aria-pressed={st.blackout}>Blackout (hold)</button>
        <button onClick={() => perf.toggleBlackout()} aria-pressed={st.blackout}>Blackout (latch)</button>
        <button onClick={() => perf.stopAll()}>Stop all</button>
        {st.recording ? <button onClick={save}><b>■ Stop &amp; save as show</b></button> : <button onClick={() => { perf.startRecording(); setMsg("Recording… trigger effects, then Stop & save."); }}>● Record</button>}
      </div>
      {!out.ready && <p className="ls-warn" role="status">{out.problems[0]}{out.problems.length > 1 ? ` (+${out.problems.length - 1} more)` : ""}</p>}
      <div className="ls-slots" role="group" aria-label="Effect slots" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(150px, 1fr))", gap: 8, marginTop: 8 }}>
        {Array.from({ length: SLOT_COUNT }, (_, i) => {
          const id = st.slots[i]; const on = st.active.includes(i); const wait = st.pending.includes(i);
          return (
            <div key={i} className="ls-tile" style={{ outline: on ? "2px solid #40ff70" : wait ? "2px dashed #ffa000" : "none" }}>
              <b>Slot {i + 1}</b> <small>{on ? "● active" : wait ? "queued" : ""}</small>
              <select aria-label={`Slot ${i + 1} effect`} value={id ?? ""} onChange={(e) => perf.assign(i, e.target.value || null)}>
                <option value="">— empty —</option>
                {list.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
              <div className="ls-row">
                <button disabled={!id} aria-label={`Hold slot ${i + 1}`} onPointerDown={() => perf.trigger(i, "hold")} onPointerUp={() => perf.release(i)} onPointerLeave={() => perf.release(i)} onPointerCancel={() => perf.release(i)} title={nameOf(id)}>Hold</button>
                <button disabled={!id} aria-label={`Latch slot ${i + 1}`} aria-pressed={on} onClick={() => perf.trigger(i, "latch")}>Latch</button>
              </div>
            </div>
          );
        })}
      </div>
      <p className="ls-note">Launchpad: choose the <b>Laser Performance</b> profile (Lighting category). Pads 1–16 hold, the next 16 latch; the side buttons are blackout, stop, record and quantise. A pad never turns “Perform live to lasers” on.</p>
      {msg && <p className="hint" role="status">{msg}</p>}
    </section>
  );
}
