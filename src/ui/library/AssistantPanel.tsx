/**
 * AI Library Assistant — the container inside the Music Library, with the Overview (library health) and Settings tabs.
 * Analyse, Review, Family Review, Ask AI and Smart Crate Assistant live in sibling files.
 *
 * Everything here works without a provider or an internet connection; AI is an opt-in layer on top of local rules.
 */
import { useEffect, useMemo, useState } from "react";
import { filterTracks } from "../../library/query/evaluate";
import { dismiss, undismissAll, type Recommendation } from "../../library/assistant/recommend";
import type { HealthItem } from "../../library/assistant/health";
import { externalAllowed, getAssistantSettings, setAssistantSettings, useAssistantSettings } from "../../library/assistant/settings";
import { DEFAULT_BASE_URL } from "../../library/assistant/providers";
import type { Query } from "../../library/query/model";
import { useApp, useLibraryState } from "../context";
import { useQueryContext } from "./smartHooks";
import { AssistantSpreadsheet } from "./AssistantSpreadsheet";
import { AssistantAnalyse } from "./AssistantAnalyse";
import { AssistantAsk, AssistantCrates } from "./AssistantAsk";
import { AssistantFamily, AssistantReview } from "./AssistantReview";
import { ASSISTANT_TABS, openAssistant, useAssistantRevision, useAssistantService, useHealth, type AssistantRequest, type AssistantTab } from "./assistantHooks";
import { pct, TrackList } from "./AssistantCommon";
import type { EditorSeed } from "./SmartCrateEditor";

export interface AssistantProps {
  tab: AssistantTab;
  preset: AssistantRequest | null;
  onTab: (t: AssistantTab) => void;
  onOpenEditor: (o: { crateId?: string; seed?: EditorSeed; placement?: "crate" | "search" }) => void;
  onManageTags: () => void;
}

export function AssistantPanel(p: AssistantProps) {
  return (
    <div className="ai-panel" data-tab={p.tab}>
      <div className="ai-head"><h2>AI Library Assistant</h2><span className="hint">Suggestions only — nothing changes in your library until you accept it. Works fully offline.</span></div>
      {p.tab === "overview" && <Overview {...p} />}
      {p.tab === "analyse" && <AssistantAnalyse preset={p.preset} onTab={p.onTab} />}
      {p.tab === "review" && <AssistantReview onTab={p.onTab} />}
      {p.tab === "family" && <AssistantFamily />}
      {p.tab === "ask" && <AssistantAsk preset={p.preset} onOpenEditor={p.onOpenEditor} />}
      {p.tab === "crates" && <AssistantCrates onOpenEditor={p.onOpenEditor} />}
      {p.tab === "spreadsheet" && <AssistantSpreadsheet />}
      {p.tab === "settings" && <AssistantSettingsTab />}
    </div>
  );
}

