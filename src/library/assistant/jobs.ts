/**
 * Classification jobs: queue, pause/resume/cancel, retry, restart recovery, de-duplication, batching and rate limiting.
 *
 * The runner is cooperative — it works in small chunks and yields to the event loop between them, never touches the audio
 * engine, and can wait while a deck is playing. It writes only suggestions (SuggestionStore); metadata changes only when the
 * user accepts, or — if explicitly enabled for the job — for strong, deterministic, non-conflicting values from embedded data.
 */
import { Emitter } from "../../core/events";
import type { TrackInfo } from "../../core/engine/types";
import type { DocPersistence } from "../../setstudio/DocStore";
import type { IntelligenceTag, TrackIntelligence } from "../TrackIntelligenceStore";
import { evidenceFingerprint, finalizeDraft, gatherEvidence, localDrafts, mergeItems, type ClassifyContext } from "./classify";
import { applyMode, dropOccupiedTagCategories } from "./pipeline";
import { buildClassifyPayload, CLASSIFY_SYSTEM, classifyUserMessage, SENT_FIELDS } from "./prompts";
import { enrichDrafts, looselyMatching, matching, MB_MODEL, type MbRecording } from "./enrich";
import { ProviderError, type AssistantProvider } from "./providers";
import type { AssistantSettings } from "./settings";
import { externalAllowed } from "./settings";
import type { SuggestionStore } from "./SuggestionStore";
import { hash53, type AssistantField, type JobConfig, type JobDoc, type SuggestionItem } from "./types";
import { validateClassification } from "./validate";

export const MAX_PERSISTED_REMAINING = 20_000;
export const configId = (c: JobConfig) => hash53(JSON.stringify([c.mode, [...c.fields].sort(), c.sources, c.provider, c.model, c.depth]));

export interface JobDeps {
  library: { getByRef(ref: string): TrackInfo | null };
  intel: { get(ref: string): TrackIntelligence; getState(): { tags: IntelligenceTag[]; records: Record<string, TrackIntelligence> } };
  suggestions: SuggestionStore;
  persist: DocPersistence | null;
  provider: () => AssistantProvider | null;
  /** MusicBrainz text lookup (desktop only). */
  lookup?: (q: { artist: string; title: string }) => Promise<{ ok: true; recordings: MbRecording[]; artistTags?: { name: string; count: number }[] } | { ok: false; error: string; retryable?: boolean }>;
  settings: () => AssistantSettings;
  isPlaying?: () => boolean;
  /** Test hooks. */
  sleep?: (ms: number) => Promise<void>;
  yieldFn?: () => Promise<void>;
  now?: () => number;
  onError?: (e: unknown) => void;
  onUsage?: (u: { requests: number; tracks: number }) => void;
  /** Called after suggestions that were auto-applied (deterministic, opted in). */
  autoAccept?: (ref: string, item: SuggestionItem) => Promise<boolean>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const defaultYield = () => new Promise<void>((r) => setTimeout(r, 0));

export class AssistantJobs extends Emitter<{ change: JobDoc | null }> {
  private jobs = new Map<string, JobDoc>();
  private abort: AbortController | null = null;
  private activeId: string | null = null;
  private pauseRequested = false;
  private skipSet = new Set<string>();
  private lastPersist = 0;
  private runningPromise: Promise<void> | null = null;
  private lastRequestAt = 0;
  /** Skip the "already analysed" cache and re-run every track. */
  force = false;
  /** Also bring back suggestions the user already rejected (an explicit reanalysis request). */
  reanalyse = false;
  constructor(private readonly d: JobDeps) { super(); }

  async load() {
    try {
      const rows = (this.d.persist ? await this.d.persist.list("aijob") : []) as JobDoc[];
      for (const j of rows) if (j && typeof j.id === "string") {
        // A job that was running when the app closed is "interrupted", resumable from where it stopped.
        if (j.status === "running" || j.status === "queued") { j.status = "interrupted"; this.persist(j, true); }
        this.jobs.set(j.id, j);
      }
    } catch (e) { this.d.onError?.(e); }
    this.emit("change", this.current());
  }
  list(): JobDoc[] { return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt); }
  get(id: string) { return this.jobs.get(id); }
  current(): JobDoc | null { return (this.activeId && this.jobs.get(this.activeId)) || this.list()[0] || null; }
  active(): JobDoc | null { return this.activeId ? this.jobs.get(this.activeId) ?? null : null; }

