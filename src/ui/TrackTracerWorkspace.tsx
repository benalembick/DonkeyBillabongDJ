/**
 * Production Studio → Track Tracer (Phase T1): choose a reference from the library, listen to it on its own channel,
 * map its sections on a bar grid, loop parts of it and A/B it against the production. Every edit goes through the
 * `TrackTracer` service, which owns undo/redo and persistence. See docs/architecture/TRACK_TRACER_DISCOVERY.md.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { TrackInfo } from "../core/engine/types";
import type { TrackTracer } from "../tracer/TrackTracer";
import { SNAP_MODES, barAt, barBeatLabel, barLength, barsOf, beatLength, colorFor, hasGrid, newSection, sectionAt, snapTime, timeOfBar, REFERENCE_MAX_DB, REFERENCE_MIN_DB, type SnapMode } from "../tracer/timing";
import { SECTION_TYPES, sectionLabel, type ReferenceAnalysis, type ReferenceSection, type SectionType } from "../tracer/types";
import { analysisStatus, fromBase64 } from "../tracer/analysis/status";
import { LAYER_INFO, bandLayers, sectionLayers, stemLayers, type LayerId } from "../tracer/analysis/layers";
import { GROOVE_LANES, MAX_GROOVE_BARS, swingLabel } from "../tracer/analysis/groove";
import { BuilderView } from "./TrackTracerBuilder";
import { CoachView } from "./TrackTracerCoach";
import { ReferencesView, TemplatesView } from "./TrackTracerReferences";
import { useApp, useLibraryState } from "./context";
import { useCollections } from "./CollectionPanel";
import { usePlaylists } from "./PlaylistPanel";
import { useSmartResult } from "./library/smartHooks";
import { useTick } from "./hooks";
import { TRACK_MIME } from "./productionDnd";

type View = "overview" | "structure" | "layers" | "rhythm" | "builder" | "mix" | "coach" | "templates" | "refs";
const VIEWS: { id: View; label: string; phase?: string }[] = [
  { id: "overview", label: "Overview" }, { id: "structure", label: "Structure" }, { id: "layers", label: "Musical Layers" }, { id: "rhythm", label: "Rhythm & Groove" },
  { id: "builder", label: "Arrangement Builder" }, { id: "mix", label: "Mix Comparison", phase: "T6" }, { id: "coach", label: "Production Coach" }, { id: "templates", label: "Templates" }, { id: "refs", label: "Reference Set" },
];
const PREF_KEY = "dbdj.tracer.layout";
interface Layout { zoom: number; snap: SnapMode; left: boolean; right: boolean; full: boolean; view: View; lanes: boolean; map: boolean }
const defaultLayout = (): Layout => ({ zoom: 16, snap: "bar", left: true, right: true, full: false, view: "overview", lanes: true, map: false });
const readLayout = (): Layout => { try { return { ...defaultLayout(), ...JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}") }; } catch { return defaultLayout(); } };
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(SELECT|TEXTAREA)$/.test(t.tagName) || (t instanceof HTMLInputElement && !["range", "checkbox", "radio", "button"].includes(t.type)));
const WAVE_H = 84, RULER_H = 26, STRIP_H = 38;

function wavePath(peaks: Float32Array, rate: number, zoom: number, width: number): string {
  const step = 2; let top = "", bottom = ""; const mid = WAVE_H / 2;
  for (let x = 0; x <= width; x += step) {
    const a = Math.floor(x / zoom * rate), b = Math.max(a + 1, Math.floor((x + step) / zoom * rate)); let m = 0;
    for (let i = a; i < Math.min(b, peaks.length); i++) if (peaks[i] > m) m = peaks[i];
    const h = Math.max(.4, m * (mid - 2)); top += `${x === 0 ? "M" : "L"}${x} ${(mid - h).toFixed(1)}`; bottom = `L${x} ${(mid + h).toFixed(1)}` + bottom;
  }
  return `${top}${bottom}Z`;
}

function ReferencePicker({ tracer, onError }: { tracer: TrackTracer; onError(e: unknown): void }) {
  const app = useApp(); const lib = useLibraryState(); const pl = usePlaylists(); const col = useCollections();
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState);
  const [query, setQuery] = useState(""); const [scope, setScope] = useState("all");
  const smart = useSmartResult(scope.startsWith("cr:") ? col.collections.find((c) => c.id === scope.slice(3)) : undefined);
  const tracks = useMemo(() => {
    let list: TrackInfo[] = lib.tracks.filter((t) => t.source === "local");
    if (scope.startsWith("pl:")) { const refs = new Set(pl.playlists.find((p) => p.id === scope.slice(3))?.refs ?? []); list = list.filter((t) => refs.has(t.ref)); }
    else if (scope.startsWith("cr:")) { const crate = col.collections.find((c) => c.id === scope.slice(3)); if (crate?.smart) list = (smart?.tracks ?? []).filter((t) => t.source === "local"); else { const refs = new Set(crate?.refs ?? []); list = list.filter((t) => refs.has(t.ref)); } }
    else if (scope === "fav") list = list.filter((t) => st.favourites.includes(t.ref));
    const q = query.trim().toLowerCase(); if (q) list = list.filter((t) => `${t.title} ${t.artist} ${t.album} ${t.genre ?? ""}`.toLowerCase().includes(q));
    return list.slice(0, 120);
  }, [lib.tracks, pl.playlists, col.collections, scope, query, st.favourites, smart]);
  const open = (t: { ref: string; trackId?: string; title: string; artist: string; genre?: string | null; bpm?: number | null; key?: string | null }) => void tracer.open(t).catch(onError);
  return <div className="tt-picker">
    <h4>REFERENCE</h4>
    <input className="tt-search" placeholder="Search your library…" value={query} onChange={(e) => setQuery(e.target.value)} />
    <select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Library source">
      <option value="all">All local tracks</option><option value="fav">★ Favourite references</option>
      {pl.playlists.length > 0 && <optgroup label="Playlists">{pl.playlists.map((p) => <option key={p.id} value={`pl:${p.id}`}>{p.name}</option>)}</optgroup>}
      {col.collections.filter((c) => c.kind === "crate").length > 0 && <optgroup label="Crates & Smart Crates">{col.collections.filter((c) => c.kind === "crate").map((c) => <option key={c.id} value={`cr:${c.id}`}>{c.smart ? "⚡ " : ""}{c.name}</option>)}</optgroup>}
    </select>
    {st.recents.length > 0 && !query && scope === "all" && <div className="tt-recents"><small>RECENT</small>{st.recents.slice(0, 5).map((r) => <button key={r.ref} title={`${r.artist} — ${r.title}`} onClick={() => { const t = app.library.getByRef(r.ref); open(t ?? r); }}>{r.title}</button>)}</div>}
    <div className="tt-list" role="listbox" aria-label="Library tracks">
      {tracks.map((t) => <div key={t.ref} className={`tt-track${st.doc?.ref === t.ref ? " active" : ""}`} role="option" aria-selected={st.doc?.ref === t.ref} draggable onDragStart={(e) => { e.dataTransfer.setData(TRACK_MIME, JSON.stringify(t)); }} onDoubleClick={() => open(t)}>
        <button className="tt-fav" aria-label={st.favourites.includes(t.ref) ? "Remove favourite" : "Favourite reference"} title="Favourite reference" onClick={() => tracer.toggleFavourite(t.ref)}>{st.favourites.includes(t.ref) ? "★" : "☆"}</button>
        <span className="tt-track-name" title={`${t.artist} — ${t.title}`}><b>{t.title}</b><small>{t.artist}{t.bpm ? ` · ${Math.round(t.bpm)} BPM` : ""}{t.key ? ` · ${t.key}` : ""}</small></span>
        <button className="tt-use" onClick={() => open(t)}>USE</button>
      </div>)}
      {!tracks.length && <p className="tt-none">{lib.tracks.length ? "No matching local tracks." : "Your library is empty — add music first."}</p>}
    </div>
    <small className="tt-hint">Double-click or drag a library track onto the timeline. The reference is only read — your library and its metadata are never changed.</small>
  </div>;
}

/** Step-by-step workflow (also in docs/TRACK-TRACER.md). */
function Guide() {
  const steps: [string, string][] = [
    ["Choose a reference", "Pick a local track on the left (search, playlists, crates, favourites), double-click it, or drag one onto the timeline. You can also right-click a track in the library → Open in Track Tracer. Your library is only read."],
    ["Check the beat grid first", "Everything else counts bars on the grid. Overview shows the BPM: if it is half or double, use ÷2 / ×2 in the inspector. If bar 1 is in the wrong place, play to the first kick of the track and press ⇥ DOWNBEAT HERE. Re-analyse after changing the grid."],
    ["Listen", "Press Space or ▶. REF sets the reference level (−8 dB by default). A/B ⇄ flips between the reference and your production; SYNC plays them together from the same bar. Nothing you hear from the reference is ever exported or recorded."],
    ["Map the structure", "Open Structure and press ◎ ANALYSE. Suggested sections appear dashed. Click one and listen (LOOP SECTION), drag its edges to fix it, rename it or change its type, then ✓ CONFIRM — or ✕ REJECT. CONFIRM ALL keeps the rest. Drag across the strip to draw your own. Ctrl+Z undoes."],
    ["See what enters and leaves", "Musical Layers shows low end, kick hits, mids and hats bar by bar (and drums / bass / vocals / instruments if the track has separated stems). The table lists what comes in or drops out at each section."],
    ["Read the groove", "Rhythm & Groove: pick a section, press ◎ READ GROOVE and compare the kick / clap / hat pattern, swing and repetition. LOOP THESE BARS to hear it again while you look."],
    ["Build your arrangement", "Arrangement Builder: choose the reference (or a template), adapt the length, preview, then ＋ CREATE ARRANGEMENT. It adds markers, empty tracks and clips, and a checklist, in one undo step — your own sounds, melodies and bass are yours to write. The Arrangement tab shows the reference as a ghost behind your tracks."],
    ["Get coached", "Production Coach: follow the seven-step workflow, tick items as you finish them, and check the Coach tab for suggestions that compare your arrangement with the reference. Set your level (Beginner to Advanced). The Reference Set tab compares several references and builds a composite structure; Templates holds the genre examples."],
    ["Use it for your own track", "Match project tempo or Create production from reference (both ask first), then build your own arrangement against the map — same bar lengths, your own sounds, melodies and bass. A reference is for learning how arrangements work, not for copying."],
  ];
  return <div className="tt-card tt-guide"><h3>STEP BY STEP</h3><ol>{steps.map(([t, d]) => <li key={t}><b>{t}.</b> {d}</li>)}</ol><small>Automatic suggestions are heuristic and tested only on synthetic tracks — always check them by ear.</small></div>;
}

