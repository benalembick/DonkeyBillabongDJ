/**
 * LiveService — the live performance context. It joins three things that stay separate:
 *   PLAN (EventService), SESSION (this module, persisted to a key-value store) and PLAYBACK (read-only `decks()` snapshots).
 * It never loads, plays, stops or alters anything: the only outputs are data and, on explicit calls, edits to the event's own
 * request status / active stage. Starting a session or changing stage cannot affect audio, Auto DJ, recording or lighting.
 */
import { Emitter } from "../../core/events";
import type { TrackInfo } from "../../core/engine/types";
import type { EventService, KV } from "../events/EventStore";
import type { EventDoc, EventRequest, RequestStatus, Stage } from "../events/types";
import type { EventEnv } from "../events/pools";
import { detailedExplanation } from "./ranking";
import { actionById, expandScope, defaultScope, recommend, type LiveInputs } from "./recommend";
import { markPlayed, playedSet, statusOf, tickPlayed, unmarkPlayed, closeStopped, type PlayStatus } from "./played";
import { resolveReference, referenceKey } from "./reference";
import * as S from "./session";
import { defaultPrefs, validatePrefs } from "./prefs";
import { relatedTracks, type RelatedOptions } from "./related";
import type { ActionId, DeckSnapshot, LivePrefs, Notice, Recommendation, RecommendationSet, Reference, Scope, Session } from "./types";

export interface LiveDeps {
  events: EventService;
  env: () => EventEnv;
  collections: () => readonly { id: string; kind: string; parentId: string | null }[];
  tagInfo: (id: string) => { name: string; category: string } | undefined;
  decks: () => readonly DeckSnapshot[];
  autoDjRunning: () => boolean;
  /** Read-only: the Auto DJ queue/playlist is never an input or an output of this module. */
  now?: () => number;
}
interface Persisted { session: Session | null; savedAt: number; tickedAt: number | null }
const AUTO_PAUSE_AFTER_MS = 2 * 60_000;

export class LiveService extends Emitter<{ change: null; played: string[]; notice: Notice[] }> {
  prefs: LivePrefs = defaultPrefs();
  session: Session | null = null;
  private lastTick: number | null = null;
  private seq = 0; private latestSeq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Message about what happened when the previous session was recovered (shown once). */
  recoveryNote: string | null = null;
  constructor(private readonly deps: LiveDeps, private readonly sessionKv: KV | null, private readonly prefsKv: KV | null) { super(); }
  private now() { return this.deps.now?.() ?? Date.now(); }

