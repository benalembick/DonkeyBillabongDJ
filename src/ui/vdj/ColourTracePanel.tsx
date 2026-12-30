/** Colour trace and colour test tools (USC-COL). Read-only diagnostics plus operator-started tests; nothing here arms output or releases a blackout. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useApp } from "../context";
import type { UnifiedControl } from "../../unified/UnifiedControl";
import { DIRECT_COLOURS, DirectColourTest } from "../../unified/hardwareTest";

const SOURCES: { id: string; label: string; cols: string[] }[] = [
  { id: "lcr", label: "Left red · Centre green · Right blue", cols: ["#ff0000", "#00ff00", "#0000ff"] },
  ...DIRECT_COLOURS.map((c) => ({ id: "all-" + c.id, label: `Whole picture ${c.label.toLowerCase()}`, cols: [c.hex] })),
];
const sw = (hex: string | null) => <span className="un-sw" style={{ background: hex ?? "#1b2330", display: "inline-block", width: 14, height: 14, verticalAlign: "middle", marginRight: 6 }} />;

export function ColourTracePanel({ u }: { u: UnifiedControl }) {
  const app = useApp(); const lp = app.lightingPerformance; const lighting = app.lighting;
  const st = useSyncExternalStore(u.subscribe, u.getState); const [, tick] = useState(0);
  const fx = lp.fixtures().filter((f) => f.type !== "laser" && f.canColour);
  const [id, setId] = useState<string>(""); const sel = fx.find((f) => f.id === id) ?? fx[0]; const [msg, setMsg] = useState("");
  const dRef = useRef<DirectColourTest | null>(null);
  dRef.current ??= new DirectColourTest({
    fixtures: () => lp.fixtures().map((f) => ({ id: f.id, name: f.name, type: f.type, universe: f.universe, address: f.address, channelCount: f.channelCount, canColour: f.canColour })),
    automate: (p) => lp.automate(p), releaseFixtures: (ids, ms) => lp.releaseAutomationFor(ids, ms), ownedBy: (x) => lp.ownedBy(x), isBlackout: () => lighting.engine.isBlackout(), isArmed: () => lighting.isArmed(),
  }, () => tick((n) => n + 1));
  const direct = dRef.current; useEffect(() => () => direct.stop(), [direct]);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t); }, []);
  const cfg = u.sync.config; const src = u.testSource(); const active = direct.active();
  const trace = sel ? u.sync.trace(sel.id) : null; const rep = sel ? lp.channelReport(sel.id) : null;
  void st;
  return (
    <div data-testid="un-trace">
      <p className="vml-hint">Find where a wrong colour comes from. Nothing here arms output; to see the real lights you arm output yourself in the Lighting tab. Blackout always wins.</p>
      <label className="vml-chk"><input type="checkbox" checked={cfg.accurate} onChange={(e) => u.setSync({ accurate: e.target.checked })} data-testid="un-accurate" /> Accurate colour following (follow the picture's colour faithfully: no saturation boost or palette, and each colour channel fades on its own so an “off” channel never rises)</label>
      <h4>1 · Test source (replaces the picture)</h4>
      <p className="vml-hint">Exact colours, no visualiser content, no labels. Everything after sampling (regions → smoothing → fixtures) is the normal pipeline. Turns colour matching on while it runs.</p>
      <div className="row">{SOURCES.map((s) => <button key={s.id} aria-pressed={!!src && src.join() === s.cols.join()} onClick={() => u.setTestSource(s.cols)} data-testid={`un-src-${s.id}`}>{s.label}</button>)}
        <button onClick={() => u.setTestSource(null)} disabled={!src} data-testid="un-src-stop">Stop test source</button></div>
      {src ? <p className="vml-hint" data-testid="un-src-on">Test source ON: {src.join(" · ")}</p> : null}
      <h4>2 · Direct fixture test (bypasses colour extraction)</h4>
      <label className="vml-sel"><span>Fixture</span><select value={sel?.id ?? ""} onChange={(e) => setId(e.target.value)} data-testid="un-trace-fx">{fx.map((f) => <option key={f.id} value={f.id}>{f.name} · U{f.universe}.{f.address}</option>)}</select></label>
      <div className="row">{DIRECT_COLOURS.map((c) => <button key={c.id} aria-pressed={active?.id === sel?.id && active?.hex === c.hex} disabled={!sel} onClick={() => setMsg(direct.start(sel!.id, c.hex) ?? "")} data-testid={`un-direct-${c.id}`}>{sw(c.hex)}{c.label}</button>)}
        <button onClick={() => { direct.stop(); setMsg(""); }} disabled={!active} data-testid="un-direct-stop">Release fixture</button></div>
      {msg ? <p className="vml-hint warn" data-testid="un-direct-msg">{msg}</p> : <p className="vml-hint">Steady colour straight to the one fixture (stops by itself after 60 s). Switch colour matching off first if you want the fixture to hold it.</p>}
      <h4>3 · Pipeline trace for {sel?.name ?? "—"}</h4>
      {!trace ? <p className="vml-hint">Turn colour matching on (or start a test source) and assign the fixture to a region to see its stages.</p> : (
        <table className="un-table" data-testid="un-trace-table"><tbody>
          <tr><td>Source</td><td>{trace.source === "test-source" ? "test source (exact)" : "Program picture"} · region {trace.region} · {trace.mode === "accurate" ? "accurate" : "creative"} mode</td></tr>
          <tr><td>Sampled from the region</td><td>{sw(trace.sampled)}{trace.sampled}</td></tr>
          <tr><td>After saturation / intensity</td><td>{sw(trace.processed)}{trace.processed}</td></tr>
          <tr><td>After smoothing</td><td>{trace.skipped ? `skipped: ${trace.skipped}` : <>{sw(trace.smoothed)}{trace.smoothed}</>}</td></tr>
          <tr><td>Requested of the lights</td><td>{sw(trace.requested)}{trace.requested ?? "—"}</td></tr>
        </tbody></table>)}
      {rep ? (<>
        <table className="un-table" data-testid="un-trace-dmx"><thead><tr><th>DMX ch</th><th>Channel</th><th>Final</th><th>Layers holding it</th></tr></thead><tbody>
          {rep.rows.map((r) => <tr key={r.address}><td>{r.address}</td><td>{r.type}{r.label && r.label.toLowerCase() !== r.type ? <small> {r.label}</small> : null}</td><td><b>{r.final}</b></td><td><small>{r.layers.length ? r.layers.map((l) => `${l.layer}${l.claimed ? "*" : ""}=${l.value}`).join(" · ") : "—"}</small></td></tr>)}
        </tbody></table>
        <p className="vml-hint">Final = what is sent after merge, master ({Math.round(rep.master * 100)}%) and blackout{rep.blackout ? " (BLACKOUT: all zero)" : ""}. * = that layer claims the channel and overrides the others. {rep.owner ? `Controlled by: ${rep.owner}. ` : ""}{lighting.isArmed() ? "Output is ARMED." : "Output is disarmed (nothing reaches the real fixtures)."}</p>
      </>) : null}
    </div>
  );
}
