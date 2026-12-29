/** Hardware acceptance register (IHA-12): filter, enter results, export. Results here are what the operator records; nothing is run or armed from this panel. */
import { useMemo, useState, useSyncExternalStore } from "react";
import { AcceptanceRegister, EQUIPMENT, STATUSES, STATUS_LABEL, type AcceptanceStatus, type Equipment } from "../../unified/acceptance";
import checklist from "../../../docs/testing/usc/HARDWARE_VALIDATION_CHECKLIST.md?raw";

declare const __APP_VERSION__: string;
let singleton: AcceptanceRegister | null = null;
export function acceptanceRegister(): AcceptanceRegister {
  if (!singleton) { singleton = new AcceptanceRegister(typeof localStorage !== "undefined" ? localStorage : null, typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : ""); singleton.seed(checklist); }
  return singleton;
}
function download(name: string, text: string, type: string) { const url = URL.createObjectURL(new Blob([text], { type })); const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); }

export function AcceptanceRegisterPanel() {
  const reg = acceptanceRegister(); useSyncExternalStore(reg.subscribe, () => reg.rev);
  const [cat, setCat] = useState(""), [eq, setEq] = useState<Equipment | "">(""), [stf, setStf] = useState<AcceptanceStatus | "">("");
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState({ status: "PHYSICAL_PASS" as AcceptanceStatus, operator: "", actual: "", notes: "", evidence: "", defect: "", fixture: "", transport: "" });
  const [err, setErr] = useState("");
  const rows = useMemo(() => reg.filter({ category: cat, equipment: eq, status: stf }), [reg, reg.rev, cat, eq, stf]);
  const s = reg.summary(); const sel = open ? reg.get(open) : undefined;
  return <div data-testid="acc-panel">
    <p className="hint">Every physical test starts <b>NOT RUN</b>. Simulated results are kept separate and never count as physical acceptance. <b>Physical acceptance: {s.physicalPassed} passed / {s.byStatus.PHYSICAL_FAIL} failed / {s.byStatus.NOT_RUN} not run, of {s.total}</b> ({s.simulatedOnly} simulated).</p>
    <div className="vdj-row" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category" data-testid="acc-cat"><option value="">All categories</option>{reg.categories().map((c) => <option key={c}>{c}</option>)}</select>
      <select value={eq} onChange={(e) => setEq(e.target.value as Equipment | "")} aria-label="Equipment" data-testid="acc-eq"><option value="">All equipment</option>{EQUIPMENT.map((c) => <option key={c}>{c}</option>)}</select>
      <select value={stf} onChange={(e) => setStf(e.target.value as AcceptanceStatus | "")} aria-label="Status" data-testid="acc-status"><option value="">All statuses</option>{STATUSES.map((c) => <option key={c} value={c}>{STATUS_LABEL[c]}</option>)}</select>
      <button onClick={() => download("usc-acceptance.json", reg.exportJson(), "application/json")} data-testid="acc-json">Export JSON</button>
      <button onClick={() => download("usc-acceptance.csv", reg.exportCsv(), "text/csv")}>Export CSV</button>
      <button onClick={() => download("usc-acceptance-report.md", reg.report(), "text/markdown")} data-testid="acc-report">Report</button>
    </div>
    {s.blockers.length > 0 && <p className="hint warn" data-testid="acc-blockers">Outstanding: {s.blockers.map((b) => b.id).join(", ")}</p>}
    <div style={{ maxHeight: 280, overflow: "auto" }} data-testid="acc-list">{rows.map((t) => <div key={t.id} style={{ display: "flex", gap: 8, padding: "3px 0", cursor: "pointer", borderBottom: "1px solid #2a2a3a" }} onClick={() => { setOpen(t.id); setErr(""); setF({ status: t.status === "NOT_RUN" ? "PHYSICAL_PASS" : t.status, operator: t.operator, actual: t.actual, notes: t.notes, evidence: t.evidence, defect: t.defect, fixture: t.fixture, transport: t.transport }); }}>
      <b style={{ width: 44 }}>{t.id}</b><span style={{ width: 130, fontSize: 11 }}>{STATUS_LABEL[t.status]}{t.retest ? " ⟳" : ""}</span><span style={{ flex: 1, fontSize: 12 }}>{t.description}</span></div>)}</div>
    {sel && <div className="vdj-card" data-testid="acc-detail" style={{ marginTop: 8 }}>
      <b>{sel.id}</b> · {sel.category} · {sel.equipment}<div style={{ fontSize: 12, margin: "4px 0" }}>{sel.description}</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
        <label>Result<select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as AcceptanceStatus })} data-testid="acc-set-status">{STATUSES.map((c) => <option key={c} value={c}>{STATUS_LABEL[c]}</option>)}</select></label>
        <label>Operator<input value={f.operator} onChange={(e) => setF({ ...f, operator: e.target.value })} data-testid="acc-set-op" /></label>
        <label>Fixture / group<input value={f.fixture} onChange={(e) => setF({ ...f, fixture: e.target.value })} /></label>
        <label>Transport<input value={f.transport} onChange={(e) => setF({ ...f, transport: e.target.value })} /></label>
        <label>Actual result<input value={f.actual} onChange={(e) => setF({ ...f, actual: e.target.value })} data-testid="acc-set-actual" /></label>
        <label>Evidence ref<input value={f.evidence} onChange={(e) => setF({ ...f, evidence: e.target.value })} /></label>
        <label>Defect ref<input value={f.defect} onChange={(e) => setF({ ...f, defect: e.target.value })} /></label>
        <label>Notes<input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label></div>
      {err && <div className="hint warn" role="alert" data-testid="acc-err">{err}</div>}
      <button data-testid="acc-save" onClick={() => { const r = reg.record(sel.id, { ...f, via: "operator" }); setErr(r.ok ? "" : r.error ?? "Could not save."); }}>Save result</button>
      {sel.history.length > 0 && <div style={{ fontSize: 11, marginTop: 6 }}><b>History</b>{sel.history.slice().reverse().map((h, i) => <div key={i}>{h.at.slice(0, 16).replace("T", " ")} · {STATUS_LABEL[h.status]}{h.operator ? ` · ${h.operator}` : ""}{h.actual ? ` · ${h.actual}` : ""}</div>)}</div>}
    </div>}
  </div>;
}
