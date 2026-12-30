import { useEffect, useReducer } from "react";
import { useApp } from "../context";
import type { Pattern, PatternStep } from "../../performance-keys/rhythm/patterns";
import { DRUM_PATTERNS, LANE_LAYER, drumPatternById, type Lane } from "../../performance-keys/sampler/drums";

const LANE_LABEL: Record<Lane, string> = { kick: "Kick", snare: "Snare", clap: "Clap", hatC: "Hat (closed)", hatO: "Hat (open)", tomL: "Tom low", tomM: "Tom mid", tomH: "Tom high", crash: "Crash", ride: "Ride", shaker: "Shaker", cowbell: "Cowbell", rim: "Rim" };

function useRhythm(): void {
  const { rhythm } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => rhythm.on("change", () => tick()), [rhythm]);
}

/** The followed pattern as a step grid: tap a step to turn it on/off, shift-tap for accent, drag the bar for velocity. The playhead follows the real beat engine. */
export function StepSequencer() {
  const { rhythm: r } = useApp();
  useRhythm();
  const all = r.allPatterns(); const cur: Pattern = all.find((p) => p.id === r.config().patternId) ?? all[0]!;
  const st = r.state();
  const edit = (i: number, fn: (s: PatternStep) => void) => { const copy: Pattern = JSON.parse(JSON.stringify(cur)) as Pattern; fn(copy.steps[i]!); r.savePattern(copy); };
  return (
    <div className="pkx-seq">
      <div className="pkx-row">
        <select value={cur.id} onChange={(e) => r.update({ patternId: e.target.value })} aria-label="Pattern">{all.map((p) => <option key={p.id} value={p.id}>{p.name}{p.factory ? "" : " (yours)"}</option>)}</select>
        <small className="hint">{cur.steps.length} steps · {cur.division} · swing {Math.round(cur.swing * 100)}%{cur.factory ? " · editing a factory pattern saves your own copy" : ""}</small>
      </div>
      <div className="pkx-steps" role="group" aria-label="Pattern steps" style={{ gridTemplateColumns: `repeat(${Math.min(cur.steps.length, 16)}, minmax(0, 1fr))` }}>
        {cur.steps.map((s, i) => {
          const on = !s.rest; const head = st.running && st.step === i;
          return (
            <div key={i} className={`pkx-step ${on ? "on" : ""} ${head ? "head" : ""} ${s.accent ? "acc" : ""} ${i % 4 === 0 ? "beat" : ""}`}>
              <button className="cell" aria-pressed={on} aria-label={`Step ${i + 1} ${on ? "on" : "off"}${s.accent ? ", accent" : ""}`}
                onClick={(e) => (e.shiftKey ? edit(i, (x) => { x.accent = !x.accent; }) : edit(i, (x) => { x.rest = !x.rest; }))}>{i + 1}</button>
              <input type="range" className="vel" min={5} max={100} value={Math.round(s.vel * 100)} aria-label={`Step ${i + 1} velocity`} disabled={!on} onChange={(e) => edit(i, (x) => { x.vel = Number(e.target.value) / 100; })} />
            </div>
          );
        })}
      </div>
      <small className="hint">Shift-click a step for an accent. Notes are chord-note numbers from what you hold, so patterns follow your key. Fine detail (notes, gate, chance) is in the pattern editor below.</small>
    </div>
  );
}

/** The selected drum pattern's lanes on a 16th-note grid. Pressing a lane's name switches that part of the groove on or off; the groove itself is a factory pattern. */
export function DrumGrid() {
  const { rhythm: r } = useApp();
  useRhythm();
  const st = r.state(); const p = drumPatternById(st.config.drumPattern) ?? DRUM_PATTERNS[0]!;
  const layers = new Set(st.config.drumLayers);
  const lanes = Object.entries(p.lanes) as [Lane, string][];
  const len = Math.max(16, ...lanes.map(([, s]) => s.length));
  return (
    <div className="pkx-drumgrid" role="group" aria-label={`Drum pattern ${p.name}`}>
      <div className="pkx-row"><select value={st.config.drumPattern} onChange={(e) => r.update({ drumPattern: e.target.value })} aria-label="Drum pattern">{DRUM_PATTERNS.filter((x) => !x.fill).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <button aria-pressed={st.drums.on} className={st.drums.on ? "on" : ""} onClick={() => r.toggleDrums()}>{st.drums.on ? "■ Stop drums" : "▶ Start drums"}</button>
        <small className="hint">Suggested {p.bpm[0]}–{p.bpm[1]} BPM{p.swing ? ` · swing ${Math.round(p.swing * 100)}%` : ""}</small></div>
      {lanes.map(([lane, s]) => {
        const layerOn = layers.has(LANE_LAYER[lane]);
        return (
          <div key={lane} className={`pkx-lane ${layerOn ? "" : "muted"}`}>
            <button className="name" aria-pressed={layerOn} onClick={() => r.toggleLayer(LANE_LAYER[lane])} title="Switch this part of the groove on or off">{LANE_LABEL[lane]}</button>
            <div className="cells" style={{ gridTemplateColumns: `repeat(${len}, minmax(0, 1fr))` }}>
              {Array.from({ length: len }, (_, i) => { const c = s[i] ?? "."; return <i key={i} className={`${c === "X" ? "acc" : c === "x" ? "hit" : ""} ${i % 4 === 0 ? "beat" : ""}`} />; })}
            </div>
          </div>
        );
      })}
      <small className="hint">Read-only view of the built-in groove. Lane names switch layers on and off; fills are queued from the drum machine panel.</small>
    </div>
  );
}
