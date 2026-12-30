/**
 * Track Tracer → Production Coach (Phase T5): the guided production workflow, rule-based coaching against the reference,
 * a progress dashboard, personal notes and milestones. Everything is advice — nothing here edits your music — and progress
 * counts only what you tick. The optional AI explanation is text-only and sent only when you press SEND.
 */
import { useMemo, useState, useSyncExternalStore } from "react";
import type { TrackTracer } from "../tracer/TrackTracer";
import { sectionAt } from "../tracer/timing";
import { sectionAtTime, type Suggestion } from "../tracer/coach/rules";
import { GLOSSARY, termById } from "../tracer/coach/glossary";
import { GUIDE_STEPS, currentStep, overallProgress, stepProgress, type DetectContext } from "../tracer/coach/workflow";
import { LEVELS, type Level } from "../tracer/coach/types";
import { useApp } from "./context";
import { useTick } from "./hooks";

type Sub = "guide" | "coach" | "progress" | "notes";
const SUBS: { id: Sub; label: string }[] = [{ id: "guide", label: "Guided workflow" }, { id: "coach", label: "Coach" }, { id: "progress", label: "Progress" }, { id: "notes", label: "Notes & milestones" }];
const KIND: Record<Suggestion["kind"], string> = { check: "CHECK", idea: "IDEA", tip: "TIP" };
const bar = (done: number, total: number) => <span className="tt-ebar wide"><i style={{ width: `${total ? done / total * 100 : 0}%` }} /></span>;

