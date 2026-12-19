/**
 * Track Tracer → Templates (the template library, Phase T4/T7) and Reference Set (Phase T7): several references compared
 * on a normalised arrangement view, reference roles, and a composite structural template. Works from the saved
 * reference maps — no audio is read or combined, and nothing here copies musical material.
 */
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { TrackTracer } from "../tracer/TrackTracer";
import { STARTER_TEMPLATES, searchTemplates } from "../tracer/arrangement/templates";
import { roleInfo, type ArrangementTemplate } from "../tracer/arrangement/types";
import { totalBars } from "../tracer/arrangement/plan";
import { REFERENCE_ROLES, type ReferenceRole } from "../tracer/coach/types";
import { ENERGY_POINTS } from "../tracer/refs/refset";
import { SECTION_TYPES, sectionLabel } from "../tracer/types";
import { SRC_KEY } from "./TrackTracerBuilder";
import { useApp } from "./context";

const typeColor = (t: string) => SECTION_TYPES.find((x) => x.id === t)?.color ?? "#c4cfdc";
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const PALETTE = ["#6fa3d8", "#ff8a5c", "#67c58f", "#c58bf0", "#e3c15a", "#e0586c", "#36d8bd", "#9aa7b8"];
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" })); const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const useBuilder = (go: (v: string) => void) => (source: string) => { try { localStorage.setItem(SRC_KEY, source); } catch { /* storage unavailable */ } go("builder"); };

export function TemplatesView({ tracer, onError, go }: { tracer: TrackTracer; onError(e: unknown): void; go(view: string): void }) {
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const toBuilder = useBuilder(go);
  const [q, setQ] = useState(""); const [favs, setFavs] = useState(false); const [archived, setArchived] = useState(false); const [genre, setGenre] = useState(""); const [picked, setPicked] = useState<string[]>([]);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null); const [msg, setMsg] = useState<string | null>(null); const importRef = useRef<HTMLInputElement>(null);
  const run = (f: () => void) => { try { f(); } catch (e) { onError(e); } };
  const all = useMemo(() => [...STARTER_TEMPLATES, ...st.templates], [st.templates]); const genres = [...new Set(all.map((t) => t.genre).filter(Boolean))].sort();
  const list = searchTemplates(all, q, { favourites: favs, archived, genre: genre || undefined });
  return <div className="tt-builder tt-single"><div className="tt-bcol wide"><div className="tt-card"><h3>Template library</h3>
    <p>Reusable arrangement structures: section types and lengths, layer roles, energy and notes. Never audio. The built-in genre examples are original and generic — editable starting points, not rules. Duplicate one to change it.</p>
    <div className="tt-form"><label>Search<input value={q} placeholder="name, genre or tag" onChange={(e) => setQ(e.target.value)} /></label>
      <label>Genre<select value={genre} onChange={(e) => setGenre(e.target.value)}><option value="">All</option>{genres.map((g) => <option key={g}>{g}</option>)}</select></label>
      <label className="tt-check"><input type="checkbox" checked={favs} onChange={(e) => setFavs(e.target.checked)} /> ★ only</label><label className="tt-check"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Archived</label>
      <button onClick={() => importRef.current?.click()}>IMPORT…</button>
      <button disabled={!picked.length} onClick={() => run(() => download(`arrangement-templates-${picked.length}.dbdjtemplate.json`, tracer.exportTemplatesJson(picked)))}>EXPORT {picked.length || ""} SELECTED</button>
      <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; void f.text().then((t) => run(() => { const r = tracer.importTemplatesJson(t); setMsg(`Imported ${r.templates.length} template${r.templates.length === 1 ? "" : "s"}${r.skipped ? `, ${r.skipped} skipped` : ""}.`); })).catch(onError); }} /></div>
    {msg && <div className="tt-ok">✓ {msg}</div>}
    <div className="tt-tpls">{list.map((t) => <Row key={t.id} t={t} tracer={tracer} run={run} renaming={renaming} setRenaming={setRenaming} use={() => toBuilder(t.id)} picked={picked.includes(t.id)} pick={(on) => setPicked(on ? [...picked, t.id] : picked.filter((x) => x !== t.id))} />)}{!list.length && <p>No templates match.</p>}</div>
    <small>{STARTER_TEMPLATES.length} built-in examples · {st.templates.length} of yours. Exports use the <code>.dbdjtemplate.json</code> format; an import always gets new ids so it can't overwrite one of yours.</small></div></div></div>;
}

