import { lazy, Suspense, useEffect, useReducer, useState } from "react";
import { useApp } from "./context";
import { TargetPicker } from "./TargetPicker";
import { actsOnSelection, MAP_SOURCES, type AvMapping } from "../performance-keys/show/bridge";
import { ALL_GLOBAL_SPECS } from "../vdj/presets/registry";
import type { Curve } from "../performance-keys/fx/macros";

const StageDemoWindow = lazy(() => import("./lighting/StageDemoWindow").then((m) => ({ default: m.StageDemoWindow })));
const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };
const CURVES: Curve[] = ["linear", "ease-in", "ease-out", "s"];

/** The shared mapping editor: which musical event drives which visual or lighting control, with filter, curve, timing and release. */
export function MappingEditor() {
  const { show: s } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0); useEffect(() => s.on(() => tick()), [s]);
  const [open, setOpen] = useState<string | null>(null); const [msg, setMsg] = useState("");
  const set = (m: AvMapping, p: Partial<AvMapping>) => s.updateMapping(m.id, p);
  const add = () => { const m = s.addMapping({ name: "New mapping", enabled: false, source: "velocity", target: `vdj:${ALL_GLOBAL_SPECS[0]?.id ?? "intensity"}`, min: 0, max: 1, curve: "linear", invert: false, smoothing: 150, minIntervalMs: 80, release: "return", releaseMs: 500 }); if (m) setOpen(m.id); else setMsg("Could not add a mapping."); };
  return (
    <div>
      <h4 style={{ margin: "8px 0 4px" }}>Musical mappings (each starts off)</h4>
      {s.maps().map((m) => {
        const src = MAP_SOURCES.find((x) => x.id === m.source); const pulse = !!src?.pulse; const isOpen = open === m.id;
        return (
          <div key={m.id} style={{ padding: "3px 0", borderTop: "1px solid rgba(128,128,128,.2)" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <label><input type="checkbox" checked={m.enabled} onChange={(e) => set(m, { enabled: e.target.checked })} /> {m.name}</label>
              <span className="hint">{src?.label} → {m.target.replace(/^(cmd|vdj):/, "")}</span>
              <button onClick={() => setOpen(isOpen ? null : m.id)}>{isOpen ? "Close" : "Edit"}</button>
              <button disabled={!s.isEnabled()} title={s.isEnabled() ? "Send one test value now, the same way a key would" : "Switch show control on first"} onClick={() => setMsg(`${m.name}: ${s.test(m.id).text}`)}>Test</button>
            </div>
            {(() => { const st = s.status(m.id); const need = actsOnSelection(m.target);
              return <div className="hint" style={{ margin: "0 0 2px 22px" }}>{!m.enabled ? "Off." : !s.isEnabled() ? "Waiting: show control is off." : st.last ? `${st.last.ok ? "✔" : "⚠"} ${st.last.text} · ${new Date(st.last.at).toLocaleTimeString()}` : st.heardAt ? "Heard your playing but nothing sent yet." : `Waiting for: ${src?.label.toLowerCase()}.`}{m.enabled && need ? " Acts on the fixtures selected in Lighting." : ""}</div>; })()}
            {isOpen && (
              <div style={{ display: "grid", gap: 4, padding: "4px 0 4px 18px" }}>
                <label>Name <input value={m.name} onChange={(e) => set(m, { name: e.target.value })} /></label>
                <label>When this happens <select value={m.source} onChange={(e) => set(m, { source: e.target.value as AvMapping["source"] })}>{MAP_SOURCES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
                <div>Do this <TargetPicker value={m.target.startsWith("cmd:") || m.target.startsWith("vdj:") ? m.target : null} kind={pulse ? "any" : "continuous"} self={{ kind: "mapping", id: m.id }} onChange={(v) => { if (v) set(m, { target: v }); }} /></div>
                {!pulse && <>
                  <label>Only when the value is between {Math.round((m.lo ?? 0) * 100)}% and {Math.round((m.hi ?? 1) * 100)}% <input type="range" min={0} max={100} value={Math.round((m.lo ?? 0) * 100)} onChange={(e) => set(m, { lo: Math.min(Number(e.target.value) / 100, m.hi ?? 1) })} /><input type="range" min={0} max={100} value={Math.round((m.hi ?? 1) * 100)} onChange={(e) => set(m, { hi: Math.max(Number(e.target.value) / 100, m.lo ?? 0) })} /></label>
                  <label>Output from {Math.round(m.min * 100)}% to {Math.round(m.max * 100)}% <input type="range" min={0} max={100} value={Math.round(m.min * 100)} onChange={(e) => set(m, { min: Number(e.target.value) / 100 })} /><input type="range" min={0} max={100} value={Math.round(m.max * 100)} onChange={(e) => set(m, { max: Number(e.target.value) / 100 })} /></label>
                  <label>Curve <select value={m.curve} onChange={(e) => set(m, { curve: e.target.value as Curve })}>{CURVES.map((c) => <option key={c}>{c}</option>)}</select></label>
                  <label><input type="checkbox" checked={m.invert} onChange={(e) => set(m, { invert: e.target.checked })} /> Invert</label>
                  <label>Smoothing {m.smoothing} ms <input type="range" min={0} max={1500} step={50} value={m.smoothing} onChange={(e) => set(m, { smoothing: Number(e.target.value) })} /></label>
                  <label><input type="checkbox" checked={m.release !== "return"} onChange={(e) => set(m, { release: e.target.checked ? "stay" : "return" })} /> Hold the last value (stay where the last key left it)</label>
                  {m.release === "return" && <label>Fall back to the lowest value {((m.releaseMs ?? 1500) / 1000).toFixed(1)} s after the last key is released <input type="range" min={100} max={10000} step={100} value={m.releaseMs ?? 1500} onChange={(e) => set(m, { releaseMs: Number(e.target.value) })} /></label>}
                </>}
                {pulse && <label>Send on <select value={m.quant ?? "none"} onChange={(e) => set(m, { quant: e.target.value as "none" | "beat" | "bar" })}><option value="none">the event</option><option value="beat">the next beat</option><option value="bar">the next bar</option></select></label>}
                <label>At most one message every {m.minIntervalMs} ms <input type="range" min={20} max={1000} step={10} value={m.minIntervalMs} onChange={(e) => set(m, { minIntervalMs: Number(e.target.value) })} /></label>
                {!m.id.startsWith("map.f") && <button onClick={() => s.removeMapping(m.id)}>Delete mapping</button>}
              </div>
            )}
          </div>
        );
      })}
      <button onClick={add} style={{ marginTop: 4 }}>Add a mapping</button> {msg && <span className="hint">{msg}</span>}
    </div>
  );
}

/** Watch the Virtual Stage while you play. It is a read-only preview of the lighting rig; this panel never arms or drives an output. */
export function StageLinkPanel() {
  const { show: s, lighting } = useApp(); const [open, setOpen] = useState(false);
  const [, tick] = useReducer((x: number) => x + 1, 0); useEffect(() => s.on(() => tick()), [s]);
  const active = s.maps().filter((m) => m.enabled && (m.target.startsWith("cmd:lighting.") || m.target.startsWith("cmd:unified.") || m.target.startsWith("vdj:")));
  return (
    <div style={box} aria-label="Virtual Stage link">
      <b>Virtual Stage</b>
      <p className="hint" style={{ margin: "4px 0" }}>Watch the stage react while you play. The keys reach the stage the same way they reach the lights: through show control and the mappings above. The stage is a preview; it does not output anything, and this panel can never arm an output.</p>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button onClick={() => setOpen(!open)}>{open ? "Close the Virtual Stage" : "Open the Virtual Stage"}</button>
        <span className="hint">Show control is {s.isEnabled() ? "on" : "off"} · {active.length} mapping{active.length === 1 ? "" : "s"} active · lighting output is {lighting.isArmed() ? "ARMED (the stage only mirrors it)" : "not armed"}</span>
      </div>
      {open && <Suspense fallback={<span className="hint">Loading the stage…</span>}><StageDemoWindow /></Suspense>}
    </div>
  );
}
