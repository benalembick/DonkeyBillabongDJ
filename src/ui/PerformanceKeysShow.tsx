import { useEffect, useReducer, useState } from "react";
import { useApp } from "./context";
import { actsOnSelection, describeStep } from "../performance-keys/show/bridge";
import { MappingEditor } from "./PerformanceKeysMapping";
import { fixtureUse } from "../performance-keys/show/fixtureUse";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };

/** Show control: keys and musical information drive existing lighting and VDJ functions. Off until switched on; never arms outputs. */
/** The two brightness controls that decide whether anything can be seen, right here, plus a one-press setup for "lights follow my playing". */
function LightsQuick() {
  const { show: s, lighting, lightingPerformance: lp, unified } = useApp();
  const [msg, setMsg] = useState("");
  const vdj = unified.sync.config.enabled && unified.sync.config.keepBrightness; const us = unified.getState().status;
  const setVdj = (on: boolean) => { unified.setSync(on ? { enabled: true, keepBrightness: true } : { enabled: false, keepBrightness: false }); setMsg(on ? "Colours now come from the VDJ visuals; brightness stays with the keys." : "Colours are back to Lighting's own."); };
  const st = lp.paramStatus("dimmer"); const sel = lp.selection(); const count = sel.fixtures.length + sel.groups.length;
  const level = st.value ?? st.actual ?? 0; const master = lighting.getConfig().master;
  const quick = () => {
    lp.selectAll(); const r = lp.setParam("dimmer", 0);
    for (const m of s.maps()) if (m.id === "map.velocity-brightness") s.updateMapping(m.id, { enabled: true, release: "return" });
    setVdj(true); s.setEnabled(true); setMsg(r ?? "Set up: all fixtures selected and dark, colours from the VDJ visuals, show control on, and “Note velocity → fixture brightness” ticked. Play a key. (Arm the output yourself in Lighting if you haven't.)");
  };
  return (
    <div className="pkx-lightsq">
      <div className="pkx-row"><label>Master brightness <input type="range" min={0} max={100} value={Math.round(master * 100)} onChange={(e) => lighting.setMaster(Number(e.target.value) / 100)} aria-label="Lighting master brightness" /> {Math.round(master * 100)}%</label>
        <span className="hint">The same master as in Lighting. Brightness is capped by the safety limit there.</span></div>
      <div className="pkx-row"><label>Brightness of the selected fixtures <input type="range" min={0} max={100} value={Math.round(level * 100)} disabled={count === 0} onChange={(e) => setMsg(lp.setParam("dimmer", Number(e.target.value) / 100) ?? "")} aria-label="Brightness of the selected fixtures" /> {Math.round(level * 100)}%</label>
        <span className="hint">{count === 0 ? "No fixtures selected." : `${lp.targets().length} fixture(s) selected.`} Same as Lighting → Fixture parameters → Brightness. If this is 0, nothing lights, whatever the keys do.</span>
        <button onClick={() => lp.selectAll()}>Select all fixtures</button>
        <button disabled={count === 0} onClick={() => setMsg(lp.setColour("#ffffff") ?? "Selected fixtures set to white. Brightness and master still scale it.")} title="Sets the colour of the selected fixtures to white (red, green and blue at full) so RGB fixtures can light. It does not arm anything.">Set selected fixtures to white</button></div>
      <div className="pkx-row"><label><input type="checkbox" checked={vdj} onChange={(e) => setVdj(e.target.checked)} /> Take the colours from the VDJ visuals</label>
        <span className="hint">{vdj ? `${us.message}${us.driven ? ` · ${us.driven} fixture(s) following` : ""}` : "Uses Unified colour sync (VDJ Studio → Unified). Brightness is left to the keys and the sliders above."}</span></div>
      <div className="pkx-row"><button onClick={quick} title="Selects all fixtures, sets their brightness to 0, takes colours from the VDJ visuals, switches show control on and ticks the velocity → brightness mapping. It does not arm anything.">Set up: lights start dark and follow my playing</button>{msg && <span className="hint" role="status">{msg}</span>}</div>
    </div>
  );
}

/** One row per fixture: does the keyboard move its brightness, does the VDJ colour reach it, and if not, why. */
function WhichLights() {
  const { lighting, lightingPerformance: lp, unified } = useApp();
  const cfg = unified.sync.config; const st = unified.sync.status();
  const sel = new Set(lp.targets().map((f) => f.id));
  const rows = fixtureUse(lp.fixtures().map((f) => ({
    id: f.id, name: f.name, type: f.type, excluded: f.excluded, hasDimmer: f.hasDimmer, canColour: f.canColour, canDim: f.canDim,
    outputOk: f.enabled, warnings: f.warnings, groups: f.groups, selected: sel.has(f.id), owner: lp.ownedBy(f.id),
    colourBlack: (() => { const c = lp.lookOf(f.id)?.colour; return !c || Math.max(c.r, c.g, c.b) <= 0; })(), dimmerOverride: lp.hasOverride(f.id, "dimmer"), colourOverride: lp.hasOverride(f.id, "colour"),
  })), {
    brightnessFromKeys: true, colourOn: cfg.enabled, hasMap: !!unified.sync.map, regionTargets: (unified.sync.map?.regions ?? []).flatMap((r) => r.targets),
    skipped: st.skipped, driven: unified.sync.drivenIds(),
  });
  void lighting;
  if (!rows.length) return <div className="hint">No fixtures are patched yet. Patch them in Lighting first.</div>;
  return (
    <div className="pkx-which" aria-label="Which lights respond">
      <b>Which lights respond</b>
      <table><thead><tr><th>Fixture</th><th>Brightness from keys</th>{cfg.enabled && <th>Colour from VDJ</th>}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td>{r.name} <span className="hint">{r.type}</span></td>
          <td className={r.brightness.ok ? "ok" : "todo"}>{r.brightness.ok ? "✔" : "✖"} {r.brightness.text}</td>
          {cfg.enabled && r.colour && <td className={r.colour.ok ? "ok" : "todo"}>{r.colour.ok ? "✔" : "✖"} {r.colour.text}</td>}</tr>)}</tbody></table>
      <div className="hint">Live from Lighting and Unified. Fix a ✖ where it says: selection is in Lighting, regions are in VDJ Studio → Unified.</div>
    </div>
  );
}

