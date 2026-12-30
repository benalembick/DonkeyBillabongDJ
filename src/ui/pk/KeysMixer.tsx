import { useEffect, useReducer } from "react";
import { useApp } from "../context";
import { Knob, LevelBar, VFader, useInterval } from "./widgets";

/**
 * The persistent Keys mixer. The engine has ONE keys channel (instrument, chords, drum machine and sampler all sum into it before the
 * channel fader), so this shows that channel honestly, plus the active instrument's layer levels. There is no per-source solo or
 * separate drum/sample strips to control, so none are drawn.
 */
export function KeysMixer() {
  const { performanceSound: s, performanceKeys: pk } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const off = s.on("change", () => tick()); const off2 = s.library.subscribe(() => tick()); return () => { off(); off2(); }; }, [s]);
  useInterval(90);
  const st = s.getStatus(); const lib = s.library; const active = lib.active();
  const lv = s.pollLevel();
  const vol = pk.getParam("pk.volume") ?? 0.5;
  const toCue = st.routing === "cue";
  const editLayer = (id: string, gain: number) => { lib.edit(lib.active().id, (p) => { const t = p.layers.find((x) => x.id === id); if (t) t.gain = gain; }); s.refreshPreset(); };
  return (
    <div className="pkx-mixer" role="group" aria-label="Keys mixer">
      <div className="pkx-strip tone-blue">
        <div className="pkx-strip-title">KEYS</div>
        <div className="pkx-strip-body">
          <VFader value={vol} onChange={(v) => pk.setParam("pk.volume", v)} label="Keys volume" />
          <LevelBar value={lv.peak} clip={lv.clipped} />
        </div>
        <Knob label="Pan" value={(st.pan + 1) / 2} onChange={(v) => s.setPan(v * 2 - 1)} def={0.5} format={(v) => (Math.abs(v - 0.5) < 0.02 ? "C" : v < 0.5 ? `L${Math.round((0.5 - v) * 200)}` : `R${Math.round((v - 0.5) * 200)}`)} size={34} />
        <div className="pkx-strip-btns">
          <button className={st.muted ? "on red" : ""} aria-pressed={st.muted} onClick={() => s.setMuted(!st.muted)} title="Mute the keys channel (the decks are not affected)">M</button>
          <button className={toCue ? "on amber" : ""} aria-pressed={toCue} disabled={st.cueAvailable === false} onClick={() => void s.setRouting(toCue ? "master" : "cue")} title={st.cueAvailable === false ? "No headphone output is available" : "Send the keys to headphones only, to audition"}>CUE</button>
        </div>
        <select value={st.routing} onChange={(e) => void s.setRouting(e.target.value as "master" | "cue" | "both")} aria-label="Output routing">
          <option value="master">Master (the room)</option><option value="cue">Headphones only</option><option value="both">Master + headphones</option>
        </select>
        {lv.clipped && <b role="alert" className="pkx-clip">CLIP</b>}
        <div className="pkx-strip-tone">
          <Knob label="Bass" value={(lib.prefs.lowDb + 12) / 24} onChange={(v) => s.setTone(v * 24 - 12, lib.prefs.highDb)} def={0.5} format={(v) => `${(v * 24 - 12).toFixed(0)}dB`} size={30} />
          <Knob label="Treble" value={(lib.prefs.highDb + 12) / 24} onChange={(v) => s.setTone(lib.prefs.lowDb, v * 24 - 12)} def={0.5} format={(v) => `${(v * 24 - 12).toFixed(0)}dB`} size={30} />
        </div>
      </div>
      <div className="pkx-strip tone-blue">
        <div className="pkx-strip-title">LAYERS <small>{active.name}</small></div>
        {active.layers.map((l) => (
          <label key={l.id} className="pkx-layer-gain">
            <span>{l.name}</span>
            <input type="range" min={0} max={100} value={Math.round(l.gain * 100)} onChange={(e) => editLayer(l.id, Number(e.target.value) / 100)} aria-label={`${l.name} level`} />
          </label>
        ))}
        <small className="hint">Level of each layer of the active instrument.</small>
      </div>
    </div>
  );
}
