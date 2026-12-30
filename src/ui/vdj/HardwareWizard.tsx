/** Supervised physical DMX test wizard (IHA-08/09/10). Everything here is simulation-safe: it never arms, never releases a blackout, never sends raw DMX. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useApp } from "../context";
import type { UnifiedControl } from "../../unified/UnifiedControl";
import { CAL_METHOD_LABEL, CalibrationStore, FixtureIdentify, WIZARD_STAGES, calPatternAt, diagnoseFixtures, type CalMethod } from "../../unified/hardwareTest";
import { resolveTargets } from "../../unified/regions";
import { acceptanceRegister } from "./AcceptanceRegisterPanel";

let calStore: CalibrationStore | null = null;
const calibration = () => (calStore ??= new CalibrationStore(typeof localStorage !== "undefined" ? localStorage : null));

export function HardwareWizard({ u }: { u: UnifiedControl }) {
  const app = useApp(); const lp = app.lightingPerformance; const lighting = app.lighting;
  const st = useSyncExternalStore(u.subscribe, u.getState); const cal = calibration(); useSyncExternalStore(cal.subscribe, () => cal.rev);
  const reg = acceptanceRegister(); useSyncExternalStore(reg.subscribe, () => reg.rev);
  const [, tick] = useState(0); const [stage, setStage] = useState(1); const [msg, setMsg] = useState("");
  const idRef = useRef<FixtureIdentify | null>(null);
  idRef.current ??= new FixtureIdentify({ fixtures: () => lp.fixtures().map((f) => ({ id: f.id, name: f.name, type: f.type, universe: f.universe, address: f.address, channelCount: f.channelCount, canColour: f.canColour })), automate: (p) => lp.automate(p), releaseFixtures: (ids, ms) => lp.releaseAutomationFor(ids, ms), ownedBy: (id) => lp.ownedBy(id), isBlackout: () => lighting.engine.isBlackout(), isArmed: () => lighting.isArmed() }, () => tick((n) => n + 1));
  const ident = idRef.current;
  useEffect(() => () => ident.stop(), [ident]);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);

  const cfg = lighting.getConfig(); const m = u.activeMap(); const groups = lp.groups();
  const fx = lp.fixtures();
  const rows = useMemo(() => {
    const known = new Set(fx.map((f) => f.id));
    return diagnoseFixtures({
      fixtures: fx.map((f) => ({ id: f.id, name: f.name, type: f.type, universe: f.universe, address: f.address, channelCount: f.channelCount, canColour: f.canColour, profile: f.model || undefined, mode: f.mode })),
      groups: groups.map((g) => ({ id: g.id, name: g.name, fixtureIds: g.fixtureIds })),
      regions: (m?.regions ?? []).map((r) => ({ id: r.id, name: r.name, fixtureIds: resolveTargets(r, groups, known) })),
      owners: Object.fromEntries(fx.map((f) => [f.id, lp.ownedBy(f.id)])), requested: Object.fromEntries(Object.entries(st.fixtureColours)),
      armed: st.armed, blackout: st.lightingBlackout, syncOn: u.sync.config.enabled, sampleAgeMs: u.sync.timing().sampleAgeMs, staleMs: 2500,
      universes: (cfg.universes ?? []).map((x: { universe: number; output: string; artnet?: { host?: string } }) => ({ universe: x.universe, output: x.output, host: x.artnet?.host, status: lighting.statusOf(x.universe).output })),
      lastUpdate: {}, now: Date.now(),
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.rev, fx.length, cfg]);
  const fail = rows.reduce((n, r) => n + r.issues.filter((i) => i.level === "fail").length, 0), warn = rows.reduce((n, r) => n + r.issues.filter((i) => i.level === "warn").length, 0);
  const checks = u.readinessChecks(); const readyFail = checks.filter((c) => c.level === "fail").length;
  const s = WIZARD_STAGES.find((x) => x.n === stage)!;
  const regStat = (letters: string[]) => { const t = reg.all().filter((x) => letters.includes(x.id.split("-")[0]!)); const done = t.filter((x) => x.status === "PHYSICAL_PASS").length; return `${done}/${t.length} physical passed`; };
  const [cf, setCf] = useState({ method: "manual" as CalMethod, transport: "artnet" as "artnet" | "sacn" | "usb", displayMs: 0, samplingMs: 0, transportMs: 0, fixtureMs: 0, equipment: "", notes: "", operator: "" });
  const [pat, setPat] = useState<number | null>(null); useEffect(() => { if (pat === null) return; const t = setInterval(() => tick((n) => n + 1), 250); return () => clearInterval(t); }, [pat]);
  const c = pat === null ? null : calPatternAt(Date.now() - pat);
  const lat = u.latencyReport();

  return <div className="un-hw" data-testid="hw-wizard">
    <p className="vml-hint"><b>READY FOR SUPERVISED TESTING.</b> This wizard prepares and records supervised tests. It never arms output, never releases a blackout and never sends raw DMX; arm only in Lighting, yourself. Physical results stay <b>NOT RUN</b> until you enter them in the acceptance register.</p>
    <div className="row" style={{ flexWrap: "wrap" }} data-testid="hw-stages">{WIZARD_STAGES.map((x) => <button key={x.n} className={stage === x.n ? "on" : ""} onClick={() => setStage(x.n)} aria-pressed={stage === x.n} data-testid={`hw-stage-${x.n}`}>{x.n}. {x.title}</button>)}</div>
    <h4>Stage {s.n}: {s.title} <small>({s.kind})</small></h4><p className="vml-hint">{s.description}</p>
    {stage === 1 && <table className="un-table" data-testid="hw-transport"><tbody>
      {(cfg.universes ?? []).map((x: { universe: number; output: string; artnet?: { host?: string } }) => <tr key={x.universe}><td>Universe {x.universe}</td><td>{x.output === "none" ? "no output chosen" : x.output} · {lighting.statusOf(x.universe).output}{x.output === "artnet" ? ` · to ${x.artnet?.host ?? "?"}` : ""}</td></tr>)}
      <tr><td>Output</td><td>{st.armed ? "ARMED" : "DISARMED (nothing is sent)"}</td></tr><tr><td>Readiness</td><td>{readyFail ? `${readyFail} problem(s) in Setup wizard & readiness` : "no problems found"}</td></tr></tbody></table>}
    {stage === 2 && <div data-testid="hw-fixtures"><p className="vml-hint">{rows.length} fixture(s): {fail} problem(s), {warn} warning(s). DMX is one-way: “physical” is always unconfirmed until you confirm it.</p>
      <div style={{ maxHeight: 300, overflow: "auto" }}><table className="un-table"><thead><tr><th>Fixture</th><th>Patch</th><th>Regions</th><th>Owner</th><th>Requested → resolved</th><th>Issues</th><th /></tr></thead><tbody>
        {rows.map((r) => <tr key={r.id} data-testid={`hw-row-${r.id}`}><td><b>{r.name}</b><br /><small>{r.profile} · {r.mode}</small></td><td>{r.footprint}<br /><small>{r.groups.join(", ") || "no group"}</small></td><td>{r.regions.join(", ") || "—"}</td><td>{r.owner ?? "—"}</td>
          <td>{r.requested ?? "—"} → {r.resolved}<br /><small>safety: {r.safety} · transport: {r.transport} · physical: {r.physical}</small></td>
          <td>{r.issues.length ? r.issues.map((i, k) => <div key={k} className={i.level === "fail" ? "un-ck fail" : "un-ck warn"}>{i.text} <small>→ {i.fix}</small></div>) : "none"}</td>
          <td>{ident.active() === r.id ? <><button onClick={() => ident.confirm("this-one")} data-testid="hw-id-yes">This one lit</button> <button onClick={() => ident.confirm("another")}>Another lit</button> <button onClick={() => ident.confirm("nothing")}>Nothing lit</button> <button onClick={() => ident.stop()} data-testid="hw-id-stop">Stop</button></> : <button onClick={() => setMsg(ident.start(r.id) ?? ident.armedNote())} data-testid={`hw-id-${r.id}`} title="Lights this one fixture with a static, low-intensity amber for 15 s. Operator-initiated; blackout, ownership and limits apply.">Identify</button>}</td></tr>)}</tbody></table></div>
      {ident.answers.length > 0 && <p className="vml-hint">Confirmed this session: {ident.answers.map((a) => `${fx.find((f) => f.id === a.fixtureId)?.name ?? a.fixtureId}: ${a.answer}`).join("; ")}</p>}</div>}
    {stage === 3 && <div><div className="row"><button onClick={() => setMsg(u.testPattern())} data-testid="hw-test-pattern">Show region test pattern</button><button onClick={() => { u.endTestPattern(); setMsg("Test pattern ended."); }}>End</button></div>
      <p className="vml-hint">Regions → fixtures ({m?.regions.length ?? 0} regions): see the Virtual Stage. With output disarmed this only shows in the simulation.</p></div>}
    {stage >= 4 && <p className="vml-hint" data-testid="hw-sup">Supervised stage. Checklist progress for this stage: <b>{regStat(s.checklist)}</b>. Perform the steps in docs/testing/usc/HARDWARE_VALIDATION_CHECKLIST.md and enter each result in the <b>Hardware acceptance register</b> below.</p>}
    {stage === 6 && <div data-testid="hw-cal"><h4>Latency calibration</h4>
      <p className="vml-hint">Software timing: sample age/processing are measured; the total is an estimate. <b>Physical latency can only come from you</b> (observed, manual or external measurement). Software timing is recorded as simulated.</p>
      <table className="un-table"><tbody><tr><td>Colour sampling</td><td>{lat.sampleMs} ms (configured)</td></tr><tr><td>Smoothing</td><td>{lat.smoothingMs} ms</td></tr><tr><td>Lighting engine</td><td>~{lat.engineMs} ms (estimate)</td></tr><tr><td>Your output compensation</td><td>{lat.outputMs} ms (cap {lat.capMs})</td></tr></tbody></table>
      <div className="row"><button onClick={() => { setPat(pat === null ? Date.now() : null); }} data-testid="hw-cal-pattern">{pat === null ? "Show calibration pattern" : "Stop pattern"}</button>{c && <span style={{ background: c.hex, color: "#000", padding: "2px 10px" }} data-testid="hw-cal-swatch">{c.hex} · next in {(c.nextInMs / 1000).toFixed(1)} s</span>}</div>
      <p className="vml-hint">The pattern changes colour slowly (every 3 s, no flashing). Change a visual layer to the same colour, then compare audience display, sampling and the lights by eye or with a phone camera.</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 4 }}>
        <label>Method<select value={cf.method} onChange={(e) => setCf({ ...cf, method: e.target.value as CalMethod })} data-testid="hw-cal-method">{(Object.keys(CAL_METHOD_LABEL) as CalMethod[]).map((k) => <option key={k} value={k}>{CAL_METHOD_LABEL[k]}</option>)}</select></label>
        <label>Transport<select value={cf.transport} onChange={(e) => setCf({ ...cf, transport: e.target.value as typeof cf.transport })}><option value="artnet">Art-Net</option><option value="sacn">sACN</option><option value="usb">USB</option></select></label>
        <label>Operator<input value={cf.operator} onChange={(e) => setCf({ ...cf, operator: e.target.value })} /></label>
        {(["displayMs", "samplingMs", "transportMs", "fixtureMs"] as const).map((k) => <label key={k}>{k === "displayMs" ? "Display ms" : k === "samplingMs" ? "Sampling ms" : k === "transportMs" ? "Transport ms" : "Fixture response ms"}<input type="number" min={0} max={1000} value={cf[k]} onChange={(e) => setCf({ ...cf, [k]: Number(e.target.value) })} data-testid={`hw-cal-${k}`} /></label>)}
        <label>Equipment<input value={cf.equipment} onChange={(e) => setCf({ ...cf, equipment: e.target.value })} /></label><label>Notes<input value={cf.notes} onChange={(e) => setCf({ ...cf, notes: e.target.value })} /></label></div>
      <div className="row"><button onClick={() => { cal.add({ ...cf, ...(cf.method === "software" ? { samplingMs: lat.sampleMs + lat.smoothingMs, transportMs: lat.engineMs } : {}) }); setMsg("Calibration record saved."); }} data-testid="hw-cal-save">Save record</button>
        <button onClick={() => { const r = cal.add({ method: "software", transport: cf.transport, samplingMs: lat.sampleMs + lat.smoothingMs, transportMs: lat.engineMs }); setMsg(`Simulated software timing saved (${r.totalMs} ms). Not a physical measurement.`); }}>Record software timing (simulated)</button></div>
      <ul data-testid="hw-cal-list" style={{ fontSize: 12 }}>{cal.list().slice().reverse().slice(0, 8).map((r) => <li key={r.id}>{r.at.slice(0, 16).replace("T", " ")} · {CAL_METHOD_LABEL[r.method]} · {r.transport} · total {r.totalMs} ms · <b>{r.status}</b>{r.appliedMs !== null ? ` · applied ${r.appliedMs} ms` : ""}
        {r.method !== "software" && r.status !== "validated" && <button onClick={() => setMsg(cal.validate(r.id, cf.operator).error ?? "Validated.")}>Validate</button>}
        {r.method !== "software" && <button onClick={() => { const a = cal.apply(r.id, (p) => u.setOutputLatency(p)); setMsg(a.ok ? `Applied ${a.ms} ms to ${r.transport}.` : a.error ?? ""); }} title="Sets the output latency compensation for this transport (0–250 ms). Imported records must be validated first.">Apply</button>}</li>)}</ul></div>}
    {msg && <p className="vml-msg" role="status" data-testid="hw-msg">{msg}</p>}
  </div>;
}