function Overview({ onTab, onOpenEditor, onManageTags }: AssistantProps) {
  const { health, recs } = useHealth(), { tracks } = useLibraryState(), ctx = useQueryContext(), a = useAssistantService();
  const [open, setOpen] = useState<string | null>(null), [later, setLater] = useState<string[]>([]), [, bump] = useState(0);
  const refsOf = (it: HealthItem): string[] => it.refs ?? (it.query ? filterTracks(it.query, tracks, ctx).map((t) => t.ref) : []);
  const drill = open ? health.items.find((i) => i.id === open) : undefined;
  const drillRefs = useMemo(() => (drill ? refsOf(drill) : []), [drill, tracks, ctx]); // eslint-disable-line react-hooks/exhaustive-deps
  const settings = useAssistantSettings();
  const complete = pct(health.complete, health.total);
  const persistence = a.suggestions.persistenceState();
  const groups: { title: string; kinds: HealthItem["kind"][] }[] = [{ title: "Classification gaps", kinds: ["gap"] }, { title: "Review & confidence", kinds: ["review"] }, { title: "Content, family & analysis", kinds: ["content"] }];
  const act = (it: HealthItem, tab: AssistantTab = "analyse") => openAssistant({ tab, refs: refsOf(it), label: it.label, fields: it.fields });
  const runRec = (r: Recommendation) => {
    const k = r.action;
    if (k.kind === "analyse") { const it = health.items.find((i) => i.id === k.item); if (it) act(it); }
    else if (k.kind === "open-tags") onManageTags();
    else if (k.kind === "open-crate") window.dispatchEvent(new CustomEvent("dbdj:library-open", { detail: { kind: "crate", id: k.id } }));
    else if (k.kind === "new-smart") onOpenEditor({ placement: "crate", seed: { name: k.name, query: k.query as Query } });
    else if (k.kind === "open-list") setOpen(k.item);
  };
  return (
    <div className="ai-overview">
      <section className="ai-card ai-summary" aria-label="Classification completeness">
        <div className="ai-bigstat"><b>{health.total.toLocaleString()}</b><span>tracks</span></div>
        <div className="ai-bigstat"><b>{health.complete.toLocaleString()}</b><span>complete core ({complete}%)</span></div>
        <div className="ai-bar" role="img" aria-label={`${complete}% complete`}><i style={{ width: `${complete}%` }} /></div>
        <p className="hint ai-def"><b>Complete</b> means a genre, a release year (so a decade) and a DJ energy — yours or the audio estimate. Mood, audience, occasion, set suitability, familiarity, sing-along, content status and family review are optional and counted separately below.</p>
        <div className="ai-mode" title="What the assistant is allowed to do right now">
          <b>{settings.provider === "local" ? "Local rules only" : settings.provider === "simulated" ? "Simulated provider (testing)" : `External AI: ${settings.provider}`}</b>
          <span className="hint">{settings.provider === "local" ? "Nothing leaves this computer." : settings.offline ? "Offline mode is on — no requests are sent." : externalAllowed(settings, settings.provider !== "simulated").ok ? "Approved — data is only sent when you start an AI job." : "Not approved yet — see Settings."}</span>
          <button className="lib-tool" onClick={() => onTab("settings")}>Settings</button>
        </div>
      </section>

      {health.actions.length > 0 && <section className="ai-card" aria-label="Suggested next actions"><h3>Suggested next actions</h3>
        {health.actions.map((n) => <div className="ai-action" key={n.id}><div><b>{n.title}</b><p className="hint">{n.detail}</p></div>
          <button className="primary lib-tool" onClick={() => { const it = health.items.find((i) => i.id === n.item)!; if (n.item === "awaiting") onTab("review"); else if (n.item === "unreviewed-family") onTab("family"); else if (n.item === "needs-analysis") setOpen(n.item); else act(it); }}>
            {n.item === "awaiting" ? "Review" : n.item === "unreviewed-family" ? "Open family review" : n.item === "needs-analysis" ? "Show tracks" : "Classify these…"}</button></div>)}
      </section>}

      {groups.map((g) => <section className="ai-card" key={g.title}><h3>{g.title}</h3>
        <div className="ai-tiles">{health.items.filter((i) => g.kinds.includes(i.kind)).map((it) => (
          <button key={it.id} className={`ai-tile${open === it.id ? " on" : ""}${it.count === 0 ? " zero" : ""}`} title={it.hint} aria-pressed={open === it.id} onClick={() => setOpen(open === it.id ? null : it.id)}>
            <b>{it.count.toLocaleString()}</b><span>{it.label}</span>{health.total > 0 && it.kind !== "review" && <i className="ai-tilebar"><u style={{ width: `${pct(it.count, health.total)}%` }} /></i>}
          </button>))}</div>
      </section>)}

      {drill && <section className="ai-card ai-drill" aria-label={`Tracks: ${drill.label}`}>
        <div className="ai-drillhead"><h3>{drill.label} <span className="hint">· {drillRefs.length.toLocaleString()} tracks</span></h3>
          <span className="ai-drillbtns">
            {drill.fields && <button className="primary lib-tool" disabled={!drillRefs.length} onClick={() => act(drill)}>Classify these…</button>}
            {drill.kind === "review" && drillRefs.length > 0 && <button className="lib-tool" onClick={() => onTab("review")}>Open review</button>}
            {drill.query && <button className="lib-tool" onClick={() => onOpenEditor({ placement: "crate", seed: { name: drill.label, query: drill.query } })}>Save as Smart Crate…</button>}
            <button className="lib-tool" onClick={() => setOpen(null)}>Close</button></span></div>
        <p className="hint">{drill.hint}.</p>
        <TrackList refs={drillRefs} />
      </section>}

      <section className="ai-card" aria-label="Organisation recommendations"><h3>Library organisation recommendations</h3>
        {recs.filter((r) => !later.includes(r.id)).map((r) => (
          <div className="ai-rec" key={r.id}><div><b>{r.title}</b><p className="hint">{r.why}</p>{r.preview && <ul className="ai-recprev">{r.preview.map((x) => <li key={x}>{x}</li>)}</ul>}<span className="hint">{r.count.toLocaleString()} affected</span></div>
            <span className="ai-recbtns"><button className="primary lib-tool" onClick={() => runRec(r)}>{r.actionLabel}</button><button className="lib-tool" onClick={() => setLater([...later, r.id])}>Review later</button><button className="lib-tool" onClick={() => { dismiss(r.id, r.count); bump((n) => n + 1); }}>Dismiss</button></span></div>))}
        {recs.filter((r) => !later.includes(r.id)).length === 0 && <p className="hint">Nothing to recommend right now — every item here comes from real gaps in your library, so this list is empty when your library is in good shape.</p>}
        <button className="lib-tool" onClick={() => { undismissAll(); setLater([]); bump((n) => n + 1); }}>Show dismissed again</button>
      </section>
      <p className={`hint ai-foot${persistence.status === "failed" ? " warn" : ""}`}>Pending suggestions: {a.suggestions.pendingRefs().size.toLocaleString()} tracks. Storage: {persistence.status}{persistence.pending ? ` (${persistence.pending} document${persistence.pending===1?"":"s"})` : ""}{persistence.error ? ` — ${persistence.error}` : ""}. {persistence.status === "failed" && <button className="lib-tool" onClick={() => a.suggestions.retryPersistence()}>Retry saving</button>} <button className="lib-tool" onClick={() => onTab("analyse")}>Analyse…</button></p>
    </div>
  );
}