function Overview({ tracer, onError }: { tracer: TrackTracer; onError(e: unknown): void }) {
  const app = useApp(); const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const prod = useSyncExternalStore(app.production.subscribe, app.production.getState); const doc = st.doc;
  const track = doc ? app.library.getByRef(doc.ref) : null; const stems = doc ? app.stems.index()[doc.ref] : undefined; const warnings = tracer.warnings();
  if (!doc) return <div className="tt-empty"><div className="tt-card"><h2>TRACK TRACER</h2><p>Pick a dance track from your library to use as a <b>reference</b>. You'll map its sections on a bar grid, loop and compare it with your own production, and use it as a plan for an <b>original</b> track.</p><p>The reference plays on its own channel at −8 dB: it is never added to your arrangement, and it is never included in your exports or mix recordings.</p><small>Structure suggestions, musical layers and groove reading are built in; arrangement templates and coaching arrive in later phases.</small></div><Guide /></div>;
  const tempo = tracer.tempoState();
  return <div className="tt-overview">
    <div className="tt-card">
      <h2>{doc.title}</h2><p className="tt-sub">{doc.artist || "Unknown artist"}{doc.genre ? ` · ${doc.genre}` : ""}</p>
      <dl className="tt-meta">
        <dt>BPM</dt><dd>{hasGrid(doc.grid) ? `${doc.grid.bpm.toFixed(2)} (${doc.grid.source === "manual" ? "set by hand" : doc.grid.source === "library-manual" ? "library, set by hand" : "library"})` : "not detected"}</dd>
        <dt>Key</dt><dd>{doc.libraryKey ?? "unknown"}</dd><dt>Duration</dt><dd>{clock(doc.duration)}</dd><dt>Time signature</dt><dd>{doc.grid.beatsPerBar} / 4 (assumed)</dd>
        <dt>Energy</dt><dd>{track?.energy ?? "—"}</dd><dt>Beat grid</dt><dd>{track?.gridStatus ?? (hasGrid(doc.grid) ? "available" : "none")}{doc.grid.confidence ? ` · confidence ${doc.grid.confidence.toFixed(2)}` : ""}</dd>
        <dt>Analysis</dt><dd>{track?.prepared ? "library analysis available" : "not analysed in the library"}</dd><dt>Stems</dt><dd>{stems === "complete" ? "available" : stems === "partial" ? "partly separated" : "not separated"}</dd>
        <dt>Sections</dt><dd>{doc.sections.length ? `${doc.sections.length} mapped` : "none yet — draw them in Structure"}</dd>
        <dt>Structure analysis</dt><dd>{analysisStatus(doc.analysis, { bpm: doc.grid.bpm, firstBeat: doc.grid.firstBeat, beatsPerBar: doc.grid.beatsPerBar || 4 }).message}{doc.analysis?.phrase.bars ? ` · phrases of about ${doc.analysis.phrase.bars} bars` : ""}</dd>
      </dl>
      <div className="tt-actions">
        <button className="primary" onClick={() => tracer.toggle().catch(onError)}>{st.playing ? "❚❚ PAUSE" : "▶ LISTEN"}</button>
        <button disabled={!hasGrid(doc.grid) || tempo === "match"} title={tempo === "match" ? "The project is already at this tempo" : "Set the production's tempo to the reference's (asks first)"} onClick={() => { if (window.confirm(`Set the project tempo to ${doc.grid.bpm.toFixed(2)} BPM?\n\nYour clips are not stretched; MIDI and the grid follow the new tempo.`)) try { tracer.matchProjectTempo(); } catch (e) { onError(e); } }}>MATCH PROJECT TEMPO</button>
        <button title="Start a new production named after this reference. The current project is replaced (Undo in the Arrangement brings it back)." onClick={() => { if (window.confirm("Create a new production from this reference?\n\nThe current project is replaced. You can bring it back with Undo in the Arrangement.")) { try { tracer.createProduction({ matchTempo: window.confirm(`Also set the new project's tempo to ${hasGrid(doc.grid) ? doc.grid.bpm.toFixed(2) : "the reference's"} BPM?`) }); } catch (e) { onError(e); } } }}>CREATE PRODUCTION FROM REFERENCE</button>
        <button onClick={() => tracer.unlink()} title="Detach this reference from the current production. Its saved map is kept.">UNLINK</button>
      </div>
      <small className="tt-sub">Linked to production “{prod.project.name}”. Project tempo: {prod.project.bpm} BPM{tempo === "different" ? " — differs from the reference" : tempo === "match" ? " — matches" : ""}.</small>
    </div>
    {warnings.length > 0 && <div className="tt-card tt-warn"><h3>⚠ ALIGNMENT NOTES</h3><ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>}
    <Guide />
  </div>;
}

