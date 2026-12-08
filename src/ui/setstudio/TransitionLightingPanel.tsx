/**
 * Transition Lab → Lighting (Phase L5B §18–19). An optional lighting component of the transition being designed:
 * preset, lighting lanes on the SAME 0..1 transition timeline as the crossfader / EQ lanes, target fixture groups,
 * readiness of both tracks and safety notes. It is part of the candidate's configuration, so undo / redo, A/B
 * candidates and Save work exactly as for the audio automation. The Lab's own preview rehearses the lighting in
 * the lighting PREVIEW (never the live output) while DJ lighting integration is on — no second transport.
 */
import { useState } from "react";
import { useApp } from "../context";
import type { TransitionConfig } from "../../setstudio/transitionModel";
import { ALL_GROUP } from "../../lighting/performance/LightingPerformance";
import { DISCRETE_LANES, READINESS_LABELS, TRANSITION_LANE_LABELS, type TransitionLaneParam, type TransitionLighting, type TransitionLightingLane } from "../../lighting/integration/types";
import { INTERPOLATIONS, INTERP_LABELS, type Interp } from "../../lighting/show/types";

/** Lanes the integration renders in L5 (movement / effect-selection lanes are documented as not yet implemented). */
const LANES: TransitionLaneParam[] = ["brightness", "colourBlend", "groupIntensity", "fxIntensity", "rxDepth", "directorStyle", "scene"];
const newLane = (param: TransitionLaneParam): TransitionLightingLane => ({
  id: `tl-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`,
  param,
  groupId: null,
  enabled: true,
  keyframes: DISCRETE_LANES.has(param) ? [] : param === "colourBlend" ? [{ t: 0, v: 0, interp: "linear" }, { t: 1, v: 1, interp: "linear" }] : [{ t: 0, v: 1, interp: "smooth" }, { t: 1, v: 1, interp: "smooth" }],
});

