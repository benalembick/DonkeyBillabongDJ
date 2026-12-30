/**
 * Laser Studio → Overview: hardware connectivity, gate status, diagnostics and the verification-record workflow.
 * Reports what the app REQUESTED, what the gate AUTHORISED and what is independently CONFIRMED (always "unknown").
 * There is no control on this panel that emits laser light. In the operator-managed app the gate opens for every patched
 * laser whenever lighting output is armed and its universe has an output; the text below says which mode is in force.
 */
import { useState } from "react";
import type { LaserStudio } from "../../laser/LaserStudio";
import { CAPABILITY_LABELS, STATUS_LABELS, type CapabilityStatus } from "../../laser/capability";
import { useLaserChange } from "./LaserPatterns";
import { useApp } from "../context";
import { hardwareReadiness, PROJECT_DECISIONS } from "../../laser/readiness";

const STAGE_LABEL: Record<string, string> = {
  "interface-disconnected": "Interface not connected",
  "interface-connected": "Interface connected",
  "fixture-configured": "Fixture configured (no profile)",
  "profile-provisional": "Profile provisional",
  "profile-verified": "Profile verified",
  "output-restricted": "Output restricted",
  "authorisation-required": "Authorisation required",
  "output-authorised": "Output authorised",
  "output-fault": "Interface fault",
};

