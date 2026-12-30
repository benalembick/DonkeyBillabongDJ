/**
 * Lighting → Fixtures & Patch (LUX-11): the inventory, definition and diagnostics views. Read-only over the patch and
 * the outputs, apart from Identify (the existing service action). Nothing here claims a fixture is responding.
 */
import { useState } from "react";
import { useApp } from "../context";
import { addressRange, findDef } from "../../lighting/fixtures";
import { useLightingPerformance } from "./LightingPerformanceTab";

const OUTPUT_STATE: Record<string, string> = { disabled: "No output", connected: "Connected", disconnected: "Disconnected", sending: "Sending", error: "Error", unavailable: "Unavailable" };

export function FixtureInventory() {
  const lx = useLightingPerformance();
  const [msg, setMsg] = useState<string | null>(null);
  const fixtures = lx.fixtures();
  const groups = lx.groups();
  const identifying = lx.identifying();
  return (
    <section className="lx-panel">
      <h4>FIXTURES ({fixtures.length})</h4>
      {msg && <p className="lx-warn" role="status">{msg}</p>}
      <table className="lx-table">
        <thead><tr><th>Name</th><th>Type</th><th>Manufacturer · model</th><th>Universe · address</th><th>Groups</th><th>Output</th><th>Notes</th><th /></tr></thead>
        <tbody>
          {fixtures.map((f) => (
            <tr key={f.id}>
              <td><b>{f.name}</b></td>
              <td>{f.type}</td>
              <td>{f.manufacturer} · {f.model}</td>
              <td className="mono">U{f.universe} · {f.address}–{f.address + f.channelCount - 1}</td>
              <td>{groups.filter((g) => g.fixtureIds.includes(f.id)).map((g) => g.name).join(", ") || "—"}</td>
              <td>{f.enabled ? OUTPUT_STATE[f.output] : "No output"}</td>
              <td className="hint">{f.warnings.join(" · ")}</td>
              <td><button className={`tiny${identifying === f.id ? " lit" : ""}`} title="Highlight this fixture (reaches the real light only while output is armed)" onClick={() => setMsg(lx.identify(identifying === f.id ? null : f.id))}>{identifying === f.id ? "Stop" : "Identify"}</button></td>
            </tr>
          ))}
          {fixtures.length === 0 && <tr><td colSpan={8} className="hint">No fixtures yet. Add them under Patch.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

export function FixtureDefinitions() {
  const { lighting } = useApp();
  const [query, setQuery] = useState("");
  const used = lighting.getConfig().fixtures;
  const q = query.trim().toLowerCase();
  const defs = lighting.defs.filter((d) => !q || `${d.manufacturer} ${d.model}`.toLowerCase().includes(q));
  return (
    <section className="lx-panel">
      <h4>FIXTURE PROFILES ({lighting.defs.length}) <span className="lx-spacer" /><input type="search" placeholder="Search profiles" aria-label="Search profiles" value={query} onChange={(e) => setQuery(e.target.value)} /></h4>
      <table className="lx-table">
        <thead><tr><th>Manufacturer</th><th>Model</th><th>Category</th><th>Modes</th><th>Patched</th></tr></thead>
        <tbody>
          {defs.map((d) => (
            <tr key={d.id}>
              <td>{d.manufacturer}</td>
              <td>{d.model}{d.laser && <span className="lx-badge laser">LASER</span>}{d.placeholder && <span className="lx-badge todo">NEEDS DEFINITION</span>}</td>
              <td>{d.category}</td>
              <td className="hint">{d.modes.map((m) => `${m.name} (${m.channels.length} ch)`).join(" · ")}</td>
              <td>{used.filter((f) => f.defId === d.id).length || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function FixtureDiagnostics() {
  const { lighting } = useApp();
  const lx = useLightingPerformance();
  const cfg = lighting.getConfig();
  const warned = lx.fixtures().filter((f) => f.warnings.length);
  return (
    <>
      <section className="lx-panel">
        <h4>UNIVERSES</h4>
        <table className="lx-table">
          <thead><tr><th>Universe</th><th>Output</th><th>State</th><th>Detail</th><th>Channels patched</th><th>Overlapping channels</th></tr></thead>
          <tbody>
            {cfg.universes.map((u) => {
              const count = new Array<number>(513).fill(0);
              for (const f of cfg.fixtures) if (f.universe === u.universe) { const [a, b] = addressRange(f); for (let c = a; c <= Math.min(b, 512); c++) count[c]++; }
              const st = lighting.statusOf(u.universe);
              return (
                <tr key={u.universe}>
                  <td>{u.universe}</td>
                  <td>{u.output}</td>
                  <td>{OUTPUT_STATE[u.output === "none" ? "disabled" : st.output]}</td>
                  <td className="hint">{st.detail}</td>
                  <td>{count.filter((n) => n > 0).length} of 512</td>
                  <td>{count.filter((n) => n > 1).length}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="hint">DMX has no reply: “Sending” shows that frames leave this computer, not that any fixture received them.</p>
      </section>
      <section className="lx-panel">
        <h4>FIXTURE WARNINGS ({warned.length})</h4>
        {warned.length === 0 && <p className="hint">Nothing detected. The app cannot sense fixture faults.</p>}
        <table className="lx-table">
          <tbody>{warned.map((f) => <tr key={f.id}><td><b>{f.name}</b></td><td>{f.warnings.join(" · ")}</td></tr>)}</tbody>
        </table>
        {cfg.fixtures.some((f) => findDef(lighting.defs, f.defId)?.laser) && <p className="hint">Laser gate and output diagnostics are under Laser Studio → Overview.</p>}
      </section>
    </>
  );
}
