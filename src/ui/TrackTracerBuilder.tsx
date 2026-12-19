/**
 * Track Tracer → Arrangement Builder (Phase T4): turn the reference's structure (or a saved template) into an editable
 * production framework — markers, empty instrument tracks, empty MIDI clips, notes and a task list — after a preview,
 * as one undoable step. Plus the ghost-overlay settings, a comparison with your own arrangement and the template library.
 * Nothing here copies reference audio or musical material.
 */
import { useMemo, useState, useSyncExternalStore } from "react";
import type { TrackTracer } from "../tracer/TrackTracer";
import { defaultApplyOptions } from "../tracer/arrangement/apply";
import { generatedSummary } from "../tracer/arrangement/generate";
import { adaptPlan, planSeconds, totalBars } from "../tracer/arrangement/plan";
import { STARTER_TEMPLATES } from "../tracer/arrangement/templates";
import { GENERATE_MODES, LENGTH_PRESETS, noAdapt, roleInfo, type AdaptOptions, type GenerateMode, type LengthPreset } from "../tracer/arrangement/types";
import { SECTION_TYPES, sectionColor } from "../tracer/types";
import { useApp } from "./context";

export const SRC_KEY = "dbdj.tracer.builderSource";
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const numOrNull = (v: string): number | null => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : null; };
const typeColor = (t: string) => SECTION_TYPES.find((x) => x.id === t)?.color ?? sectionColor("custom");
const RoleChips = ({ roles }: { roles: string[] }) => <span className="tt-chips">{roles.map((r) => <i key={r} style={{ background: roleInfo(r as never).color }} title={roleInfo(r as never).label}>{roleInfo(r as never).label.split(" ")[0]}</i>)}</span>;


function GhostSettings({ tracer }: { tracer: TrackTracer }) {
  const g = useSyncExternalStore(tracer.subscribe, tracer.getState).ghost;
  return <div className="tt-card tt-ghostset"><h3>Ghost arrangement</h3>
    <p>Draws the reference's sections, energy and layers behind your own arrangement in the Arrangement tab. It is only a picture — it makes no sound and is never exported or recorded.</p>
    <div className="tt-form">
      <label className="tt-check"><input type="checkbox" checked={g.show} onChange={(e) => tracer.setGhost({ show: e.target.checked })} /> Show the reference overlay</label>
      <label>View <select value={g.view} onChange={(e) => tracer.setGhost({ view: e.target.value as typeof g.view })}><option value="both">Combined</option><option value="reference">Reference only</option><option value="production">My arrangement only</option></select></label>
      <label>Opacity <input type="range" min=".1" max="1" step=".05" value={g.opacity} onChange={(e) => tracer.setGhost({ opacity: +e.target.value })} /></label>
      <label className="tt-check"><input type="checkbox" checked={g.lanes} onChange={(e) => tracer.setGhost({ lanes: e.target.checked })} /> Instrument-layer dots</label>
      <label className="tt-check"><input type="checkbox" checked={g.energy} onChange={(e) => tracer.setGhost({ energy: e.target.checked })} /> Energy curve</label>
      <label className="tt-check"><input type="checkbox" checked={g.phrases} onChange={(e) => tracer.setGhost({ phrases: e.target.checked })} /> Phrase lines</label>
      <label className="tt-check"><input type="checkbox" checked={g.lock} onChange={(e) => tracer.setGhost({ lock: e.target.checked })} /> Lock alignment <small>(stops the reference being moved by accident)</small></label>
    </div></div>;
}

