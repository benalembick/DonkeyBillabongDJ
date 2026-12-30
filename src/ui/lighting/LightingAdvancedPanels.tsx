/**
 * Lighting → Live Performance sub-sections for Phase L2: Effects, Moving heads and Fixture parameters. Everything goes
 * through the shared LightingPerformance controller (the same calls the Launchpad pads make).
 */
import { useRef, useState } from "react";
import type { FxKey, LightingPerformance } from "../../lighting/performance/LightingPerformance";
import { FX_KEYS, FX_LABELS, FX_STEPS, MAX_PRESET_SLOTS } from "../../lighting/performance/LightingPerformance";
import { EFFECTS, effectDef, type EffectFamily } from "../../lighting/performance/effects";
import { PARAMS, type ParamId } from "../../lighting/performance/parameters";
import { DEFAULT_CALIBRATION, validateCalibration, type MovementCalibration } from "../../lighting/performance/movement";

function Report({ msg }: { msg: string | null }) {
  return msg ? <p className="hint warn">{msg}</p> : null;
}

const FAMILIES: { id: EffectFamily; label: string }[] = [
  { id: "colour", label: "Colour" },
  { id: "brightness", label: "Brightness" },
  { id: "combined", label: "Combined" },
  { id: "movement", label: "Movement (calibrated heads)" },
];

