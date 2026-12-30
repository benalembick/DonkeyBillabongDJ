/**
 * Virtual Stage → Listen: quick set-up of "listen" mode. Choose what to listen to, switch it on, and pick how the
 * stage's virtual fixtures react (colour, brightness, movement, gobo). Previs only: patched fixtures follow the lighting engine.
 */
import { useEffect, useState } from "react";
import { useApp } from "../context";
import { AUDIO_SOURCES, AUDIO_SOURCE_LABELS, BAND_COLOURS, type AudioSourceId } from "../../lighting/intelligence/types";
import { LISTEN_PRESETS, type StageListenSettings } from "../../lighting/stage/listen";

const Meter = ({ label, value, colour }: { label: string; value: number; colour: string }) => (
  <div className="rx-meter" title={`${label}: ${Math.round(value * 100)}%`}>
    <div className="rx-meter-track">
      <div className="rx-meter-fill" style={{ height: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`, background: colour }} />
    </div>
    <span>{label}</span>
  </div>
);

export function StageListenPanel({ onClose }: { onClose: () => void }) {
  const { virtualStage: stage, intelligentLighting: intel } = useApp();
  const [, redraw] = useState(0);
  useEffect(() => stage.on("change", () => redraw((x) => x + 1)), [stage]);
  useEffect(() => intel.on("change", () => redraw((x) => x + 1)), [intel]);
  // Keep the analysis running while this panel is open, and refresh the meters ~10×/s.
  useEffect(() => {
    const release = intel.watch();
    const timer = setInterval(() => redraw((x) => x + 1), 100);
    return () => {
      release();
      clearInterval(timer);
    };
  }, [intel]);
  const s = stage.listen;
  const f = intel.analysis.frame;
  const set = (patch: Partial<StageListenSettings>) => stage.setListen(patch);
  const choice = <K extends "colour" | "brightness" | "movement" | "gobo">(key: K, label: string, options: [StageListenSettings[K], string][], hint: string) => (
    <label className="l8-listen-card" title={hint}>
      <b>{label}</b>
      <select value={s[key]} onChange={(e) => set({ [key]: e.target.value } as Partial<StageListenSettings>)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const openTab = (tab: string) => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: tab }));
  return (
    <section className="l8-listen" aria-label="Listen mode">
      <header>

        <label>
          Listen to
          <select value={intel.config.source} onChange={(e) => intel.setSource(e.target.value as AudioSourceId)}>
            {AUDIO_SOURCES.map((id) => (
              <option key={id} value={id}>
                {AUDIO_SOURCE_LABELS[id]}
              </option>
            ))}
          </select>
        </label>
        <label title="Audible: only what reaches the master. Raw: a deck's own signal even when faded out.">
          <select value={intel.config.audibility} onChange={(e) => intel.update({ audibility: e.target.value as "audible" | "raw" })}>
            <option value="audible">What the audience hears</option>
            <option value="raw">Raw deck / stem signal</option>
          </select>
        </label>
        <label>
          Reaction{" "}
          <input type="range" min={0} max={1} step={0.05} value={s.amount} onChange={(e) => set({ amount: Number(e.target.value) })} /> {Math.round(s.amount * 100)}%
        </label>
        <label title="How strongly the analysis reacts to the signal level (shared with Lighting → Live Performance)">
          Sensitivity{" "}
          <input type="range" min={0} max={1} step={0.05} value={intel.config.bands.sensitivity} onChange={(e) => intel.update({ bands: { ...intel.config.bands, sensitivity: Number(e.target.value) } })} />
        </label>
        <span className="lx-spacer" />
        <button onClick={onClose} aria-label="Close Listen panel">
          ×
        </button>
      </header>
      <div className="l8-listen-body">
        <div className="l8-listen-meters">
          <div className="rx-meters small">
            <Meter label="BASS" value={f?.bands.bass.level ?? 0} colour={BAND_COLOURS.bass} />
            <Meter label="MID" value={f?.bands.mid.level ?? 0} colour={BAND_COLOURS.mid} />
            <Meter label="HIGH" value={f?.bands.high.level ?? 0} colour={BAND_COLOURS.high} />
            <Meter label="LEVEL" value={f?.level ?? 0} colour="#ffffff" />
            <Meter label="ENERGY" value={f?.energy.smoothed ?? 0} colour="#ff8020" />
          </div>
          <small className="hint">
            {f ? (f.signal ? `${f.sourceDetail}${f.timing.bpm ? ` · ${Math.round(f.timing.bpm)} BPM` : ""}` : `No signal on ${f.sourceDetail}${f.sourceIssue ? ` — ${f.sourceIssue}` : ""}`) : "Starting the analysis…"}
          </small>
        </div>
        <div className="l8-listen-controls">
          <div className="l8-listen-presets">
            <span className="hint">Quick start</span>
            {LISTEN_PRESETS.map((p) => (
              <button key={p.id} title={p.hint} onClick={() => set({ ...p.settings, on: true })}>
                {p.name}
              </button>
            ))}
          </div>
          <div className="l8-listen-cards">
            {choice("colour", "Colour", [["off", "Unchanged"], ["bands", "Bass / mid / high → R / G / B"], ["energy", "Energy (calm blue → hot red)"], ["cycle", "Rainbow cycle on the beat"]], "What drives each fixture's colour")}
            {choice("brightness", "Brightness", [["off", "Unchanged"], ["beat", "Pulse on the beat"], ["bass", "Follow the bass"], ["level", "Follow the overall level"]], "What drives each fixture's brightness")}
            {choice("movement", "Movement", [["off", "Unchanged"], ["sway", "Sway (pan / tilt) with the music"], ["beat", "Jump to a new spot each beat"]], "Moving heads and multi-beams only")}
            {choice("gobo", "Gobo", [["off", "Unchanged"], ["bar", "Change every bar"], ["beat", "Change every beat"]], "Moving heads and multi-beams only")}
          </div>
          <p className="hint">
            Applies to the stage's virtual fixtures, on screen only. Fixtures linked to your patch follow the lighting engine — turn on{" "}
            <b>Reactive mappings</b> to drive them (real output only when ARMED).{" "}
            <label className="l8-inline">
              <input type="checkbox" checked={intel.config.reactiveOn} onChange={(e) => intel.setReactive(e.target.checked)} /> Reactive mappings {intel.config.reactiveOn ? "ON" : "OFF"}
            </label>
          </p>
          <div className="l8-listen-links">
            <button onClick={() => openTab("performance")}>Full editor: Performance → Reactive mappings ↗</button>
          </div>
        </div>
      </div>
    </section>
  );
}
