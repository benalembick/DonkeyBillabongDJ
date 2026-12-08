/**
 * Quantised performance-action scheduler — shared by stems (Phase 2B) and, later, Sampler launching,
 * looping, sequencing, clips and intelligent mixing. Built on the shared timing (timing.ts); no clock of its own.
 *
 *   request ─→ validate (targets, Auto DJ ownership, conflicts, timing) ─→ queued on a beat/bar boundary
 *        │            immediate actions run straight away                       │  re-checked every tick:
 *        │                                                                      │  track changed → cancelled
 *        │                                                                      │  seek / jump / grid edit /
 *        │                                                                      │  master change → re-anchored
 *        │                                                                      │  reference paused → waits
 *        ▼                                                                      ▼
 *   observable state (LEDs, UI)              commit ≈ 80 ms + render-ahead before the boundary:
 *                                            audio actions get the boundary as an AUDIO-CLOCK time
 *                                            (applied by the deck worklets in that render quantum —
 *                                            several decks change together); others run on a JS timer.
 *                                                                               │
 *   committed ("executing") until the audio clock reaches the boundary: still listed as pending (LEDs keep
 *   flashing), still cancellable / replaceable / re-anchored on a seek, pause or track change — the change
 *   is revoked from the audio timeline (`revoke`) until the renderer is about to play it (REVOKE_MARGIN_S).
 *   Then "completed" and `settle` runs. Immediate actions never touch committed changes unless they are in
 *   the same conflict group (explicit replacement) — see DJEngine "scheduled stem changes".
 *
 * Accuracy: audio-clock actions start in the render quantum containing the boundary (≤ ½ quantum ≈ 1.3 ms at
 * 48 kHz) plus the playhead estimate error (≤ one quantum); then the target's own smoothing (stems: 6 ms ramp).
 * JS-timer actions: renderer timer jitter (typically 1–16 ms). Not sample-accurate.
 */
import { Emitter } from "../events";
import { deckTiming, msUntil, quantizeBoundary, type DeckTiming, type GridInfo } from "./timing";

export type Quantize = "immediate" | "1/16" | "1/8" | "1/4" | "1/2" | "1" | "2" | "1bar" | "2bar" | "4bar" | "8bar";

/** Quantise options in beats (bars assume 4/4 — beat grids carry no time signature; see docs). */
export const QUANTIZE_OPTIONS: readonly { id: Quantize; label: string; beats: number }[] = [
  { id: "immediate", label: "Immediate", beats: 0 },
  { id: "1/16", label: "1/16 beat", beats: 1 / 16 },
  { id: "1/8", label: "1/8 beat", beats: 1 / 8 },
  { id: "1/4", label: "1/4 beat", beats: 1 / 4 },
  { id: "1/2", label: "1/2 beat", beats: 1 / 2 },
  { id: "1", label: "Next beat", beats: 1 },
  { id: "2", label: "2 beats", beats: 2 },
  { id: "1bar", label: "Next bar", beats: 4 },
  { id: "2bar", label: "2 bars", beats: 8 },
  { id: "4bar", label: "4 bars", beats: 16 },
  { id: "8bar", label: "8 bars", beats: 32 },
];
export const quantizeBeats = (q: Quantize): number => QUANTIZE_OPTIONS.find((o) => o.id === q)?.beats ?? 0;
export const isQuantize = (v: unknown): v is Quantize => QUANTIZE_OPTIONS.some((o) => o.id === v);

export type ActionStatus = "requested" | "queued" | "executing" | "completed" | "cancelled" | "rejected" | "failed";

