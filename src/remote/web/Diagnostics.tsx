/** Phone: connection diagnostics, export, and the physical-device acceptance checklist (Phase R2.1). */
import { useEffect, useState } from "react";
import { audioHealth, assertNoSecrets, controlHealth } from "../diag";
import { CHECKLIST, CHECK_RESULTS, loadChecks, summarise, type CheckResult } from "../checklist";
import { useClient, useRemote } from "./ui";

const KEY = "dbdj.remote.checklist";
const ms = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v)} ms`);

export function DiagnosticsPanel() {
  const c = useClient();
  const s = useRemote();
  const [, tick] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const d = c.diagnostics();
  const ch = controlHealth({ rttMedianMs: d.control.rttMedianMs, jitterMs: d.control.jitterMs, heartbeatAgeMs: d.control.heartbeatAgeMs });
  const ah = audioHealth(d.audio ? { status: d.audio.status, lossPct: d.audio.lossPct, concealedPct: d.audio.concealedPct, jitterBufferMs: d.audio.jitterBufferMs } : null);
  const report = () => {
    const rep = { kind: "donkeybillabongdj-phone-diagnostics", version: 1, generatedAt: new Date().toISOString(), host: s.host ? { platform: s.host.platform, appVersion: s.host.appVersion } : null, diagnostics: d, checklist: loadChecks(localStorage.getItem(KEY)) };
    assertNoSecrets(rep);
    return JSON.stringify(rep, null, 2);
  };
  const share = async () => {
    const text = report();
    try {
      if (navigator.share) { await navigator.share({ title: "DBDJ Remote diagnostics", text }); setCopied("Shared"); }
      else { await navigator.clipboard.writeText(text); setCopied("Copied"); }
    } catch { setCopied("Could not copy"); }
    setTimeout(() => setCopied(null), 2500);
  };
  return (
    <section className="diag-panel">
      <h4>Diagnostics</h4>
      <p className="muted small">Control and audio are separate connections, measured separately.</p>
      <dl>
        <dt>Control connection</dt><dd><span className={`hl ${ch}`}>{ch}</span> · round trip {ms(d.control.rttMedianMs)} (jitter {ms(d.control.jitterMs)})</dd>
        <dt>Command acknowledgement</dt><dd>{ms(d.control.ackMedianMs)} median · {ms(d.control.ackP95Ms)} slowest 5% · {d.control.acks} sent{d.control.ackFailures ? ` · ${d.control.ackFailures} failed` : ""}</dd>
        <dt>Host state age</dt><dd>{ms(d.control.propagationMs)} <span className="muted">(approximate)</span></dd>
        <dt>Reconnections</dt><dd>{d.control.reconnects} · last heartbeat {ms(d.control.heartbeatAgeMs)} ago</dd>
        <dt>Audio stream</dt><dd>{d.audio ? <><span className={`hl ${ah}`}>{ah}</span> · {d.audio.status} · {d.audio.kbps === null ? "—" : `${d.audio.kbps} kbps`} · loss {d.audio.lossPct}% · {d.audio.stalls} stall{d.audio.stalls === 1 ? "" : "s"}</> : "not listening"}</dd>
        {d.audio && <><dt>Estimated audio delay</dt><dd>{d.audio.estimatedDelayMs === null ? "—" : `≈ ${d.audio.estimatedDelayMs} ms`} <span className="muted">(excludes this device's output; Bluetooth/AirPlay add more)</span></dd></>}
        <dt>Browser</dt><dd>{d.browser.name} {d.browser.version} · {d.browser.os}{d.view.standalone ? " · Home Screen app" : ""}</dd>
        <dt>Screen</dt><dd>{d.view.w}×{d.view.h} @{d.view.dpr}× · {d.view.portrait ? "portrait" : "landscape"}</dd>
        <dt>Features</dt><dd>{Object.entries(d.caps).map(([k, v]) => `${v ? "✓" : "✗"} ${k}`).join(" · ")}</dd>
      </dl>
      <div className="row">
        <button className="ghost" onClick={() => void share()}>{copied ?? "Copy / share diagnostics"}</button>
        <button className="ghost" onClick={() => c.resetDiagnostics()}>Reset counters</button>
      </div>
    </section>
  );
}

export function ChecklistPanel() {
  const [res, setRes] = useState(() => loadChecks(localStorage.getItem(KEY)));
  const [open, setOpen] = useState(false);
  const set = (id: string, r: CheckResult) => { const n = { ...res, [id]: r }; setRes(n); try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* private mode */ } };
  const sum = summarise(res);
  return (
    <section className="check-panel">
      <h4>Acceptance checklist</h4>
      <p className="muted small">For testing on this physical device. Results stay on this device and are included when you copy diagnostics. Unticked items stay “Not tested”.</p>
      <p className="small"><b>{sum.pass}</b> pass · <b>{sum.fail}</b> fail · <b>{sum.nt}</b> not tested · <b>{sum.na}</b> N/A</p>
      <button className="ghost" onClick={() => setOpen(!open)}>{open ? "Hide checklist" : "Open checklist"}</button>
      {open && CHECKLIST.map((sec) => (
        <div key={sec.title} className="check-sec">
          <h5>{sec.title}</h5>
          {sec.items.map((it) => (
            <div key={it.id} className="check-item">
              <div><b>{it.id}</b> {it.text}</div>
              <div className="seg" role="group" aria-label={`${it.id} result`}>
                {CHECK_RESULTS.map((r) => <button key={r.id} className={`small ${res[it.id] === r.id ? `on ${r.id}` : ""}`} aria-pressed={res[it.id] === r.id} onClick={() => set(it.id, r.id)}>{r.label}</button>)}
              </div>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
