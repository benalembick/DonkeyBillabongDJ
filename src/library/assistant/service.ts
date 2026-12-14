/** Wires the assistant together: settings → provider, jobs, suggestions, natural-language interpretation, consent preview. */
import type { TrackInfo } from "../../core/engine/types";
import type { DocPersistence } from "../../setstudio/DocStore";
import type { TrackIntelligenceStore } from "../TrackIntelligenceStore";
import type { CollectionStore } from "../CollectionStore";
import type { PlaylistStore } from "../PlaylistStore";
import { FIELD_BY_ID } from "../query/fields";
import { interpretLocal, resolveAiQuery, type DeckContext, type Interpretation } from "./nlq";
import { AssistantJobs } from "./jobs";
import { buildClassifyPayload, classifyUserMessage, QUERY_SYSTEM, querySchemaForPrompt, SENT_FIELDS, STRUCTURE_SYSTEM } from "./prompts";
import { DEFAULT_BASE_URL, ProviderError, remoteProvider, type AiBridge, type AssistantProvider } from "./providers";
import { draftFromInterpretation, planStructureLocal, type CrateDraft } from "./planner";
import { externalAllowed, getAssistantSettings, setAssistantSettings, type AssistantSettings } from "./settings";
import { simulatedProvider } from "./simulated";
import { SuggestionStore } from "./SuggestionStore";
import { ALL_FIELDS, type AssistantField, type SuggestionItem } from "./types";
import { extractJson, cleanText } from "./validate";
import { describeCondition } from "../query/search";
import type { Condition } from "../query/model";
import { validateQuery } from "../query/validate";

export interface ServiceDeps {
  library: { getByRef(ref: string): TrackInfo | null; getState(): { tracks: TrackInfo[] } };
  intel: TrackIntelligenceStore; collections: CollectionStore; playlists: PlaylistStore;
  docs: DocPersistence | null; bridge: AiBridge | null; isPlaying?: () => boolean; onError?: (e: unknown) => void;
}

export interface ConsentPreview { provider: string; model: string; endpoint: string; remote: boolean; trackCount: number; fields: string[]; sample: string; approxTokens: number; audio: false }

export class AssistantService {
  readonly suggestions: SuggestionStore;
  readonly jobs: AssistantJobs;
  constructor(private readonly d: ServiceDeps) {
    this.suggestions = new SuggestionStore(d.docs, d.intel, d.onError);
    this.jobs = new AssistantJobs({
      library: d.library, intel: d.intel, suggestions: this.suggestions, persist: d.docs, provider: () => this.provider(), lookup: d.bridge?.lookup ? (q) => d.bridge!.lookup!(q) : undefined, settings: getAssistantSettings, isPlaying: d.isPlaying, onError: d.onError,
      onUsage: (u) => { const s = getAssistantSettings(); setAssistantSettings({ usage: { ...s.usage, requests: s.usage.requests + u.requests, tracksSent: s.usage.tracksSent + u.tracks, since: s.usage.since || Date.now() } }); },
      autoAccept: async (ref, item) => (await this.suggestions.accept(ref, item.id)).ok,
    });
  }
  async load() { await Promise.all([this.suggestions.load(), this.jobs.load()]); }

  /** The provider for the current settings, or null for local-only. Never returns a network provider unless one was chosen. */
  provider(s: AssistantSettings = getAssistantSettings()): AssistantProvider | null {
    if (s.provider === "local") return null;
    if (s.provider === "simulated") return simulatedProvider(() => getAssistantSettings().simulatedMode);
    if (!this.d.bridge) return null;
    return remoteProvider({ id: s.provider, baseUrl: s.baseUrl || DEFAULT_BASE_URL[s.provider], model: s.model }, this.d.bridge, (i, o) => { const u = getAssistantSettings().usage; setAssistantSettings({ usage: { ...u, inputTokens: u.inputTokens + i, outputTokens: u.outputTokens + o } }); });
  }
  /** MusicBrainz lookup exists only in the desktop app. */
  lookupAvailable(): boolean { return !!this.d.bridge?.lookup; }
  aiAvailable(): { ok: boolean; reason?: string } {
    const s = getAssistantSettings(), p = this.provider(s);
    if (!p) return { ok: false, reason: s.provider === "local" ? "Local-only mode: choose a provider in Settings to enable AI." : "No provider available." };
    return externalAllowed(s, p.remote || s.provider === "anthropic" || s.provider === "openai-compatible");
  }

  /** Exactly what a request would contain, for the consent screen. */
  consentPreview(tracks: readonly TrackInfo[], fields: readonly AssistantField[] = ALL_FIELDS): ConsentPreview {
    const s = getAssistantSettings(), p = this.provider(s);
    const sample = tracks.slice(0, 2), { payload } = buildClassifyPayload(sample, (r) => this.d.intel.getState().records[r], this.d.intel.getState().tags, fields);
    const text = classifyUserMessage(payload);
    return { provider: p?.label ?? "Local rules (nothing is sent)", model: p?.model ?? "local-rules-1", endpoint: s.provider === "anthropic" ? (s.baseUrl || DEFAULT_BASE_URL.anthropic) : s.provider === "openai-compatible" ? (s.baseUrl || DEFAULT_BASE_URL["openai-compatible"]) : "none", remote: !!p?.remote || s.provider === "anthropic",
      trackCount: tracks.length, fields: [...SENT_FIELDS], sample: text, approxTokens: Math.ceil((text.length / Math.max(1, sample.length)) * tracks.length / 4), audio: false };
  }
  /** Record that the user approved sending data to the currently selected provider/model/endpoint. */
  grantConsent() { const s = getAssistantSettings(); setAssistantSettings({ consent: { provider: s.provider, model: s.model, baseUrl: s.baseUrl, at: Date.now() } }); }
  revokeConsent() { setAssistantSettings({ consent: null }); }