export interface ActionRequest {
  /** e.g. "stem.mute", "stem.swap", "stem.blend". */
  type: string;
  /** Identity for LEDs and second-press cancel, e.g. "stem:0:1:mute". */
  key: string;
  label: string;
  /** Who asked: "launchpad", "virtual", "ui", "keyboard", "midi", "system"… */
  source: string;
  /** Owner whose disconnect cancels it (e.g. "launchpad:hardware"); null = survives. */
  owner?: string | null;
  /** Target decks (identities are checked at execution). */
  decks: number[];
  quantize: Quantize;
  /** Whose beat grid defines the boundary: the master deck, or the first target deck ("deck"). */
  clock?: "master" | "deck";
  /** Queued actions in the same group are replaced by a newer request (default) or block it ("keep"). */
  conflictGroup?: string | null;
  onConflict?: "replace" | "keep";
  /** With no usable timing, run immediately instead of refusing (only when the user chose that). */
  fallbackImmediate?: boolean;
  /** Execution-time check (also run at request time): reason it can't run, or null. */
  validate?: () => string | null;
  /**
   * Perform it. `at` = audio-clock seconds (only for audioScheduled); `id` identifies this action so the
   * change committed for `at` can be revoked. Return an error string to fail.
   */
  run: (at?: number, id?: number) => string | null | void;
  /** run() can take an audio-clock time and the audio engine applies it at that moment (precise). */
  audioScheduled?: boolean;
  /** Take back what run(at, id) committed (cancel / replace / re-anchor before the audio plays it). */
  revoke?: (id: number) => void;
  /** The committed change has been heard (bring observable state up to date). */
  settle?: () => void;
}

export interface ScheduledAction {
  readonly id: number;
  readonly type: string;
  readonly key: string;
  readonly label: string;
  readonly source: string;
  readonly owner: string | null;
  readonly decks: readonly number[];
  readonly quantize: Quantize;
  readonly conflictGroup: string | null;
  status: ActionStatus;
  reason: string | null;
  /** Reference deck and its track time of the boundary; null for immediate. */
  boundary: { deck: number; trackTime: number } | null;
  /** Wall-clock ms until the boundary at the last check (null while the reference deck is paused). */
  dueInMs: number | null;
  /** The grid is set by hand or confidently analysed (false: an estimated grid was used). */
  reliable: boolean;
  requestedAt: number;
  executedAt: number | null;
  /** Track identity per target deck at request time. */
  readonly identity: Readonly<Record<number, string | null>>;
}

export interface SchedulerEngine {
  getState(): { masterDeck: number | null; decks: { status: string; playing: boolean; rate: number; beatGrid: GridInfo | null; track: { ref: string } | null }[] };
  getPosition(deck: number): number;
}

export interface SchedulerDeps {
  engine: SchedulerEngine;
  /** The audio engine's audible clock (seconds) and render-ahead; absent → JS-timer execution only. */
  audioClock?: { contextNow?(): number | null; renderAhead?(): number } | null;
  /** Why a deck is owned by automation right now (Auto DJ mid-transition), or null. */
  guard?: (deck: number) => string | null;
  now?: () => number;
  timers?: { setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>; clearTimeout(t: ReturnType<typeof setTimeout>): void };
}

const TICK_MS = 10;
const COMMIT_MS = 80;
/** A committed audio change can be revoked until the renderer is this close to playing it (s). */
export const REVOKE_MARGIN_S = 0.008;
const HISTORY = 60;
/** Playhead more than this (track s) off the prediction = a discontinuity (seek, jump, loop wrap, roll). */
const JUMP_S = 0.03;

interface Live {
  a: ScheduledAction;
  req: ActionRequest;
  ref: number | null;
  last: { pos: number; at: number; rate: number; bpm: number; firstBeat: number } | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** Audio-clock time the change is committed for (run(at) done, not heard yet), or null. */
  committed: number | null;
}

export class ActionScheduler extends Emitter<{ change: void; action: ScheduledAction }> {
  private readonly engine: SchedulerEngine;
  private readonly audioClock: SchedulerDeps["audioClock"];
  private guard: (deck: number) => string | null;
  private readonly now: () => number;
  private readonly timers: NonNullable<SchedulerDeps["timers"]>;
  private live: Live[] = [];
  private history: ScheduledAction[] = [];
  private nextId = 1;
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private snap: readonly ScheduledAction[] | null = null;

