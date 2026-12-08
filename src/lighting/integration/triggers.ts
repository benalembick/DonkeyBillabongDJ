/**
 * Lighting Phase L5B §21–25: the DJ performance trigger engine.
 *
 * Input: DJ events that ACTUALLY happened — derived by the integration service from accepted bus commands checked
 * against the resulting deck state, completed shared-scheduler actions (stems) and deck / mixer / Auto DJ state
 * changes. A rejected, cancelled or unsuccessful action never produces an event, so it never produces lighting.
 *
 * Output: "accents" — timed lighting contributions with an attack / hold / release envelope that the service
 * renders into the show layer's integration overlay. Nothing here touches DMX, arms output or sends a DJ action,
 * so lighting can never cause a DJ event (no feedback path); a re-entrant call is still refused (recursion guard).
 *
 * Bounded: each trigger has a cooldown; re-firing a trigger restarts its accent (never stacks); at most
 * MAX_ACTIVE_ACCENTS run at once (the lowest-priority oldest one is dropped); history is a fixed-size ring.
 */
import type { SectionLabel } from "../intelligence/types";
import { HISTORY_N, MAX_ACTIVE_ACCENTS, RELEASE_OF, TRIGGER_MIN_FADE_MS, type IntegrationConfig, type LightingTrigger, type TriggerEvent, type TriggerHistoryEntry } from "./types";

export interface DjEvent {
  event: TriggerEvent;
  deck: number | null;
  /** Track ref on that deck (null = unknown / none). */
  ref: string | null;
  cue?: number;
  stem?: number;
  section?: SectionLabel;
  /** Section / detected-event confidence 0..1 (analysed sections; user-confirmed = 1). */
  confidence?: number;
  detail?: string;
}

export interface Accent {
  id: number;
  trigger: LightingTrigger;
  deck: number | null;
  /** What ends a momentary accent: `${event}:${deck}` of the starting event (null = timed). */
  releaseKey: string | null;
  /** ms (controller clock). Quantised start may be in the future. */
  startAt: number;
  /** Timed accents: when the hold ends (ms). Momentary: null until released. */
  endAt: number | null;
  releasedAt: number | null;
}

export interface TriggerPorts {
  now(): number;
  config(): IntegrationConfig;
  /** ms until the next boundary of `beats` on a deck's grid (null = no reliable grid / not playing → immediate). */
  msToBoundary?(deck: number | null, beats: number): number | null;
  /** ms per beat of a deck (timed accents in beats), null = unknown (120 BPM assumed). */
  msPerBeat?(deck: number | null): number | null;
  /** The set being played (set-scoped triggers), null = none. */
  setId?(): string | null;
  /** Output latency compensation (ms): quantised starts are KNOWN ahead, so they may be sent early by up to this. */
  lookaheadMs?(): number;
}

export class TriggerEngine {
  private accents: Accent[] = [];
  private lastFired = new Map<string, number>();
  private history: TriggerHistoryEntry[] = [];
  private nextId = 1;
  private depth = 0;
  private version = 0;

  constructor(private p: TriggerPorts) {}

  getVersion(): number {
    return this.version;
  }
  recent(): readonly TriggerHistoryEntry[] {
    return this.history;
  }
  active(): readonly Accent[] {
    return this.accents;
  }

  private log(t: LightingTrigger, e: DjEvent, result: TriggerHistoryEntry["result"], detail: string): void {
    this.history.unshift({ at: this.p.now(), triggerId: t.id, name: t.name, event: e.event, deck: e.deck, result, detail });
    if (this.history.length > HISTORY_N) this.history.length = HISTORY_N;
    this.version++;
  }

  /** Does a trigger's scope match an event? */
  static matches(t: LightingTrigger, e: DjEvent, setId: string | null): boolean {
    if (!t.enabled || t.event !== e.event) return false;
    if (t.deck !== null && t.deck !== e.deck) return false;
    if (t.trackRef !== null && t.trackRef !== e.ref) return false;
    if (t.setId !== null && t.setId !== setId) return false;
    if (e.event === "hotcue" && t.cue !== null && t.cue !== e.cue) return false;
    if ((e.event === "stem.mute" || e.event === "stem.restore" || e.event === "stem.swap") && t.stem !== null && t.stem !== e.stem) return false;
    if (e.event === "section") {
      if (t.section !== null && t.section !== e.section) return false;
      if ((e.confidence ?? 1) < t.minConfidence) return false;
    }
    return true;
  }

  /** A DJ event happened. Returns the triggers that fired. */
  handle(e: DjEvent): LightingTrigger[] {
    const cfg = this.p.config();
    if (!cfg.enabled || !cfg.triggersEnabled) return [];
    if (this.depth > 0) {
      // A lighting action can't cause a DJ action here — but refuse re-entry anyway (no recursive loops).
      for (const t of cfg.triggers.filter((x) => x.event === e.event)) this.log(t, e, "suppressed", "recursive event ignored");
      return [];
    }
    this.depth++;
    try {
      const now = this.p.now();
      // Ending events first release the momentary accents their starting event opened.
      const started = RELEASE_OF[e.event];
      if (started) this.releaseKey(`${started}:${e.deck}`, now);
      if (e.event === "track.loaded" || e.event === "track.stopped") this.releaseDeck(e.deck, now);
      const setId = this.p.setId?.() ?? null;
      const fired: LightingTrigger[] = [];
      for (const t of cfg.triggers) {
        if (!TriggerEngine.matches(t, e, setId)) continue;
        if (e.event === "section" && (e.confidence ?? 1) < t.minConfidence) {
          this.log(t, e, "suppressed", "below the minimum confidence");
          continue;
        }
        const last = this.lastFired.get(t.id);
        if (last !== undefined && now - last < t.cooldownMs) {
          this.log(t, e, "cooldown", `cooldown ${t.cooldownMs} ms`);
          continue;
        }
        this.lastFired.set(t.id, now);
        if (t.action === "release") {
          const n = this.releaseAll(now, "release trigger");
          this.log(t, e, "fired", `released ${n} accent(s)`);
          fired.push(t);
          continue;
        }
        this.start(t, e, now);
        fired.push(t);
      }
      return fired;
    } finally {
      this.depth--;
    }
  }