const LANE_H = 38;
/** Draws a per-beat curve as a filled area, scaled to its own 3rd–97th percentile range. */
function curvePath(values: number[], x0: number, beat: number, zoom: number, h: number): string {
  if (values.length < 2) return "";
  const sorted = [...values].sort((a, b) => a - b); const lo = sorted[Math.floor(sorted.length * .03)], hi = sorted[Math.floor(sorted.length * .97)], span = Math.max(1e-6, hi - lo);
  let d = `M${(x0 * zoom).toFixed(1)} ${h}`;
  values.forEach((v, i) => { d += `L${((x0 + i * beat) * zoom).toFixed(1)} ${(h - 2 - Math.max(0, Math.min(1, (v - lo) / span)) * (h - 4)).toFixed(1)}`; });
  return `${d}L${((x0 + (values.length - 1) * beat) * zoom).toFixed(1)} ${h}Z`;
}

/** Analysis lanes under the waveform: energy, low/mid/high bands, boundary evidence, phrase lines. Aligned to the same bar grid. */
function Lanes({ analysis, sections, zoom, width }: { analysis: ReferenceAnalysis; sections: ReferenceSection[]; zoom: number; width: number }) {
  const { t0, beat, beatsPerBar } = analysis; const bar = beat * beatsPerBar;
  const paths = useMemo(() => ({ rms: curvePath(analysis.curves.rms, t0, beat, zoom, LANE_H), low: curvePath(analysis.curves.low, t0, beat, zoom, LANE_H), mid: curvePath(analysis.curves.mid, t0, beat, zoom, LANE_H), high: curvePath(analysis.curves.high, t0, beat, zoom, LANE_H) }), [analysis, t0, beat, zoom]);
  const starts = sections.filter((x) => x.review !== "rejected").map((x) => x.start);
  const phrase = analysis.phrase.bars; const lines: number[] = [];
  if (phrase) for (let b = analysis.phrase.offset % phrase; b < analysis.novelty.length; b += phrase) lines.push(t0 + b * bar);
  const lane = (label: string, children: React.ReactNode) => <div className="tt-lane" style={{ height: LANE_H }}><span className="tt-lane-label">{label}</span><svg width={width} height={LANE_H}>{children}</svg></div>;
  return <div className="tt-lanes" aria-label="Analysis curves">
    {lane("ENERGY", <path className="rms" d={paths.rms} />)}
    {lane("LOW · MID · HIGH", <><path className="low" d={paths.low} /><path className="mid" d={paths.mid} /><path className="high" d={paths.high} /></>)}
    {lane("CHANGE", <>{analysis.novelty.map((v, i) => { const x = (t0 + i * bar) * zoom; const hit = starts.some((st) => Math.abs(st - (t0 + i * bar)) < bar * .5); return <rect key={i} className={hit ? "hit" : ""} x={x} y={LANE_H - 2 - v * (LANE_H - 4)} width={Math.max(1, bar * zoom - 1)} height={Math.max(1, v * (LANE_H - 4))} />; })}</>)}
    {lines.map((t) => <b key={t} className="tt-phraseline" style={{ left: t * zoom }} />)}
  </div>;
}

/** Bar-by-bar self-similarity (bright = those two bars sound alike). Click to move the playhead there. */
function SimilarityMap({ analysis, onSeek }: { analysis: ReferenceAnalysis; onSeek(t: number): void }) {
  const ref = useRef<HTMLCanvasElement>(null); const n = analysis.ssm.size; const size = 150;
  useEffect(() => {
    const c = ref.current; if (!c || !n) return; const ctx = c.getContext("2d"); if (!ctx) return; const data = fromBase64(analysis.ssm.data); if (data.length !== n * n) return;
    const img = ctx.createImageData(n, n);
    for (let i = 0; i < n * n; i++) { const v = data[i] / 255; const k = Math.max(0, (v - .35) / .65); img.data[i * 4] = 20 + 210 * k; img.data[i * 4 + 1] = 28 + 180 * k; img.data[i * 4 + 2] = 44 + 90 * k; img.data[i * 4 + 3] = 255; }
    ctx.putImageData(img, 0, 0);
  }, [analysis, n]);
  if (!n) return null;
  return <div className="tt-ssm"><canvas ref={ref} width={n} height={n} style={{ width: size, height: size }} title="Self-similarity: each point compares two bars. Diagonal stripes mean a repeated passage. Click to jump."
    onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); const bar = Math.floor(((e.clientX - r.left) / r.width) * n); onSeek(analysis.t0 + Math.max(0, Math.min(n - 1, bar)) * analysis.beat * analysis.beatsPerBar); }} />
    <small>Self-similarity of {n} bars. Bright diagonal stripes = repeated passages; click to jump.</small></div>;
}

const STAGE_LABEL: Record<string, string> = { preparing: "Preparing the audio", spectrum: "Reading the spectrum", features: "Measuring each beat", structure: "Finding the structure", done: "Done" };
/** ANALYSE button, progress, cancel, status and review shortcuts. */
function AnalysisBar({ tracer, layout, setLayout }: { tracer: TrackTracer; layout: Layout; setLayout(l: Layout): void }) {
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const doc = st.doc; if (!doc) return null;
  const status = analysisStatus(doc.analysis, { bpm: doc.grid.bpm, firstBeat: doc.grid.firstBeat, beatsPerBar: doc.grid.beatsPerBar || 4 });
  const suggested = doc.sections.filter((x) => x.origin === "detected" && x.review === "suggested").length; const job = st.analysis; const noGrid = !hasGrid(doc.grid);
  return <div className="tt-analysis" role="group" aria-label="Automatic analysis">
    {job ? <>
      <div className="tt-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress * 100)}><i style={{ width: `${Math.round(job.progress * 100)}%` }} /></div>
      <span>{STAGE_LABEL[job.stage] ?? job.stage}… {Math.round(job.progress * 100)}%{job.throttled ? " · slowed while decks are playing" : ""}</span>
      <button onClick={() => tracer.cancelAnalysis()}>CANCEL</button>
    </> : <>
      <button className="primary" disabled={!tracer.canAnalyse() || noGrid} title={noGrid ? "Needs a beat grid: set BPM and downbeat in the inspector" : "Measure energy, find phrases and suggest sections. Runs in the background; nothing you drew is overwritten."} onClick={() => void tracer.analyse()}>{doc.analysis ? "↻ RE-ANALYSE" : "◎ ANALYSE"}</button>
      <span className={`tt-chip ${status.state}`} title={status.message}>{status.state === "none" ? "NOT ANALYSED" : status.state === "current" ? "ANALYSED" : status.state === "stale-grid" ? "GRID CHANGED" : "OLD ANALYSIS"}</span>
      {suggested > 0 && <><span className="tt-count">{suggested} suggestion{suggested === 1 ? "" : "s"}</span>
        <button onClick={() => tracer.confirmAllSuggested()} title="Keep every suggestion you haven't reviewed">CONFIRM ALL</button><button onClick={() => tracer.rejectAllSuggested()} title="Mark them rejected (kept, but ignored)">REJECT ALL</button><button onClick={() => tracer.clearSuggestions()} title="Delete the suggestions you haven't reviewed">CLEAR</button></>}
    </>}
    <span className="tt-sep" />
    <button className={layout.lanes ? "on" : ""} disabled={!doc.analysis || status.state === "stale-grid"} onClick={() => setLayout({ ...layout, lanes: !layout.lanes })} title="Energy, band and change curves under the waveform">CURVES</button>
    <button className={layout.map ? "on" : ""} disabled={!doc.analysis} onClick={() => setLayout({ ...layout, map: !layout.map })} title="Self-similarity map">SIMILARITY</button>
    <small className="tt-heur">Automatic suggestions are heuristic and only tested on synthetic tracks — always check them by ear.</small>
    {st.analysisError && <div className="tt-error soft" role="alert">⚠ {st.analysisError} <button onClick={() => void tracer.analyse()}>RETRY</button></div>}
    {status.state === "stale-grid" && !job && <div className="tt-error soft">The beat grid changed after the analysis, so its curves no longer line up. Re-analyse to refresh them.</div>}
    {st.reconcile && !job && <ReconcileReport tracer={tracer} />}
  </div>;
}