  constructor(deps: SchedulerDeps) {
    super();
    this.engine = deps.engine;
    this.audioClock = deps.audioClock ?? null;
    this.guard = deps.guard ?? (() => null);
    this.now = deps.now ?? (() => performance.now());
    this.timers = deps.timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t) };
  }

  setGuard(fn: (deck: number) => string | null): void {
    this.guard = fn;
  }

  // ───────────── observation ─────────────

  /** Queued actions (stable array until something changes). */
  pending(): readonly ScheduledAction[] {
    if (!this.snap) this.snap = this.live.map((l) => l.a);
    return this.snap;
  }

  /** Recent finished actions, newest first. */
  recent(): readonly ScheduledAction[] {
    return this.history;
  }

  /** A queued action whose key equals `key` (or starts with it when `prefix`). */
  queued(key: string, prefix = false): ScheduledAction | null {
    return this.live.find((l) => (prefix ? l.a.key.startsWith(key) : l.a.key === key))?.a ?? null;
  }

  // ───────────── requests ─────────────

  request(req: ActionRequest): ScheduledAction {
    const state = this.engine.getState();
    const identity: Record<number, string | null> = {};
    for (const d of req.decks) identity[d] = state.decks[d]?.status === "ready" ? state.decks[d].track?.ref ?? null : null;
    const a: ScheduledAction = {
      id: this.nextId++,
      type: req.type,
      key: req.key,
      label: req.label,
      source: req.source,
      owner: req.owner ?? null,
      decks: req.decks.slice(),
      quantize: req.quantize,
      conflictGroup: req.conflictGroup ?? null,
      status: "requested",
      reason: null,
      boundary: null,
      dueInMs: null,
      reliable: true,
      requestedAt: this.now(),
      executedAt: null,
      identity,
    };
    const why = this.check(req, a);
    if (why) return this.finish(a, "rejected", why);
    // Conflicts: a newer request replaces a queued one in the same group (or is refused with "keep").
    if (a.conflictGroup) {
      const other = this.live.find((l) => l.a.conflictGroup === a.conflictGroup && this.cancellable(l));
      if (other) {
        if (req.onConflict === "keep") return this.finish(a, "rejected", `"${other.a.label}" is already queued`);
        this.drop(other, "cancelled", `Replaced by "${a.label}"`);
      }
    }
    if (req.quantize === "immediate") return this.execute({ a, req, ref: null, last: null, timer: null, committed: null }, undefined);
    const ref = req.clock === "master" ? (state.masterDeck ?? req.decks[0] ?? null) : (req.decks[0] ?? state.masterDeck);
    const timing = ref === null || ref === undefined ? null : this.timing(ref);
    if (!timing) {
      if (req.fallbackImmediate) {
        a.reliable = false;
        return this.execute({ a, req, ref: null, last: null, timer: null, committed: null }, undefined);
      }
      return this.finish(a, "rejected", ref === null || ref === undefined ? "No timing source — no master deck or beat grid. Use Immediate, or load and analyse a track" : `Deck ${String.fromCharCode(65 + ref)} has no beat grid yet — quantised actions need one (use Immediate, or wait for analysis)`);
    }
    const l: Live = { a, req, ref, last: null, timer: null, committed: null };
    this.anchor(l);
    a.reliable = timing.reliable;
    a.status = "queued";
    this.live.push(l);
    this.changed(a);
    this.ensureTick();
    this.evaluate(l);
    return a;
  }

  /**
   * Cancel a queued action (second press of a queued pad, cancel buttons). A committed one is revoked from
   * the audio timeline; false once the renderer is about to play it (too late — it will be heard).
   */
  cancel(id: number, reason = "Cancelled"): boolean {
    const l = this.live.find((x) => x.a.id === id);
    if (!l || !this.cancellable(l)) return false;
    this.drop(l, "cancelled", reason);
    return true;
  }

  cancelWhere(pred: (a: ScheduledAction) => boolean, reason = "Cancelled"): number {
    const hit = this.live.filter((l) => pred(l.a) && this.cancellable(l));
    for (const l of hit) this.drop(l, "cancelled", reason);
    return hit.length;
  }

  /** Controller-owned actions go when the controller does. */
  cancelOwner(owner: string, reason = "Controller disconnected"): number {
    return this.cancelWhere((a) => a.owner === owner, reason);
  }

  cancelDeck(deck: number, reason = "Cancelled"): number {
    return this.cancelWhere((a) => a.decks.includes(deck), reason);
  }

  /**
   * The master deck's beat timing right now (null: no master deck, no track or no beat grid). Phase L2 lighting
   * effects follow it — the same clock quantised actions use, never an independent one.
   */
  masterTiming(): DeckTiming | null {
    const m = this.engine.getState().masterDeck;
    return m === null ? null : this.timing(m);
  }

  /** One deck's beat timing (Phase L4 track-following lighting shows read the deck's own grid through this). */
  deckTiming(deck: number): DeckTiming | null {
    return this.timing(deck);
  }

  // ───────────── internals ─────────────

  private timing(deck: number) {
    const d = this.engine.getState().decks[deck];
    if (!d || d.status !== "ready") return null;
    return deckTiming(deck, d.beatGrid, this.engine.getPosition(deck), d.rate, d.playing);
  }

  /** Target decks loaded and unchanged, automation not in the way, action's own check. */
  private check(req: ActionRequest, a: ScheduledAction): string | null {
    const state = this.engine.getState();
    for (const d of a.decks) {
      const deck = state.decks[d];
      if (!deck || deck.status !== "ready") return `Deck ${String.fromCharCode(65 + d)} has no track`;
      if ((deck.track?.ref ?? null) !== a.identity[d]) return `Deck ${String.fromCharCode(65 + d)}'s track changed`;
      const g = this.guard(d);
      if (g) return g;
    }
    return req.validate?.() ?? null;
  }

  /** (Re)compute the boundary from the reference deck's current position. */
  private anchor(l: Live): void {
    if (l.ref === null) return;
    const t = this.timing(l.ref);
    if (!t) return;
    const beats = quantizeBeats(l.a.quantize);
    let trackTime = quantizeBoundary(t, beats, "next");
    // Practically on the boundary already: take the following one (never fire "late" by a whole unit).
    const ms = msUntil(t, trackTime);
    if (ms !== null && ms < 2) trackTime += beats * t.beatLength;
    l.a.boundary = { deck: l.ref, trackTime };
    const d = this.engine.getState().decks[l.ref];
    l.last = { pos: t.position, at: this.now(), rate: t.playing ? t.rate : 0, bpm: d.beatGrid!.bpm, firstBeat: d.beatGrid!.firstBeat };
  }

  private ensureTick(): void {
    if (this.tickTimer || !this.live.length) return;
    this.tickTimer = this.timers.setTimeout(() => {
      this.tickTimer = null;
      this.tick();
    }, TICK_MS);
  }

  /** Re-check every queued action; called every 10 ms while anything is queued. */
  tick(): void {
    for (const l of [...this.live]) this.evaluate(l);
    this.ensureTick();
  }

  /** Audio-clock time the renderer has reached (what it is about to play), or null without a clock. */
  private renderNow(): number | null {
    const now = this.audioClock?.contextNow?.() ?? null;
    return now === null ? null : now + (this.audioClock?.renderAhead?.() ?? 0);
  }

  /** Queued, or committed with enough time left to take the change back. */
  private cancellable(l: Live): boolean {
    if (l.committed === null) return true;
    if (!l.req.revoke) return false;
    const r = this.renderNow();
    return r === null || l.committed - r > REVOKE_MARGIN_S;
  }

  /** Take a committed change back out of the audio timeline and return it to the queue. */
  private uncommit(l: Live): void {
    if (l.committed === null) return;
    l.req.revoke?.(l.a.id);
    l.committed = null;
    l.a.status = "queued";
  }

  private evaluate(l: Live): void {
    if (l.timer) return;
    if (l.a.status !== "queued" && l.committed === null) return;
    const state = this.engine.getState();
    // Identity / ownership / validity can change while waiting: re-validate.
    for (const d of l.a.decks) {
      const deck = state.decks[d];
      if (!deck || deck.status !== "ready" || (deck.track?.ref ?? null) !== l.a.identity[d]) {
        this.drop(l, "cancelled", `Deck ${String.fromCharCode(65 + d)}'s track changed — the queued action was dropped`);
        return;
      }
    }
    if (l.committed !== null) {
      const heard = this.audioClock?.contextNow?.() ?? null;
      if (heard === null || heard >= l.committed) {
        this.complete(l);
        return;
      }
      if (!this.cancellable(l)) return; // locked in: the renderer is playing it now
      // Automation took the deck in the commit window: take the change back (re-checked at execution).
      for (const d of l.a.decks) {
        const g = this.guard(d);
        if (g) {
          this.drop(l, "rejected", g);
          return;
        }
      }
    }
    if (l.req.clock === "master" && state.masterDeck !== null && state.masterDeck !== l.ref) {
      this.uncommit(l);
      l.ref = state.masterDeck; // new master: next boundary on its grid
      this.anchor(l);
    }
    if (l.ref === null) return;
    const t = this.timing(l.ref);
    if (!t) {
      this.drop(l, "cancelled", "Timing lost (the reference deck has no beat grid any more)");
      return;
    }
    const d = state.decks[l.ref];
    const last = l.last!;
    const now = this.now();
    const expected = last.pos + ((now - last.at) / 1000) * last.rate;
    const gridChanged = d.beatGrid!.bpm !== last.bpm || d.beatGrid!.firstBeat !== last.firstBeat;
    const jumped = Math.abs(t.position - expected) > JUMP_S + Math.abs((t.playing ? t.rate : 0) - last.rate) * ((now - last.at) / 1000);
    const rateChanged = l.committed !== null && Math.abs((t.playing ? t.rate : 0) - last.rate) > 1e-3;
    if (gridChanged || jumped || rateChanged) {
      // Seek, beat jump, loop wrap, grid correction, pause or tempo change: the committed audio time no
      // longer matches the boundary — take it back, then the next boundary (never "catch up").
      this.uncommit(l);
      this.anchor(l);
    } else l.last = { ...last, pos: t.position, at: now, rate: t.playing ? t.rate : 0 };
    if (l.committed !== null) return; // committed and still on time
    const boundary = l.a.boundary!.trackTime;
    const ms = msUntil(t, boundary);
    l.a.dueInMs = ms;
    if (ms === null) {
      // Paused: wait. Behind the boundary (rare: big lag) → next boundary.
      if (t.playing && t.position > boundary) this.anchor(l);
      return;
    }
    const clockNow = l.req.audioScheduled ? this.audioClock?.contextNow?.() ?? null : null;
    if (clockNow !== null) {
      const commit = COMMIT_MS + (this.audioClock?.renderAhead?.() ?? 0) * 1000;
      if (ms <= commit) this.execute(l, clockNow + ms / 1000);
      return;
    }
    if (ms <= TICK_MS * 1.5) {
      l.timer = this.timers.setTimeout(() => {
        l.timer = null;
        this.execute(l, undefined);
      }, ms);
    }
  }

  private execute(l: Live, at: number | undefined): ScheduledAction {
    const a = l.a;
    const why = this.check(l.req, a);
    if (why) return this.drop(l, "rejected", why);
    a.status = "executing";
    try {
      const err = l.req.run(at, a.id);
      if (err) return this.drop(l, "failed", err);
      if (at !== undefined && this.live.includes(l)) {
        // Committed to the audio timeline: stays pending (and cancellable) until it is heard.
        l.committed = at;
        this.changed(a);
        return a;
      }
      return this.drop(l, "completed", null);
    } catch (e) {
      return this.drop(l, "failed", e instanceof Error ? e.message : String(e));
    }
  }

  private complete(l: Live): void {
    l.committed = null;
    this.drop(l, "completed", null);
    try {
      l.req.settle?.();
    } catch {
      /* observable state only */
    }
  }

  private drop(l: Live, status: ActionStatus, reason: string | null): ScheduledAction {
    if (l.timer) this.timers.clearTimeout(l.timer);
    l.timer = null;
    if (l.committed !== null && status !== "completed") {
      l.req.revoke?.(l.a.id);
      l.committed = null;
    }
    const i = this.live.indexOf(l);
    if (i >= 0) this.live.splice(i, 1);
    return this.finish(l.a, status, reason);
  }

  private finish(a: ScheduledAction, status: ActionStatus, reason: string | null): ScheduledAction {
    a.status = status;
    a.reason = reason;
    if (status === "completed" || status === "failed") a.executedAt = this.now();
    this.history = [a, ...this.history].slice(0, HISTORY);
    this.changed(a);
    return a;
  }

  private changed(a: ScheduledAction): void {
    this.snap = null;
    this.emit("action", a);
    this.emit("change", undefined);
  }
}
