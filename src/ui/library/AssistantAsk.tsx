/**
 * Ask AI (natural-language search) and the Smart Crate Assistant.
 *
 * Both turn words into the Phase 3 query model. The interpreted conditions are always shown and editable; results come
 * from the real library; anything not understood is listed; explicit restrictions are never relaxed to get more results.
 */
import { useEffect, useMemo, useState } from "react";
import type { CrateDraft } from "../../library/assistant/planner";
import type { Interpretation } from "../../library/assistant/nlq";
import { useAssistantSettings } from "../../library/assistant/settings";
import { filterTracks, sortTracks } from "../../library/query/evaluate";
import { isGroup, type Condition, type Group, type Query } from "../../library/query/model";
import { describeCondition } from "../../library/query/search";
import { newSmart } from "../../library/query/smart";
import { validateQuery } from "../../library/query/validate";
import { useApp, useLibraryState } from "../context";
import { useCollections } from "../CollectionPanel";
import { usePlaylists } from "../PlaylistPanel";
import { useNames } from "./AdvancedSearch";
import { openAssistant, useAssistantService, type AssistantRequest } from "./assistantHooks";
import { TrackList } from "./AssistantCommon";
import { RuleBuilder, useDebounced } from "./RuleBuilder";
import { RulePreview, useRuleNames, type EditorSeed } from "./SmartCrateEditor";
import { useQueryContext } from "./smartHooks";

type OpenEditor = (o: { crateId?: string; seed?: EditorSeed; placement?: "crate" | "search" }) => void;
const EXAMPLES = ["Find upbeat 90s dance music", "High-energy family-friendly songs", "Familiar sing-along tracks from the 2000s", "Warm-up music between 100 and 120 BPM", "Tracks with energy above 7 compatible with Deck A", "Show me tracks missing energy ratings"];
const RESTRICTION_FIELDS = new Set(["familySuitability", "contentStatus"]);

function useDeck(text: string) {
  const app = useApp();
  return useMemo(() => {
    const letter = /deck ([abcd])/i.exec(text)?.[1]?.toLowerCase() ?? "a", i = "abcd".indexOf(letter);
    const t = app.engine.getState().decks[i]?.track;
    return t ? { bpm: t.bpm ?? null, key: t.camelot ?? t.key ?? null, label: `Deck ${letter.toUpperCase()}: ${t.title}` } : null;
  }, [text, app.engine]);
}

function leafConditions(g: Group): { c: Condition; path: number[] }[] {
  const out: { c: Condition; path: number[] }[] = [];
  const walk = (n: Group, p: number[]) => n.conditions.forEach((c, i) => (isGroup(c) ? walk(c, [...p, i]) : out.push({ c, path: [...p, i] })));
  walk(g, []); return out;
}
function without(q: Query, path: number[]): Query {
  const copy = structuredClone(q); let g: Group = copy;
  for (let i = 0; i < path.length - 1; i++) g = g.conditions[path[i]] as Group;
  g.conditions.splice(path[path.length - 1], 1); return copy;
}

