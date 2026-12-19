/**
 * Laser Studio → Overview: hardware connectivity, gate status, diagnostics and the verification-record workflow.
 * Reports what the app REQUESTED, what the gate AUTHORISED and what is independently CONFIRMED (always "unknown").
 * There is no control here that emits laser light: the emission path is not enabled in this build.
 */
import { useState } from "react";
import type { LaserStudio } from "../../laser/LaserStudio";
import { CAPABILITY_LABELS, STATUS_LABELS, type CapabilityStatus } from "../../laser/capability";
import { LASER_ACK_ITEMS } from "../../laser/policy";
import { useLaserChange } from "./LaserPatterns";
import { useApp } from "../context";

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
  const diag = lighting.laser.diagnostics();
  const [exported, setExported] = useState("");
  return (
    <section className="ls-hw" aria-labelledby="ls-hw-h">
      <h3 id="ls-hw-h">Hardware connectivity &amp; diagnostics</h3>
      <p className="ls-banner" role="note">
        Connecting a DMX interface never turns a laser on. This build has <b>no enabled laser emission path</b>: laser channels are held at their documented dark values by a central gate that no other lighting feature can bypass. Software controls are not a substitute for the independent physical protective systems (interlock, emergency stop) required by your safety assessment.
      </p>
      <div className="ls-row">
        <button onClick={() => redraw((x) => x + 1)}>Refresh</button>
        <span>Output {hw.armed ? "armed" : "disarmed"} · Emission path: {hw.emissionSupported ? "present" : "not enabled in this build"} · Blocked requests: {hw.blockedCount}</span>
      </div>
      <h4>Universes</h4>
      {hw.universes.length === 0 ? <p className="hint">No universes are configured. Set one up under Lighting → Inputs / Outputs (the existing tools — Laser Studio adds no second transmitter).</p> : (
        <table className="ls-table"><thead><tr><th>Universe</th><th>Output</th><th>Status</th><th>Detail</th></tr></thead><tbody>{hw.universes.map((u) => <tr key={u.universe}><td>{u.universe}</td><td>{u.output}</td><td>{u.status}</td><td>{u.detail}</td></tr>)}</tbody></table>
      )}
      <h4>Patched laser fixtures</h4>
      {hw.fixtures.length === 0 ? <p className="hint">No laser fixture is patched. Add one under Lighting → Fixtures (choose a "PES Motoreight" laser definition).</p> : hw.fixtures.map((f) => (
        <div key={f.fixtureId} className="ls-fixture">
          <b>{f.name}</b> · U{f.universe} @ {f.address} · {f.channelCount} ch · {f.profileName}
          <ol className="ls-stages" aria-label="Connection stages">{Object.keys(STAGE_LABEL).map((s) => <li key={s} className={s === f.stage ? "now" : ""}>{STAGE_LABEL[s]}</li>)}</ol>
          <table className="ls-table"><tbody>
            <tr><th>Requested</th><td>{f.gate?.requested ? `Yes — by ${f.gate.requestedBy.join(", ") || "unknown source"} (held dark)` : "No"}</td></tr>
            <tr><th>Authorised</th><td>{f.gate?.authorised ? "Yes" : "No"}</td></tr>
            <tr><th>Physically confirmed</th><td>Unknown — this app cannot observe the fixture. Check the fixture itself.</td></tr>
            <tr><th>Interface</th><td>{f.interface}{f.interfaceDetail ? ` — ${f.interfaceDetail}` : ""}</td></tr>
            {f.conflicts.length > 0 && <tr><th>Patch conflict</th><td>Overlaps {f.conflicts.join(", ")}</td></tr>}
            <tr><th>Gate closed because</th><td>{f.gate?.reasons.length ? <ul>{f.gate.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : "—"}</td></tr>
          </tbody></table>
          <button disabled title="Emission is not enabled in this build. Needs the independent safety assessment's conditions to be recorded and a separate approved phase.">Authorise output…</button>
          <small> Emission is not enabled in this build. Required acknowledgements when it is: {LASER_ACK_ITEMS.map((a) => a.id).join(", ")}.</small>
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
  const p = studio.selectedProfile();
  const rec = studio.verification(p.id);
  const elig = studio.eligibility(p.id);
  const [msg, setMsg] = useState("");
  const edit = (f: (r: NonNullable<typeof rec>) => void) => studio.saveVerification(p.id, f);
  const v = rec;
  return (
    <div className="ls-profile">
      <h4>Fixture profile &amp; verification record</h4>
      <div className="ls-row">
        <label>Profile<select value={p.id} onChange={(e) => studio.selectProfile(e.target.value)}>{studio.profiles().map((x) => <option key={x.id} value={x.id}>{x.model} — {x.mode.name}</option>)}</select></label>
        <label>Colour variant (provisional)<select value={p.selectedVariant} onChange={(e) => setMsg(studio.setVariant(p.id, e.target.value as typeof p.selectedVariant) ?? "")}>{p.variants.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
        <span>Status: <b>{p.status}</b> · rev {p.baseRevision}.{p.stateRevision}</span>
      </div>
      {msg && <p role="status">{msg}</p>}
      <p className="ls-note">Eligibility for any future physical output: <b>{elig.eligible ? "records complete" : "not eligible"}</b>.{elig.missing.length > 0 && <> Missing: {elig.missing.join("; ")}.</>} Eligibility is only one of several conditions; this build cannot emit regardless.</p>
      <table className="ls-table"><thead><tr><th>Capability</th><th>Status</th><th>Note</th></tr></thead><tbody>
        {p.capabilities.map((c) => (
          <tr key={c.id}><td>{CAPABILITY_LABELS[c.id]}</td>
            <td><select value={c.status} aria-label={`${CAPABILITY_LABELS[c.id]} status`} onChange={(e) => setMsg(studio.setCapabilityStatus(p.id, c.id, e.target.value as CapabilityStatus, c.note ?? "") ?? "")}>{(["documented", "provisional", "verified", "unsupported", "illustrative"] as const).map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}</select></td>
            <td>{c.note}</td></tr>
        ))}
      </tbody></table>
      <p className="ls-note">Raising a capability to "verified" needs evidence recorded in the verification record; it is refused otherwise.</p>
      <details>
        <summary>Verification record (assessment, protective systems, documentation)</summary>
        {!v ? <button onClick={() => edit(() => undefined)}>Start a verification record</button> : (
          <div className="ls-form">
            <label>Classification (as stated on the fixture)<input value={v.hardware.classification} onChange={(e) => edit((r) => (r.hardware.classification = e.target.value))} /></label>
            <label>Warning label text<textarea value={v.hardware.warningLabelText} onChange={(e) => edit((r) => (r.hardware.warningLabelText = e.target.value))} /></label>
            <label>DMX channel count (from the fixture)<input type="number" value={v.hardware.dmxChannelCount ?? ""} onChange={(e) => edit((r) => (r.hardware.dmxChannelCount = e.target.value === "" ? null : Number(e.target.value)))} /></label>
            <label>Safety assessment reference<input value={v.assessment.reference} onChange={(e) => edit((r) => (r.assessment.reference = e.target.value))} /></label>
            <label>Assessor<input value={v.assessment.assessor} onChange={(e) => edit((r) => (r.assessment.assessor = e.target.value))} /></label>
            <label>Assessment date<input value={v.assessment.date} placeholder="YYYY-MM-DD" onChange={(e) => edit((r) => (r.assessment.date = e.target.value))} /></label>
            <label>Restrictions / conditions (exactly as stated)<textarea value={v.assessment.restrictions} onChange={(e) => edit((r) => (r.assessment.restrictions = e.target.value))} /></label>
            <label>Permitted scope<textarea value={v.assessment.permittedScope} onChange={(e) => edit((r) => (r.assessment.permittedScope = e.target.value))} /></label>
            <label><input type="checkbox" checked={v.protective.physicalInterlock === true} onChange={(e) => edit((r) => (r.protective.physicalInterlock = e.target.checked))} /> Physical interlock confirmed present and working (independent of this software)</label>
            <label><input type="checkbox" checked={v.protective.independentEStop === true} onChange={(e) => edit((r) => (r.protective.independentEStop = e.target.checked))} /> Independent emergency stop confirmed present and working</label>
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