  /** Local interpretation always; AI interpretation if permitted. Falls back (visibly) to local when AI is unavailable or its reply is unusable. */
  async interpret(text: string, opts: { useAi: boolean; deck?: DeckContext | null }): Promise<Interpretation & { note?: string }> {
    const tags = this.d.intel.getState().tags, local = interpretLocal(text, tags, opts.deck ?? null);
    if (!opts.useAi) return local;
    const ok = this.aiAvailable(), p = this.provider();
    if (!ok.ok || !p) return { ...local, note: `Used basic local interpretation. ${ok.reason ?? ""}`.trim() };
    const s = getAssistantSettings();
    try {
      const user = JSON.stringify({ request: cleanText(text, 500), schema: querySchemaForPrompt(tags), today: new Date().toISOString().slice(0, 10), deck: opts.deck ? { bpm: opts.deck.bpm, key: opts.deck.key } : null });
      const reply = await p.complete({ system: QUERY_SYSTEM, user, maxTokens: 2048, timeoutMs: s.timeoutMs });
      this.noteUsage(1, 0);
      const names = { tag: (id: string) => tags.find((t) => t.id === id)?.name ?? id, collection: (id: string) => id, field: (id: string) => FIELD_BY_ID.get(id)?.label ?? id };
      const r = resolveAiQuery(reply, tags, (id) => !!this.d.collections.get(id), (c: Condition) => describeCondition(c, names));
      if (!r.interp) return { ...local, note: `The AI reply could not be used (${r.problems[0] ?? "invalid"}). Showing basic local interpretation instead.` };
      return { ...r.interp, unmatched: [], clarifications: r.interp.clarifications };
    } catch (e) { return { ...local, note: `AI request failed (${e instanceof Error ? e.message : String(e)}). Showing basic local interpretation instead.` }; }
  }
  private noteUsage(requests: number, tracks: number) { const s = getAssistantSettings(); setAssistantSettings({ usage: { ...s.usage, requests: s.usage.requests + requests, tracksSent: s.usage.tracksSent + tracks, since: s.usage.since || Date.now() } }); }

  /** One crate from a description. */
  async draftCrate(request: string, opts: { useAi: boolean; deck?: DeckContext | null }) {
    const i = await this.interpret(request, opts);
    return { interp: i, draft: draftFromInterpretation(request, i) };
  }

  /** A proposed set of crates for an event. AI proposals are validated like any query; the local planner uses the app's templates. */
  async planCrates(request: string, opts: { useAi: boolean }): Promise<{ drafts: CrateDraft[]; assumptions: string[]; source: "local" | "ai"; note?: string }> {
    const tags = this.d.intel.getState().tags, local = planStructureLocal(request, tags);
    const base = { drafts: local.drafts, assumptions: local.assumptions, source: "local" as const };
    if (!opts.useAi) return base;
    const ok = this.aiAvailable(), p = this.provider();
    if (!ok.ok || !p) return { ...base, note: `Used the built-in planner. ${ok.reason ?? ""}`.trim() };
    try {
      const reply = await p.complete({ system: STRUCTURE_SYSTEM, user: JSON.stringify({ request: cleanText(request, 500), schema: querySchemaForPrompt(tags) }), maxTokens: 4096, timeoutMs: getAssistantSettings().timeoutMs });
      this.noteUsage(1, 0);
      const root = extractJson(reply) as { crates?: unknown[]; assumptions?: unknown };
      const drafts: CrateDraft[] = [], notes: string[] = [];
      for (const [i, c] of (Array.isArray(root.crates) ? root.crates : []).slice(0, 12).entries()) {
        const o = c as { name?: unknown; description?: unknown; icon?: unknown; color?: unknown; query?: unknown };
        const r = resolveAiQuery({ query: o.query, name: o.name, description: o.description, icon: o.icon, color: o.color }, tags, (id) => !!this.d.collections.get(id));
        if (!r.interp) { notes.push(`Crate ${i + 1} dropped: ${r.problems[0]}`); continue; }
        if (!r.interp.query.conditions.length) { notes.push(`“${cleanText(o.name, 40) || `Crate ${i + 1}`}” dropped: no usable conditions`); continue; }
        if (validateQuery(r.interp.query).length) continue;
        drafts.push({ ...draftFromInterpretation(cleanText(o.name, 60) || `Crate ${i + 1}`, r.interp), id: `ai${i}`, reason: [...r.interp.chips.map((x) => x.text), ...r.interp.dropped.map((x) => `⚠ ${x}`)].join(" · ") });
      }
      if (!drafts.length) return { ...base, note: `The AI proposal had no usable crates (${notes[0] ?? "empty"}). Showing the built-in plan.` };
      const as = Array.isArray(root.assumptions) ? root.assumptions.map((a) => cleanText(a, 200)).filter(Boolean) : [];
      return { drafts, assumptions: [...as, ...notes], source: "ai" };
    } catch (e) {
      if (e instanceof ProviderError || e instanceof Error) return { ...base, note: `AI request failed (${e.message}). Showing the built-in plan.` };
      return base;
    }
  }

  /** Items for the review centre, ordered tracks-first. */
  pending(): { ref: string; item: SuggestionItem }[] { return this.suggestions.items("pending").map(({ doc, item }) => ({ ref: doc.ref, item })); }
}