export function LaserHardware({ studio }: { studio: LaserStudio }) {
  const { lighting } = useApp();
  useLaserChange(studio);
  const [, redraw] = useState(0);
  const hw = studio.hardware();
  const managed = lighting.laser.managed;
  const diag = lighting.laser.diagnostics();
  const [exported, setExported] = useState("");
  return (
    <section className="ls-hw" aria-labelledby="ls-hw-h">
      <h3 id="ls-hw-h">Hardware connectivity &amp; diagnostics</h3>
      {!hw.emissionSupported && <p className="ls-banner" role="note">The laser output path is disabled in this build: laser channels are held dark.</p>}
      <div className="ls-row">
        <button onClick={() => redraw((x) => x + 1)}>Refresh</button>
        <button title="Interface choice, universes and Art-Net / USB settings live in the existing Inputs / Outputs page (there is one DMX engine)" onClick={() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: "io" }))}>Inputs / Outputs…</button>
        <button onClick={() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: "fixtures" }))}>Fixtures…</button>
        <span>Output {hw.armed ? "armed" : "disarmed"} · Emission path: {hw.emissionSupported ? "enabled" : "disabled in this build"} · Blocked requests: {hw.blockedCount}</span>
      </div>
      {managed && <p className="ls-banner" role="note">Operator-managed output: while Lighting output is armed, patched lasers can be driven by Laser Studio, the DMX Desk, sound-to-light (only with “Allow lasers”) and incoming Art-Net. No verification record or authorisation is required, and this software provides no physical safety protection.</p>}
      <h4>Universes</h4>
      {hw.universes.length === 0 ? <p className="hint">No universes are configured. Set one up under Lighting → Fixtures & Patch → Inputs & Outputs (the existing tools — Laser Studio adds no second transmitter).</p> : (
        <table className="ls-table"><thead><tr><th>Universe</th><th>Output</th><th>Status</th><th>Detail</th></tr></thead><tbody>{hw.universes.map((u) => <tr key={u.universe}><td>{u.universe}</td><td>{u.output}</td><td>{u.status}</td><td>{u.detail}</td></tr>)}</tbody></table>
      )}
      <h4>Patched laser fixtures</h4>
      {hw.fixtures.length === 0 ? <p className="hint">No laser fixture is patched. Add one under Lighting → Fixtures & Patch (choose a "PES Motoreight" laser definition).</p> : hw.fixtures.map((f) => (
        <div key={f.fixtureId} className="ls-fixture">
          <b>{f.name}</b> · U{f.universe} @ {f.address} · {f.channelCount} ch · {f.profileName}
          <ol className="ls-stages" aria-label="Connection stages">{Object.keys(STAGE_LABEL).map((s) => <li key={s} className={s === f.stage ? "now" : ""}>{managed && s === "output-authorised" ? "Output open" : STAGE_LABEL[s]}</li>)}</ol>
          <table className="ls-table"><tbody>
            <tr><th>Requested</th><td>{f.gate?.requested ? `Yes — by ${f.gate.requestedBy.join(", ") || "unknown source"}${f.gate.authorised ? "" : " (held dark)"}` : "No"}</td></tr>
            <tr><th>{managed ? "Output gate" : "Authorised"}</th><td>{managed ? (f.gate?.authorised ? "Open (output armed)" : "Closed (held dark)") : f.gate?.authorised ? "Yes" : "No"}</td></tr>
            <tr><th>Physically confirmed</th><td>Unknown — this app cannot observe the fixture. Check the fixture itself.</td></tr>
            <tr><th>Output owner</th><td>{managed ? (f.gate?.authorised ? "Shared — whichever permitted source is writing these channels" : "Central laser gate (held dark)") : f.gate?.authorised ? "Laser Studio (laser layer)" : "Central laser gate (held dark) — no other feature owns laser channels"}</td></tr>
            <tr><th>Physical state confidence</th><td>None — the app has no feedback channel from the fixture</td></tr>
            <tr><th>Assessment reference</th><td>{studio.verification(f.profileId ?? "")?.assessment.reference || "Not recorded"}</td></tr>
            <tr><th>Profile revision</th><td>{f.profileId ? `${studio.profile(f.profileId)?.baseRevision}.${studio.profile(f.profileId)?.stateRevision}` : "—"}</td></tr>
            <tr><th>Interface</th><td>{f.interface}{f.interfaceDetail ? ` — ${f.interfaceDetail}` : ""}</td></tr>
            {f.conflicts.length > 0 && <tr><th>Patch conflict</th><td>Overlaps {f.conflicts.join(", ")}</td></tr>}
            <tr><th>Gate closed because</th><td>{f.gate?.reasons.length ? <ul>{f.gate.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : "—"}</td></tr>
          </tbody></table>
          {!hw.emissionSupported && <small>Emission is disabled in this build.</small>}
        </div>
      ))}
      <h4>Diagnostics</h4>
      <ul className="ls-diag">{diag.entries.slice(-8).reverse().map((e, i) => <li key={i}>{new Date(e.at).toLocaleTimeString()} · {e.kind} · {e.detail}</li>)}{diag.entries.length === 0 && <li>No events.</li>}</ul>
      <div className="ls-row"><button onClick={() => setExported(lighting.laser.exportDiagnostics())}>Export redacted diagnostics</button></div>
      {exported && <textarea readOnly rows={6} value={exported} aria-label="Redacted diagnostics" />}
      <ProfilePanel studio={studio} />
    </section>
  );
}