  /** Create a job for the given refs. Duplicate refs are removed; refs beyond the per-job limit are refused with a clear count. */
  create(refs: string[], config: JobConfig): { job: JobDoc; dropped: number } {
    const unique = [...new Set(refs)];
    const limit = this.d.settings().maxTracksPerJob;
    const external = config.sources.ai && config.provider !== "local";
    const used = external ? unique.slice(0, limit) : unique;
    const now = (this.d.now ?? Date.now)();
    const job: JobDoc = {
      id: `aijob_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, createdAt: now, updatedAt: now, status: "queued", config, remaining: used.slice(0, MAX_PERSISTED_REMAINING), truncated: used.length > MAX_PERSISTED_REMAINING,
      total: used.length, processed: 0, suggestions: 0, skippedCached: 0, skippedUser: 0, failed: 0, errors: [], providerCalls: 0, providerTracksSent: 0, startedAt: null, finishedAt: null, current: "",
    };
    this.jobs.set(job.id, job); this.runRefs.set(job.id, used); this.persist(job, true); this.emit("change", job);
    return { job, dropped: unique.length - used.length };
  }
  private runRefs = new Map<string, string[]>();

  start(id: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job) return Promise.resolve();
    if (this.runningPromise) return this.runningPromise;
    if (job.status === "completed" || job.status === "cancelled") return Promise.resolve();
    if (!this.runRefs.has(id)) this.runRefs.set(id, [...job.remaining]);
    job.status = "running"; job.startedAt ??= (this.d.now ?? Date.now)(); this.activeId = id; this.pauseRequested = false; this.abort = new AbortController();
    this.persist(job, true); this.emit("change", job);
    this.runningPromise = this.run(job).finally(() => { this.runningPromise = null; });
    return this.runningPromise;
  }
  pause() { const j = this.active(); if (j && j.status === "running") { this.pauseRequested = true; } }
  resume(id?: string) { const j = id ? this.jobs.get(id) : this.active() ?? this.list().find((x) => x.status === "paused" || x.status === "interrupted"); /* run() flips the status to paused and then flushes suggestions; a resume in that window must wait for it to finish, not be swallowed */ if (j && (j.status === "paused" || j.status === "interrupted")) return (this.runningPromise ?? Promise.resolve()).then(() => this.start(j.id)); return Promise.resolve(); }
  cancel(id?: string) {
    const j = id ? this.jobs.get(id) : this.active();
    if (!j) return;
    if (this.activeId === j.id && this.runningPromise) { this.abort?.abort(); this.pauseRequested = false; this.cancelling = true; }
    else if (j.status !== "completed") { j.status = "cancelled"; j.finishedAt = (this.d.now ?? Date.now)(); this.persist(j, true); this.emit("change", j); }
  }
  private cancelling = false;
  /** The next tracks a job will process (for the "skip individual tracks" list). */
  upcoming(id: string, n = 20): string[] { return (this.runRefs.get(id) ?? this.jobs.get(id)?.remaining ?? []).filter((r) => !this.skipSet.has(r)).slice(0, n); }
  /** Skip one track in the running job. */
  skip(ref: string) { this.skipSet.add(ref); }
  /** Re-queue the failed tracks of a finished job as a new job with the same configuration. */
  retryFailed(id: string): JobDoc | null {
    const j = this.jobs.get(id); if (!j || !j.errors.length) return null;
    return this.create(j.errors.map((e) => e.ref).filter(Boolean), j.config).job;
  }
  /** True once the active job has stopped (paused/finished/cancelled). */
  async idle() { await this.runningPromise; }

  private persist(j: JobDoc, force = false) {
    const now = (this.d.now ?? Date.now)();
    if (!force && now - this.lastPersist < 1000) return;
    this.lastPersist = now; j.updatedAt = now;
    const refs = this.runRefs.get(j.id);
    const doc: JobDoc = { ...j, remaining: refs ? refs.slice(0, MAX_PERSISTED_REMAINING) : j.remaining, errors: j.errors.slice(0, 200) };
    void Promise.resolve(this.d.persist?.save("aijob", structuredClone(doc))).catch((e) => this.d.onError?.(e));
  }

  async remove(id: string) { this.jobs.delete(id); this.runRefs.delete(id); await this.d.persist?.remove("aijob", id); this.emit("change", this.current()); }

  /** Wait while a deck is playing, if the user asked for that. Returns false if cancelled meanwhile. */
  private async waitForQuiet(job: JobDoc): Promise<boolean> {
    const s = this.d.settings();
    while (s.pauseDuringPlayback && this.d.isPlaying?.() && !this.abort?.signal.aborted && !this.pauseRequested) {
      job.current = "Waiting for playback to stop…"; this.emit("change", job);
      await (this.d.sleep ?? defaultSleep)(1000);
    }
    return !this.abort?.signal.aborted;
  }

  private async run(job: JobDoc) {
    const refs = this.runRefs.get(job.id)!, cfg = job.config, cid = configId(cfg);
    const sleep = this.d.sleep ?? defaultSleep, yieldFn = this.d.yieldFn ?? defaultYield;
    const settings = this.d.settings(), provider = cfg.sources.ai ? this.d.provider() : null;
    const aiOn = !!provider && externalAllowed(settings, provider.remote).ok && !(settings.offline && provider.remote);
    if (cfg.sources.ai && !aiOn) job.errors.push({ ref: "", message: provider ? `AI step skipped: ${externalAllowed(settings, provider.remote).reason ?? "not permitted"} Local rules were still used.` : "AI step skipped: no provider is configured. Local rules were still used." });
    const fields = new Set<AssistantField>(cfg.fields);
    const enrichOn = !!cfg.sources.enrichment && (fields.has("genre") || fields.has("year"));
    if (enrichOn && (!this.d.lookup || settings.offline)) job.errors.push({ ref: "", message: `MusicBrainz lookup skipped: ${settings.offline ? "Offline mode is on." : "it is only available in the desktop app."} Local rules were still used.` });
    const mbOn = enrichOn && !!this.d.lookup && !settings.offline;
    let mbFailures = 0, mbStopped = false;
    const chunkSize = aiOn ? settings.batchSize : mbOn ? 10 : 50;
    try {
      while (refs.length && !this.abort!.signal.aborted && !this.pauseRequested) {
        if (!(await this.waitForQuiet(job))) break;
        const chunk = refs.splice(0, chunkSize);
        const tracks: { t: TrackInfo; rec: TrackIntelligence; fp: string; items: SuggestionItem[] }[] = [];
        for (const ref of chunk) {
          if (this.skipSet.has(ref)) { job.skippedUser++; job.processed++; continue; }
          const t = this.d.library.getByRef(ref);
          if (!t) { job.failed++; job.processed++; job.errors.push({ ref, message: "Track is no longer in the library" }); continue; }
          const rec = this.d.intel.get(ref), e = gatherEvidence(t, rec), fp = evidenceFingerprint(e, cid);
          if (!this.force && this.d.suggestions.isSeen(ref, fp)) { job.skippedCached++; job.processed++; continue; }
          const ctx: ClassifyContext = { tags: this.d.intel.getState().tags, learnedTags: this.d.suggestions.prefs().enabled ? this.d.suggestions.prefs().tagMap : {}, fields, sources: cfg.sources, configId: cid, jobId: job.id, now: (this.d.now ?? Date.now)() };
          const items = localDrafts(e, rec, ctx).map((d) => finalizeDraft(d, e, rec, ctx, "local-rules-1", fp));
          tracks.push({ t, rec, fp, items });
        }
        job.current = tracks[0] ? `${tracks[0].t.artist ? `${tracks[0].t.artist} – ` : ""}${tracks[0].t.title}` : job.current;

        if (aiOn && tracks.length) await this.aiBatch(job, provider!, tracks, fields, cid, sleep);
        if (mbOn && !mbStopped) for (const x of tracks) {
          if (this.abort!.signal.aborted) break;
          const e = gatherEvidence(x.t, x.rec);
          const needGenre = fields.has("genre") && (cfg.mode === "improve" || cfg.mode === "selected" || !(x.rec.genre ?? e.genre)), needYear = fields.has("year") && (cfg.mode === "improve" || cfg.mode === "selected" || (x.rec.year ?? e.year) == null);
          if (!(needGenre || needYear) || !e.title.trim() || !e.artist.trim()) continue;
          job.current = `Looking up ${e.artist} – ${e.title}`; this.emit("change", job);
          let r = await this.d.lookup!({ artist: e.artist, title: e.title }); job.lookups = (job.lookups ?? 0) + 1;
          if (!r.ok && r.retryable && !this.abort!.signal.aborted) { await sleep(5000); r = await this.d.lookup!({ artist: e.artist, title: e.title }); job.lookups++; }
          if (!r.ok) {
            if (++mbFailures >= 3) { mbStopped = true; job.errors.push({ ref: "", message: `MusicBrainz lookup stopped after repeated failures (${r.error}). Local suggestions were kept; run the job again later to retry.` }); break; }
            continue;
          }
          mbFailures = 0;
          const ctx: ClassifyContext = { tags: this.d.intel.getState().tags, fields: new Set<AssistantField>([...(needGenre ? ["genre" as const] : []), ...(needYear ? ["year" as const] : [])]), sources: cfg.sources, configId: cid, jobId: job.id, now: (this.d.now ?? Date.now)() };
          const drafts = enrichDrafts(e, r.recordings, ctx.fields, undefined, r.artistTags), mb = (job.mb ??= { noResults: 0, noConfidentMatch: 0, matchedNoTags: 0, tagsUnmapped: 0, suggested: 0, examples: [] });
          if (!r.recordings.length) mb.noResults++;
          else { const ok = matching(e, r.recordings).length ? matching(e, r.recordings) : looselyMatching(e, r.recordings); if (!ok.length) { mb.noConfidentMatch++; if (mb.examples.length < 4) mb.examples.push(`“${e.artist} – ${e.title}” vs MusicBrainz “${r.recordings[0]!.artist} – ${r.recordings[0]!.title}” (score ${r.recordings[0]!.score})`); } else if (!drafts.length) { if (ok.some((m) => m.tags.length)) { mb.tagsUnmapped++; if (mb.examples.length < 4) mb.examples.push(`“${e.title}” matched but its tags (${ok[0]!.tags.slice(0, 3).map((t) => t.name).join(", ")}) map to no genre`); } else mb.matchedNoTags++; } }
          if (drafts.length) mb.suggested++;
          for (const d of drafts) x.items.push(finalizeDraft(d, e, x.rec, ctx, MB_MODEL, x.fp));
        }

        const tagCat = new Map(this.d.intel.getState().tags.map((t) => [t.id, t.category as string]));
        for (const x of tracks) {
          let items = mergeItems(x.items);
          items = applyMode(items, x.rec, cfg.mode);
          items = dropOccupiedTagCategories(items, x.rec, (id) => tagCat.get(id), cfg.mode);
          const r = this.d.suggestions.upsert(x.t.ref, items, x.fp, { force: this.reanalyse });
          job.suggestions += r.added; job.processed++;
          if (cfg.approval === "auto-deterministic" && this.d.autoAccept) for (const it of items) {
            // Only strong, rule-derived values from embedded data, filling an empty field. Never tags, content or family decisions.
            if (it.deterministic && it.strength === "strong" && it.kind === "scalar" && !it.conflict && it.current === null && (it.field === "year" || it.field === "genre" || it.field === "trackVersion")) await this.d.autoAccept(x.t.ref, it);
          }
        }
        this.persist(job); this.emit("change", job);
        await yieldFn();
      }
    } catch (e) { job.status = "failed"; job.errors.push({ ref: "", message: String(e instanceof Error ? e.message : e) }); this.d.onError?.(e); }
    const now = (this.d.now ?? Date.now)();
    if (job.status !== "failed") {
      if (this.abort!.signal.aborted || this.cancelling) { job.status = "cancelled"; job.finishedAt = now; }
      else if (this.pauseRequested && refs.length) job.status = "paused";
      else { job.status = "completed"; job.finishedAt = now; }
    } else job.finishedAt = now;
    job.remaining = refs.slice(0, MAX_PERSISTED_REMAINING); job.current = "";
    this.cancelling = false; this.pauseRequested = false;
    if (job.status === "completed" || job.status === "cancelled" || job.status === "failed") { this.runRefs.delete(job.id); this.activeId = job.status === "completed" ? job.id : this.activeId; }
    await this.d.suggestions.flush();
    this.persist(job, true); this.emit("change", job);
  }

  /** One provider round trip per batch, with concurrency, rate limiting and bounded retries with back-off. */
  private async aiBatch(job: JobDoc, provider: AssistantProvider, tracks: { t: TrackInfo; rec: TrackIntelligence; fp: string; items: SuggestionItem[] }[], fields: Set<AssistantField>, cid: string, sleep: (ms: number) => Promise<void>) {
    const s = this.d.settings(), now = this.d.now ?? Date.now;
    const { idToRef, payload } = buildClassifyPayload(tracks.map((x) => x.t), (ref) => this.d.intel.getState().records[ref], this.d.intel.getState().tags, [...fields]);
    const minGap = 60_000 / s.requestsPerMinute;
    const wait = Math.max(0, this.lastRequestAt + minGap - now());
    if (wait > 0) await sleep(wait);
    this.lastRequestAt = now();
    let attempt = 0, lastErr = "";
    while (attempt <= s.retries && !this.abort!.signal.aborted) {
      try {
        job.providerCalls++; job.providerTracksSent += tracks.length; this.d.onUsage?.({ requests: 1, tracks: tracks.length });
        const text = await provider.complete({ system: CLASSIFY_SYSTEM, user: classifyUserMessage(payload), maxTokens: 4096, timeoutMs: s.timeoutMs, signal: this.abort!.signal });
        const v = validateClassification(text, { idToRef, tags: this.d.intel.getState().tags, learnedTags: this.d.suggestions.prefs().enabled ? this.d.suggestions.prefs().tagMap : {}, fields, provider: provider.label, model: provider.model, sentFields: [...SENT_FIELDS] });
        if (!v.ok) { lastErr = v.problems[0] ?? "Invalid response"; break; }
        for (const p of v.problems.slice(0, 3)) job.errors.push({ ref: "", message: `AI response: ${p}` });
        const byRef = new Map(tracks.map((x) => [x.t.ref, x]));
        for (const [ref, drafts] of v.drafts) {
          const x = byRef.get(ref); if (!x) continue;
          const e = gatherEvidence(x.t, x.rec);
          const ctx: ClassifyContext = { tags: this.d.intel.getState().tags, fields, sources: job.config.sources, configId: cid, jobId: job.id, now: now() };
          for (const d of drafts) x.items.push(finalizeDraft({ field: d.field, kind: d.kind, suggested: d.suggested, strength: d.strength, source: "ai", explanation: d.explanation, evidence: d.evidence, deterministic: false, tagCategory: d.tagCategory, tagId: d.tagId, newTagName: d.newTagName }, e, x.rec, ctx, `${provider.id}:${provider.model}`, x.fp));
        }
        return;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        const retryable = e instanceof ProviderError ? e.retryable : false;
        if (!retryable || attempt >= s.retries) break;
        await sleep(Math.min(30_000, 1000 * 2 ** attempt)); attempt++;
      }
    }
    if (!this.abort!.signal.aborted) {
      job.failed += tracks.length; job.errors.push({ ref: "", message: `AI request failed for ${tracks.length} track${tracks.length === 1 ? "" : "s"}: ${lastErr}. Local suggestions were still kept.` });
      for (const x of tracks) job.errors.push({ ref: x.t.ref, message: `AI classification failed: ${lastErr}` });
    }
  }

  /** Estimated remaining seconds, or null while the sample is too small to be reliable. */
  static eta(job: JobDoc, now = Date.now()): number | null {
    if (!job.startedAt || job.status !== "running") return null;
    const done = job.processed - job.skippedCached, sec = (now - job.startedAt) / 1000;
    if (done < 20 || sec < 2) return null;
    return Math.round(((job.total - job.processed) * sec) / done);
  }
}