function AssistantSettingsTab() {
  const s = useAssistantSettings(), a = useAssistantService(), app = useApp(), { tracks } = useLibraryState();
  useAssistantRevision();
  const [key, setKey] = useState(""), [hasKey, setHasKey] = useState<boolean | null>(null), [msg, setMsg] = useState(""), [showConsent, setShowConsent] = useState(false);
  const bridge = app.platform.ai, networked = s.provider === "anthropic" || s.provider === "openai-compatible";
  useEffect(() => { let alive = true; if (bridge && networked) void bridge.hasKey(s.provider).then((v) => alive && setHasKey(v)); else setHasKey(null); return () => { alive = false; }; }, [bridge, networked, s.provider]);
  const prefs = a.suggestions.prefs();
  const preview = useMemo(() => a.consentPreview(tracks.slice(0, 3), undefined), [a, tracks, s.provider, s.model, s.baseUrl]);
  const consented = !!s.consent && s.consent.provider === s.provider && s.consent.model === s.model && s.consent.baseUrl === s.baseUrl;
  const test = async () => {
    setMsg("Testing…");
    const p = a.provider(); if (!p) return setMsg("Local-only mode: there is nothing to test.");
    const gate = externalAllowed(getAssistantSettings(), networked); if (!gate.ok) return setMsg(gate.reason ?? "Not permitted.");
    try { const t0 = Date.now(), r = await p.complete({ system: "Reply with the single word OK.", user: "ping", maxTokens: 16, timeoutMs: s.timeoutMs }); setMsg(`Connected in ${Date.now() - t0} ms. Reply: “${r.slice(0, 40)}”. (No library data was sent.)`); }
    catch (e) { setMsg(`Connection failed: ${e instanceof Error ? e.message : String(e)}`); }
  };
  return (
    <div className="ai-settings">
      <section className="ai-card"><h3>Provider</h3>
        <p className="hint">Local rules are always on and need nothing. An external AI provider is optional and only used for jobs and searches where you choose it. Audio is never uploaded — that option does not exist.</p>
        <label>Provider<select value={s.provider} onChange={(e) => setAssistantSettings({ provider: e.target.value as typeof s.provider, baseUrl: "" })}>
          <option value="local">Local rules only (default — nothing is sent)</option>
          <option value="anthropic">Anthropic (remote, needs your API key)</option>
          <option value="openai-compatible">OpenAI-compatible endpoint (remote, or local such as Ollama)</option>
          <option value="simulated">Simulated provider — for testing the workflow, not real AI</option></select></label>
        {networked && <>
          <label>Model<input value={s.model} onChange={(e) => setAssistantSettings({ model: e.target.value })} spellCheck={false} /></label>
          <label>Endpoint<input value={s.baseUrl} placeholder={DEFAULT_BASE_URL[s.provider as "anthropic"]} onChange={(e) => setAssistantSettings({ baseUrl: e.target.value })} spellCheck={false} /></label>
          {bridge ? <div className="ai-keyrow"><label>API key<input type="password" autoComplete="off" value={key} placeholder={hasKey ? "A key is saved (hidden)" : "Paste key"} onChange={(e) => setKey(e.target.value)} /></label>
            <button className="lib-tool" disabled={!key} onClick={() => { void bridge.setKey(s.provider, key).then(() => { setKey(""); setHasKey(true); setMsg("Key saved to the operating-system keychain. It is never shown again or sent to the interface."); }).catch((e) => setMsg(String(e))); }}>Save key</button>
            <button className="lib-tool" disabled={!hasKey} onClick={() => { void bridge.setKey(s.provider, null).then(() => { setHasKey(false); setMsg("Key removed."); }); }}>Remove key</button></div>
            : <p className="hint">Remote providers need the desktop app (keys are stored in the OS keychain). The browser build is local-only.</p>}
          <p className="hint">Local endpoints (http://localhost…) need no key and keep data on this computer.</p>
        </>}
        <label className="ai-check"><input type="checkbox" checked={s.offline} onChange={(e) => setAssistantSettings({ offline: e.target.checked })} /> Offline mode — block every network request, whatever else is set</label>
        <div className="ai-btnrow"><button className="lib-tool" onClick={() => void test()} disabled={s.provider === "local"}>Test connection</button>{msg && <span className="hint" role="status">{msg}</span>}</div>
      </section>

      {s.provider !== "local" && <section className="ai-card" aria-label="What would be sent"><h3>What is sent, and to whom</h3>
        <ul className="ai-sent">
          <li><b>Provider:</b> {preview.provider} · <b>model:</b> {preview.model} · <b>endpoint:</b> {preview.endpoint}{preview.remote ? " (a remote service)" : " (stays on this computer)"}</li>
          <li><b>Per track:</b> {preview.fields.join(", ")}. A short anonymous id (t1, t2…) replaces the file path.</li>
          <li><b>Also sent:</b> the names of your own tags (so suggestions reuse them) and the genre list. <b>Never sent:</b> file paths, audio, DJ notes, review notes, lyrics, collection names.</li>
          <li><b>Natural-language search:</b> only the sentence you type and the field/tag names — no tracks.</li>
          <li><b>Audio:</b> not uploaded. <b>Cost:</b> depends on your provider’s current pricing and model — this app does not estimate it. A job of 100 tracks is roughly {Math.max(1, Math.round((preview.approxTokens / Math.max(1, preview.trackCount)) * 100)).toLocaleString()} input tokens plus the reply.</li>
        </ul>
        <details><summary>Show a real example of the data for your first tracks</summary><pre className="ai-pre">{preview.sample}</pre></details>
        {consented ? <div className="ai-btnrow"><span className="ai-ok">✓ You approved this provider and model on {new Date(s.consent!.at).toLocaleDateString()}.</span><button className="lib-tool" onClick={() => a.revokeConsent()}>Withdraw approval</button></div>
          : <div className="ai-btnrow"><button className="primary lib-tool" onClick={() => setShowConsent(true)}>Review and approve…</button><span className="hint">Until you approve, AI steps are skipped and only local rules run.</span></div>}
      </section>}

      <section className="ai-card"><h3>Limits</h3>
        <div className="ai-grid">
          <label>Max tracks per AI job<input type="number" min={1} max={100000} value={s.maxTracksPerJob} onChange={(e) => setAssistantSettings({ maxTracksPerJob: Number(e.target.value) })} /></label>
          <label>Tracks per request<input type="number" min={1} max={25} value={s.batchSize} onChange={(e) => setAssistantSettings({ batchSize: Number(e.target.value) })} /></label>
          <label>Requests per minute<input type="number" min={1} max={300} value={s.requestsPerMinute} onChange={(e) => setAssistantSettings({ requestsPerMinute: Number(e.target.value) })} /></label>
          <label>Timeout (ms)<input type="number" min={3000} max={120000} step={1000} value={s.timeoutMs} onChange={(e) => setAssistantSettings({ timeoutMs: Number(e.target.value) })} /></label>
          <label>Retries<input type="number" min={0} max={5} value={s.retries} onChange={(e) => setAssistantSettings({ retries: Number(e.target.value) })} /></label>
        </div>
        <label className="ai-check"><input type="checkbox" checked={s.pauseDuringPlayback} onChange={(e) => setAssistantSettings({ pauseDuringPlayback: e.target.checked })} /> Pause classification while a deck is playing</label>
        <p className="hint">Requests run one at a time, in small batches, and the app yields between batches so playback is never starved. Jobs only touch suggestions, never the audio engine.</p>
        <p className="hint">Usage on this computer: {s.usage.requests.toLocaleString()} requests, {s.usage.tracksSent.toLocaleString()} tracks sent{s.usage.inputTokens ? `, ${s.usage.inputTokens.toLocaleString()} input / ${s.usage.outputTokens.toLocaleString()} output tokens reported by the provider` : ""}. <button className="lib-tool" onClick={() => setAssistantSettings({ usage: { requests: 0, tracksSent: 0, inputTokens: 0, outputTokens: 0, since: Date.now() } })}>Reset</button></p>
        {s.provider === "simulated" && <label>Simulated behaviour<select value={s.simulatedMode} onChange={(e) => setAssistantSettings({ simulatedMode: e.target.value as typeof s.simulatedMode })}>
          <option value="ok">Normal reply</option><option value="malformed">Malformed reply</option><option value="unsafe">Hostile reply (out-of-range, unknown fields, instructions)</option><option value="fail">Provider error</option><option value="rate-limit">Rate limited</option><option value="slow">Slow reply</option></select></label>}
      </section>

      <section className="ai-card"><h3>Learned preferences</h3>
        <p className="hint">Only your explicit decisions are used: which existing tag you map a suggestion to, and genre wording you correct. They improve matching; they never change metadata and never say anything about what a crowd likes.</p>
        <label className="ai-check"><input type="checkbox" checked={prefs.enabled} onChange={(e) => a.suggestions.setPrefs({ ...prefs, enabled: e.target.checked })} /> Learn from my accept / edit / reject decisions</label>
        <p className="hint">{prefs.accepted} accepted · {prefs.edited} edited · {prefs.rejected} rejected</p>
        {Object.entries(prefs.tagMap).map(([k, id]) => <div className="ai-pref" key={k}><span>“{k}” → {app.trackIntelligence.getState().tags.find((t) => t.id === id)?.name ?? "(deleted tag)"}</span><button className="lib-tool" onClick={() => { const m = { ...prefs.tagMap }; delete m[k]; a.suggestions.setPrefs({ ...prefs, tagMap: m }); }}>Forget</button></div>)}
        {Object.entries(prefs.genreMap).map(([k, g]) => <div className="ai-pref" key={k}><span>genre “{k}” → {g}</span><button className="lib-tool" onClick={() => { const m = { ...prefs.genreMap }; delete m[k]; a.suggestions.setPrefs({ ...prefs, genreMap: m }); }}>Forget</button></div>)}
        {!Object.keys(prefs.tagMap).length && !Object.keys(prefs.genreMap).length && <p className="hint">No learned mappings yet.</p>}
        <div className="ai-btnrow"><button className="lib-tool" onClick={() => a.suggestions.resetPrefs()}>Reset preferences</button>
          <button className="lib-tool" onClick={() => void a.suggestions.pruneDecided().then((n) => setMsg(`Removed ${n} decided suggestions. Rejections are kept so they do not come back.`))}>Tidy decided suggestions</button>
          <button className="lib-tool" onClick={() => { if (confirm("Delete every stored suggestion and rejection? Accepted metadata is not touched.")) void a.suggestions.clearAll().then(() => setMsg("All stored suggestions removed.")); }}>Delete all suggestions…</button></div>
      </section>

      {showConsent && <div className="modal-backdrop" onKeyDown={(e) => { if (e.key === "Escape") setShowConsent(false); }}><section className="modal ai-consent" role="dialog" aria-modal="true" aria-label="Approve external AI processing">
        <h2>Send data to {preview.provider}?</h2>
        <p>If you approve, classification jobs and AI searches that you start will send the information listed in Settings to <b>{preview.endpoint}</b> using model <b>{preview.model}</b>.</p>
        <ul><li>Audio is <b>not</b> uploaded.</li><li>File paths, DJ notes, review notes and lyrics are <b>not</b> sent.</li><li>The provider may charge for usage and may keep requests under its own policy — check its terms.</li><li>You can withdraw approval at any time, and turn on Offline mode to block everything.</li></ul>
        <pre className="ai-pre">{preview.sample.slice(0, 700)}{preview.sample.length > 700 ? "…" : ""}</pre>
        <div className="modal-actions"><button className="primary" onClick={() => { a.grantConsent(); setShowConsent(false); }}>I understand — approve</button><button onClick={() => setShowConsent(false)}>Cancel</button></div>
      </section></div>}
    </div>
  );
}

export { ASSISTANT_TABS };