/** Plain-language checklist of what has to be true for the keys to move the lights, each with its live state. */
function SetupChecklist() {
  const { show: s, lighting, lightingPerformance: lp } = useApp();
  const on = s.isEnabled(); const armed = lighting.isArmed();
  const sel = lp.selection(); const selCount = sel.fixtures.length + sel.groups.length;
  const enabled = s.maps().filter((m) => m.enabled); const needSel = enabled.filter((m) => actsOnSelection(m.target));
  const rows: { ok: boolean; title: string; detail: React.ReactNode }[] = [
    { ok: on, title: "1. Show control is switched on", detail: on ? "On." : <>Off. Tick “Let the keyboard drive lighting and visuals” below. <button onClick={() => s.setEnabled(true)}>Switch on</button></> },
    { ok: armed, title: "2. Lighting output is armed", detail: armed ? "Armed: the lights are being sent DMX. (The keyboard can never arm or disarm for you.)" : "Not armed, so nothing reaches real lights. Arm it yourself in Lighting: hold Mixer and press OUTPUT. The keyboard will never do this for you." },
    { ok: enabled.length > 0, title: "3. At least one musical mapping is ticked", detail: enabled.length ? `${enabled.length} on: ${enabled.map((m) => m.name.split(" → ")[0]).join(", ")}.` : "None ticked yet. Tick one under “Musical mappings” (the first two there work with no setup)." },
    { ok: needSel.length === 0 || selCount > 0, title: "4. Fixtures are selected (only for effect-style mappings)", detail: needSel.length === 0 ? "Not needed: your ticked mappings don't depend on a selection." : selCount > 0 ? `${selCount} selected in Lighting.` : <>{needSel.length} ticked mapping{needSel.length > 1 ? "s" : ""} (“{needSel.map((m) => m.name.split(" → ")[0]).join("”, “")}”) change the effect on the fixtures <b>selected in Lighting</b>, and none are selected, so they do nothing. <button onClick={() => lp.selectAll()}>Select all fixtures</button> (this only selects; it changes no output)</> },
  ];
  return (
    <div className="pkx-check" role="list" aria-label="Lighting setup checklist">
      {rows.map((r) => <div key={r.title} role="listitem" className={r.ok ? "ok" : "todo"}><span aria-hidden="true">{r.ok ? "✔" : "✖"}</span><div><b>{r.title}</b><div className="hint">{r.detail}</div></div></div>)}
      <div className="hint">How it works: when you play, the keyboard sends the same commands your other controllers send. <b>Master brightness</b>, <b>sound-to-light</b> and <b>VDJ visuals</b> always respond. <b>Effect</b> commands act on the fixtures selected in Lighting. Each mapping below shows what it last did, and has a <b>Test</b> button.</div>
    </div>
  );
}

export function ShowPanel() {
  const { show: s } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const id = setInterval(tick, 500); const off = s.on(() => tick()); return () => { clearInterval(id); off(); }; }, [s]);
  const on = s.isEnabled();
  return (
    <div style={box} aria-label="Show control">
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <b>Lighting and visuals</b>
        <label><input type="checkbox" checked={on} onChange={(e) => s.setEnabled(e.target.checked)} /> Let the keyboard drive lighting and visuals</label>
        <span className="hint">Uses the same actions as your other controllers. It can never arm or disarm lighting outputs or change Blackout. Lighting only reaches fixtures if you have armed output yourself.</span>
      </div>
      <LightsQuick />
      <WhichLights />
      <SetupChecklist />
      <h4 style={{ margin: "8px 0 4px" }}>Show presets</h4>
      {s.presets().map((p) => { const issues = s.availability(p); return (
        <div key={p.id} style={{ borderTop: "1px solid rgba(128,128,128,.25)", padding: "4px 0" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><b style={{ minWidth: 180 }}>{p.name}</b><button disabled={!on} title={on ? "Send this preset now" : "Switch show control on first"} onClick={() => s.fire(p.id)}>Fire</button>{!on && <span className="hint">(switch show control on)</span>}<span className="hint">{p.description}</span></div>
          <div className="hint">{p.steps.map((st) => `${describeStep(st)}${st.quant !== "none" ? ` (${st.quant})` : ""}`).join(" → ")}</div>
          {issues.map((m, i) => <div key={i} style={{ color: "#e0b050" }}>⚠ {m}: that step will be skipped.</div>)}
        </div>); })}
      <p className="hint">Put presets on keys with a “Play + show keys” split in Keyboard zones.</p>
      <MappingEditor />
      <h4 style={{ margin: "8px 0 4px" }}>Recent show events</h4>
      <ul style={{ listStyle: "none", padding: 0, margin: 0, maxHeight: 100, overflow: "auto" }}>{s.events().slice(-8).reverse().map((e, i) => <li key={i} className="hint" style={{ color: e.ok ? undefined : "#e0b050" }}>{new Date(e.at).toLocaleTimeString()} · {e.text}</li>)}{s.events().length === 0 && <li className="hint">Nothing sent yet.</li>}</ul>
    </div>
  );
}