export function TransitionLightingPanel({ config, outRef, inRef }: { config: TransitionConfig; outRef: string; inRef: string }) {
  const app = useApp();
  const { transitionLab: lab, djLighting: dj, lightingPerformance: lx, intelligentLighting: intel } = app;
  const [open, setOpen] = useState(() => !!config.lighting?.enabled);
  const [addParam, setAddParam] = useState<TransitionLaneParam>("brightness");
  const l: TransitionLighting = config.lighting ?? { enabled: false, presetId: dj.config().autoDj.presetId, lanes: [], groups: [], endBehaviour: "incoming" };
  const set = (patch: Partial<TransitionLighting>) => lab.update({ lighting: { ...l, ...patch } });
  const setLane = (id: string, patch: Partial<TransitionLightingLane>) => set({ lanes: l.lanes.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const groups = [{ id: ALL_GROUP, name: "All fixtures" }, ...lx.groups().map((g) => ({ id: g.id, name: g.name }))];
  const optionsFor = (p: TransitionLaneParam) => (p === "directorStyle" ? intel.styles().map((s) => ({ id: s.id, name: s.name })) : p === "scene" ? lx.scenes().map((s) => ({ id: s.id, name: s.name })) : []);
  const preset = dj.preset(l.presetId);
  const on = dj.config().enabled;
  const rOut = dj.readiness(outRef);
  const rIn = dj.readiness(inRef);
  return (
    <section className="ss-panel lx-tl">
      <h3>
        <button className="tiny" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "▾" : "▸"}
        </button>{" "}
        LIGHTING {l.enabled ? <span className="ss-chip">ON</span> : <span className="hint">(optional)</span>}
      </h3>
      {open && (
        <div className="lx-tl-body">
          <div className="lx-row wrap">
            <label className="lx-check">
              <input type="checkbox" checked={l.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Lighting for this transition
            </label>
            <label>
              Preset{" "}
              <select value={l.presetId} onChange={(e) => set({ presetId: e.target.value })}>
                {dj.presets().map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Afterwards{" "}
              <select value={l.endBehaviour} onChange={(e) => set({ endBehaviour: e.target.value as TransitionLighting["endBehaviour"] })}>
                <option value="incoming">The incoming track's lighting</option>
                <option value="hold">Hold the final look</option>
                <option value="release">Release automation</option>
              </select>
            </label>
          </div>
          <p className="hint">{preset.description}</p>
          <div className="lx-row wrap">
            <span>Outgoing lighting: <span className={`lx-ready lx-ready-${rOut.state}`}>{READINESS_LABELS[rOut.state]}</span> {rOut.plan}</span>
            <span>Incoming lighting: <span className={`lx-ready lx-ready-${rIn.state}`}>{READINESS_LABELS[rIn.state]}</span> {rIn.plan}</span>
          </div>
          <div className="lx-row wrap">
            <span>Groups:</span>
            {lx.groups().map((g) => (
              <label key={g.id} className="lx-check">
                <input type="checkbox" checked={l.groups.includes(g.id)} onChange={(e) => set({ groups: e.target.checked ? [...l.groups, g.id] : l.groups.filter((x) => x !== g.id) })} /> {g.name}
              </label>
            ))}
            <span className="hint">{l.groups.length ? "" : "none ticked = the integration's fixtures"}</span>
          </div>
          <div className="lx-tl-lanes">
            {l.lanes.map((lane) => (
              <LaneEditor key={lane.id} lane={lane} groups={groups} options={optionsFor(lane.param)} onChange={(p) => setLane(lane.id, p)} onRemove={() => set({ lanes: l.lanes.filter((x) => x.id !== lane.id) })} />
            ))}
            <div className="lx-row wrap">
              <select value={addParam} onChange={(e) => setAddParam(e.target.value as TransitionLaneParam)} aria-label="Lighting lane">
                {LANES.map((p) => (
                  <option key={p} value={p}>
                    {TRANSITION_LANE_LABELS[p]}
                  </option>
                ))}
              </select>
              <button onClick={() => set({ lanes: [...l.lanes, newLane(addParam)], enabled: true })}>+ Lighting lane</button>
              <span className="hint">Times are 0–100 % of the transition — the same timeline as the crossfader and EQ lanes.</span>
            </div>
          </div>
          <p className="hint">
            {on ? "Press Preview: the lighting is rehearsed in the lighting PREVIEW (the live output is untouched)." : "Turn on DJ lighting integration (Lighting → DJ Integration) to rehearse this in the lighting preview and to play it with Auto DJ."}{" "}
            Safety: brightness never dips below 35 % automatically, discrete changes (scene, style) switch once, no strobe; blackout and your manual changes always win.
          </p>
        </div>
      )}
    </section>
  );
}

function LaneEditor({ lane, groups, options, onChange, onRemove }: { lane: TransitionLightingLane; groups: { id: string; name: string }[]; options: { id: string; name: string }[]; onChange: (p: Partial<TransitionLightingLane>) => void; onRemove: () => void }) {
  const discrete = DISCRETE_LANES.has(lane.param);
  const keys = lane.keyframes;
  const setKey = (i: number, p: Partial<(typeof keys)[number]>) => {
    const next = keys.map((k, j) => (j === i ? { ...k, ...p } : k)).sort((a, b) => a.t - b.t);
    onChange({ keyframes: next });
  };
  const add = () => {
    const t = keys.length ? Math.min(1, Math.round((keys[keys.length - 1].t + 0.25) * 100) / 100) : 0;
    const v: number | string = discrete ? (options[0]?.id ?? "") : keys.length ? Number(keys[keys.length - 1].v) : 1;
    if (discrete && !v) return;
    onChange({ keyframes: [...keys.filter((k) => k.t !== t), { t, v, interp: (discrete ? "hold" : "smooth") as Interp }].sort((a, b) => a.t - b.t) });
  };
  return (
    <div className="lx-tl-lane">
      <div className="lx-row wrap">
        <label className="lx-check">
          <input type="checkbox" checked={lane.enabled} onChange={(e) => onChange({ enabled: e.target.checked })} />
          <b>{TRANSITION_LANE_LABELS[lane.param]}</b>
        </label>
        {(lane.param === "groupIntensity" || lane.param === "brightness" || lane.param === "scene") && (
          <select value={lane.groupId ?? ALL_GROUP} onChange={(e) => onChange({ groupId: e.target.value === ALL_GROUP ? null : e.target.value })} aria-label="Target group">
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
        <button className="tiny" onClick={add} disabled={discrete && !options.length} title={discrete && !options.length ? "Nothing to choose from" : "Add a keyframe"}>
          + Key
        </button>
        <button className="tiny" onClick={onRemove}>
          ✕ lane
        </button>
      </div>
      <div className="lx-tl-keys">
        {keys.map((k, i) => (
          <span key={i} className="lx-tl-key">
            <input type="number" min={0} max={100} step={1} value={Math.round(k.t * 100)} onChange={(e) => setKey(i, { t: Math.max(0, Math.min(1, Number(e.target.value) / 100)) })} aria-label="Time %" />%
            {discrete ? (
              <select value={String(k.v)} onChange={(e) => setKey(i, { v: e.target.value })} aria-label="Value">
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <input type="number" min={0} max={100} step={1} value={Math.round(Number(k.v) * 100)} onChange={(e) => setKey(i, { v: Math.max(0, Math.min(1, Number(e.target.value) / 100)) })} aria-label="Value %" />
                <select value={k.interp} onChange={(e) => setKey(i, { interp: e.target.value as Interp })} aria-label="Interpolation">
                  {INTERPOLATIONS.map((x) => (
                    <option key={x} value={x}>
                      {INTERP_LABELS[x]}
                    </option>
                  ))}
                </select>
              </>
            )}
            <button className="tiny" onClick={() => onChange({ keyframes: keys.filter((_, j) => j !== i) })} aria-label="Remove keyframe">
              ✕
            </button>
          </span>
        ))}
        {!keys.length && <span className="hint">No keyframes{discrete ? " — add one to switch at that point" : ""}.</span>}
      </div>
    </div>
  );
}