function ProfilePanel({ studio }: { studio: LaserStudio }) {
  const { lighting } = useApp();
  const p = studio.selectedProfile();
  const rec = studio.verification(p.id);
  const elig = studio.eligibility(p.id);
  const [msg, setMsg] = useState("");
  const edit = (f: (r: NonNullable<typeof rec>) => void) => studio.saveVerification(p.id, f);
  const v = rec;
  const hw = studio.hardware();
  const row = hw.fixtures.find((f) => f.profileId === p.id) ?? null;
  const ready = hardwareReadiness({ profile: p, record: rec, patch: row ? { universe: row.universe, address: row.address, channelCount: row.channelCount, interface: row.interface, conflicts: row.conflicts } : null, emissionSupported: hw.emissionSupported });
  const T = (label: string, get: () => string, set: (r: NonNullable<typeof rec>, v: string) => void, ph = "") => <label>{label}<input value={get()} placeholder={ph} onChange={(e) => edit((r) => set(r, e.target.value))} /></label>;
  return (
    <div className="ls-profile">
      <h4>Fixture profile &amp; verification record</h4>
      <div className="ls-row">
        <label>Profile<select value={p.id} onChange={(e) => studio.selectProfile(e.target.value)}>{studio.profiles().map((x) => <option key={x.id} value={x.id}>{x.model} — {x.mode.name}</option>)}</select></label>
        <label>Colour variant (provisional)<select value={p.selectedVariant} onChange={(e) => setMsg(studio.setVariant(p.id, e.target.value as typeof p.selectedVariant) ?? "")}>{p.variants.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
        <span>Status: <b>{p.status}</b> · rev {p.baseRevision}.{p.stateRevision}</span>
      </div>
      {msg && <p role="status">{msg}</p>}
      <p className="ls-note">Eligibility for any future physical output: <b>{elig.eligible ? "records complete" : "not eligible"}</b>.{elig.missing.length > 0 && <> Missing: {elig.missing.join("; ")}.</>} {lighting.laser.managed ? "These records do not control output in this build: arming Lighting output opens laser channels whether or not they are complete." : "Eligibility is only one of several conditions; this build cannot emit regardless."}</p>
      <table className="ls-table"><thead><tr><th>Capability</th><th>Status</th><th>Note</th></tr></thead><tbody>
        {p.capabilities.map((c) => (
          <tr key={c.id}><td>{CAPABILITY_LABELS[c.id]}</td>
            <td><select value={c.status} aria-label={`${CAPABILITY_LABELS[c.id]} status`} onChange={(e) => setMsg(studio.setCapabilityStatus(p.id, c.id, e.target.value as CapabilityStatus, c.note ?? "") ?? "")}>{(["documented", "provisional", "verified", "unsupported", "illustrative"] as const).map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}</select></td>
            <td>{c.note}</td></tr>
        ))}
      </tbody></table>
      <p className="ls-note">Raising a capability to "verified" needs evidence recorded in the verification record; it is refused otherwise.</p>
      <details open>
        <summary>Hardware readiness — four separate tracks</summary>
        <table className="ls-table"><tbody>
          <tr><th>Software acceptance</th><td>{ready.tracks.software.detail}</td></tr>
          <tr><th>DMX interface</th><td>{ready.tracks.interface.state} — {ready.tracks.interface.detail}</td></tr>
          <tr><th>Fixture verification</th><td>{ready.tracks.fixture.state}{ready.tracks.fixture.missing.length ? ` — ${ready.tracks.fixture.missing.length} outstanding` : ""}</td></tr>
          <tr><th>Physical operation</th><td>{ready.tracks.operation.state}{ready.tracks.operation.blockers.length > 0 && <ul>{ready.tracks.operation.blockers.map((b) => <li key={b}>{b}</li>)}</ul>}</td></tr>
        </tbody></table>
        <ul className="ls-checks">{ready.items.map((i) => <li key={i.id} className={`ls-check-${i.state}`}><b>{i.state === "done" ? "✓" : i.state === "blocked" ? "⛔" : i.state === "info" ? "ℹ" : "○"}</b> {i.label} <small>— {i.detail}</small></li>)}</ul>
        <details><summary>Recorded project decisions</summary><ul>{PROJECT_DECISIONS.map((d) => <li key={d.id}><b>{d.date}</b> {d.text}</li>)}</ul></details>
      </details>
      <details>
        <summary>Verification record (identity, assessment, protective systems, documentation)</summary>
        {!v ? <button onClick={() => edit(() => undefined)}>Start a verification record</button> : (
          <div className="ls-form">
            {T("Serial number", () => v.hardware.serial, (r, x) => (r.hardware.serial = x))}
            {T("Firmware version (where available)", () => v.hardware.firmware, (r, x) => (r.hardware.firmware = x))}
            <label>Optical head count (read from the fixture)<input type="number" min={0} max={16} value={v.hardware.headCount ?? ""} onChange={(e) => edit((r) => (r.hardware.headCount = e.target.value === "" ? null : Number(e.target.value)))} /></label>
            {T("Independently controllable colours (as confirmed)", () => v.hardware.controllableColours, (r, x) => (r.hardware.controllableColours = x))}
            <label>Classification (as stated on the fixture)<input value={v.hardware.classification} onChange={(e) => edit((r) => (r.hardware.classification = e.target.value))} /></label>
            <label>Warning label text<textarea value={v.hardware.warningLabelText} onChange={(e) => edit((r) => (r.hardware.warningLabelText = e.target.value))} /></label>
            <label>DMX channel count (from the fixture)<input type="number" value={v.hardware.dmxChannelCount ?? ""} onChange={(e) => edit((r) => (r.hardware.dmxChannelCount = e.target.value === "" ? null : Number(e.target.value)))} /></label>
            <label>Independent assessment status<select value={v.assessment.status} onChange={(e) => edit((r) => { r.assessment.status = e.target.value as typeof v.assessment.status; if (r.assessment.status === "user-confirmed" && !r.assessment.confirmedOn) r.assessment.confirmedOn = new Date().toISOString().slice(0, 10); })}><option value="not-recorded">Not recorded</option><option value="user-confirmed">Completed — confirmed by the project owner (conditions to be entered)</option><option value="documented">Documented — reference and conditions entered below</option></select></label>
            <label>Required independent protective measures (as stated)<textarea value={v.assessment.requiredMeasures} onChange={(e) => edit((r) => (r.assessment.requiredMeasures = e.target.value))} /></label>
            <label>Safety assessment reference<input value={v.assessment.reference} onChange={(e) => edit((r) => (r.assessment.reference = e.target.value))} /></label>
            <label>Assessor<input value={v.assessment.assessor} onChange={(e) => edit((r) => (r.assessment.assessor = e.target.value))} /></label>
            <label>Assessment date<input value={v.assessment.date} placeholder="YYYY-MM-DD" onChange={(e) => edit((r) => (r.assessment.date = e.target.value))} /></label>
            <label>Restrictions / conditions (exactly as stated)<textarea value={v.assessment.restrictions} onChange={(e) => edit((r) => (r.assessment.restrictions = e.target.value))} /></label>
            <label>Permitted scope<textarea value={v.assessment.permittedScope} onChange={(e) => edit((r) => (r.assessment.permittedScope = e.target.value))} /></label>
            <label><input type="checkbox" checked={v.protective.physicalInterlock === true} onChange={(e) => edit((r) => (r.protective.physicalInterlock = e.target.checked))} /> Physical interlock confirmed present and working (independent of this software)</label>
            <label><input type="checkbox" checked={v.protective.independentEStop === true} onChange={(e) => edit((r) => (r.protective.independentEStop = e.target.checked))} /> Independent emergency stop confirmed present and working</label>
            <label>Physical-operation acceptance (operator)<select value={v.acceptance.status} onChange={(e) => edit((r) => { r.acceptance.status = e.target.value as typeof v.acceptance.status; r.acceptance.date = new Date().toISOString().slice(0, 10); })}><option value="not-started">Not started</option><option value="blocked">Blocked</option><option value="in-progress">In progress</option><option value="accepted">Accepted by the operator</option></select></label>
            {T("Acceptance note", () => v.acceptance.note, (r, x) => (r.acceptance.note = x))}
            <p className="ls-note">Use file names or descriptions for evidence, not full paths. Records you import from a file never count until re-confirmed here.</p>
          </div>
        )}
      </details>
      <details>
        <summary>Unresolved manual ambiguities ({p.ambiguities.length})</summary>
        <ul>{p.ambiguities.map((a) => <li key={a.id}><b>{a.id}</b> {a.title}{a.safety ? " — safety-relevant" : ""}<br /><small>{a.detail}</small></li>)}</ul>
      </details>
    </div>
  );
}