const fmtFx = (key: FxKey, v: number): string => {
  if (key === "speed") return v >= 1 ? `${v} beat${v === 1 ? "" : "s"}` : `1/${Math.round(1 / v)} beat`;
  if (key === "fadeIn" || key === "fadeOut") return v === 0 ? "none" : `${v / 1000} s`;
  return `${Math.round(v * 100)}%`;
};

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Effects: launch on the selection, running list (focus / stop), FX settings, presets. */
export function EffectsPanel({ lx }: { lx: LightingPerformance }) {
  const [msg, setMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const running = lx.runningEffects();
  const focused = lx.focusedFx();
  const name = (id: string) => lx.fixture(id)?.name ?? "(removed)";
  return (
    <>
      <section className="lx-panel">
        <h4>
          EFFECTS <span className="lx-spacer" />
          <span className="hint">on the selection · {lx.targets().length} fixture(s) · launch timing {lx.quantizeLabel()}</span>
        </h4>
        <Report msg={msg} />
        {FAMILIES.map((fam) => (
          <div key={fam.id} className="lx-row wrap">
            <span className="lx-fx-family">{fam.label}</span>
            {EFFECTS.filter((e) => e.family === fam.id).map((e) => {
              const st = lx.effectState(e.type);
              return (
                <button key={e.type} className={`tiny${st === "selection" ? " lit" : st === "queued" ? " queued" : ""}`} onClick={() => setMsg(lx.toggleEffect(e.type, { source: "ui" }))} title={`${e.label} — click to start / stop on the selection`}>
                  {e.label}
                  {st === "running" && " •"}
                </button>
              );
            })}
          </div>
        ))}
        <p className="hint">
          Effects follow the master deck's beats (free-running at the last tempo when nothing plays). A newer effect replaces older ones driving the same thing on the same fixtures; a manual colour, level or position change takes those fixtures out of the effect. Brightness effects scale each fixture's level (its level sets the peak). No effect strobes; with “Disable rapid flashing” on, effects are slowed to at most {2} brightness changes per second and the output guard limits light channels. Blackout and the output limit always win.
        </p>
      </section>
      <section className="lx-panel">
        <h4>
          RUNNING <span className="lx-spacer" />
          <button className="tiny" onClick={() => setMsg(lx.stopEffects("selection"))}>Stop on selection</button>
          <button className="tiny" onClick={() => setMsg(lx.stopEffects("all"))}>Stop all</button>
        </h4>
        {running.length === 0 ? (
          <p className="hint">No effects running.</p>
        ) : (
          <table className="lx-table">
            <tbody>
              {running.map((e) => (
                <tr key={e.id} className={focused?.id === e.id ? "sel" : ""}>
                  <td>{effectDef(e.type)?.label}</td>
                  <td>{e.mode === "momentary" ? <span className="lx-badge auto">HELD</span> : "latched"}{e.stoppingAt !== undefined && <span className="lx-badge todo">FADING OUT</span>}</td>
                  <td title={e.targets.map(name).join(", ")}>{e.targets.length} fixture(s)</td>
                  <td>{fmtFx("speed", e.settings.speed.value)}{e.settings.speed.unit === "seconds" ? " (s)" : ""} · {e.settings.direction > 0 ? "→" : "←"}</td>
                  <td className="lx-actions">
                    <button className="tiny" onClick={() => lx.focusFx(e.id)}>Focus</button>
                    <button className="tiny" onClick={() => lx.stopEffect(e.id)}>Stop</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="lx-panel">
        <h4>
          {focused ? `SETTINGS — ${effectDef(focused.type)?.label}` : "SETTINGS — defaults for the next effect"} <span className="lx-spacer" />
          <button className="tiny" onClick={() => lx.fxControl("direction")}>Reverse</button>
          <button className="tiny" onClick={() => lx.fxControl("speed.half")}>½ speed</button>
          <button className="tiny" onClick={() => lx.fxControl("speed.double")}>× 2 speed</button>
        </h4>
        <div className="lx-fx-grid">
          {FX_KEYS.map((k) => {
            const steps = FX_STEPS[k];
            const v = lx.fxValue(k);
            const i = steps.reduce((best, s, j) => (Math.abs(s - v) < Math.abs(steps[best] - v) ? j : best), 0);
            return (
              <label key={k}>
                {FX_LABELS[k]}
                <input type="range" min={0} max={steps.length - 1} step={1} value={i} onChange={(e) => lx.setFx(k, steps[Number(e.target.value)])} />
                <output>{fmtFx(k, v)}</output>
              </label>
            );
          })}
        </div>
      </section>
      <section className="lx-panel">
        <h4>
          EFFECT PRESETS <span className="lx-spacer" />
          <button className="tiny" disabled={!focused} onClick={() => {
            const used = new Set(lx.effectPresets().map((p) => p.slot));
            let slot = 1;
            while (used.has(slot) && slot <= MAX_PRESET_SLOTS) slot++;
            setMsg(slot > MAX_PRESET_SLOTS ? "All preset pads are used" : lx.captureEffectPreset(slot));
          }} title="Store the focused effect and its settings in the next free preset pad">
            + Store focused
          </button>
          <button className="tiny" onClick={() => download("lighting-effect-presets.json", lx.exportEffectPresets())}>Export</button>
          <button className="tiny" onClick={() => fileRef.current?.click()}>Import…</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const res = lx.importEffectPresets(await f.text());
            setMsg(`${res.added} preset(s) imported (nothing was started)${res.errors.length ? ` · ${res.errors.join(" · ")}` : ""}`);
            e.target.value = "";
          }} />
        </h4>
        {lx.effectPresets().length === 0 && <p className="hint">No presets yet. Start an effect, adjust it, then + Store focused — or hold Mixer and press an empty preset pad.</p>}
        <table className="lx-table">
          <tbody>
            {lx.effectPresets().map((p) => (
              <tr key={p.id}>
                <td>
                  <input type="number" min={1} max={MAX_PRESET_SLOTS} value={p.slot} className="lx-num" onChange={(e) => setMsg(lx.saveEffectPreset({ ...p, slot: Number(e.target.value) }))} title="Preset pad" />
                </td>
                <td>
                  <input type="color" value={p.colour} onChange={(e) => lx.saveEffectPreset({ ...p, colour: e.target.value })} />
                  <input value={p.name} onChange={(e) => setMsg(lx.saveEffectPreset({ ...p, name: e.target.value }))} className="lx-name" />
                </td>
                <td>{effectDef(p.type)?.label} · {fmtFx("speed", p.settings.speed.value)}</td>
                <td className="lx-actions">
                  <button className="tiny" onClick={() => setMsg(lx.triggerEffectPreset(p.slot, { source: "ui" }))}>Run / stop</button>
                  <button className="tiny" onClick={() => window.confirm(`Delete preset "${p.name}"?`) && lx.deleteEffectPreset(p.id)}>×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function CalibrationRow({ lx, id }: { lx: LightingPerformance; id: string }) {
  const f = lx.fixture(id)!;
  const stored = lx.config.movement?.[id];
  const [draft, setDraft] = useState<MovementCalibration>(() => structuredClone(stored ?? DEFAULT_CALIBRATION));
  const [msg, setMsg] = useState<string | null>(null);
  const set = (patch: Partial<MovementCalibration>) => setDraft((d) => ({ ...d, ...patch }));
  const pct = (k: "panMin" | "panMax" | "tiltMin" | "tiltMax") => (
    <label>
      {k.replace("Min", " min").replace("Max", " max")}
      <input type="number" min={0} max={100} step={1} className="lx-num" value={Math.round(draft[k] * 100)} onChange={(e) => set({ [k]: Number(e.target.value) / 100 } as Partial<MovementCalibration>)} />%
    </label>
  );
  const why = validateCalibration({ ...draft, enabled: true });
  const ready = lx.moveReason(f) === null;
  return (
    <tr>
      <td>
        <b>{f.name}</b>
        <div className="hint">
          {ready ? "Movement enabled" : lx.moveReason(f)}
          {lx.isConstrained(id) && " · held at the envelope / a restricted area"}
        </div>
      </td>
      <td>
        <div className="lx-row wrap">
          {pct("panMin")}
          {pct("panMax")}
          {pct("tiltMin")}
          {pct("tiltMax")}
          <label>
            <input type="checkbox" checked={draft.invertPan} onChange={(e) => set({ invertPan: e.target.checked })} /> invert pan
          </label>
          <label>
            <input type="checkbox" checked={draft.invertTilt} onChange={(e) => set({ invertTilt: e.target.checked })} /> invert tilt
          </label>
          <label>
            Speed limit
            <input type="number" min={1} max={400} step={1} className="lx-num" value={Math.round(draft.maxSpeed * 100)} onChange={(e) => set({ maxSpeed: Number(e.target.value) / 100 })} />% /s
          </label>
          <label>
            Mounted
            <select value={draft.orientation} onChange={(e) => set({ orientation: e.target.value as MovementCalibration["orientation"] })}>
              <option value="floor">floor</option>
              <option value="truss">truss</option>
              <option value="wall">wall</option>
            </select>
          </label>
          <label>
            Park pan / tilt
            <input type="number" min={0} max={100} className="lx-num" value={Math.round(draft.park.u * 100)} onChange={(e) => set({ park: { ...draft.park, u: Number(e.target.value) / 100 } })} />
            <input type="number" min={0} max={100} className="lx-num" value={Math.round(draft.park.v * 100)} onChange={(e) => set({ park: { ...draft.park, v: Number(e.target.value) / 100 } })} />
          </label>
          <label title="A rectangle the beam must never point at (envelope %: pan from–to, tilt from–to). Clear it to remove.">
            Restricted
            <input
              className="lx-name"
              placeholder="e.g. 80-100,0-100"
              defaultValue={draft.restricted.map((r) => `${Math.round(r.u0 * 100)}-${Math.round(r.u1 * 100)},${Math.round(r.v0 * 100)}-${Math.round(r.v1 * 100)}`).join("; ")}
              onBlur={(e) => {
                const rects = e.target.value
                  .split(";")
                  .map((s) => /^\s*(\d+)\s*-\s*(\d+)\s*,\s*(\d+)\s*-\s*(\d+)\s*$/.exec(s))
                  .filter((m): m is RegExpExecArray => !!m)
                  .map((m) => ({ u0: Number(m[1]) / 100, u1: Number(m[2]) / 100, v0: Number(m[3]) / 100, v1: Number(m[4]) / 100 }));
                set({ restricted: rects });
              }}
            />
          </label>
        </div>
        <Report msg={msg} />
      </td>
      <td className="lx-actions">
        <button className="tiny" onClick={() => setMsg(lx.saveCalibration(id, { ...draft, enabled: false }) ?? "Saved (movement stays off until enabled)")}>Save</button>
        {stored?.enabled ? (
          <button className="tiny lit" onClick={() => setMsg(lx.saveCalibration(id, { ...draft, enabled: false }) ?? "Movement disabled for this head")}>Disable movement</button>
        ) : (
          <button
            className="tiny"
            disabled={!!why}
            title={why ?? "Confirm these limits are safe for this head's position in the room"}
            onClick={() => window.confirm(`Enable movement for ${f.name} inside these limits? Check nothing and nobody is in the beam's path. Saving does not move the head.`) && setMsg(lx.saveCalibration(id, { ...draft, enabled: true }))}
          >
            Enable movement
          </button>
        )}
      </td>
    </tr>
  );
}

/** Moving heads: calibration per head, position controls, position presets. */
/** Calibration lives under Fixtures & Patch → Calibration (LUX-11). */
export function CalibrationPanel({ lx }: { lx: LightingPerformance }) {
  const heads = lx.movingHeads();
  return (
    <section className="lx-panel">
      <h4>MOVING HEADS — CALIBRATION</h4>
      {heads.length === 0 && <p className="hint">No patched fixture has pan and tilt channels in its definition.</p>}
      <table className="lx-table">
        <tbody>
          {heads.map((f) => (
            <CalibrationRow key={f.id} lx={lx} id={f.id} />
          ))}
        </tbody>
      </table>
      <p className="hint">
        A head never moves from the Launchpad, effects, scenes or presets until its calibration is ENABLED. Limits are a fraction of the fixture's full pan / tilt range; every position and pattern stays inside them, at the speed limit (no jumps), and never enters a restricted area. Movement needs the output armed, and nothing moves while disarmed, during preview, on startup, when a profile is selected or when settings are imported. DMX gives no position feedback — positions shown are targets.
      </p>
    </section>
  );
}

export function MovingHeadsPanel({ lx }: { lx: LightingPerformance }) {
  const [msg, setMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const heads = lx.movingHeads();
  const sel = lx.targets().filter((f) => lx.moveReason(f) === null);
  const place = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(1, n));
    setMsg(lx.setPosition(clamp((e.clientX - r.left) / r.width), clamp(1 - (e.clientY - r.top) / r.height)));
  };
  const first = sel.length ? lx.positionOf(sel[0].id, lx.isPreview() ? "preview" : "live") : null;
  const blocked = heads.filter((f) => lx.moveReason(f) !== null);
  return (
    <>
      <p className="hint">
        <button className="tiny" onClick={() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: "fixtures/calibration" }))}>Calibration…</button> Limits, inversion, speed and enabling movement are under Fixtures &amp; Patch → Calibration.
      </p>
      <section className="lx-panel">
        <h4>POSITION — {sel.length} calibrated head(s) selected</h4>
        <Report msg={msg} />
        {sel.length === 0 && (
          <div className="help-callout warn">
            {heads.length === 0 ? "No patched fixture has pan and tilt channels." : (
              <>
                No head can be positioned yet. {blocked[0] ? `${blocked[0].name}: ${lx.moveReason(blocked[0])}` : "Select the heads you want to move."}{" "}
                Enable movement for each head under <b>Fixtures &amp; Patch → Calibration</b>, then select the heads here or in the Rig.
              </>
            )}
          </div>
        )}
        <div className="lx-row wrap">
          <button className="tiny" disabled={!heads.length} onClick={() => heads.forEach((f, i) => lx.selectFixture(f.id, i === 0 ? "only" : "toggle"))}>Select all moving heads</button>
          {first && (
            <>
              <label>Pan <input type="range" min={0} max={100} value={Math.round(first.u * 100)} onChange={(e) => setMsg(lx.setPosition(Number(e.target.value) / 100, first.v))} /> {Math.round(first.u * 100)}%</label>
              <label>Tilt <input type="range" min={0} max={100} value={Math.round(first.v * 100)} onChange={(e) => setMsg(lx.setPosition(first.u, Number(e.target.value) / 100))} /> {Math.round(first.v * 100)}%</label>
            </>
          )}
        </div>
        <div className="lx-row wrap">
          <div className="lx-pos-pad" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); place(e); }} onPointerMove={(e) => { if (e.buttons & 1) place(e); }} title="Click or drag: move the selected calibrated heads here (inside their envelopes)">
            {sel.map((f) => {
              const p = lx.positionOf(f.id, lx.isPreview() ? "preview" : "live");
              return p ? <span key={f.id} className={`lx-pos-dot${lx.isConstrained(f.id) ? " held" : ""}`} style={{ left: `${p.u * 100}%`, top: `${(1 - p.v) * 100}%` }} title={f.name} /> : null;
            })}
          </div>
          <div className="lx-col">
            <button onClick={() => setMsg(lx.moveTo("centre"))}>Centre</button>
            <button onClick={() => setMsg(lx.moveTo("park"))}>Park</button>
            <button onClick={() => setMsg(lx.stopMovement())}>Hold (stop movement effects)</button>
            <button onClick={() => {
              lx.releaseParam("pan");
              lx.releaseParam("tilt");
              setMsg(null);
            }}>Release pan/tilt</button>
          </div>
        </div>
      </section>
      <section className="lx-panel">
        <h4>
          POSITION PRESETS <span className="lx-spacer" />
          <button className="tiny" onClick={() => {
            const used = new Set(lx.positionPresets().map((p) => p.slot));
            let slot = 1;
            while (used.has(slot) && slot <= MAX_PRESET_SLOTS) slot++;
            setMsg(lx.capturePositionPreset(slot));
          }}>+ Store selected heads</button>
          <button className="tiny" onClick={() => download("lighting-position-presets.json", lx.exportPositionPresets())}>Export</button>
          <button className="tiny" onClick={() => fileRef.current?.click()}>Import…</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const res = lx.importPositionPresets(await f.text());
            setMsg(`${res.added} preset(s) imported (nothing moved)${res.errors.length ? ` · ${res.errors.join(" · ")}` : ""}`);
            e.target.value = "";
          }} />
        </h4>
        <table className="lx-table">
          <tbody>
            {lx.positionPresets().map((p) => (
              <tr key={p.id}>
                <td>
                  <input type="number" min={1} max={MAX_PRESET_SLOTS} value={p.slot} className="lx-num" onChange={(e) => setMsg(lx.savePositionPreset({ ...p, slot: Number(e.target.value) }))} />
                </td>
                <td>
                  <input value={p.name} onChange={(e) => setMsg(lx.savePositionPreset({ ...p, name: e.target.value }))} className="lx-name" />
                </td>
                <td>{Object.keys(p.positions).length} head(s)</td>
                <td className="lx-actions">
                  <button className="tiny" onClick={() => setMsg(lx.recallPositionPreset(p.slot, { source: "ui" }))}>Recall</button>
                  <button className="tiny" onClick={() => window.confirm(`Replace "${p.name}" with where the selected heads are?`) && setMsg(lx.capturePositionPreset(p.slot, { replace: true, name: p.name }))}>Re-store</button>
                  <button className="tiny" onClick={() => window.confirm(`Delete "${p.name}"?`) && lx.deletePositionPreset(p.id)}>×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

/** Fixture parameters: every parameter the selection supports, from the definitions. */
export function ParametersPanel({ lx }: { lx: LightingPerformance }) {
  const [msg, setMsg] = useState<string | null>(null);
  const targets = lx.targets();
  return (
    <section className="lx-panel">
      <h4>
        FIXTURE PARAMETERS <span className="lx-spacer" />
        <span className="hint">{targets.length} fixture(s) selected</span>
      </h4>
      <Report msg={msg} />
      <table className="lx-table">
        <tbody>
          {PARAMS.map((meta) => {
            const st = lx.paramStatus(meta.id);
            if (!st.supported.length) return null;
            const label = `${st.supported.length} of ${targets.length}`;
            return (
              <tr key={meta.id}>
                <td>
                  {meta.label}
                  {st.owned > 0 && <span className="lx-badge auto">SOUND</span>}
                  {st.mixed && <span className="lx-badge todo">MIXED</span>}
                </td>
                <td>
                  {meta.kind === "continuous" ? (
                    <>
                      <input type="range" min={0} max={1} step={0.01} value={st.value ?? st.actual ?? meta.reset} onChange={(e) => setMsg(lx.setParam(meta.id, Number(e.target.value)))} />
                      <output title={st.value === null ? "Not set here: the DMX desk or sound-to-light decide this value. The slider shows what is being output right now. Move it to take control; Release hands it back." : undefined}>
                        {st.value === null ? `desk · ${Math.round((st.actual ?? 0) * 100)}%` : `${Math.round(st.value * 100)}%`}
                      </output>
                    </>
                  ) : (
                    <span className="lx-options">
                      {st.options.map((o, i) => (
                        <button key={o.name} className={`tiny${st.option === o.name ? " lit" : ""}`} onClick={() => setMsg(lx.setOption(meta.id, i, { source: "ui" }))} title={`${o.name} (DMX ${o.min}–${o.max})${o.colourFromName ? " — colour guessed from the name" : ""}`}>
                          {o.colour && <span className="lx-colour small" style={{ background: o.colour }} />} {o.name}
                        </button>
                      ))}
                    </span>
                  )}
                </td>
                <td className="hint" title={st.supported.map((f) => f.name).join(", ")}>{label}</td>
                <td className="lx-actions">
                  <button className="tiny" onClick={() => setMsg(lx.resetParam(meta.id))}>Default</button>
                  <button className="tiny" onClick={() => lx.releaseParam(meta.id as ParamId)}>Release</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {targets.length > 0 && PARAMS.every((p) => !lx.paramStatus(p.id).supported.length) && <p className="hint">The selected fixtures document no controllable parameters.</p>}
      <p className="hint">
        Only what the fixture definitions document is shown, as 0–100 % over the documented range or the documented options (service, auto-program, random and strobe ranges are never offered; lamp, reset and calibration functions are never sent). Physical units aren't in the definitions, so values are relative. UV is capped by the UV limit in Output &amp; Safety.
      </p>
    </section>
  );
}