function Row({ t, tracer, run, renaming, setRenaming, use, picked, pick }: { t: ArrangementTemplate; tracer: TrackTracer; run(f: () => void): void; renaming: { id: string; name: string } | null; setRenaming(r: { id: string; name: string } | null): void; use(): void; picked: boolean; pick(on: boolean): void }) {
  const bars = t.sections.reduce((n, s) => n + s.bars, 0); const editing = renaming?.id === t.id;
  return <div className="tt-tpl">
    <input type="checkbox" checked={picked} onChange={(e) => pick(e.target.checked)} title="Select for export" aria-label={`Select ${t.name}`} />
    <button className={`tt-star${t.favourite ? " on" : ""}`} disabled={!!t.builtin} title={t.builtin ? "Starters cannot be starred — duplicate one" : "Favourite"} onClick={() => run(() => tracer.toggleTemplateFavourite(t.id))}>{t.favourite ? "★" : "☆"}</button>
    <div className="tt-tname">{editing ? <input autoFocus value={renaming!.name} onChange={(e) => setRenaming({ id: t.id, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { run(() => tracer.renameTemplate(t.id, renaming!.name)); setRenaming(null); } if (e.key === "Escape") setRenaming(null); }} /> : <b>{t.name}</b>}
      <small>{[t.genre, t.subgenre].filter(Boolean).join(" · ")} · {t.bpmMin}–{t.bpmMax} BPM · {t.sections.length} sections · {bars} bars{t.builtin ? " · example" : ""}{t.provenance ? ` · learned from ${t.provenance.title}` : ""}</small>
      <span className="tt-minimap" aria-hidden>{t.sections.map((s, i) => <i key={i} title={`${s.name}: ${s.bars} bars`} style={{ width: `${s.bars / bars * 100}%`, background: typeColor(s.type) }} />)}</span></div>
    <div className="tt-tbtns"><button onClick={use}>USE IN BUILDER</button><button onClick={() => run(() => tracer.duplicateTemplate(t.id))}>DUPLICATE</button>
      {!t.builtin && <><button onClick={() => setRenaming(editing ? null : { id: t.id, name: t.name })}>{editing ? "CANCEL" : "RENAME"}</button><button onClick={() => run(() => tracer.archiveTemplate(t.id, !t.archived))}>{t.archived ? "RESTORE" : "ARCHIVE"}</button><button onClick={() => { if (window.confirm(`Delete the template “${t.name}”?`)) run(() => void tracer.deleteTemplate(t.id)); }}>DELETE</button></>}
      <button onClick={() => run(() => download(`${t.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "template"}.dbdjtemplate.json`, tracer.exportTemplateJson(t.id)))}>EXPORT</button></div>
  </div>;
}

export function ReferencesView({ tracer, onError, go }: { tracer: TrackTracer; onError(e: unknown): void; go(view: string): void }) {
  const app = useApp(); const coach = app.coach; const studio = app.production; useSyncExternalStore(studio.subscribe, studio.getState, studio.getState);
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const toBuilder = useBuilder(go);
  const [absolute, setAbsolute] = useState(false); const [includeSuggested, setIncludeSuggested] = useState(true); const [name, setName] = useState(""); const [showComposite, setShowComposite] = useState(false);
  const run = (f: () => void) => { try { f(); } catch (e) { onError(e); } };
  const set = coach.referenceSet(); const rows = coach.setMetrics(includeSuggested); const maxBars = Math.max(1, ...rows.map((r) => r.metrics?.totalBars ?? 0));
  const composite = showComposite ? coach.composite(includeSuggested) : null; const inSet = !!st.doc && set.items.some((i) => i.docId === st.doc!.id);
  const colorOf = (docId: string) => PALETTE[Math.max(0, set.items.findIndex((i) => i.docId === docId)) % PALETTE.length];
  const num = (v: number | null) => v === null ? "—" : String(v);
  return <div className="tt-builder tt-single"><div className="tt-bcol wide">
    <div className="tt-card"><h3>Reference set</h3>
      <p>Compare several references and give each a job. Add the reference that is open now, then open another and add that too (up to 8). The comparison uses each reference's saved map — confirm its sections first.</p>
      <div className="tt-actions"><button className="primary" disabled={!st.doc || inSet} onClick={() => run(() => coach.addCurrentToSet())}>{inSet ? "OPEN REFERENCE IS IN THE SET" : st.doc ? `＋ ADD “${st.doc.title.slice(0, 28)}”` : "OPEN A REFERENCE TO ADD IT"}</button>
        <label className="tt-check"><input type="checkbox" checked={includeSuggested} onChange={(e) => setIncludeSuggested(e.target.checked)} /> include unreviewed suggestions</label></div>
      {!set.items.length && <p>Your set is empty.</p>}
      {set.items.map((i) => { const m = rows.find((r) => r.item.docId === i.docId)?.metrics; return <div key={i.docId} className="tt-tpl"><i className="tt-dotc" style={{ background: colorOf(i.docId) }} />
        <div className="tt-tname"><b>{i.title}</b><small>{i.artist}{m ? ` · ${Math.round(m.bpm * 10) / 10} BPM · ${m.totalBars} bars${m.analysed ? "" : " · not analysed"}` : " · saved map not available"}</small></div>
        <label className="tt-rolesel">Role<select value={i.role} onChange={(e) => run(() => coach.setRole(i.docId, e.target.value as ReferenceRole))} title={REFERENCE_ROLES.find((r) => r.id === i.role)?.hint}>{REFERENCE_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
        <div className="tt-tbtns"><button onClick={() => void coach.openFromSet(i.docId).catch(onError)}>OPEN</button><button onClick={() => run(() => coach.removeFromSet(i.docId))}>REMOVE</button></div></div>; })}
      <small>Roles: <b>Arrangement</b> is the structure the Builder uses by default; <b>Energy</b> reshapes how energy rises and falls across it; <b>Groove</b> is the rhythm to study (OPEN it, then Rhythm &amp; Groove); <b>Mix</b> is kept for the mix comparison in a later phase. One reference per role.</small></div>

    {rows.some((r) => r.metrics) && <div className="tt-card"><h3>Compare</h3>
      <div className="tt-ptable"><table><thead><tr><th>Reference</th><th>BPM</th><th>Length</th><th>Drops</th><th>Intro</th><th>Build-up</th><th>Breakdown</th><th>Drop</th><th>Outro</th></tr></thead><tbody>
        {rows.filter((r) => r.metrics).map(({ item, metrics: m }) => <tr key={item.docId}><td><i className="tt-dotc" style={{ background: colorOf(item.docId) }} />{item.title}</td><td>{Math.round(m!.bpm * 10) / 10}</td><td>{m!.totalBars} bars · {mmss(m!.seconds)}</td><td>{m!.drops}</td><td>{num(m!.intro)}</td><td>{num(m!.build)}</td><td>{num(m!.breakdown)}</td><td>{num(m!.drop)}</td><td>{num(m!.outro)}</td></tr>)}</tbody></table></div><small>Section columns are average lengths in bars.</small>
      <h4>Arrangement, side by side</h4><label className="tt-check"><input type="checkbox" checked={absolute} onChange={(e) => setAbsolute(e.target.checked)} /> Show real bar lengths <small>(otherwise each reference is stretched to the same width, so structures compare by proportion)</small></label>
      <div className="tt-norm">{rows.filter((r) => r.metrics).map(({ item, metrics: m }) => <div key={item.docId} className="tt-normrow"><span title={item.title}>{item.title.slice(0, 22)}</span><div className="tt-normbar" style={{ width: absolute ? `${m!.totalBars / maxBars * 100}%` : "100%" }}>{m!.sections.map((s, i) => <i key={i} title={`${s.name} · ${s.bars} bars`} style={{ width: `${(s.to - s.from) * 100}%`, background: typeColor(s.type) }}>{(s.to - s.from) > .07 ? sectionLabel(s.type) : ""}</i>)}</div></div>)}</div>
      <h4>Energy progression</h4>
      {rows.some((r) => r.metrics?.energy) ? <><svg className="tt-energysvg" viewBox={`0 0 ${ENERGY_POINTS - 1} 100`} preserveAspectRatio="none" role="img" aria-label="Energy progression of each reference">{[25, 50, 75].map((y) => <line key={y} x1="0" x2={ENERGY_POINTS - 1} y1={y} y2={y} stroke="#1c2636" strokeWidth=".4" />)}
        {rows.map(({ item, metrics: m }) => m?.energy && <polyline key={item.docId} fill="none" stroke={colorOf(item.docId)} strokeWidth="1.4" vectorEffect="non-scaling-stroke" points={m.energy.map((v, i) => `${i},${100 - v * 92 - 4}`).join(" ")} />)}</svg>
        <small>Each curve is that reference's loudness over its own length (quiet = bottom, loud = top), so you can compare how each builds, releases and recovers. It is analysed loudness — separate from any energy rating in your DJ library.</small></> : <small>Analyse the references (Structure → ANALYSE) to see their energy curves.</small>}
    </div>}

    {set.items.length > 1 && <div className="tt-card"><h3>Composite structure</h3>
      <p>Builds one structural template from what your references have in common: the section order of the most typical one, each section's length the median across them, energy the average, and layers that appear in at least half. Structure only.</p>
      <div className="tt-actions"><button className="primary" onClick={() => setShowComposite(true)}>BUILD COMPOSITE</button>{composite && <button onClick={() => toBuilder("composite")}>USE IN ARRANGEMENT BUILDER</button>}</div>
      {showComposite && !composite && <div className="tt-note warn">⚠ Need at least two references with confirmed sections.</div>}
      {composite && <><div className="tt-ptable"><table><thead><tr><th>Section</th><th>Bars</th><th>Energy</th><th>Layers</th><th>Lengths in each reference</th></tr></thead><tbody>{composite.plan.sections.map((s) => { const l = composite.report.perType.find((p) => p.type === s.type); return <tr key={s.id}><td><i className="tt-dotc" style={{ background: typeColor(s.type) }} />{s.name}</td><td><b>{s.bars}</b></td><td><span className="tt-ebar"><i style={{ width: `${s.energy * 100}%` }} /></span></td><td className="tt-chips">{s.roles.map((r) => <i key={r} style={{ background: roleInfo(r).color }}>{roleInfo(r).label.split(" ")[0]}</i>)}</td><td><small>{l?.lengths.map((x) => x.bars).join(" · ")}</small></td></tr>; })}</tbody></table></div>
        <div className="tt-sum"><b>{totalBars(composite.plan)} bars</b> · order taken from “{composite.report.sequenceFrom}”</div>{composite.report.notes.map((n, i) => <div key={i} className="tt-note">ℹ {n}</div>)}
        <div className="tt-form"><label>Save as template<input value={name} placeholder={composite.plan.title} onChange={(e) => setName(e.target.value)} /></label><button onClick={() => run(() => { tracer.saveTemplate(composite.plan, { name: name || composite.plan.title }); setName(""); })}>SAVE TEMPLATE</button></div>
        <small>A composite never includes any reference's audio, melody, bass or vocals, and it does not record which tracks it came from.</small></>}
    </div>}
  </div></div>;
}
