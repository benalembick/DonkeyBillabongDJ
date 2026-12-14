/** Analyse tab: choose a scope and configuration, run a background classification job, watch it, and open the results. */
import { useEffect, useMemo, useState } from "react";
import { AssistantJobs } from "../../library/assistant/jobs";
import { externalAllowed, useAssistantSettings } from "../../library/assistant/settings";
import { ALL_FIELDS, defaultJobConfig, FIELD_LABEL, type AssistantField, type ClassifyMode, type Depth, type JobConfig } from "../../library/assistant/types";
import { filterTracks } from "../../library/query/evaluate";
import { emptyQuery, type Condition, type Query } from "../../library/query/model";
import { useApp, useLibraryState } from "../context";
import { useCollections } from "../CollectionPanel";
import { usePlaylists } from "../PlaylistPanel";
import { useAssistantRevision, useAssistantService, useHealth, type AssistantRequest, type AssistantTab } from "./assistantHooks";
import { pct } from "./AssistantCommon";
import { useQueryContext } from "./smartHooks";

const MODES: { id: ClassifyMode; label: string; hint: string }[] = [
  { id: "fill-missing", label: "Fill missing fields only", hint: "Default. Never suggests over a value that is already there." },
  { id: "improve", label: "Suggest improvements to existing fields", hint: "Also proposes changes to filled fields. Values you set are flagged as protected and need explicit confirmation." },
  { id: "low-confidence", label: "Reanalyse low-confidence fields", hint: "Fields that came from analysis or AI and that you have not verified." },
  { id: "selected", label: "Reanalyse selected fields", hint: "Only the fields ticked below, whether filled or not." },
];
const FIELD_GROUPS: { title: string; fields: AssistantField[] }[] = [
  { title: "Core", fields: ["genre", "year", "energy", "trackVersion"] },
  { title: "Performance", fields: ["danceability", "familiarity", "singalong"] },
  { title: "Tags", fields: ["tag:subgenre", "tag:mood", "tag:set", "tag:audience", "tag:occasion", "tag:characteristic"] },
  { title: "Content", fields: ["contentStatus", "familyAdvice"] },
];
const missingCond = (f: AssistantField): Condition | null => ({ genre: { field: "genre", operator: "isEmpty" }, year: { field: "year", operator: "isUnknown" }, energy: { field: "energy", operator: "isUnknown" }, danceability: { field: "danceability", operator: "isUnknown" }, familiarity: { field: "familiarity", operator: "isUnknown" }, singalong: { field: "singalong", operator: "isUnknown" },
  "tag:mood": { field: "mood", operator: "isEmpty" }, "tag:set": { field: "setSuitability", operator: "isEmpty" }, "tag:audience": { field: "audience", operator: "isEmpty" }, "tag:occasion": { field: "occasion", operator: "isEmpty" }, "tag:characteristic": { field: "characteristic", operator: "isEmpty" }, "tag:subgenre": { field: "subgenre", operator: "isEmpty" }, trackVersion: { field: "trackVersion", operator: "isEmpty" }, contentStatus: { field: "contentStatus", operator: "equals", value: "unverified" } } as Record<string, Condition>)[f] ?? null;

