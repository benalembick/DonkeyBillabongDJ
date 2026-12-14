/** Readiness dashboard: transparent criteria, per-stage coverage, actionable items, and rule-based (offline) preparation proposals the user accepts one by one. */
import { useMemo, useState } from "react";
import { applyProposal, proposeForEvent, type Proposal } from "../../library/events/proposals";
import { fmt, READINESS_CRITERIA, READY_LABEL } from "../../library/events/readiness";
import type { EventDoc } from "../../library/events/types";
import { useEvents, useReadiness, openEvent } from "./eventHooks";
import type { EventsRoute } from "./EventsPanel";
import { useApp } from "../context";

export function EventReadiness({ event, go }: { event: EventDoc; go: (r: Partial<EventsRoute>) => void }) {
  const ev = useEvents(), rep = useReadiness(event.id), app = useApp();
  const [chosen, setChosen] = useState<string[]>([]), [notice, setNotice] = useState<string | null>(null);
  const proposals = useMemo(() => (rep ? proposeForEvent(event, rep, ev.env()) : []), [event, rep, ev]);
  if (!rep) return null;
  const apply = (list: Proposal[]) => { const ok = list.filter((p) => p.patch); if (!ok.length) return; ev.update(event.id, (e) => ok.reduce((x, p) => applyProposal(x, p), e)); setChosen([]); setNotice(`Applied ${ok.length} proposal${ok.length === 1 ? "" : "s"}. Nothing else was changed, and no metadata was edited or approved.`); };
  return <div className="ev-cols">
    <section className="ev-card ev-wide"><div className="ev-row"><h3>Readiness</h3><span className={`ev-badge big rd-${rep.status}`}>{READY_LABEL[rep.status]}</span></div>
      <div className="ss-readiness-grid" aria-label="Candidate, prepared and execution readiness">{event.stages.filter((s) => s.kind === "music").map((stage) => {
        const coverage = rep.stages.find((x) => x.stageId === stage.id), project = stage.setProjectId ? app.sets.get(stage.setProjectId) : undefined;
        const validation = project ? app.setStudio.validatePrepared(project) : null;
        const preparedBlocking = validation?.blocking.filter((x) => x.code !== "autodj-incompatible") ?? [];
        const preparedStatus = !project ? "incomplete" : preparedBlocking.length ? "blocked" : validation!.warnings.length ? "attention" : "ready";
        const candidateStatus = !coverage || coverage.status === "none" || coverage.status === "short" ? "incomplete" : coverage.status === "low" ? "attention" : "ready";
        return <section key={stage.id} className="ev-readiness-stage"><h4>{stage.name}</h4><div><span className={`ev-badge rd-${candidateStatus}`}>Candidate Pool · {candidateStatus === "ready" ? "Ready" : candidateStatus === "attention" ? "Needs Attention" : "Incomplete"}</span><small>{coverage ? `${coverage.eligibleCount} eligible · ${fmt(coverage.uniqueSec)}` : "Not evaluated"}</small></div>
          <div><span className={`ev-badge rd-${preparedStatus}`}>Prepared Sequence · {preparedStatus === "ready" ? "Ready" : preparedStatus === "attention" ? "Needs Attention" : preparedStatus === "blocked" ? "Blocked" : "Not linked"}</span><small>{validation ? `${validation.orderedRefs.length} tracks · ${fmt(validation.estimatedMixedDurationSec)}` : "Optional for manual performance"}</small></div>
          <div><span className={`ev-badge rd-${validation?.status ?? "incomplete"}`}>Execution Validation · {validation ? (validation.status === "ready" ? "Ready" : validation.status === "attention" ? "Needs Attention" : "Blocked") : "Not available"}</span><small>{validation ? `${validation.blocking.length} blockers · ${validation.warnings.length} warnings` : "Build or link a project to validate execution"}</small></div>
          <button className="lib-tool" onClick={() => go({ tab: "tracks", stageId: stage.id })}>{project ? "Open stage" : "Prepare stage"}</button></section>;
      })}</div>
      <p className="hint">Candidate Pool describes available music. Prepared Sequence describes the saved order. Execution Validation is a current safety check. A prepared project is optional for a manually performed event.</p>
      <div className="ev-stats">
        <div><b>{rep.plannedMin} min</b><span>planned (target {rep.targetMin})</span></div><div><b>{rep.uniqueEligible}</b><span>unique eligible tracks</span></div>
        <div><b>{fmt(rep.uniqueCandidateSec)}</b><span>unique candidate music</span></div><div><b>{fmt(rep.totalCandidateSec)}</b><span>total incl. repeats across stages</span></div>
        <div><b>{fmt(rep.desiredSec)}</b><span>desired ({event.coverageMultiplier}× the {rep.musicMin} min of music)</span></div><div><b>{(rep.overallCoverage * 100).toFixed(0)}%</b><span>of the desired coverage</span></div>
        <div><b>{rep.duplicates}</b><span>tracks reused across stages</span></div><div><b>{fmt(rep.backupSec)}</b><span>backup music ({rep.backupCount})</span></div></div>
      <details><summary>How readiness is decided</summary><ul>{READINESS_CRITERIA.map((c) => <li key={c}>{c}</li>)}</ul></details>
      {rep.items.length === 0 ? <p className="ev-ok">Nothing needs attention.</p> : <ul className="ev-issues">{rep.items.map((i) => <li key={i.id} className={`lv-${i.level}`}><span className="ev-badge">{i.level === "blocked" ? "Blocked" : i.level === "incomplete" ? "Incomplete" : i.level === "attention" ? "Attention" : "Info"}</span>
        <span><b>{i.label}</b>{i.count != null ? ` (${i.count})` : ""}<br /><span className="hint">{i.detail}</span></span>
        <button className="lib-tool" onClick={() => { go({ tab: i.target.tab, stageId: i.target.stageId ?? null, view: i.target.view ?? null }); openEvent({ tab: i.target.tab, eventId: event.id, stageId: i.target.stageId, view: i.target.view }); }}>Open</button></li>)}</ul>}
    </section>
    <section className="ev-card"><h3>Coverage by stage</h3>
      <table className="ev-table"><thead><tr><th>Stage</th><th>Planned</th><th>Eligible</th><th>Tracks</th><th>×</th><th /></tr></thead><tbody>{rep.stages.map((s) => <tr key={s.stageId} className={`cov-${s.status}`}><td>{s.name}</td><td>{fmt(s.plannedSec)}</td><td>{s.status === "n/a" ? "—" : fmt(s.uniqueSec)}</td><td>{s.status === "n/a" ? "—" : `${s.eligibleCount}${s.suggestedCount ? ` / ${s.suggestedCount}` : ""}`}</td><td>{s.status === "n/a" ? "" : s.ratio.toFixed(1)}</td><td className="hint">{{ ok: "enough", low: "below target", short: "too short", none: "no tracks", "n/a": "no music needed" }[s.status]}</td></tr>)}</tbody></table>
      <p className="hint">Unique minutes count a track once per stage. Overall unique coverage never double-counts a track used in several stages.</p>
    </section>
    <section className="ev-card"><h3>Suggested next steps <span className="hint">offline rules, nothing applied automatically</span></h3>
      {notice && <div className="ev-note" role="status">{notice}</div>}
      {proposals.length === 0 ? <p className="hint">No suggestions right now.</p> : <>
        <ul className="ev-props">{proposals.map((p) => <li key={p.id}><label><input type="checkbox" disabled={!p.patch} checked={chosen.includes(p.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} /> <b>{p.label}</b></label><div className="hint">{p.detail}</div>
          {p.patch && <button className="lib-tool" onClick={() => apply([p])}>{p.patch.type === "note" ? "Add to preparation notes" : "Apply"}</button>}</li>)}</ul>
        <button className="lib-tool primary" disabled={!chosen.length} onClick={() => apply(proposals.filter((p) => chosen.includes(p.id)))}>Apply {chosen.length || ""} selected</button></>}
      <p className="hint">Proposals use only your real library and this event’s restrictions. They never approve family suitability, edit metadata, create crates, start playback or touch Auto DJ or lighting. Pools they add still pass through eligibility.</p>
    </section>
  </div>;
}