export function AssistantAsk({ preset, onOpenEditor }: { preset: AssistantRequest | null; onOpenEditor: OpenEditor }) {
  const a = useAssistantService(), app = useApp(), s = useAssistantSettings(), { tracks } = useLibraryState(), ctx = useQueryContext(), names = useNames(), ruleNames = useRuleNames();
  const { collections } = useCollections(), { playlists } = usePlaylists();
  const [text, setText] = useState(preset?.ask ?? ""), [useAi, setUseAi] = useState(false), [scope, setScope] = useState("all"), [busy, setBusy] = useState(false);
  const [interp, setInterp] = useState<(Interpretation & { note?: string }) | null>(null), [query, setQuery] = useState<Query | null>(null), [edit, setEdit] = useState(false), [mode, setMode] = useState<"simple" | "advanced">("advanced"), [msg, setMsg] = useState("");
  const deck = useDeck(text), avail = a.aiAvailable();
  const run = async (t = text) => {
    if (!t.trim()) return;
    setBusy(true); setMsg("");
    const r = await a.interpret(t, { useAi: useAi && avail.ok, deck });
    setInterp(r); setQuery(r.query); setBusy(false);
  };
  useEffect(() => { if (preset?.ask) void run(preset.ask); }, [preset]); // eslint-disable-line react-hooks/exhaustive-deps

  const q = useDebounced(query, 150);
  const base = useMemo(() => (scope === "all" ? tracks : tracks.filter((t) => (ctx.members(scope) ?? new Set()).has(t.ref))), [scope, tracks, ctx]);
  const issues = useMemo(() => (q ? validateQuery(q) : []), [q]);
  const result = useMemo(() => (q && !issues.length ? sortTracks(filterTracks(q, base, ctx), q.sort, ctx) : []), [q, issues, base, ctx]);
  const leaves = useMemo(() => (query ? leafConditions(query) : []), [query]);
  const label = (c: Condition) => describeCondition(c, names);
  const looser = useMemo(() => (q && !result.length && leaves.length > 1 ? leaves.filter(({ c }) => !RESTRICTION_FIELDS.has(c.field)).map(({ c, path }) => ({ c, path, n: filterTracks(without(q, path), base, ctx).length })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n).slice(0, 4) : []), [q, result.length, leaves, base, ctx]);
  const saveSearch = () => { if (!query) return; const name = text.trim().slice(0, 60) || "AI search"; app.collections.createSmart(name, newSmart(query, "search")); setMsg(`Saved as “${name}” under ☆ Searches in the library toolbar.`); };

  return (
    <div className="ai-ask">
      <section className="ai-card"><h3>Ask in plain words</h3>
        <form className="ai-askform" onSubmit={(e) => { e.preventDefault(); void run(); }}>
          <input aria-label="Describe the tracks you want" className="search-input" autoFocus value={text} placeholder="e.g. high-energy family-friendly 90s dance songs" onChange={(e) => setText(e.target.value)} />
          <button className="primary" disabled={busy || !text.trim()}>{busy ? "Interpreting…" : "Interpret & search"}</button>
        </form>
        <div className="ai-askopts">
          <label className="ai-check" title={avail.ok ? "" : avail.reason}><input type="checkbox" disabled={!avail.ok} checked={useAi && avail.ok} onChange={(e) => setUseAi(e.target.checked)} /> Use AI interpretation{avail.ok ? ` (${a.provider()?.label})` : ""}</label>
          <label>Search in<select value={scope} onChange={(e) => setScope(e.target.value)}><option value="all">The whole library</option>{collections.filter((c) => c.kind === "crate" && c.smart?.placement !== "search").map((c) => <option key={c.id} value={c.id}>{c.smart ? "⚡ " : "▣ "}{c.name}</option>)}{playlists.map((p) => <option key={p.id} value={p.id}>▤ {p.name}</option>)}</select></label>
        </div>
        <p className="hint">{useAi && avail.ok ? <>AI interpretation sends <b>only your sentence and your field and tag names</b> — no tracks. The reply is checked and turned into the same rules you can edit below.</> : avail.ok || s.provider === "local" ? <>Basic local interpretation understands common phrases offline (energy, BPM, decades, genres, ratings, “missing …”, family-friendly, your own tags). {avail.ok ? "" : "Pick a provider in Settings for enhanced AI interpretation."}</> : <>Basic local interpretation (AI unavailable: {avail.reason})</>}</p>
        {!interp && <div className="ai-examples">{EXAMPLES.map((x) => <button key={x} className="lib-chip" onClick={() => { setText(x); void run(x); }}>{x}</button>)}</div>}
      </section>

      {interp && query && <>
        <section className="ai-card" aria-label="Interpreted conditions"><h3>How I read that <span className={`ai-tag ai-tag-${interp.mode}`}>{interp.mode === "ai" ? "AI interpretation" : "Basic local interpretation"}</span></h3>
          {interp.note && <p className="hint warn">{interp.note}</p>}
          <div className="ai-chiprow">{leaves.length ? leaves.map(({ c, path }) => { const restr = RESTRICTION_FIELDS.has(c.field), assumed = interp.chips.some((x) => x.assumed && x.text === label(c)); return (
            <span key={path.join(".")} className={`ai-chip${restr ? " restr" : ""}${assumed ? " assumed" : ""}`} title={restr ? "A restriction — never relaxed automatically" : assumed ? "My interpretation of a vague word — change it if wrong" : ""}>{restr ? "🔒 " : ""}{label(c)}{assumed ? " (assumed)" : ""}<button aria-label={`Remove ${label(c)}`} onClick={() => setQuery(without(query, path))}>×</button></span>); }) : <span className="hint">No conditions were understood — this would match every track.</span>}</div>
          {interp.assumptions.length > 0 && <ul className="ai-assume">{interp.assumptions.map((x, i) => <li key={i}>{x}</li>)}</ul>}
          {interp.clarifications.map((x, i) => <p key={i} className="hint warn">{x}</p>)}
          {interp.dropped.length > 0 && <div className="ai-dropped"><b>Not used:</b><ul>{interp.dropped.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          {issues.length > 0 && <p className="sc-error" role="alert">{issues[0].message}</p>}
          <div className="ai-btnrow">
            <button className="lib-tool" onClick={() => setEdit(!edit)}>{edit ? "Hide rule editor" : "Edit conditions…"}</button>
            <button className="lib-tool" onClick={saveSearch} disabled={!!issues.length}>☆ Save search</button>
            <button className="lib-tool" onClick={() => onOpenEditor({ placement: "crate", seed: { name: interp.name ?? (text.trim().slice(0, 48) || "AI Smart Crate"), description: interp.description, query } })} disabled={!!issues.length}>⚡ Create Smart Crate…</button>
            <button className="lib-tool" disabled={!result.length} onClick={() => openAssistant({ tab: "analyse", refs: result.map((t) => t.ref), label: `Search: ${text.slice(0, 40)}` })}>Classify these…</button>
          </div>
          {msg && <p className="ai-notice" role="status">{msg}</p>}
          {edit && <RuleBuilder query={query} onChange={setQuery} names={ruleNames} mode={mode} onMode={setMode} />}
        </section>

        <section className="ai-card" aria-label="Results"><h3>{result.length.toLocaleString()} matching track{result.length === 1 ? "" : "s"} <span className="hint">from your library{scope !== "all" ? " (within the chosen collection)" : ""}</span></h3>
          {result.length === 0 && <div className="ai-empty"><p><b>Nothing in your library matches all of these conditions.</b></p>
            {leaves.some(({ c }) => RESTRICTION_FIELDS.has(c.field)) && <p className="hint">A restriction such as family-approved or clean is never relaxed for you. Review more tracks in Family Review to widen it.</p>}
            {looser.length > 0 && <><p className="hint">Removing one condition would find:</p>{looser.map((x) => <button key={x.path.join(".")} className="lib-tool" onClick={() => setQuery(without(query, x.path))}>Remove “{label(x.c)}” → {x.n.toLocaleString()} tracks</button>)}</>}
            {leaves.some(({ c }) => ["energy", "genre", "year", "decade", "mood"].includes(c.field)) && <p className="hint">Tracks without that metadata can’t match — try Overview to see how many are unclassified.</p>}</div>}
          <TrackList refs={result.map((t) => t.ref)} />
        </section>
      </>}
    </div>
  );
}

export function AssistantCrates({ onOpenEditor }: { onOpenEditor: OpenEditor }) {
  const a = useAssistantService(), app = useApp(), s = useAssistantSettings(), ctx = useQueryContext(), { tracks } = useLibraryState();
  const [kind, setKind] = useState<"one" | "plan">("one"), [text, setText] = useState(""), [useAi, setUseAi] = useState(false), [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  const [one, setOne] = useState<{ interp: Interpretation & { note?: string }; draft: CrateDraft } | null>(null);
  const [plan, setPlan] = useState<{ drafts: CrateDraft[]; assumptions: string[]; source: "local" | "ai"; note?: string } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set()), [folder, setFolder] = useState(false), [folderName, setFolderName] = useState("");
  const avail = a.aiAvailable();
  const go = async () => {
    if (!text.trim()) return; setBusy(true); setMsg("");
    if (kind === "one") { const r = await a.draftCrate(text, { useAi: useAi && avail.ok }); setOne(r); }
    else { const p = await a.planCrates(text, { useAi: useAi && avail.ok }); setPlan(p); setPicked(new Set(p.drafts.map((d) => d.id))); setFolderName(text.replace(/^help me (?:organise|organize) my music for (?:a |an |the )?/i, "").trim().slice(0, 40) || "Event"); }
    setBusy(false);
  };
  const countOf = (d: CrateDraft) => (validateQuery(d.query).length ? 0 : filterTracks(d.query, tracks, ctx).length);
  const make = (d: CrateDraft, parentId: string | null) => { const c = app.collections.createSmart(d.name.trim() || "Smart Crate", newSmart(d.query, "crate", { simple: false }), parentId); app.collections.describe(c.id, d.description); app.collections.style(c.id, d.color, d.icon); return c; };
  const createPlan = () => {
    if (!plan) return;
    const chosen = plan.drafts.filter((d) => picked.has(d.id)); if (!chosen.length) return;
    const parent = folder ? app.collections.createFolder(folderName.trim() || "Event").id : null;
    for (const d of chosen) make(d, parent);
    setMsg(`Created ${chosen.length} Smart Crate${chosen.length === 1 ? "" : "s"}${folder ? ` in the folder “${folderName}”` : ""}. Find them under Crates.`);
  };
  const patchDraft = (id: string, p: Partial<CrateDraft>) => setPlan((x) => (x ? { ...x, drafts: x.drafts.map((d) => (d.id === id ? { ...d, ...p } : d)) } : x));
  return (
    <div className="ai-crates">
      <section className="ai-card"><h3>Smart Crate Assistant</h3>
        <div className="ai-depth" role="radiogroup" aria-label="What to build"><button role="radio" aria-checked={kind === "one"} className={`lib-tool${kind === "one" ? " open" : ""}`} onClick={() => setKind("one")}>One Smart Crate</button><button role="radio" aria-checked={kind === "plan"} className={`lib-tool${kind === "plan" ? " open" : ""}`} onClick={() => setKind("plan")}>Plan crates for an event</button></div>
        <form className="ai-askform" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <input aria-label="Describe what you want" className="search-input" value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === "one" ? "e.g. Create a crate of high-energy 90s dance classics" : "e.g. Help me organise my music for a Scouts Christmas disco"} />
          <button className="primary" disabled={busy || !text.trim()}>{busy ? "Working…" : kind === "one" ? "Draft crate" : "Propose crates"}</button></form>
        <label className="ai-check" title={avail.ok ? "" : avail.reason}><input type="checkbox" disabled={!avail.ok} checked={useAi && avail.ok} onChange={(e) => setUseAi(e.target.checked)} /> Use AI{avail.ok ? ` (${a.provider()?.label})` : ""}</label>
        <p className="hint">{useAi && avail.ok ? "Only your sentence and your field/tag names are sent. " : s.provider === "local" ? "Built-in drafting: understands common phrases and event types offline. " : ""}Nothing is created until you press Create — and every rule is validated and editable.</p>
      </section>

      {kind === "one" && one && <section className="ai-card" aria-label="Draft Smart Crate">
        <h3>Draft <span className={`ai-tag ai-tag-${one.interp.mode}`}>{one.interp.mode === "ai" ? "AI" : "Local"}</span></h3>
        {one.interp.note && <p className="hint warn">{one.interp.note}</p>}
        <div className="ai-drafthead"><input aria-label="Crate name" value={one.draft.name} onChange={(e) => setOne({ ...one, draft: { ...one.draft, name: e.target.value } })} /><input type="color" aria-label="Colour" value={one.draft.color} onChange={(e) => setOne({ ...one, draft: { ...one.draft, color: e.target.value } })} /><input aria-label="Icon" className="ai-icon" maxLength={2} value={one.draft.icon} onChange={(e) => setOne({ ...one, draft: { ...one.draft, icon: e.target.value } })} /></div>
        <input aria-label="Description" value={one.draft.description} onChange={(e) => setOne({ ...one, draft: { ...one.draft, description: e.target.value } })} />
        <div className="ai-chiprow">{one.interp.chips.map((c, i) => <span key={i} className={`ai-chip${c.restriction ? " restr" : ""}${c.assumed ? " assumed" : ""}`}>{c.restriction ? "🔒 " : ""}{c.text}{c.assumed ? " (assumed)" : ""}</span>)}</div>
        {one.interp.assumptions.map((x, i) => <p key={i} className="hint">• {x}</p>)}{one.interp.clarifications.map((x, i) => <p key={i} className="hint warn">{x}</p>)}{one.interp.dropped.map((x, i) => <p key={i} className="hint warn">Not used: {x}</p>)}
        <RulePreview def={newSmart(one.draft.query, "crate")} rows={8} />
        <div className="ai-btnrow"><button className="primary" disabled={!one.draft.query.conditions.length || !!validateQuery(one.draft.query).length} onClick={() => { const c = make(one.draft, null); setMsg(`Created “${c.name}”. It updates automatically as your metadata changes.`); }}>Create Smart Crate</button>
          <button onClick={() => onOpenEditor({ placement: "crate", seed: { name: one.draft.name, description: one.draft.description, query: one.draft.query, color: one.draft.color, icon: one.draft.icon } })}>Edit rules in the builder…</button></div>
        {!one.draft.query.conditions.length && <p className="hint warn">No conditions were understood, so there is nothing to create. Try rephrasing, or use the rule builder.</p>}
        {msg && <p className="ai-notice" role="status">{msg}</p>}
      </section>}

      {kind === "plan" && plan && <section className="ai-card" aria-label="Proposed crates">
        <h3>Proposed crates <span className={`ai-tag ai-tag-${plan.source}`}>{plan.source === "ai" ? "AI" : "Built-in planner"}</span></h3>
        {plan.note && <p className="hint warn">{plan.note}</p>}{plan.assumptions.map((x, i) => <p key={i} className="hint">• {x}</p>)}
        {plan.drafts.map((d) => { const n = countOf(d); return (
          <div className="ai-plan" key={d.id}>
            <label className="ai-check"><input type="checkbox" checked={picked.has(d.id)} onChange={() => setPicked((p) => { const x = new Set(p); if (x.has(d.id)) x.delete(d.id); else x.add(d.id); return x; })} aria-label={`Create ${d.name}`} /></label>
            <span className="ai-swatch" style={{ background: d.color }}>{d.icon}</span>
            <div className="ai-plantext"><input aria-label="Crate name" value={d.name} onChange={(e) => patchDraft(d.id, { name: e.target.value })} /><span className="hint">{d.reason}</span>{d.missingTags.length > 0 && <span className="hint warn">Needs tags you don’t have yet: {d.missingTags.map((m) => `${m.names.join("/")} (${m.category})`).join(", ")} — that part is left out.</span>}</div>
            <span className="ai-plancount"><b>{n.toLocaleString()}</b><small>tracks now</small></span>
            <button className="lib-tool" onClick={() => onOpenEditor({ placement: "crate", seed: { name: d.name, description: d.description, query: d.query, color: d.color, icon: d.icon } })}>Edit…</button></div>); })}
        <label className="ai-check"><input type="checkbox" checked={folder} onChange={(e) => setFolder(e.target.checked)} /> Put them in a new folder <input aria-label="Folder name" value={folderName} disabled={!folder} onChange={(e) => setFolderName(e.target.value)} /></label>
        <div className="ai-btnrow"><button className="primary" disabled={!picked.size} onClick={createPlan}>Create {picked.size} selected</button><span className="hint">Counts reflect your library today; empty crates fill up as you classify and review tracks.</span></div>
        {msg && <p className="ai-notice" role="status">{msg}</p>}
      </section>}
    </div>
  );
}