export function BuilderView({ tracer, onError }: { tracer: TrackTracer; onError(e: unknown): void }) {
  const app = useApp(); const studio = app.production; const coach = app.coach;
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const ps = useSyncExternalStore(studio.subscribe, studio.getState, studio.getState);
  const doc = st.doc; const project = ps.project;
  const [source, setSourceState] = useState<string>(() => { try { const v = localStorage.getItem(SRC_KEY); if (v) localStorage.removeItem(SRC_KEY); return v || "reference"; } catch { return "reference"; } }); const setSource = setSourceState; const [suggested, setSuggested] = useState(false);
  const [adapt, setAdapt] = useState<AdaptOptions>(noAdapt()); const [mins, setMins] = useState("");
  const [mode, setMode] = useState<GenerateMode>("guided"); const [replaceMarkers, setReplaceMarkers] = useState(false); const [replacePlan, setReplacePlan] = useState(false); const [setBpm, setSetBpm] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [tplName, setTplName] = useState(""); const [tplGenre, setTplGenre] = useState(""); const [provenance, setProvenance] = useState(false);
  const run = (f: () => void) => { try { f(); } catch (e) { onError(e); } };

    const refSet = coach.referenceSet(); const fromSet = source === "set" || source === "composite"; const useTemplate = source !== "reference" && !fromSet;
  const result = useMemo(() => { try { if (source === "set") { const b = coach.setPlan(true); return b ? adaptPlan(b, adapt) : null; } if (source === "composite") { const c = coach.composite(true); return c ? adaptPlan(c.plan, adapt) : null; } return useTemplate ? tracer.templatePlan(source, adapt, project.bpm) : tracer.referencePlan(suggested, adapt); } catch { return null; } }, [tracer, coach, useTemplate, source, adapt, suggested, doc?.sections, doc?.analysis, doc?.grid, project.bpm, project.references]); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = result?.plan ?? null; const bpm = plan?.bpm ?? project.bpm;
  const options = { ...defaultApplyOptions(), replaceMarkers, replacePlan, setBpm: setBpm && plan && plan.bpm >= 40 && plan.bpm <= 240 ? Math.round(plan.bpm * 100) / 100 : null };
  const preview = useMemo(() => { if (!plan?.sections.length) return null; try { return tracer.previewArrangement(plan, mode, options); } catch { return null; } }, [tracer, plan, mode, replaceMarkers, replacePlan, setBpm, project.markers, project.tracks, project.plan]); // eslint-disable-line react-hooks/exhaustive-deps
  const sum = preview ? generatedSummary(preview.generated) : null;
  const compare = useMemo(() => { if (!doc) return []; try { const p = tracer.referencePlan(suggested)?.plan; return p?.sections.length ? tracer.compare(p) : []; } catch { return []; } }, [tracer, doc, suggested, project.markers, project.tracks, project.bpm]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Partial<AdaptOptions>) => setAdapt({ ...adapt, ...patch });
  const barsField = (label: string, key: "introBars" | "outroBars" | "breakdownBars" | "buildBars" | "dropBars") => <label>{label}<input type="number" min="1" max="128" placeholder="keep" value={adapt[key] ?? ""} onChange={(e) => set({ [key]: numOrNull(e.target.value) } as Partial<AdaptOptions>)} /></label>;

  return <div className="tt-builder">
    <div className="tt-bcol">
      <div className="tt-card"><h3>1 · Where does the structure come from?</h3>
        <label>Source <select value={source} onChange={(e) => { setSource(e.target.value); setDone(null); }}>
          <option value="reference" disabled={!doc}>{doc ? `This reference — ${doc.title}` : "This reference (open one first)"}</option>
          {refSet.items.length > 0 && <optgroup label="My reference set"><option value="set">Arrangement reference of my set</option>{refSet.items.length > 1 && <option value="composite">Composite of my {refSet.items.length} references</option>}</optgroup>}
          <optgroup label="Starter templates">{STARTER_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
          {st.templates.filter((t) => !t.archived).length > 0 && <optgroup label="My templates">{st.templates.filter((t) => !t.archived).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}</select></label>
        {!useTemplate && !fromSet && <label className="tt-check"><input type="checkbox" checked={suggested} onChange={(e) => setSuggested(e.target.checked)} /> Include unreviewed analysis suggestions <small>(otherwise only sections you drew or confirmed)</small></label>}
        <small>Only lengths, section types and generic notes are used — never the reference's audio, melody, bassline or vocals.</small></div>

      <div className="tt-card"><h3>2 · Adapt it <small>(optional)</small></h3>
        <div className="tt-form">
          <label>Length <select value={adapt.preset} onChange={(e) => { set({ preset: e.target.value as LengthPreset }); setMins(""); }}>{LENGTH_PRESETS.map((p) => <option key={p.id} value={p.id} title={p.hint}>{p.label}</option>)}</select></label>
          <label>Target minutes <input type="number" min="0.5" max="15" step="0.5" placeholder="none" value={mins} onChange={(e) => { setMins(e.target.value); const n = numOrNull(e.target.value); set({ targetSeconds: n ? n * 60 : null }); }} /></label>
          <label>Tempo (BPM) <input type="number" min="40" max="240" placeholder={plan?.bpm ? String(Math.round(plan.bpm * 100) / 100) : "project"} value={adapt.bpm ?? ""} onChange={(e) => set({ bpm: numOrNull(e.target.value) })} /></label>
          <label>Number of drops <input type="number" min="1" max="8" placeholder="keep" value={adapt.drops ?? ""} onChange={(e) => set({ drops: numOrNull(e.target.value) })} /></label>
          {barsField("Intro bars", "introBars")}{barsField("Breakdown bars", "breakdownBars")}{barsField("Build-up bars", "buildBars")}{barsField("Drop bars", "dropBars")}{barsField("Outro bars", "outroBars")}
        </div>
        {adapt.preset !== "keep" && <small>{LENGTH_PRESETS.find((p) => p.id === adapt.preset)?.hint}. Lengths you type override the preset.</small>}
        {!!result?.notes.length && result.notes.map((n, i) => <div key={i} className="tt-note">ℹ {n}</div>)}</div>

      <div className="tt-card"><h3>3 · What should be created?</h3>
        <div className="tt-modes">{GENERATE_MODES.map((m) => <label key={m.id} className={mode === m.id ? "on" : ""}><input type="radio" name="gen-mode" checked={mode === m.id} onChange={() => { setMode(m.id); setDone(null); }} /><b>{m.label}</b><small>{m.hint}</small></label>)}</div>
        {mode === "groove" && <small className="tt-heur">The starter groove is an original generic pattern (kick, clap, hats, snare build) — not copied from the reference. Bass, chords and lead clips stay empty for you to write.</small>}
      </div>
    </div>

    <div className="tt-bcol wide">
      <div className="tt-card"><h3>Preview</h3>
        {!plan && <p>Open a reference or choose a template.</p>}
        {plan?.warnings.map((w, i) => <div key={i} className="tt-note warn">⚠ {w}</div>)}
        {plan && plan.sections.length > 0 && <>
          <div className="tt-ptable"><table><thead><tr><th>#</th><th>Section</th><th>Bar</th><th>Bars</th><th>Time</th><th>Energy</th><th>Layers</th></tr></thead><tbody>
            {(() => { let at = 0; return plan.sections.map((s, i) => { const row = <tr key={s.id}><td>{i + 1}</td><td><i className="tt-dotc" style={{ background: typeColor(s.type) }} />{s.name}</td><td>{at + 1}</td><td>{s.bars}</td><td>{mmss(at * plan.beatsPerBar * 60 / bpm)}</td><td><span className="tt-ebar"><i style={{ width: `${Math.round(s.energy * 100)}%` }} /></span></td><td><RoleChips roles={s.roles} /></td></tr>; at += s.bars; return row; }); })()}
          </tbody></table></div>
          <div className="tt-sum"><b>{totalBars(plan)} bars</b> · <b>{mmss(planSeconds(plan, bpm))}</b> at {Math.round(bpm * 100) / 100} BPM{Math.abs(bpm - project.bpm) > .05 && <> · project is {project.bpm} BPM</>}</div>
          {Math.abs(bpm - project.bpm) > .05 && <label className="tt-check"><input type="checkbox" checked={setBpm} onChange={(e) => setSetBpm(e.target.checked)} /> Also set the project tempo to {Math.round(bpm * 100) / 100} BPM <small>(otherwise bars are placed at the project's {project.bpm} BPM)</small></label>}
          {sum && preview && <div className="tt-report"><b>This will add:</b> {sum.markers} section marker{sum.markers === 1 ? "" : "s"}{mode !== "structure" && <>, {preview.report.tracksCreated} new track{preview.report.tracksCreated === 1 ? "" : "s"}{preview.report.tracksReused ? ` (+${preview.report.tracksReused} existing empty track${preview.report.tracksReused === 1 ? "" : "s"} used)` : ""}</>}{sum.clips > 0 && <>, {sum.clips} empty clip{sum.clips === 1 ? "" : "s"}{sum.notes > 0 && ` with ${sum.notes} starter-groove notes`}</>}{sum.tasks > 0 && <>, notes and {sum.tasks} tasks</>}.
            {preview.report.untouched.map((u, i) => <div key={i} className="tt-ok">✓ {u}</div>)}
            {preview.report.conflicts.map((c, i) => <div key={i} className="tt-note warn">⚠ {c}</div>)}
            {project.markers.some((m) => !(m.time === 0 && m.label === "INTRO")) && <label className="tt-check"><input type="checkbox" checked={replaceMarkers} onChange={(e) => setReplaceMarkers(e.target.checked)} /> Replace the project's existing markers <small>(otherwise they stay and any at the same position are kept)</small></label>}
            {project.plan && sum.tasks > 0 && <label className="tt-check"><input type="checkbox" checked={replacePlan} onChange={(e) => setReplacePlan(e.target.checked)} /> Replace the existing plan and checklist {preview.report.planKept && <b className="tt-warnt">— not replaced yet, notes will be skipped</b>}</label>}
          </div>}
          <div className="tt-actions">
            <button className="primary" onClick={() => run(() => { const r = tracer.createArrangement(plan, mode, options); setDone(`Created: ${r.markers} markers, ${r.tracksCreated} new tracks, ${r.clips} clips. Open the Arrangement tab to see it. Undo there removes it in one step.`); })}>＋ CREATE ARRANGEMENT</button>
            <span className="tt-heur">One undo step in the Arrangement. Nothing existing is deleted or overwritten.</span>
          </div>
          {done && <div className="tt-ok big">✓ {done}</div>}
          <div className="tt-form tt-save"><h4>Save this structure as a template</h4>
            <label>Name <input value={tplName} placeholder={plan.title} onChange={(e) => setTplName(e.target.value)} /></label>
            <label>Genre <input value={tplGenre} placeholder={plan.genre || "optional"} onChange={(e) => setTplGenre(e.target.value)} /></label>
            {!useTemplate && !fromSet && doc && <label className="tt-check"><input type="checkbox" checked={provenance} onChange={(e) => setProvenance(e.target.checked)} /> Remember which track it was learned from <small>(off by default)</small></label>}
            <button onClick={() => run(() => { const t = tracer.saveTemplate(plan, { name: tplName || plan.title, genre: tplGenre || plan.genre, includeProvenance: provenance && !useTemplate, provenance: doc && !useTemplate ? { title: doc.title, artist: doc.artist } : undefined }); setTplName(""); setDone(`Template “${t.name}” saved (below).`); })}>SAVE TEMPLATE</button></div>
        </>}
      </div>

      {project.plan && <div className="tt-card"><h3>Your production plan <small>from {project.plan.origin.title}</small></h3>
        {(() => { const all = project.plan.sections.flatMap((s) => s.tasks); const d = all.filter((t) => t.done).length; return <div className="tt-sum"><span className="tt-ebar wide"><i style={{ width: `${all.length ? d / all.length * 100 : 0}%` }} /></span> {d} of {all.length} tasks done</div>; })()}
        <div className="tt-plan">{project.plan.sections.map((s) => <details key={s.markerId + s.startBar}><summary><i className="tt-dotc" style={{ background: typeColor(s.type) }} />{s.name} <small>bar {s.startBar + 1} · {s.bars} bars · {s.tasks.filter((t) => t.done).length}/{s.tasks.length}</small></summary>
          {s.notes.map((n, i) => <p key={i}>{n}</p>)}{s.tasks.map((t) => <label key={t.id} className="tt-check"><input type="checkbox" checked={t.done} onChange={(e) => run(() => tracer.setTaskDone(s.markerId, t.id, e.target.checked))} /> <span className={t.done ? "tt-struck" : ""}>{t.text}</span></label>)}</details>)}</div>
        <div className="tt-actions"><button onClick={() => { if (window.confirm("Remove the plan and checklist from this project? Your clips and markers are not touched.")) run(() => tracer.clearPlan()); }}>REMOVE PLAN</button></div></div>}

      {doc && compare.length > 0 && <div className="tt-card"><h3>Reference vs your arrangement</h3>
        <small>Your sections are your Arrangement markers; layers are guessed from track names and types, so treat this as a prompt to look.</small>
        <div className="tt-ptable"><table><thead><tr><th>Section</th><th>Reference bars</th><th>Yours</th><th>Difference</th><th>Layers the reference has that you do not</th><th>Extra in yours</th></tr></thead><tbody>
          {compare.map((r) => <tr key={r.ref.id}><td><i className="tt-dotc" style={{ background: typeColor(r.ref.type) }} />{r.ref.name}</td><td>{r.ref.bars}</td><td>{r.prod ? Math.round(r.prod.bars * 10) / 10 : "—"}</td><td className={r.diffBars === null ? "" : Math.abs(r.diffBars) < .5 ? "ok" : "off"}>{r.diffBars === null ? "no matching section" : r.diffBars > 0 ? `+${r.diffBars}` : r.diffBars}</td><td>{r.missing.length ? <RoleChips roles={r.missing} /> : r.prod ? "—" : ""}</td><td>{r.extra.length ? <RoleChips roles={r.extra} /> : r.prod ? "—" : ""}</td></tr>)}</tbody></table></div></div>}

      <GhostSettings tracer={tracer} />

      <small className="tt-heur">Manage, search, import and export templates in the Templates tab.</small>
    </div>
  </div>;
}