function ReconcileReport({ tracer }: { tracer: TrackTracer }) {
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const r = st.reconcile; if (!r) return null;
  const parts = [`${r.added + r.trimmed} suggested`, r.kept ? `${r.kept} of yours kept` : "", r.replaced ? `${r.replaced} old suggestion${r.replaced === 1 ? "" : "s"} replaced` : ""].filter(Boolean);
  return <div className="tt-report"><b>Analysis done:</b> {parts.join(" · ")}.{r.trimmed > 0 && ` ${r.trimmed} trimmed to fit around your sections.`}
    {r.skipped.length > 0 && <> {r.skipped.length} not added (your sections already cover them): {r.skipped.map((x) => <button key={x.id} title="Add this suggestion anyway (it replaces the overlap)" onClick={() => tracer.addSection({ ...x })}>+ {x.name} {clock(x.start)}</button>)}</>}
    <button className="x" onClick={() => tracer.dismissReconcile()} aria-label="Dismiss">×</button></div>;
}

// ───────────── Phase T3: Musical Layers and Rhythm & Groove ─────────────
const norm = (v: number[]): number[] => { if (!v.length) return v; const s = [...v].sort((a, b) => a - b); const lo = s[Math.floor(s.length * .1)], hi = s[Math.floor(s.length * .95)], span = Math.max(1e-6, hi - lo); return v.map((x) => Math.max(0, Math.min(1, (x - lo) / span))); };
const LAYER_COLOR: Record<LayerId, string> = { low: "#e0586c", kick: "#ff8a5c", mid: "#67c58f", high: "#e3c15a", drums: "#ff8a5c", bass: "#e0586c", vocals: "#c58bf0", instruments: "#6fa3d8" };

function NeedsAnalysis({ tracer, what }: { tracer: TrackTracer; what: string }) {
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState);
  return <div className="tt-empty"><div className="tt-card"><h3>{what}</h3><p>This view reads the bar grid and the curves from the structure analysis. Analyse the reference first.</p>
    <div className="tt-actions"><button className="primary" disabled={!tracer.canAnalyse() || !st.doc || !hasGrid(st.doc.grid) || !!st.analysis} onClick={() => void tracer.analyse()}>{st.analysis ? `ANALYSING… ${Math.round(st.analysis.progress * 100)}%` : "◎ ANALYSE NOW"}</button></div>
    {st.doc && !hasGrid(st.doc.grid) && <small>This reference has no beat grid yet — set BPM and downbeat in the inspector first.</small>}</div></div>;
}

function LayersView({ tracer, layout, setLayout }: { tracer: TrackTracer; layout: Layout; setLayout(l: Layout): void }) {
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const doc = st.doc; useTick(60);
  const a = doc?.analysis ?? null; const g = doc?.grid;
  const status = doc && g ? analysisStatus(a, { bpm: g.bpm, firstBeat: g.firstBeat, beatsPerBar: g.beatsPerBar || 4 }) : null;
  const zoom = layout.zoom; const width = Math.max(300, Math.ceil((doc?.duration ?? 0) * zoom));
  const layers = doc?.layers && a && doc.layers.gridKey === a.gridKey ? doc.layers : null;
  const series = useMemo(() => a ? [...bandLayers(a), ...(layers ? stemLayers(layers) : [])] : [], [a, layers]);
  const bar = a ? a.beat * a.beatsPerBar : 0; const rows = useMemo(() => a && doc ? sectionLayers(series, doc.sections, a.t0, bar) : [], [series, doc?.sections, a, bar]); // eslint-disable-line react-hooks/exhaustive-deps
  const scroller = useRef<HTMLDivElement>(null);
  if (!doc || !g) return <div className="tt-empty"><div className="tt-card"><p>Open a reference first.</p></div></div>;
  if (!a || !status || status.state === "stale-grid" || status.state === "outdated") return <NeedsAnalysis tracer={tracer} what={status?.state === "stale-grid" ? "The beat grid changed" : "Musical Layers"} />;
  const pos = tracer.position(); const timeAt = (e: { clientX: number }) => { const r = scroller.current!.getBoundingClientRect(); return Math.max(0, (e.clientX - r.left + scroller.current!.scrollLeft) / zoom); };
  const stemsOk = tracer.stemsAvailable(); const stale = doc.layers && !layers;
  return <div className="tt-structure tt-layers">
    <div className="tt-analysis" role="group" aria-label="Layer sources">
      <label>Zoom <input type="range" min="4" max="64" value={zoom} onChange={(e) => setLayout({ ...layout, zoom: +e.target.value })} /></label>
      <button disabled={!stemsOk || st.layersBusy} className={layers ? "on" : "primary"} title={stemsOk ? "Measure drums, bass, vocals and instruments from this track's separated STEMS (read-only)" : "Needs a complete STEMS render for this track in the library"} onClick={() => void tracer.measureStemLayers()}>{st.layersBusy ? "MEASURING…" : layers ? "↻ REMEASURE STEMS" : "◎ ADD STEM LAYERS"}</button>
      {!stemsOk && <small className="tt-heur">No separated stems for this track — showing frequency-band layers only. Separate it in the library (STEMS) to add drums / bass / vocals / instruments.</small>}
      {stale && <small className="tt-heur">The beat grid changed since the stem levels were measured — remeasure them.</small>}
      {st.layersError && <div className="tt-error soft" role="alert" onClick={() => tracer.clearLayersError()}>⚠ {st.layersError} ×</div>}
      <small className="tt-heur">Layers show <b>activity</b> by frequency region or stem — not recognised instruments. Bright = present, dim = quiet.</small>
    </div>
    <div className="tt-scroll" ref={scroller}><div className="tt-canvas" style={{ width }}>
      <div className="tt-ruler" style={{ height: RULER_H }} onPointerDown={(e) => tracer.seek(timeAt(e))}>{Array.from({ length: a.novelty.length }, (_, i) => <span key={i} className={i % 4 === 0 ? "major" : ""} style={{ left: (a.t0 + i * bar) * zoom }}>{i % (zoom < 10 ? 8 : zoom < 22 ? 4 : 1) === 0 ? i + 1 : ""}</span>)}</div>
      <div className="tt-strip ro" style={{ height: 26 }} onPointerDown={(e) => tracer.seek(timeAt(e))}>{doc.sections.filter((s) => s.review !== "rejected").map((s) => <div key={s.id} className={`tt-section${s.review === "suggested" ? " suggested" : ""}`} style={{ left: s.start * zoom, width: Math.max(4, (s.end - s.start) * zoom), background: `${colorFor(s)}${s.review === "suggested" ? "55" : "cc"}`, borderColor: colorFor(s) }}><span>{s.name}</span></div>)}</div>
      {series.map((l) => { const n = norm(l.values); return <div key={l.id} className="tt-layer" title={LAYER_INFO[l.id].hint} onPointerDown={(e) => tracer.seek(timeAt(e))}>
        <span className="tt-lane-label">{LAYER_INFO[l.id].label}</span>
        <svg width={width} height={30}>{n.map((v, i) => <rect key={i} x={(a.t0 + i * bar) * zoom} y={0} width={Math.max(1, bar * zoom - 1)} height={30} fill={LAYER_COLOR[l.id]} opacity={l.present[i] ? .25 + .75 * v : .06 + .1 * v} />)}</svg></div>; })}
      <i className="tt-playhead" style={{ left: pos * zoom }} />
    </div></div>
    <div className="tt-matrix" aria-label="Layers by section"><table><thead><tr><th>Section</th>{series.map((l) => <th key={l.id} title={LAYER_INFO[l.id].hint}>{LAYER_INFO[l.id].label}</th>)}<th>What changes</th></tr></thead><tbody>
      {rows.map((r) => { const ch = (flag: "enters" | "leaves") => r.rows.filter((x) => x[flag]).map((x) => LAYER_INFO[x.id].label.replace(" (stem)", "")); const en = ch("enters"), le = ch("leaves");
        return <tr key={r.sectionId} onClick={() => tracer.select(r.sectionId)} className={st.selectedSectionId === r.sectionId ? "sel" : ""}><td>{r.name}</td>{r.rows.map((x) => <td key={x.id} title={`${Math.round(x.share * 100)}% of the bars`}><span className={`tt-dot s${x.share >= .66 ? 3 : x.share >= .33 ? 2 : x.share > 0 ? 1 : 0}`} style={{ color: LAYER_COLOR[x.id] }}>{x.share >= .66 ? "●" : x.share >= .33 ? "◐" : x.share > 0 ? "◔" : "○"}</span>{x.enters ? <b className="in">▲</b> : x.leaves ? <b className="out">▼</b> : null}</td>)}
          <td className="tt-chg">{en.length ? <span className="in">+ {en.join(", ")}</span> : null} {le.length ? <span className="out">− {le.join(", ")}</span> : null}{!en.length && !le.length ? "—" : ""}</td></tr>; })}
      {!rows.length && <tr><td colSpan={series.length + 2}>Add or analyse sections to see what enters and leaves.</td></tr>}</tbody></table>
      <small>● present most of the section · ◐ about half · ○ absent. ▲ enters / ▼ leaves compared with the previous section. Use it to learn <i>when</i> an arrangement adds and removes elements — then make your own.</small></div>
  </div>;
}