export function AssistantAnalyse({ preset, onTab }: { preset: AssistantRequest | null; onTab: (t: AssistantTab) => void }) {
  const a = useAssistantService(), s = useAssistantSettings(), { tracks } = useLibraryState(), ctx = useQueryContext(), { collections } = useCollections(), { playlists } = usePlaylists(), { health } = useHealth();
  useAssistantRevision();
  const hasPreset = !!preset?.refs?.length;
  const [scope, setScope] = useState<string>(hasPreset ? "preset" : "uncategorised");
  const [cfg, setCfg] = useState<JobConfig>(() => ({ ...defaultJobConfig(), mode: preset?.mode ?? "fill-missing", fields: preset?.fields?.length ? preset.fields : [...ALL_FIELDS] }));
  const [reanalyse, setReanalyse] = useState(false), [force, setForce] = useState(false), [showConsent, setShowConsent] = useState(false), [errorsOpen, setErrorsOpen] = useState(false);
  useEffect(() => { if (preset?.refs?.length) { setScope("preset"); setCfg((c) => ({ ...c, mode: preset.mode ?? c.mode, fields: preset.fields?.length ? preset.fields : c.fields })); } }, [preset]);

  const job = a.jobs.active() ?? (a.jobs.current() && ["running", "paused", "interrupted"].includes(a.jobs.current()!.status) ? a.jobs.current() : null);
  const last = a.jobs.current();
  const refs = useMemo(() => {
    const q = (c: Condition[], op: Query["operator"] = "AND"): Query => ({ ...emptyQuery(), operator: op, conditions: c });
    const run = (query: Query) => filterTracks(query, tracks, ctx).map((t) => t.ref);
    if (scope === "preset") return preset?.refs ?? [];
    if (scope === "all") return tracks.map((t) => t.ref);
    if (scope === "uncategorised") return run(q([{ field: "tags", operator: "isEmpty" }, { field: "genre", operator: "isEmpty" }]));
    if (scope === "missing") { const cs = cfg.fields.map(missingCond).filter((c): c is Condition => !!c); return cs.length ? run(q(cs, "OR")) : []; }
    if (scope === "recent") return run(q([{ field: "dateAdded", operator: "withinDays", value: 30 }]));
    if (scope === "unreviewed") return run(q([{ field: "reviewStatus", operator: "equals", value: "unreviewed" }]));
    if (scope === "lowconf") return health.items.find((i) => i.id === "low-confidence")?.refs ?? [];
    if (scope.startsWith("crate:")) { const id = scope.slice(6); return [...(ctx.members(id) ?? [])]; }
    if (scope.startsWith("playlist:")) return [...(ctx.members(scope.slice(9)) ?? [])];
    return [];
  }, [scope, tracks, ctx, cfg.fields, preset, health]);

  const provider = a.provider(), aiSelected = cfg.sources.ai, networked = !!provider && provider.remote;
  const gate = provider ? externalAllowed(s, provider.id !== "simulated") : { ok: false, reason: "No provider selected in Settings." };
  const limited = aiSelected && provider ? Math.max(0, refs.length - s.maxTracksPerJob) : 0;
  const setDepth = (d: Depth) => setCfg((c) => ({ ...c, depth: d, sources: d === "quick" ? { ...c.sources, ai: false, enrichment: undefined } : d === "enhanced" ? { ...c.sources, ai: !!provider } : c.sources }));
  const toggleField = (f: AssistantField) => setCfg((c) => ({ ...c, fields: c.fields.includes(f) ? c.fields.filter((x) => x !== f) : [...c.fields, f] }));
  const scopeLabel = scope === "preset" ? preset?.label ?? "Selected tracks" : scope.startsWith("crate:") ? collections.find((c) => c.id === scope.slice(6))?.name ?? "Crate" : scope.startsWith("playlist:") ? playlists.find((p) => p.id === scope.slice(9))?.name ?? "Playlist" : ({ all: "Entire library", uncategorised: "Uncategorised tracks", missing: "Tracks missing the selected fields", recent: "Recently added (30 days)", unreviewed: "Unreviewed tracks", lowconf: "Low-confidence tracks" } as Record<string, string>)[scope] ?? scope;

  const start = (consented = false) => {
    if (aiSelected && provider && !gate.ok && !consented) { setShowConsent(true); return; }
    const config: JobConfig = { ...cfg, scopeLabel, provider: aiSelected && provider ? provider.id : "local", model: aiSelected && provider ? provider.model : "local-rules-1", mode: cfg.mode };
    a.jobs.force = force || reanalyse; a.jobs.reanalyse = reanalyse;
    const { job: j } = a.jobs.create(refs, config);
    void a.jobs.start(j.id);
  };
  const running = job?.status === "running";
  const eta = job ? AssistantJobs.eta(job) : null;
  const fmtEta = (sec: number) => (sec < 90 ? `${sec}s` : `${Math.round(sec / 60)} min`);

  return (
    <div className="ai-analyse">
      <section className="ai-card"><h3>1 · Choose what to analyse</h3>
        <label>Scope<select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Analysis scope" disabled={running}>
          {hasPreset && <option value="preset">{preset?.label ?? "Selected tracks"} ({preset!.refs!.length.toLocaleString()})</option>}
          <option value="uncategorised">Uncategorised tracks (no tags, no genre)</option><option value="missing">Tracks missing the selected fields</option><option value="lowconf">Tracks with low-confidence classifications</option>
          <option value="unreviewed">Unreviewed tracks</option><option value="recent">Recently imported (last 30 days)</option><option value="all">The entire library</option>
          {collections.filter((c) => c.kind === "crate" && c.smart?.placement !== "search").length > 0 && <optgroup label="Crates">{collections.filter((c) => c.kind === "crate" && c.smart?.placement !== "search").map((c) => <option key={c.id} value={`crate:${c.id}`}>{c.smart ? "⚡ " : "▣ "}{c.name}</option>)}</optgroup>}
          {playlists.length > 0 && <optgroup label="Playlists">{playlists.map((p) => <option key={p.id} value={`playlist:${p.id}`}>▤ {p.name}</option>)}</optgroup>}</select></label>
        <p className="hint"><b>{refs.length.toLocaleString()}</b> tracks in scope. Tracks already analysed with the same evidence and settings are skipped automatically.{limited > 0 && <span className="warn"> The AI step will only send the first {s.maxTracksPerJob.toLocaleString()} (your per-job limit); the other {limited.toLocaleString()} get local rules only.</span>}</p>
        <fieldset className="ai-modes"><legend>What may be suggested</legend>
          {MODES.map((m) => <label key={m.id} className="ai-radio" title={m.hint}><input type="radio" name="ai-mode" checked={cfg.mode === m.id} onChange={() => setCfg({ ...cfg, mode: m.id })} /> <b>{m.label}</b><span className="hint">{m.hint}</span></label>)}
        </fieldset>
      </section>

      <section className="ai-card"><h3>2 · Depth and evidence</h3>
        <div className="ai-depth" role="radiogroup" aria-label="Analysis depth">
          {([["quick", "Quick", "Embedded metadata + existing audio analysis. Deterministic, offline."], ["enhanced", "Enhanced", "Quick, plus your AI provider for mood, audience, occasion and similar judgement calls."], ["custom", "Custom", "Pick the fields and evidence sources yourself."]] as const).map(([id, label, hint]) => (
            <button key={id} role="radio" aria-checked={cfg.depth === id} className={`lib-tool${cfg.depth === id ? " open" : ""}`} onClick={() => setDepth(id)} title={hint} disabled={running}>{label}</button>))}
        </div>
        <p className="hint">{cfg.depth === "quick" ? "Embedded metadata + existing audio analysis. Deterministic, offline." : cfg.depth === "enhanced" ? "Quick, plus your AI provider for mood, audience, occasion and similar judgement calls." : "Pick the fields and evidence sources yourself."}</p>
        <div className="ai-sources">
          <label className="ai-check"><input type="checkbox" checked={cfg.sources.embedded} onChange={(e) => setCfg({ ...cfg, depth: "custom", sources: { ...cfg.sources, embedded: e.target.checked } })} /> Embedded file metadata (title, genre, year)</label>
          <label className="ai-check"><input type="checkbox" checked={cfg.sources.analysis} onChange={(e) => setCfg({ ...cfg, depth: "custom", sources: { ...cfg.sources, analysis: e.target.checked } })} /> Existing audio analysis (BPM, key, energy estimate)</label>
          <label className="ai-check" title={provider ? "" : "Choose a provider in Settings first"}><input type="checkbox" disabled={!provider} checked={cfg.sources.ai && !!provider} onChange={(e) => setCfg({ ...cfg, depth: "custom", sources: { ...cfg.sources, ai: e.target.checked } })} /> AI provider{provider ? ` — ${provider.label} (${provider.model})${networked ? ", remote" : provider.simulated ? ", simulated" : ", local"}` : " — none selected (local only)"}</label>
          {aiSelected && provider && !gate.ok && <p className="hint warn">{gate.reason} You will be asked to approve before anything is sent.</p>}
          <label className="ai-check" title={!a.lookupAvailable() ? "Only available in the desktop app" : s.offline ? "Offline mode is on" : ""}><input type="checkbox" disabled={!a.lookupAvailable() || s.offline || running} checked={!!cfg.sources.enrichment} onChange={(e) => setCfg({ ...cfg, depth: "custom", sources: { ...cfg.sources, enrichment: e.target.checked || undefined } })} /> MusicBrainz lookup — <b>online</b>, fills genre and year</label>
          {cfg.sources.enrichment && <p className="hint warn">Sends only each track's <b>artist and title</b> to musicbrainz.org (free, no account, no audio, no file names). It is limited to about one track per second, so {refs.length.toLocaleString()} tracks will take roughly {Math.max(1, Math.round(refs.length * 1.2 / 60))} min. Results are suggestions you review; they are matched on exact title and artist and dropped when unsure.</p>}
          <p className="hint">Audio is never uploaded. AcoustID (audio fingerprinting) is not enabled.</p>
        </div>
        <details><summary>Fields to suggest ({cfg.fields.length} of {ALL_FIELDS.length})</summary>
          {FIELD_GROUPS.map((g) => <div className="ai-fields" key={g.title}><b>{g.title}</b>{g.fields.map((f) => <label key={f} className="ai-check"><input type="checkbox" checked={cfg.fields.includes(f)} onChange={() => toggleField(f)} /> {FIELD_LABEL[f]}</label>)}</div>)}
          <p className="hint">Family suitability is not a suggestable field: only you can approve it, in Family Review.</p></details>
        <label className="ai-radio"><span /> Approval
          <select value={cfg.approval} onChange={(e) => setCfg({ ...cfg, approval: e.target.value as JobConfig["approval"] })}><option value="review-all">Review every suggestion (recommended)</option><option value="auto-deterministic">Auto-apply strong, rule-based year / genre / version from file metadata; review the rest</option></select></label>
        <label className="ai-check"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Re-run tracks even if already analysed with the same evidence</label>
        <label className="ai-check"><input type="checkbox" checked={reanalyse} onChange={(e) => setReanalyse(e.target.checked)} /> Also bring back suggestions I rejected before</label>
      </section>

      <section className="ai-card ai-jobcard"><h3>3 · Run</h3>
        <div className="ai-btnrow">
          <button className="primary" disabled={running || !refs.length || (!cfg.sources.embedded && !cfg.sources.analysis && !(cfg.sources.ai && !!provider)) || cfg.fields.length === 0} onClick={() => start()}>▶ Start classification ({refs.length.toLocaleString()} tracks)</button>
          {running && <button onClick={() => a.jobs.pause()}>⏸ Pause</button>}
          {job && (job.status === "paused" || job.status === "interrupted") && <button className="primary" onClick={() => void a.jobs.resume(job.id)}>▶ Resume{job.status === "interrupted" ? " (interrupted by a restart)" : ""}</button>}
          {job && (running || job.status === "paused" || job.status === "interrupted") && <button onClick={() => a.jobs.cancel(job.id)}>■ Cancel</button>}
        </div>
        {last && <JobStatus job={last} eta={eta ? fmtEta(eta) : null} onReview={() => onTab("review")} onRetry={() => { const n = a.jobs.retryFailed(last.id); if (n) void a.jobs.start(n.id); }} errorsOpen={errorsOpen} onErrors={() => setErrorsOpen(!errorsOpen)} />}
        {job && (running || job.status === "paused" || job.status === "interrupted") && <UpNext id={job.id} />}
        {a.jobs.list().length > 1 && <details><summary>Earlier jobs ({a.jobs.list().length - 1})</summary>{a.jobs.list().slice(1, 8).map((j) => <div key={j.id} className="ai-oldjob"><span>{new Date(j.createdAt).toLocaleString()} · {j.config.scopeLabel || "Job"}</span><span className="hint">{j.status} · {j.processed}/{j.total} · {j.suggestions} suggestions{j.failed ? ` · ${j.failed} failed` : ""}</span><button className="lib-tool" onClick={() => void a.jobs.remove(j.id)}>Remove</button></div>)}</details>}
        <p className="hint">Classification runs in small batches in the background and pauses between them; it never touches the audio engine, so playback is not interrupted. If the app closes mid-job it resumes from where it stopped.</p>
      </section>

      {showConsent && provider && <div className="modal-backdrop"><section className="modal ai-consent" role="dialog" aria-modal="true" aria-label="Approve AI processing">
        <h2>Send track details to {provider.label}?</h2>
        <ConsentBody refs={refs.slice(0, Math.min(refs.length, s.maxTracksPerJob))} />
        <div className="modal-actions"><button className="primary" onClick={() => { a.grantConsent(); setShowConsent(false); start(true); }}>Approve and start</button><button onClick={() => setShowConsent(false)}>Cancel</button></div>
      </section></div>}
    </div>
  );
}

function UpNext({ id }: { id: string }) {
  const a = useAssistantService(), app = useApp(), [, bump] = useState(0);
  const next = a.jobs.upcoming(id, 15);
  return <details><summary>Up next ({next.length}{next.length === 15 ? "+" : ""}) — skip individual tracks</summary>{next.map((r) => { const t = app.library.getByRef(r); return <div className="ai-oldjob" key={r}><span>{t ? `${t.artist ? `${t.artist} – ` : ""}${t.title}` : r}</span><button className="lib-tool" onClick={() => { a.jobs.skip(r); bump((n) => n + 1); }}>Skip</button></div>; })}</details>;
}

function ConsentBody({ refs }: { refs: string[] }) {
  const a = useAssistantService(), { tracks } = useLibraryState();
  const set = useMemo(() => new Set(refs.slice(0, 3)), [refs]);
  const p = a.consentPreview(tracks.filter((t) => set.has(t.ref)));
  return <>
    <p><b>{refs.length.toLocaleString()}</b> tracks would be classified by <b>{p.provider}</b> ({p.model}) at <b>{p.endpoint}</b>.</p>
    <ul><li>Sent for each track: {p.fields.join(", ")}. File paths are replaced by anonymous ids.</li><li>Not sent: audio, file paths, DJ notes, review notes, lyrics.</li><li>The provider may charge for this and keeps data under its own policy. Roughly {p.approxTokens.toLocaleString()} input tokens for this job (an estimate, not a price).</li><li>Prefer to stay local? Cancel and run Quick instead — nothing is sent.</li></ul>
    <details><summary>Example of exactly what is sent</summary><pre className="ai-pre">{p.sample.slice(0, 800)}</pre></details>
  </>;
}

function JobStatus({ job, eta, onReview, onRetry, errorsOpen, onErrors }: { job: NonNullable<ReturnType<ReturnType<typeof useAssistantService>["jobs"]["current"]>>; eta: string | null; onReview: () => void; onRetry: () => void; errorsOpen: boolean; onErrors: () => void }) {
  const remaining = Math.max(0, job.total - job.processed), percent = pct(job.processed, job.total);
  return (
    <div className="ai-jobstatus" role="status" aria-live="polite">
      <div className="ai-jobtop"><b>{job.config.scopeLabel || "Classification job"}</b><span className={`ai-jobstate ai-js-${job.status}`}>{job.status}</span></div>
      <div className="ai-bar"><i style={{ width: `${percent}%` }} /></div>
      <div className="ai-stats">
        <span><b>{job.total.toLocaleString()}</b> selected</span><span><b>{job.processed.toLocaleString()}</b> processed</span><span><b>{remaining.toLocaleString()}</b> remaining</span><span><b>{job.suggestions.toLocaleString()}</b> suggestions</span>
        <span><b>{job.skippedCached.toLocaleString()}</b> already analysed</span><span><b>{job.skippedUser.toLocaleString()}</b> skipped by you</span><span className={job.failed ? "warn" : ""}><b>{job.failed.toLocaleString()}</b> failed</span>
        {eta && <span>about <b>{eta}</b> left</span>}
        {(job.lookups ?? 0) > 0 && <span><b>{job.lookups}</b> MusicBrainz lookups</span>}
        {job.mb && <details style={{ flexBasis: "100%" }}><summary>MusicBrainz outcome: {job.mb.suggested} gave a suggestion</summary><div className="hint">{job.mb.noResults} found nothing · {job.mb.noConfidentMatch} found results but none matched this exact title and artist · {job.mb.matchedNoTags} matched but the recording has no tags · {job.mb.tagsUnmapped} matched but its tags map to no genre.{job.mb.examples.map((x, i) => <div key={i}>{x}</div>)}</div></details>}
        {job.providerCalls > 0 && <span><b>{job.providerCalls}</b> provider requests · {job.providerTracksSent} tracks sent</span>}
      </div>
      {job.current && <div className="hint">Now: {job.current}</div>}
      {job.status === "completed" && job.suggestions === 0 && job.failed === 0 && job.processed > 0 && job.skippedCached >= job.processed && (
        <p className="hint warn">All {job.skippedCached.toLocaleString()} tracks were already analysed with the same evidence and settings, so nothing was looked up this time. Tick “Re-run tracks even if already analysed with the same evidence” and run again to repeat the lookups.</p>
      )}
      {job.status === "completed" && job.suggestions === 0 && job.failed === 0 && job.processed > 0 && job.skippedCached < job.processed && (
        <p className="hint warn">No suggestions were found. Local rules can only <i>map</i> a genre that already exists in the file (for example “Hip Hop” → “Hip-Hop”) or spot Christmas in the title. To fill genres from scratch, tick “MusicBrainz lookup” (online, artist and title only) under Depth and evidence, or use an AI provider.</p>
      )}
      <div className="ai-btnrow">
        {job.suggestions > 0 && <button className="primary lib-tool" onClick={onReview}>Review {job.suggestions.toLocaleString()} suggestions</button>}
        {job.errors.some((e) => e.ref) && job.status !== "running" && <button className="lib-tool" onClick={onRetry}>Retry failed tracks</button>}
        {job.errors.length > 0 && <button className="lib-tool" onClick={onErrors}>{errorsOpen ? "Hide" : "Show"} {job.errors.length} messages</button>}
      </div>
      {errorsOpen && <ul className="ai-errors">{job.errors.slice(0, 50).map((e, i) => <li key={i}>{e.ref ? <code>{e.ref.split(/[\\/]/).pop()}</code> : null} {e.message}</li>)}</ul>}
    </div>
  );
}
