import { useEffect, useReducer } from "react";
import { useApp } from "./context";
import { MAP_SOURCES, describeStep } from "../performance-keys/show/bridge";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };

/** Show control: keys and musical information drive existing lighting and VDJ functions. Off until switched on; never arms outputs. */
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
      <h4 style={{ margin: "8px 0 4px" }}>Show presets</h4>
      {s.presets().map((p) => { const issues = s.availability(p); return (
        <div key={p.id} style={{ borderTop: "1px solid rgba(128,128,128,.25)", padding: "4px 0" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><b style={{ minWidth: 180 }}>{p.name}</b><button disabled={!on} onClick={() => s.fire(p.id)}>Fire</button><span className="hint">{p.description}</span></div>
          <div className="hint">{p.steps.map((st) => `${describeStep(st)}${st.quant !== "none" ? ` (${st.quant})` : ""}`).join(" → ")}</div>
          {issues.map((m, i) => <div key={i} style={{ color: "#e0b050" }}>⚠ {m}: that step will be skipped.</div>)}
        </div>); })}
      <p className="hint">Put presets on keys with a “Play + show keys” split in Keyboard zones.</p>
      <h4 style={{ margin: "8px 0 4px" }}>Musical mappings (each starts off)</h4>
      {s.maps().map((m) => (
        <div key={m.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "2px 0" }}>
          <label><input type="checkbox" checked={m.enabled} onChange={(e) => s.updateMapping(m.id, { enabled: e.target.checked })} /> {m.name}</label>
          <span className="hint">{MAP_SOURCES.find((x) => x.id === m.source)?.label} → {m.target.replace(/^(cmd|vdj):/, "")}</span>
          {!MAP_SOURCES.find((x) => x.id === m.source)?.pulse && <label className="hint">smooth {m.smoothing} ms <input type="range" min={0} max={1500} step={50} value={m.smoothing} onChange={(e) => s.updateMapping(m.id, { smoothing: Number(e.target.value) })} /></label>}
        </div>
      ))}
      <h4 style={{ margin: "8px 0 4px" }}>Recent show events</h4>
      <ul style={{ listStyle: "none", padding: 0, margin: 0, maxHeight: 100, overflow: "auto" }}>{s.events().slice(-8).reverse().map((e, i) => <li key={i} className="hint" style={{ color: e.ok ? undefined : "#e0b050" }}>{new Date(e.at).toLocaleTimeString()} · {e.text}</li>)}{s.events().length === 0 && <li className="hint">Nothing sent yet.</li>}</ul>
    </div>
  );
}