export function CoachView({ tracer, onError, go }: { tracer: TrackTracer; onError(e: unknown): void; go(view: string): void }) {
  const app = useApp(); const coach = app.coach; const studio = app.production;
  const ps = useSyncExternalStore(studio.subscribe, studio.getState, studio.getState); const st = useSyncExternalStore(tracer.subscribe, tracer.getState);
  const [sub, setSub] = useState<Sub>("guide");
  const guide = coach.guide(); const run = (f: () => void) => { try { f(); } catch (e) { onError(e); } };
  const overall = overallProgress(guide);
  return <div className="tt-coach">
    <div className="tt-coachhead">
      <nav className="tt-subnav" aria-label="Coach sections">{SUBS.map((x) => <button key={x.id} className={sub === x.id ? "active" : ""} onClick={() => setSub(x.id)}>{x.label}</button>)}</nav>
      <label className="tt-level">Level <select value={guide.level} onChange={(e) => run(() => coach.setLevel(e.target.value as Level))} title={LEVELS.find((l) => l.id === guide.level)?.hint}>{LEVELS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></label>
      <span className="tt-overall">{bar(overall.done, overall.total)} <b>{overall.steps}/{overall.stepsTotal}</b> steps · {overall.done}/{overall.total} items ticked</span>
    </div>
    {!st.doc && sub !== "notes" && <div className="tt-note">ℹ No reference is open. The coach still works from your own project, but comparisons with a reference need one (Overview → choose a track).</div>}
    {sub === "guide" && <GuideSteps coach={coach} detect={{ doc: st.doc, project: ps.project, guide }} go={go} run={run} level={guide.level} />}
    {sub === "coach" && <CoachPanel tracer={tracer} run={run} />}
    {sub === "progress" && <Progress run={run} />}
    {sub === "notes" && <NotesPanel run={run} />}
    <p className="tt-honest">The coach gives educational prompts from the structure it can see. It doesn't judge your music, and progress shows what you ticked — not how good the track is.</p>
  </div>;
}

function GuideSteps({ coach, detect, go, run, level }: { coach: ReturnType<typeof useApp>["coach"]; detect: DetectContext; go(v: string): void; run(f: () => void): void; level: Level }) {
  const now = currentStep(detect.guide); const [open, setOpen] = useState<string>(now.id);
  return <div className="tt-guidesteps">
    {GUIDE_STEPS.map((step, n) => { const p = stepProgress(detect.guide, step); const isOpen = open === step.id; const st = detect.guide.steps[step.id];
      return <section key={step.id} className={`tt-gstep ${p.status}${now.id === step.id ? " current" : ""}`}>
        <header onClick={() => setOpen(isOpen ? "" : step.id)}><b>{n + 1}. {step.title}</b><span>{p.status === "skipped" ? "skipped" : `${p.done}/${p.total}`}</span>{bar(p.status === "skipped" ? 0 : p.done, p.total)}</header>
        {isOpen && <div className="tt-gbody"><p>{step.summary}</p>
          {step.items.map((i) => { const seen = i.detect?.(detect); return <div key={i.id} className="tt-gitem"><label className="tt-check"><input type="checkbox" checked={!!st?.items[i.id] || p.status === "done"} onChange={(e) => run(() => coach.setItem(step.id, i.id, e.target.checked))} /><span>{i.text}</span></label>
            {seen && <em className="tt-seen" title="The app can see this in your project. Only your tick counts as progress.">✓ detected</em>}
            {i.view && <button className="tt-go" onClick={() => go(i.view!)}>GO →</button>}
            {(level === "beginner" || !!i.hint) && <small>{i.hint}</small>}</div>; })}
          <div className="tt-actions">{p.status !== "done" && <button onClick={() => run(() => coach.setStepStatus(step.id, "done"))}>MARK STEP DONE</button>}{p.status !== "skipped" ? <button onClick={() => run(() => coach.setStepStatus(step.id, "skipped"))}>SKIP</button> : <button onClick={() => run(() => coach.setStepStatus(step.id, "todo"))}>REVISIT</button>}{p.status === "done" && <button onClick={() => run(() => coach.setStepStatus(step.id, "todo"))}>REOPEN</button>}<button onClick={() => { if (window.confirm(`Reset “${step.title}”? Your ticks for this step are cleared.`)) run(() => coach.resetStep(step.id)); }}>RESET</button></div></div>}
      </section>; })}
  </div>;
}

function CoachPanel({ tracer, run }: { tracer: TrackTracer; run(f: () => void): void }) {
  const app = useApp(); const coach = app.coach; const studio = app.production; useTick(300);
  const ps = useSyncExternalStore(studio.subscribe, studio.getState, studio.getState); const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const cs = useSyncExternalStore(coach.subscribe, coach.getState);
  const guide = coach.guide(); const [showDismissed, setShowDismissed] = useState(false); const [openTerm, setOpenTerm] = useState<string | null>(null); const [q, setQ] = useState(""); const [aiQ, setAiQ] = useState("");
  const all = useMemo(() => coach.suggestions(guide.level), [coach, guide.level, ps.project, st.doc]); // eslint-disable-line react-hooks/exhaustive-deps
  const prodSec = sectionAtTime(ps.project, ps.position); const refSec = st.doc ? sectionAt(st.doc.sections, tracer.position()) : null;
  const live = all.filter((s) => !guide.dismissed.includes(s.id)); const dismissed = all.filter((s) => guide.dismissed.includes(s.id));
  const here = live.filter((s) => s.section && prodSec && s.section === prodSec.label); const rest = live.filter((s) => !here.includes(s));
  const ai = coach.aiStatus(); const plan = ps.project.plan;
  const card = (s: Suggestion, isDismissed = false) => { const marker = ps.project.markers.find((m) => m.label === s.section); const pm = plan?.sections.find((x) => x.markerId === marker?.id);
    return <article key={s.id} className={`tt-sugg ${s.kind}`}><header><span className="tt-kind">{KIND[s.kind]}</span><b>{s.title}</b></header><p>{s.text}</p><small className="tt-evi">Based on: {s.evidence}</small>
      {s.terms.length > 0 && <div className="tt-terms">{s.terms.map((t) => termById(t)).filter(Boolean).map((t) => <button key={t!.id} className="tt-term" onClick={() => setOpenTerm(openTerm === t!.id ? null : t!.id)} title={t!.short}>ⓘ {t!.term}</button>)}</div>}
      {s.terms.map((t) => termById(t)).filter((t) => t && openTerm === t.id).map((t) => <div key={t!.id} className="tt-termbox"><b>{t!.term}</b> — {t!.short} {t!.more}</div>)}
      <div className="tt-actions">{marker && <button onClick={() => studio.seek(marker.time)}>GO TO “{s.section}”</button>}{pm && !isDismissed && <button onClick={() => run(() => coach.addPlanTask(pm.markerId, s.title.replace(/[“”]/g, "").slice(0, 120)))}>ADD AS TASK</button>}{isDismissed ? <button onClick={() => run(() => coach.restoreSuggestions())}>RESTORE ALL</button> : <button onClick={() => run(() => coach.dismiss(s.id))}>DISMISS</button>}</div></article>; };
  return <div className="tt-coachgrid"><div className="tt-bcol wide">
    <div className="tt-card"><h3>Where you are</h3><div className="tt-here"><span>Reference: <b>{refSec ? refSec.name : st.doc ? "—" : "no reference"}</b></span><span>Your production: <b>{prodSec ? prodSec.label : ps.project.markers.length ? "before the first marker" : "no section markers yet"}</b></span></div>
      <small>Suggestions about the section your playhead is in come first.</small></div>
    {here.length > 0 && <div className="tt-card"><h3>About this section</h3>{here.map((s) => card(s))}</div>}
    <div className="tt-card"><h3>Suggestions <small>{live.length} · {LEVELS.find((l) => l.id === guide.level)!.label}</small></h3>
      {!live.length && <p>{all.length ? "All suggestions dismissed." : "Nothing to suggest right now. Build more of your arrangement, or open a reference and confirm its sections — the coach compares the two."}</p>}
      {rest.map((s) => card(s))}
      {dismissed.length > 0 && <div className="tt-actions"><button onClick={() => setShowDismissed(!showDismissed)}>{showDismissed ? "HIDE" : "SHOW"} {dismissed.length} DISMISSED</button></div>}
      {showDismissed && dismissed.map((s) => card(s, true))}</div>
  </div><div className="tt-bcol">
    <div className="tt-card tt-ai"><h3>Explain with AI <small>optional</small></h3>
      <p>Asks your AI provider to explain these suggestions in more detail. Off by default: nothing is sent until you check the exact text below and press SEND. It never includes audio, file names, track titles or your clips, and the reply is only advice — it cannot change your project.</p>
      {!ai.available && <div className="tt-note">ℹ {ai.reason ?? "AI is not available."} Choose and approve a provider in Settings → Library Assistant to enable it.</div>}
      <label>Your question (optional)<input value={aiQ} maxLength={300} placeholder="e.g. how do I make my second drop different?" onChange={(e) => setAiQ(e.target.value)} /></label>
      <div className="tt-actions"><button disabled={!ai.available} onClick={() => run(() => coach.prepareAi(aiQ))}>PREVIEW WHAT WOULD BE SENT</button>{cs.aiPayload && <button onClick={() => coach.clearAi()}>CLEAR</button>}</div>
      {cs.aiPayload && <><div className="tt-note warn">To: <b>{cs.aiPayload.provider}</b>{cs.aiPayload.remote ? " (data leaves this computer)" : ""} · {cs.aiPayload.chars} characters</div>
        <div className="tt-two"><div><b>Included</b><ul>{cs.aiPayload.includes.map((x) => <li key={x}>{x}</li>)}</ul></div><div><b>Never sent</b><ul>{cs.aiPayload.excludes.map((x) => <li key={x}>{x}</li>)}</ul></div></div>
        <pre className="tt-payload">{cs.aiPayload.user}</pre>
        <div className="tt-actions"><button className="primary" disabled={cs.aiBusy || !ai.available} onClick={() => void coach.sendAi()}>{cs.aiBusy ? "SENDING…" : `SEND TO ${cs.aiPayload.provider.toUpperCase()}`}</button>{cs.aiBusy && <button onClick={() => coach.cancelAi()}>CANCEL</button>}</div></>}
      {cs.aiError && <div className="tt-error soft" role="alert">⚠ {cs.aiError}</div>}
      {cs.aiReply && <div className="tt-reply"><b>Reply — for you to review (nothing was changed)</b><p>{cs.aiReply}</p></div>}
    </div>
    <div className="tt-card"><h3>Terms</h3><input placeholder="Search terms" value={q} onChange={(e) => setQ(e.target.value)} />
      {GLOSSARY.filter((t) => !q || (t.term + t.short).toLowerCase().includes(q.toLowerCase())).map((t) => <details key={t.id}><summary><b>{t.term}</b> — {t.short}</summary><p>{t.more}</p></details>)}</div>
  </div></div>;
}

function Progress({ run }: { run(f: () => void): void }) {
  const app = useApp(); const coach = app.coach; const studio = app.production; useSyncExternalStore(studio.subscribe, studio.getState, studio.getState);
  const d = coach.dashboard(); const plan = studio.getState().project.plan; const [sec, setSec] = useState(""); const [text, setText] = useState("");
  return <div className="tt-coachgrid"><div className="tt-bcol wide">
    <div className="tt-card"><h3>Guided workflow</h3>{d.steps.map((s) => <div key={s.id} className="tt-prow"><span>{s.title}</span>{bar(s.status === "skipped" ? 0 : s.done, s.total)}<b>{s.status === "skipped" ? "skipped" : `${s.done}/${s.total}`}</b></div>)}</div>
    <div className="tt-card"><h3>Sections</h3>
      {!d.sections.length && <p>Create an arrangement in the Arrangement Builder to get a section checklist.</p>}
      {d.sections.length > 0 && <div className="tt-ptable"><table><thead><tr><th>Section</th><th>Tasks you ticked</th><th>Has content <small>(detected: audio or notes)</small></th></tr></thead><tbody>{d.sections.map((s) => <tr key={s.name + s.tasksTotal}><td>{s.name}</td><td>{s.tasksDone}/{s.tasksTotal}</td><td>{s.hasClips ? "✓" : "—"}</td></tr>)}</tbody></table></div>}
      {plan && <div className="tt-form"><label>Add your own task to <select value={sec} onChange={(e) => setSec(e.target.value)}><option value="">choose a section</option>{plan.sections.map((s) => <option key={s.markerId + s.startBar} value={s.markerId}>{s.name}</option>)}</select></label><label>Task<input value={text} maxLength={200} onChange={(e) => setText(e.target.value)} placeholder="e.g. try a different bass rhythm" /></label><button disabled={!sec || !text.trim()} onClick={() => run(() => { coach.addPlanTask(sec, text); setText(""); })}>ADD TASK</button></div>}</div>
  </div><div className="tt-bcol">
    <div className="tt-card"><h3>At a glance</h3>
      <div className="tt-prow"><span>Tasks ticked</span>{bar(d.tasks.done, d.tasks.total)}<b>{d.tasks.done}/{d.tasks.total}</b></div>
      <div className="tt-prow"><span>Mix review ticked</span>{bar(d.mix.done, d.mix.total)}<b>{d.mix.done}/{d.mix.total}</b></div>
      <h4>Instruments <small>(detected: has audio or notes)</small></h4><div className="tt-chips">{d.instruments.length ? d.instruments.map((i) => <i key={i.role} className={i.hasClips ? "" : "empty"}>{i.hasClips ? "✓" : "○"} {i.label}</i>) : <small>No instrument tracks yet.</small>}</div></div>
    <div className="tt-card"><h3>Outstanding</h3>{d.outstanding.length ? <ul className="tt-outstanding">{d.outstanding.map((o) => <li key={o}>{o}</li>)}</ul> : <p>No open tasks.</p>}</div>
  </div></div>;
}

function NotesPanel({ run }: { run(f: () => void): void }) {
  const app = useApp(); const coach = app.coach; const studio = app.production; const ps = useSyncExternalStore(studio.subscribe, studio.getState, studio.getState); const guide = coach.guide();
  const [note, setNote] = useState(""); const [section, setSection] = useState(""); const [ms, setMs] = useState(""); const [diff, setDiff] = useState<string | null>(null);
  const rows = diff ? coach.compareMilestone(diff) : [];
  return <div className="tt-coachgrid"><div className="tt-bcol wide">
    <div className="tt-card"><h3>Production notes <small>personal observations</small></h3>
      <div className="tt-form"><label>Section<select value={section} onChange={(e) => setSection(e.target.value)}><option value="">whole track</option>{ps.project.markers.map((m) => <option key={m.id} value={m.label}>{m.label}</option>)}</select></label></div>
      <textarea rows={3} value={note} maxLength={2000} placeholder="What do you notice? What do you want to try?" onChange={(e) => setNote(e.target.value)} />
      <div className="tt-actions"><button disabled={!note.trim()} onClick={() => run(() => { coach.addNote(note, section || null); setNote(""); })}>SAVE NOTE</button></div>
      {guide.notes.map((n) => <div key={n.id} className="tt-notei"><small>{new Date(n.at).toLocaleString()}{n.section ? ` · ${n.section}` : ""}</small><p>{n.text}</p><button onClick={() => run(() => coach.removeNote(n.id))}>DELETE</button></div>)}
      {!guide.notes.length && <p>No notes yet.</p>}</div>
  </div><div className="tt-bcol">
    <div className="tt-card"><h3>Milestones</h3><p>Save a snapshot of your arrangement's structure (section lengths, layers, track and clip counts — no audio) and compare it later.</p>
      <div className="tt-form"><label>Name<input value={ms} maxLength={80} placeholder="e.g. First full draft" onChange={(e) => setMs(e.target.value)} /></label><button onClick={() => run(() => { coach.saveMilestone(ms || "Milestone"); setMs(""); })}>SAVE MILESTONE</button></div>
      {guide.milestones.map((m) => <div key={m.id} className="tt-tpl"><div className="tt-tname"><b>{m.name}</b><small>{new Date(m.at).toLocaleString()} · {m.summary.totalBars} bars · {m.summary.tracks.length} tracks</small></div><div className="tt-tbtns"><button onClick={() => setDiff(diff === m.id ? null : m.id)}>{diff === m.id ? "HIDE" : "COMPARE WITH NOW"}</button><button onClick={() => { if (window.confirm(`Delete the milestone “${m.name}”?`)) run(() => coach.deleteMilestone(m.id)); }}>DELETE</button></div></div>)}
      {!guide.milestones.length && <p>No milestones yet.</p>}
      {diff && <div className="tt-ptable"><table><thead><tr><th>What</th><th>Then</th><th>Now</th></tr></thead><tbody>{rows.filter((r) => r.change !== "same").map((r) => <tr key={r.what}><td>{r.what}</td><td>{r.before}</td><td className={r.change === "added" ? "ok" : r.change === "removed" ? "off" : ""}>{r.after}</td></tr>)}{rows.every((r) => r.change === "same") && <tr><td colSpan={3}>Nothing has changed since this milestone.</td></tr>}</tbody></table></div>}
    </div>
  </div></div>;
}