  private start(t: LightingTrigger, e: DjEvent, now: number): void {
    // Re-firing restarts the trigger's accent instead of stacking another.
    this.accents = this.accents.filter((a) => a.trigger.id !== t.id);
    const wait = t.quantiseBeats > 0 ? (this.p.msToBoundary?.(e.deck, t.quantiseBeats) ?? 0) : 0;
    // Only quantised (known-ahead) starts are advanced, never past "now"; immediate triggers can't be.
    const lead = wait > 0 ? Math.min(wait, this.p.lookaheadMs?.() ?? 0) : 0;
    const startAt = now + Math.max(0, wait - lead);
    const mpb = this.p.msPerBeat?.(e.deck) ?? 500;
    const momentary = t.durationBeats <= 0 && !!RELEASE_FOR[e.event];
    const endAt = momentary ? null : startAt + Math.max(t.fadeInMs, (t.durationBeats > 0 ? t.durationBeats : 4) * mpb);
    const accent: Accent = { id: this.nextId++, trigger: t, deck: e.deck, releaseKey: momentary ? `${e.event}:${e.deck}` : null, startAt, endAt, releasedAt: null };
    this.accents.push(accent);
    if (this.accents.length > MAX_ACTIVE_ACCENTS) {
      // Drop the lowest-priority, oldest accent (bounded: no uncontrolled queue).
      const victim = [...this.accents].sort((a, b) => a.trigger.priority - b.trigger.priority || a.startAt - b.startAt)[0];
      this.accents = this.accents.filter((a) => a !== victim);
    }
    this.log(t, e, "fired", `${momentary ? "until released" : `${Math.round(((endAt ?? startAt) - startAt) / 100) / 10} s`}${wait > 0 ? ` · quantised +${Math.round(wait)} ms` : ""}`);
  }

  private releaseKey(key: string, now: number): void {
    for (const a of this.accents) if (a.releaseKey === key && a.releasedAt === null) {
      a.releasedAt = Math.max(now, a.startAt);
      this.log(a.trigger, { event: a.trigger.event, deck: a.deck, ref: null }, "released", "source released");
    }
  }
  private releaseDeck(deck: number | null, now: number): void {
    for (const a of this.accents) if (deck !== null && a.deck === deck && a.releasedAt === null && a.trigger.release === "release") a.releasedAt = Math.max(now, a.startAt);
  }

  /** Release every accent (fade out). Profile change / controller disconnect / integration off. */
  releaseAll(now = this.p.now(), reason = "released"): number {
    let n = 0;
    for (const a of this.accents)
      if (a.releasedAt === null) {
        a.releasedAt = Math.max(now, Math.min(a.startAt, now));
        n++;
      }
    if (n) {
      this.history.unshift({ at: now, triggerId: "", name: "All", event: "track.stopped", deck: null, result: "released", detail: reason });
      if (this.history.length > HISTORY_N) this.history.length = HISTORY_N;
      this.version++;
    }
    return n;
  }

  /** Drop everything immediately (integration disabled). */
  clear(): void {
    this.accents = [];
    this.version++;
  }

  /**
   * Each live accent's strength 0..1 now (attack → hold → release envelope). Finished accents are removed.
   * "hold" accents stay at full strength after a timed end until released.
   */
  levels(now = this.p.now()): { accent: Accent; k: number }[] {
    const out: { accent: Accent; k: number }[] = [];
    const keep: Accent[] = [];
    for (const a of this.accents) {
      const t = a.trigger;
      const fin = Math.max(TRIGGER_MIN_FADE_MS, t.fadeInMs);
      const fout = Math.max(TRIGGER_MIN_FADE_MS, t.fadeOutMs);
      if (now < a.startAt) {
        keep.push(a);
        continue;
      }
      const attack = Math.min(1, (now - a.startAt) / fin);
      let rel: number | null = a.releasedAt;
      if (rel === null && a.endAt !== null && now >= a.endAt && t.release === "release") rel = a.endAt;
      let k = attack;
      if (rel !== null) {
        const r = 1 - (now - rel) / fout;
        if (r <= 0) continue; // finished
        // Releasing mid-attack fades from where it got to — no jump.
        k = Math.min(Math.min(1, (rel - a.startAt) / fin), 1) * Math.max(0, r);
      }
      keep.push(a);
      if (k > 0) out.push({ accent: a, k });
    }
    if (keep.length !== this.accents.length) this.version++;
    this.accents = keep;
    return out;
  }
}

/** Events whose triggers default to momentary (they have a matching release event). */
const RELEASE_FOR: Partial<Record<TriggerEvent, TriggerEvent>> = Object.fromEntries(Object.entries(RELEASE_OF).map(([end, start]) => [start, end])) as Partial<Record<TriggerEvent, TriggerEvent>>;