function RhythmView({ tracer }: { tracer: TrackTracer }) {
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const doc = st.doc; const g = doc?.grid;
  const [pick, setPick] = useState("playhead"); const [bars, setBars] = useState(4); const [source, setSource] = useState<"mix" | "drums">("mix"); useTick(250);
  if (!doc || !g) return <div className="tt-empty"><div className="tt-card"><p>Open a reference first.</p></div></div>;
  if (!hasGrid(g)) return <div className="tt-empty"><div className="tt-card"><h3>Rhythm &amp; Groove</h3><p>The groove is read on 16th-note steps of the beat grid. Set BPM and downbeat in the inspector first.</p></div></div>;
  const len = barLength(g); const t0 = ((g.firstBeat % len) + len) % len; const sel = doc.sections.find((s) => s.id === pick);
  const startBar = sel ? Math.max(0, Math.round((sel.start - t0) / len)) : Math.max(0, Math.floor((tracer.position() - t0) / len + 1e-6));
  const stemsOk = tracer.stemsAvailable(); const gr = st.groove; const res = gr?.result; const per = res?.stepsPerBar ?? 16;
  return <div className="tt-rhythm">
    <div className="tt-card">
      <h3>RHYTHM &amp; GROOVE</h3>
      <div className="tt-actions">
        <label>Read <select value={pick} onChange={(e) => { setPick(e.target.value); const s = doc.sections.find((x) => x.id === e.target.value); if (s) setBars(Math.max(1, Math.min(MAX_GROOVE_BARS, Math.round((s.end - s.start) / len)))); }}><option value="playhead">from the playhead</option>{doc.sections.filter((s) => s.review !== "rejected").map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Bars <select value={bars} onChange={(e) => setBars(+e.target.value)}>{[1, 2, 4, 8, 16].map((n) => <option key={n}>{n}</option>)}</select></label>
        <label>From <select value={source} onChange={(e) => setSource(e.target.value as "mix" | "drums")}><option value="mix">the full mix</option><option value="drums" disabled={!stemsOk}>the drums stem{stemsOk ? "" : " (no stems)"}</option></select></label>
        <button className="primary" disabled={st.grooveBusy} onClick={() => void tracer.readGroove(startBar, bars, source)}>{st.grooveBusy ? "READING…" : "◎ READ GROOVE"}</button>
      </div>
      <small className="tt-heur">Starts at bar {startBar + 1}. Rows are frequency regions (kick / snare-clap / hats), read as onsets on 16th steps — not recognised drum hits. The drums stem is cleaner than the mix.</small>
      {st.layersError && <div className="tt-error soft" role="alert" onClick={() => tracer.clearLayersError()}>⚠ {st.layersError} ×</div>}
    </div>
    {res && gr && <div className="tt-card">
      <h3>BARS {gr.startBar + 1}–{gr.startBar + gr.bars} · {gr.source === "drums" ? "drums stem" : "full mix"}</h3>
      <div className="tt-stats"><span>Swing: <b>{swingLabel(res.swing)}</b>{res.swing !== null ? ` (${res.swing > 0 ? "+" : ""}${Math.round(res.swing * 100)}% of a 16th)` : ""}</span><span>Repetition: <b>{Math.round(res.repetition * 100)}%</b> {res.repetition > .93 ? "— a tight loop" : res.repetition > .8 ? "— mostly the same bar" : "— the pattern changes"}</span></div>
      <div className="tt-steps" style={{ ["--steps" as string]: per }}>
        <div className="tt-stephead"><span />{Array.from({ length: per }, (_, s) => <em key={s} className={s % 4 === 0 ? "beat" : ""}>{s % 4 === 0 ? s / 4 + 1 : s % 2 === 0 ? "&" : ""}</em>)}</div>
        {GROOVE_LANES.map((l) => <div key={l.id} className="tt-steprow"><span>{l.label}</span>{res.average[l.id].map((v, s) => <i key={s} className={s % 4 === 0 ? "beat" : ""} style={{ background: LAYER_COLOR[l.id === "low" ? "low" : l.id === "mid" ? "mid" : "high"], opacity: .07 + .93 * v }} title={`${l.label} · step ${s + 1} · ${Math.round(v * 100)}%`} />)}</div>)}
      </div>
      <small>Average bar. Below: each bar (kick / snare-clap / hats), to see where the pattern changes.</small>
      <div className="tt-bars">{Array.from({ length: res.bars }, (_, b) => <div key={b} className="tt-minibar" title={`Bar ${res.startBar + b + 1}`}><b>{res.startBar + b + 1}</b>{GROOVE_LANES.map((l) => <div key={l.id} className="tt-minirow" style={{ ["--steps" as string]: per }}>{res.lanes[l.id].slice(b * per, (b + 1) * per).map((v, s) => <i key={s} style={{ background: LAYER_COLOR[l.id === "low" ? "low" : l.id === "mid" ? "mid" : "high"], opacity: .07 + .93 * v }} />)}</div>)}</div>)}</div>
      <div className="tt-actions"><button onClick={() => { tracer.loopRange(t0 + gr.startBar * len, t0 + (gr.startBar + gr.bars) * len); tracer.seek(t0 + gr.startBar * len); }}>LOOP THESE BARS</button><button onClick={() => tracer.clearLoop()}>LOOP OFF</button></div>
      <small>Listen to the loop and compare it with the grid. Recreate the feel with your <b>own</b> sounds — copy the idea of the groove, not the recording.</small>
    </div>}
    {!res && <div className="tt-card"><p>Choose a section (or the playhead) and press <b>READ GROOVE</b>. A typical house loop shows kick on every beat, clap on 2 and 4 and hats between.</p></div>}
  </div>;
}

function Structure({ tracer, layout, setLayout, onError }: { tracer: TrackTracer; layout: Layout; setLayout(l: Layout): void; onError(e: unknown): void }) {
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const doc = st.doc; const scroller = useRef<HTMLDivElement>(null); useTick(60);
  const zoom = layout.zoom; const wave = tracer.waveform(); const width = Math.max(300, Math.ceil((doc?.duration ?? 0) * zoom));
  const path = useMemo(() => wave ? wavePath(wave.peaks, wave.rate, zoom, width) : "", [wave, zoom, width]);
  const [draft, setDraft] = useState<{ a: number; b: number } | null>(null);
  const timeAt = (e: { clientX: number }) => { const r = scroller.current!.getBoundingClientRect(); return Math.max(0, (e.clientX - r.left + scroller.current!.scrollLeft) / zoom); };
  const g = doc?.grid;
  // Follow the playhead while playing.
  const pos = tracer.position();
  useEffect(() => { const el = scroller.current; if (!el || !st.playing) return; const x = pos * zoom; if (x < el.scrollLeft + 20 || x > el.scrollLeft + el.clientWidth - 60) el.scrollLeft = Math.max(0, x - 80); }, [pos, st.playing, zoom]);
  if (!doc || !g) return <div className="tt-empty"><div className="tt-card"><p>Open a reference first (Overview, or pick one on the left).</p></div></div>;
  const bars = hasGrid(g) ? Array.from({ length: Math.ceil((doc.duration - g.firstBeat) / barLength(g)) + 2 }, (_, i) => i) : [];
  const snap = (t: number, e?: { shiftKey: boolean }) => snapTime(g, layout.snap, t, !!e?.shiftKey);
  const sel = doc.sections.find((s) => s.id === st.selectedSectionId) ?? null;
  const drawStart = (e: React.PointerEvent) => {
    if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); const a = snap(timeAt(e), e); setDraft({ a, b: a });
    const el = e.currentTarget as HTMLElement;
    const move = (ev: PointerEvent) => setDraft({ a, b: snap(timeAt(ev), ev) });
    const up = (ev: PointerEvent) => { el.removeEventListener("pointermove", move); const b = snap(timeAt(ev), ev); setDraft(null);
      if (Math.abs(b - a) < .05) { tracer.select(null); tracer.seek(Math.min(a, doc.duration)); return; }
      const type: SectionType = "custom"; tracer.addSection(newSection(Math.min(a, b), Math.max(a, b), type, "Section")); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up, { once: true });
  };
  const dragEdge = (s: ReferenceSection, edge: "start" | "end") => (e: React.PointerEvent) => {
    e.stopPropagation(); if (e.button !== 0) return; const el = e.currentTarget as HTMLElement; el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => tracer.moveBoundary(s.id, edge, snap(timeAt(ev), ev), false);
    const up = (ev: PointerEvent) => { el.removeEventListener("pointermove", move); tracer.moveBoundary(s.id, edge, snap(timeAt(ev), ev), true); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up, { once: true });
  };
  const loopOn = st.loop.mode !== "off";
  const status = analysisStatus(doc.analysis, { bpm: g.bpm, firstBeat: g.firstBeat, beatsPerBar: g.beatsPerBar || 4 });
  return <div className="tt-structure">
    <AnalysisBar tracer={tracer} layout={layout} setLayout={setLayout} />
    {layout.map && doc.analysis && <SimilarityMap analysis={doc.analysis} onSeek={(t) => tracer.seek(t)} />}
    <div className="tt-tools">
      <label>Zoom <input type="range" min="4" max="64" value={zoom} onChange={(e) => setLayout({ ...layout, zoom: +e.target.value })} /></label>
      <label title="Section edges snap to this grid. Hold Shift while dragging for free placement.">Snap <select value={layout.snap} onChange={(e) => setLayout({ ...layout, snap: e.target.value as SnapMode })}>{SNAP_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
      <span className="tt-sep" />
      <button onClick={() => tracer.jump(-1, "section")} title="Previous section">⏮ SECTION</button><button onClick={() => tracer.jump(1, "section")} title="Next section">SECTION ⏭</button>
      <button onClick={() => tracer.jump(-1, "phrase")} title="Previous 8-bar phrase">◀ 8 BARS</button><button onClick={() => tracer.jump(1, "phrase")} title="Next 8-bar phrase">8 BARS ▶</button>
      <span className="tt-sep" />
      <button disabled={!sel} className={loopOn && st.loop.mode === "section" ? "on" : ""} onClick={() => tracer.loopSection(sel?.id ?? null)} title="Loop the selected section">LOOP SECTION</button>
      {[2, 4, 8, 16].map((n) => <button key={n} disabled={!hasGrid(g)} className={loopOn && st.loop.mode === "bars" && Math.abs(st.loop.end - st.loop.start - n * barLength(g)) < .01 ? "on" : ""} onClick={() => { try { tracer.loopBars(n); } catch (x) { onError(x); } }} title={`Loop ${n} bars from the current bar`}>{n}</button>)}
      <button disabled={!loopOn} onClick={() => tracer.clearLoop()}>LOOP OFF</button>
      <span className="tt-sep" />
      <button disabled={!st.undoAvailable} onClick={() => tracer.undo()} title="Undo (Ctrl+Z)">↶</button><button disabled={!st.redoAvailable} onClick={() => tracer.redo()} title="Redo (Ctrl+Shift+Z)">↷</button>
      <span className="tt-pos">{barBeatLabel(g, pos)} · {clock(pos)}</span>
    </div>
    <div className="tt-scroll" ref={scroller}>
      <div className="tt-canvas" style={{ width }}>
        <div className="tt-ruler" style={{ height: RULER_H }} onPointerDown={(e) => { tracer.seek(timeAt(e)); }}>
          {bars.map((i) => { const x = (g.firstBeat + i * barLength(g)) * zoom; return <span key={i} className={i % 4 === 0 ? "major" : ""} style={{ left: x }}>{(i % (zoom < 10 ? 8 : zoom < 22 ? 4 : 1) === 0) ? i + 1 : ""}</span>; })}
          {!hasGrid(g) && <em>No beat grid — set BPM and downbeat under Grid on the right</em>}
        </div>
        <div className="tt-strip" style={{ height: STRIP_H }} onPointerDown={drawStart} title="Drag to create a section. Click to move the playhead.">
          {doc.sections.map((s) => <div key={s.id} className={`tt-section${s.id === st.selectedSectionId ? " selected" : ""}${s.review === "suggested" ? " suggested" : ""}${s.review === "rejected" ? " rejected" : ""}`} style={{ left: s.start * zoom, width: Math.max(4, (s.end - s.start) * zoom), background: `${colorFor(s)}${s.review === "suggested" ? "55" : "cc"}`, borderColor: colorFor(s) }} onPointerDown={(e) => { e.stopPropagation(); tracer.select(s.id); }} onDoubleClick={() => tracer.loopSection(s.id)}>
            <i className="tt-edge l" onPointerDown={dragEdge(s, "start")} /><span>{s.group && s.origin === "detected" ? `${s.group} · ` : ""}{s.name}{hasGrid(g) ? ` · ${(barsOf(g, s) ?? 0).toFixed(barsOf(g, s)! % 1 < .05 || barsOf(g, s)! % 1 > .95 ? 0 : 1)} bars` : ""}</span><i className="tt-edge r" onPointerDown={dragEdge(s, "end")} />
          </div>)}
          {draft && <div className="tt-section draft" style={{ left: Math.min(draft.a, draft.b) * zoom, width: Math.abs(draft.b - draft.a) * zoom }} />}
        </div>
        <div className="tt-wave" style={{ height: WAVE_H }} onPointerDown={(e) => tracer.seek(timeAt(e))}>
          <svg width={width} height={WAVE_H}>{path ? <path d={path} /> : null}</svg>
          {hasGrid(g) && bars.map((i) => <b key={i} className={`tt-barline${i % 4 === 0 ? " major" : ""}`} style={{ left: (g.firstBeat + i * barLength(g)) * zoom }} />)}
          {doc.sections.filter((s) => s.id === st.selectedSectionId).map((s) => <u key={s.id} className="tt-selband" style={{ left: s.start * zoom, width: (s.end - s.start) * zoom }} />)}
          {loopOn && <u className="tt-loopband" style={{ left: st.loop.start * zoom, width: (st.loop.end - st.loop.start) * zoom }} />}
          {st.source !== "ready" && <p className="tt-nowave">{st.source === "loading" ? "Loading the reference…" : "Reference audio unavailable — the saved section map is shown without a waveform."}</p>}
        </div>
        {layout.lanes && doc.analysis && status.state !== "stale-grid" && <Lanes analysis={doc.analysis} sections={doc.sections} zoom={zoom} width={width} />}
        <i className="tt-playhead" style={{ left: pos * zoom }} />
        {hasGrid(g) && sectionAt(doc.sections, pos) && <small className="tt-now" style={{ left: pos * zoom + 6 }}>{sectionAt(doc.sections, pos)!.name}</small>}
      </div>
    </div>
  </div>;
}

function Inspector({ tracer }: { tracer: TrackTracer }) {
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const doc = st.doc; const sel = doc?.sections.find((s) => s.id === st.selectedSectionId) ?? null;
  if (!doc) return <div className="tt-inspector"><h4>INSPECTOR</h4><p className="tt-none">Open a reference.</p></div>;
  const g = doc.grid; const pos = tracer.position();
  const barField = (label: string, value: number, apply: (t: number) => void) => <label>{label} <input type="number" step=".25" disabled={!hasGrid(g)} value={hasGrid(g) ? +barAt(g, value).toFixed(2) : 0} onChange={(e) => { const t = timeOfBar(g, +e.target.value); if (Number.isFinite(t)) apply(Math.max(0, Math.min(doc.duration, t))); }} /></label>;
  return <div className="tt-inspector">
    <h4>SECTION</h4>
    {sel ? <>
      <label>Name <input value={sel.name} onChange={(e) => tracer.updateSection(sel.id, { name: e.target.value }, "Section renamed")} /></label>
      <label>Type <select value={sel.type} onChange={(e) => tracer.updateSection(sel.id, { type: e.target.value as SectionType, name: sel.name === sectionLabel(sel.type) || sel.name === "Section" ? sectionLabel(e.target.value as SectionType) : sel.name }, "Section type changed")}>{SECTION_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
      <div className="tt-two">{barField("Start bar", sel.start, (t) => tracer.moveBoundary(sel.id, "start", t, true))}{barField("End bar", sel.end, (t) => tracer.moveBoundary(sel.id, "end", t, true))}</div>
      <small>{clock(sel.start)} – {clock(sel.end)} · {hasGrid(g) ? `${(barsOf(g, sel) ?? 0).toFixed(2)} bars` : "no grid"} · {sel.origin === "user" ? "drawn by you" : `suggested by analysis`} · {sel.review}</small>
      {sel.origin === "detected" && <div className="tt-why"><small><b>{Math.round((sel.confidence ?? 0) * 100)}% heuristic confidence</b> · {sel.provenance ?? "analysis"}{sel.group ? ` · sounds like group ${sel.group}` : ""}</small>{sel.reasons?.length ? <ul>{sel.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}<small>This is a guess from level, low-end and repetition — not a measured fact. Edit it freely; your edits are never overwritten by a re-analysis.</small></div>}
      <label>Colour <input type="color" value={colorFor(sel)} onChange={(e) => tracer.updateSection(sel.id, { color: e.target.value }, "Section colour changed")} /></label>
      <label>Notes <textarea rows={3} value={sel.notes} onChange={(e) => tracer.updateSection(sel.id, { notes: e.target.value }, "Section notes")} placeholder="What happens here? Which elements enter or leave?" /></label>
      <div className="tt-btns"><button onClick={() => tracer.splitSection(sel.id, pos)} disabled={pos <= sel.start + .05 || pos >= sel.end - .05} title="Split at the playhead">SPLIT AT PLAYHEAD</button><button onClick={() => tracer.mergeSection(sel.id)} title="Merge with the next section">MERGE NEXT</button>
        {sel.review === "suggested" && <><button onClick={() => tracer.confirmSection(sel.id, "confirmed")}>✓ CONFIRM</button><button onClick={() => tracer.confirmSection(sel.id, "rejected")}>✕ REJECT</button></>}
        <button className="danger" onClick={() => tracer.removeSection(sel.id)}>DELETE</button></div>
    </> : <p className="tt-none">Drag across the section strip to create a section, or click one to edit it.</p>}
    <h4>GRID <small>{g.source === "manual" ? "set by hand" : g.source === "none" ? "none" : "from the library"}</small></h4>
    <div className="tt-two"><label>BPM <input type="number" step=".01" min="20" max="400" value={hasGrid(g) ? +g.bpm.toFixed(3) : ""} placeholder="—" onChange={(e) => { const v = +e.target.value; if (v >= 20 && v <= 400) tracer.setGrid({ bpm: v }); }} /></label><label>Beats / bar <input type="number" min="2" max="12" value={g.beatsPerBar} onChange={(e) => tracer.setGrid({ beatsPerBar: Math.max(2, Math.min(12, Math.round(+e.target.value) || 4)) })} /></label></div>
    <div className="tt-btns"><button disabled={!hasGrid(g)} onClick={() => tracer.scaleBpm(.5)}>÷2</button><button disabled={!hasGrid(g)} onClick={() => tracer.scaleBpm(2)}>×2</button><button onClick={() => tracer.setGrid({ firstBeat: pos, bpm: hasGrid(g) ? g.bpm : doc.libraryBpm ?? 120 })} title="Make the playhead the first beat of bar 1">⇥ DOWNBEAT HERE</button><button onClick={() => tracer.resetGrid()} title="Go back to the library's grid">RESET</button></div>
    <h4>ALIGNMENT <small>reference → production</small></h4>
    <label title="Project time at which the start of the reference plays. Use it to line the reference up with your own bars.">Offset (s) <input type="number" step=".01" value={doc.offset} onChange={(e) => tracer.setOffset(+e.target.value || 0)} /></label>
    <div className="tt-btns"><button onClick={() => tracer.setOffset(doc.offset - .01)}>−10 ms</button><button onClick={() => tracer.setOffset(doc.offset + .01)}>+10 ms</button>{hasGrid(g) && <><button onClick={() => tracer.setOffset(doc.offset - beatLength(g) / 4)}>−1/16</button><button onClick={() => tracer.setOffset(doc.offset + beatLength(g) / 4)}>+1/16</button></>}<button onClick={() => tracer.setOffset(0)}>0</button></div>
    <small>{st.synced ? "SYNC is on: the reference starts with the arrangement." : "SYNC is off: the reference plays on its own transport."}</small>
  </div>;
}

function TransportBar({ tracer, layout, setLayout, onError }: { tracer: TrackTracer; layout: Layout; setLayout(l: Layout): void; onError(e: unknown): void }) {
  const st = useSyncExternalStore(tracer.subscribe, tracer.getState); const app = useApp(); const prod = useSyncExternalStore(app.production.subscribe, app.production.getState); const doc = st.doc;
  const playing = st.synced ? prod.playing : st.playing; const ready = st.source === "ready";
  return <div className="tt-transport" role="toolbar" aria-label="Reference transport">
    <button className={playing ? "on" : ""} disabled={!ready} onClick={() => tracer.toggle().catch(onError)} title={st.synced ? "Play / pause the arrangement and the reference together (Space)" : "Play / pause the reference only (Space)"}>{playing ? "❚❚" : "▶"}</button>
    <button disabled={!ready} onClick={() => tracer.stop()} title="Stop">■</button>
    <button className={st.synced ? "on" : ""} aria-pressed={st.synced} onClick={() => tracer.setSynced(!st.synced)} title="SYNC: play the reference together with the production arrangement, aligned by the Offset">SYNC</button>
    <span className="tt-sep" />
    <div className="tt-listen" role="group" aria-label="What you hear">
      {(["reference", "both", "production"] as const).map((m) => <button key={m} className={st.listen === m ? "on" : ""} aria-pressed={st.listen === m} onClick={() => tracer.setListen(m)}>{m === "reference" ? "REFERENCE" : m === "both" ? "BOTH" : "PRODUCTION"}</button>)}
      <button disabled={!ready} onClick={() => tracer.toggleAB()} title="Instantly swap between the reference and your production">A/B ⇄</button>
    </div>
    <span className={`tt-badge ${st.listen}`} aria-live="polite">{st.listen === "reference" ? "LISTENING: REFERENCE" : st.listen === "production" ? "LISTENING: YOUR PRODUCTION" : "REFERENCE + PRODUCTION"}</span>
    <span className="tt-sep" />
    <label className="tt-gain" title="Reference level (default −8 dB). Monitoring only — it never changes your mix."><span>REF</span><input type="range" min={REFERENCE_MIN_DB} max={REFERENCE_MAX_DB} step=".5" value={st.gainDb} onChange={(e) => tracer.setGainDb(+e.target.value)} /><b>{st.gainDb > 0 ? "+" : ""}{st.gainDb.toFixed(1)} dB</b></label>
    <button className={st.muted ? "on" : ""} onClick={() => tracer.setMuted(!st.muted)} title="Mute the reference">M</button>
    <span className="tt-grow" />
    <button className={layout.left ? "on" : ""} onClick={() => setLayout({ ...layout, left: !layout.left })} title="Show or hide the reference list">LIBRARY</button>
    <button className={layout.right ? "on" : ""} onClick={() => setLayout({ ...layout, right: !layout.right })} title="Show or hide the inspector">INSPECTOR</button>
    <button className={layout.full ? "on" : ""} onClick={() => setLayout({ ...layout, full: !layout.full })} title="Give the timeline the whole workspace">⤢ FULL</button>
    {doc && <span className="tt-title" title={`${doc.artist} — ${doc.title}`}>{doc.title}</span>}
  </div>;
}

export function TrackTracerWorkspace() {
  const app = useApp(); const tracer = app.tracer; const st = useSyncExternalStore(tracer.subscribe, tracer.getState);
  const [layout, setLayoutState] = useState<Layout>(readLayout); const setLayout = useCallback((l: Layout) => { setLayoutState(l); try { localStorage.setItem(PREF_KEY, JSON.stringify(l)); } catch { /* storage unavailable */ } }, []);
  const onError = useCallback((e: unknown) => tracer.reportError(e), [tracer]);
  // Tracer keys stand down the arrangement's shortcuts while this tab is open (Space plays the reference / both, Ctrl+Z undoes the map).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (typing(e.target)) return; const consume = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.code === "Space" && !e.ctrlKey && !e.metaKey && !e.altKey) { consume(); if (!e.repeat) void tracer.toggle().catch(onError); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { consume(); e.shiftKey ? tracer.redo() : tracer.undo(); }
      if (e.key === "Delete" && tracer.getState().selectedSectionId) { consume(); tracer.removeSection(tracer.getState().selectedSectionId!); }
    };
    const up = (e: KeyboardEvent) => { if (!typing(e.target) && e.code === "Space") { e.preventDefault(); e.stopPropagation(); } };
    window.addEventListener("keydown", key, true); window.addEventListener("keyup", up, true);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("keyup", up, true); };
  }, [tracer, onError]);
  // A reference that is playing on its own stops when the user leaves the tab (a synced one follows the arrangement).
  useEffect(() => () => { if (!tracer.getState().synced && tracer.getState().playing) tracer.pause(); }, [tracer]);
  // "Create Production from Reference…" in the library menu: once the reference is open, ask before replacing the project.
  useEffect(() => {
    const doc = st.doc; if (!doc || st.source !== "ready" || !tracer.consumeCreateRequest()) return;
    if (!window.confirm(`Create a new production from “${doc.title}”?\n\nThe current project is replaced. You can bring it back with Undo in the Arrangement.`)) return;
    try { tracer.createProduction({ matchTempo: hasGrid(doc.grid) && window.confirm(`Also set the new project's tempo to ${doc.grid.bpm.toFixed(2)} BPM?`) }); } catch (e) { onError(e); }
  }, [st.doc?.id, st.source, tracer, onError]); // eslint-disable-line react-hooks/exhaustive-deps
  const view = layout.view;
  return <section className={`track-tracer${layout.full ? " full" : ""}${layout.left ? "" : " no-left"}${layout.right ? "" : " no-right"}`} aria-label="Track Tracer">
    <TransportBar tracer={tracer} layout={layout} setLayout={setLayout} onError={onError} />
    <nav className="tt-views" aria-label="Track Tracer views">{VIEWS.map((v) => <button key={v.id} className={view === v.id ? "active" : ""} aria-current={view === v.id ? "page" : undefined} disabled={!!v.phase} title={v.phase ? `Planned for Phase ${v.phase}` : v.label} onClick={() => setLayout({ ...layout, view: v.id })}>{v.label}{v.phase && <em>{v.phase}</em>}</button>)}</nav>
    <div className="tt-errors">{st.error && <div className="tt-error" role="alert" onClick={() => tracer.clearError()}>⚠ {st.error} ×</div>}
    {st.sourceError && st.doc && <div className="tt-error soft">⚠ {st.sourceError}</div>}</div>
    {layout.left && !layout.full && <aside className="tt-left"><ReferencePicker tracer={tracer} onError={onError} /></aside>}
    <div className="tt-main" onDragOver={(e) => { if (e.dataTransfer.types.includes(TRACK_MIME)) e.preventDefault(); }} onDrop={(e) => { const raw = e.dataTransfer.getData(TRACK_MIME); if (!raw) return; e.preventDefault(); try { const t = JSON.parse(raw) as TrackInfo; if (t.source !== "local") throw new Error("Only local files can be used as a reference"); void tracer.open(t).catch(onError); } catch (x) { onError(x); } }}>
      {view === "overview" ? <Overview tracer={tracer} onError={onError} /> : view === "layers" ? <LayersView tracer={tracer} layout={layout} setLayout={setLayout} /> : view === "rhythm" ? <RhythmView tracer={tracer} /> : view === "builder" ? <BuilderView tracer={tracer} onError={onError} /> : view === "coach" ? <CoachView tracer={tracer} onError={onError} go={(v) => setLayout({ ...layout, view: v as View })} /> : view === "templates" ? <TemplatesView tracer={tracer} onError={onError} go={(v) => setLayout({ ...layout, view: v as View })} /> : view === "refs" ? <ReferencesView tracer={tracer} onError={onError} go={(v) => setLayout({ ...layout, view: v as View })} /> : <Structure tracer={tracer} layout={layout} setLayout={setLayout} onError={onError} />}
    </div>
    {layout.right && !layout.full && <aside className="tt-right"><Inspector tracer={tracer} /></aside>}
    <footer className="tt-status">{st.message}{st.doc ? ` · ${st.doc.sections.length} section${st.doc.sections.length === 1 ? "" : "s"}` : ""} · The reference is never exported or recorded.</footer>
  </section>;
}