  // ── persistence ───────────────────────────────────────────────────────────────────────
  load(): void {
    try { this.prefs = validatePrefs(JSON.parse(this.prefsKv?.get() ?? "null")); } catch { this.prefs = defaultPrefs(); }
    try {
      const p = JSON.parse(this.sessionKv?.get() ?? "null") as Persisted | null;
      if (p?.session && p.session.version === 1 && p.session.endedAt == null && (!p.session.eventId || this.deps.events.get(p.session.eventId))) {
        let s = p.session; const now = this.now(), seen = p.savedAt ?? now;
        // Time the app was closed must not count as performance time: pause the clock at the last moment we knew it was running.
        if (!s.paused && now - seen > AUTO_PAUSE_AFTER_MS) { s = S.pause(s, seen); this.recoveryNote = "Your previous performance session was restored. The timer was paused while the app was closed — resume it when you are ready."; }
        else this.recoveryNote = "Your previous performance session was restored.";
        this.session = s;
      }
    } catch { /* ignore: a damaged session is dropped, never a startup failure */ }
    this.emit("change", null);
  }
  private persist() { if (this.timer) return; this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 1000); }
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    try { this.sessionKv?.set(JSON.stringify({ session: this.session, savedAt: this.now(), tickedAt: this.lastTick } satisfies Persisted)); this.prefsKv?.set(JSON.stringify(this.prefs)); } catch { /* storage unavailable */ }
  }
  private commit(s: Session | null) { this.session = s; this.persist(); this.emit("change", null); }
  setPrefs(patch: Partial<LivePrefs>) { this.prefs = validatePrefs({ ...this.prefs, ...patch }); this.persist(); this.emit("change", null); }

  // ── context ───────────────────────────────────────────────────────────────────────────
  event(): EventDoc | null { return this.deps.events.activeEvent() ?? (this.session?.eventId ? this.deps.events.get(this.session.eventId) ?? null : null); }
  stage(): Stage | null { const e = this.event(); return e?.stages.find((s) => s.id === (this.session?.stageId ?? this.deps.events.getActive().stageId)) ?? null; }
  scope(): Scope { return this.prefs.scope ?? defaultScope(!!this.event()); }
  played(): Set<string> { return this.session ? playedSet(this.session.played) : new Set(); }
  playStatus(ref: string): PlayStatus { return this.session ? statusOf(this.session.played, ref) : "unplayed"; }
  reference(): Reference {
    const env = this.deps.env();
    return resolveReference(this.prefs.referenceMode, this.deps.decks(), env.byRef, env.intel, this.prefs.meaningful);
  }
  /** Changes only when the reference track or a meaningful tempo/key shift happens — use this as the auto-refresh trigger. */
  referenceKey(): string { return referenceKey(this.reference()); }

  // ── session lifecycle (never touches audio) ───────────────────────────────────────────
  start(): Session {
    const ev = this.deps.events.activeEvent() ?? null, s = S.newSession(ev, this.now());
    this.lastTick = null; this.commit(s);
    if (ev && s.stageId) this.deps.events.selectStage(s.stageId);
    return s;
  }
  pause() { if (this.session) this.commit(S.pause(this.session, this.now())); }
  resume() { if (this.session) this.commit(S.resume(this.session, this.now())); }
  end() { if (this.session) { this.commit(S.end(this.session, this.now())); this.flush(); } }
  /** Forget an ended session so a new one can start. */
  clear() { this.commit(null); this.flush(); }
  private withEvent(fn: (s: Session, e: EventDoc, now: number) => Session) { const e = this.event(); if (!this.session || !e || this.session.endedAt != null) return; const n = fn(this.session, e, this.now()); this.commit(n); if (n.stageId && n.stageId !== this.deps.events.getActive().stageId) this.deps.events.selectStage(n.stageId); }
  selectStage(stageId: string) { this.withEvent((s, e, n) => S.setStage(s, e, stageId, n)); }
  nextStage() { this.withEvent((s, e, n) => S.nextStage(e, s, n)); }
  previousStage() { this.withEvent((s, e, n) => S.previousStage(e, s, n)); }
  extendStage(min = 5) { this.withEvent((s, e, n) => (s.stageId ? S.adjustStage(s, e, s.stageId, min, n) : s)); }
  shortenStage(min = 5) { this.extendStage(-min); }
  finishStageEarly() { this.withEvent((s, e, n) => (s.stageId ? S.finishStageEarly(s, e, s.stageId, n) : s)); }
  skipStage(stageId?: string) { this.withEvent((s, e, n) => S.skipStage(s, e, stageId ?? s.stageId ?? "", n)); }
  timing() { const e = this.event(); return this.session ? S.timing(this.session, e, this.now()) : null; }
  /** Explicit, user-requested: write this session's stage-length adjustments into the event, or into a reusable copy of it. */
  saveTiming(asTemplateCopy: boolean): EventDoc | null {
    const e = this.event(); if (!e || !this.session) return null;
    const patch = S.timingPatch(this.session, e); if (!patch.length) return null;
    const target = asTemplateCopy ? this.deps.events.duplicateAsTemplate(e.id, `${e.name} (live timing)`) : e; if (!target) return null;
    // A copy has fresh stage ids: map by position.
    let cur: EventDoc | undefined = target;
    for (const p of patch) { const idx = e.stages.findIndex((x) => x.id === p.stageId), sid = asTemplateCopy ? target.stages[idx]?.id : p.stageId; if (sid) cur = this.deps.events.patchStage(target.id, sid, { minutes: p.minutes }) ?? cur; }
    return cur ?? null;
  }
  notices(): Notice[] {
    const e = this.event(); if (!e || !this.session) return [];
    const env = this.deps.env();
    return S.notices(this.session, { event: e, played: this.played(), trackExists: (r) => !!env.byRef(r), unavailable: (r) => !!env.byRef(r)?.unavailableReason, eligibleMustPlay: (r) => this.deps.events.eligibility(e.id, r) }, this.now());
  }
  dismissNotice(key: string) { if (this.session) this.commit(S.dismissNotice(this.session, key)); }
  postponeNotice(key: string, minutes = 5) { if (this.session) this.commit(S.postponeNotice(this.session, key, minutes, this.now())); }

  // ── playback observation (read-only) ──────────────────────────────────────────────────
  /** Call about once a second. Advances meaningful-play detection from deck snapshots and may complete one matching request. */
  tick(): string[] {
    const s = this.session; const now = this.now();
    if (!s || s.endedAt != null || s.paused) { this.lastTick = now; return []; }
    const decks = this.deps.decks(), env = this.deps.env();
    const r = tickPlayed(s.played, decks, this.lastTick, { now, stageId: s.stageId, eventId: s.eventId, autoDjRunning: this.deps.autoDjRunning(), durationOf: (ref) => { const d = env.byRef(ref)?.durationMs; return d ? d / 1000 : null; }, threshold: this.prefs.meaningful });
    this.lastTick = now;
    const closed = closeStopped(r.state, decks);
    if (closed === s.played && !r.newlyCounted.length && r.state.obs === s.played.obs) return [];
    let next: Session = { ...s, played: closed };
    for (const ref of r.newlyCounted) next = this.completeOneRequest(next, ref);
    this.commit(next);
    if (r.newlyCounted.length) this.emit("played", r.newlyCounted);
    return r.newlyCounted;
  }
  markPlayed(ref: string) { if (!this.session) return; let n: Session = { ...this.session, played: markPlayed(this.session.played, ref) }; n = this.completeOneRequest(n, ref); this.commit(n); this.emit("played", [ref]); }
  undoPlayed(ref: string) { if (this.session) this.commit({ ...this.session, played: unmarkPlayed(this.session.played, ref) }); }

  // ── requests (with undo) ──────────────────────────────────────────────────────────────
  /** Exactly ONE outstanding request for this track — the highest priority, then the oldest — is marked completed, and it is logged for undo. */
  private completeOneRequest(s: Session, ref: string): Session {
    const e = this.event(); if (!e) return s;
    const open = e.requests.filter((r) => r.ref === ref && ["matched", "accepted", "prepared"].includes(r.status)).sort((a, b) => a.priority - b.priority || a.receivedAt - b.receivedAt);
    const r = open[0]; if (!r) return s;
    this.deps.events.patchRequest(e.id, r.id, { status: "completed" });
    return { ...s, requestLog: [...s.requestLog, { requestId: r.id, from: r.status, to: "completed", at: this.now() }].slice(-50) };
  }
  addRequest(song: string, artist = "", extra: Partial<EventRequest> = {}) { const e = this.event(); if (!e) return null; return this.deps.events.addRequest(e.id, { song, artist, ...extra }); }
  setRequestStatus(requestId: string, status: RequestStatus) {
    const e = this.event(); const r = e?.requests.find((x) => x.id === requestId); if (!e || !r) return;
    this.deps.events.patchRequest(e.id, requestId, { status });
    if (this.session) this.commit({ ...this.session, requestLog: [...this.session.requestLog, { requestId, from: r.status, to: status, at: this.now() }].slice(-50) });
  }
  /** Undo the most recent request status change (manual or automatic). */
  undoRequestChange(): boolean {
    const e = this.event(), s = this.session; const last = s?.requestLog[s.requestLog.length - 1]; if (!e || !s || !last) return false;
    if (e.requests.some((r) => r.id === last.requestId)) this.deps.events.patchRequest(e.id, last.requestId, { status: last.from as RequestStatus });
    this.commit({ ...s, requestLog: s.requestLog.slice(0, -1) }); return true;
  }

  // ── feedback (session only) ───────────────────────────────────────────────────────────
  rate(ref: string, rating: 1 | 2 | 3 | 4 | 5) { if (this.session) this.commit(S.addFeedback(this.session, ref, rating, this.now())); }
  undoRating(id: string) { if (this.session) this.commit(S.undoFeedback(this.session, id)); }

  // ── recommendations ───────────────────────────────────────────────────────────────────
  pin(ref: string, on = true) { if (this.session) this.commit({ ...this.session, pinned: on ? [...new Set([...this.session.pinned, ref])] : this.session.pinned.filter((r) => r !== ref) }); }
  dismiss(ref: string, on = true) { if (this.session) this.commit({ ...this.session, dismissedRecs: on ? [...new Set([...this.session.dismissedRecs, ref])] : this.session.dismissedRecs.filter((r) => r !== ref) }); }
  /** Latest request number issued. A result whose `seq` is lower than this is stale and must be ignored by the caller. */
  isCurrent(seq: number) { return seq === this.latestSeq; }
  inputs(scope: Scope = this.scope(), over: Partial<LiveInputs> = {}): LiveInputs {
    const ev = this.event(), env = this.deps.env(), seq = ++this.seq; this.latestSeq = seq;
    return { env, event: ev, stageResults: ev ? this.deps.events.stageResults(ev.id) : null, stageId: this.session?.stageId ?? this.deps.events.getActive().stageId, collections: this.deps.collections(), reference: this.reference(), played: this.played(), playedPolicy: this.prefs.playedPolicy, profileId: this.prefs.profileId, customWeights: this.prefs.customWeights, params: this.prefs.params, scope, tagName: this.deps.tagInfo, shown: this.session?.shown, dismissed: this.session?.dismissedRecs, pinned: this.session?.pinned, seed: this.session?.id, seq, ...over };
  }
  run(action: ActionId, over: Partial<LiveInputs> = {}): RecommendationSet {
    const set = recommend(action, this.inputs(this.scope(), over));
    if (action === "surprise" && this.session && set.items.length) { this.session = { ...this.session, shown: [...new Set([...this.session.shown, ...set.items.slice(0, 20).map((i) => i.ref)])].slice(-300) }; this.persist(); }
    return set;
  }
  /** Widen the search one step (stage → event → backup → library). Mandatory restrictions are applied at every step by `recommend`. */
  expandSearch(): Scope | null { const n = expandScope(this.scope(), !!this.event()); if (n) this.setPrefs({ scope: n }); return n; }
  explain(r: Recommendation): string[] { const ev = this.event(); return detailedExplanation(r, ev ? "Meets every mandatory restriction of this event (re-checked just now)." : "No event is active, so no event restrictions apply (unavailable files are still excluded)."); }
  related(seed: TrackInfo, o: RelatedOptions) { return relatedTracks(seed, this.deps.env(), (id) => { const t = this.deps.tagInfo(id); return t ? { name: t.name, category: t.category as never } : undefined; }, { ...o, event: o.event ?? this.event() }); }
  actionLabel(a: ActionId) { return actionById(a).label; }

  /**
   * Validate tracks right before they are handed to event preparation or an event-aware deck action. The caller performs the actual
   * Preparation Queue add (checking `queueEditLocked` for Auto DJ); this only decides what is allowed and records its origin.
   */
  checkForStaging(refs: string[]): { allowed: string[]; refused: { ref: string; reasons: string[] }[] } {
    const e = this.event(), allowed: string[] = [], refused: { ref: string; reasons: string[] }[] = [];
    for (const ref of refs) { const why = e ? this.deps.events.eligibility(e.id, ref) : this.deps.env().byRef(ref)?.unavailableReason ? ["File is unavailable"] : []; if (why.length) refused.push({ ref, reasons: why }); else allowed.push(ref); }
    return { allowed, refused };
  }
  recordStaging(refs: string[]) { const e = this.event(), st = this.stage(); if (e && st && refs.length) this.deps.events.recordStaged(e.id, st.id, refs); }
}
