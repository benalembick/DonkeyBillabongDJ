/**
 * Musical event bus (pure). Turns the authoritative visual clock's tempo grid into beat / bar / phrase events and
 * evaluates bounded rules ("on every 4th bar take scene X"). It derives events only from the clock position, so a seek
 * or pause never produces a burst: a jump of more than two beats resynchronises silently.
 */
export type MusicalEventType = "beat" | "bar" | "phrase";
export interface MusicalEvent { type: MusicalEventType; index: number; at: number }
export interface ClockLike { pos: number; run: boolean; bpm: number; bt: number }

export const BEATS_PER_BAR = 4, BARS_PER_PHRASE = 4;
export const MIN_ACTION_GAP_MS = 1000;
export const MAX_RULES = 32;

export class BeatTracker {
  private last = Number.NaN;
  /** Emits at most one beat, plus the bar and phrase it completes. */
  update(c: ClockLike, now: number): MusicalEvent[] {
    if (!c.run || !(c.bpm > 0) || !Number.isFinite(c.pos)) { this.last = Number.NaN; return []; }
    const beat = Math.floor(((c.pos - c.bt) / 60000) * c.bpm);
    const prev = this.last; this.last = beat;
    if (!Number.isFinite(prev) || beat === prev || beat < prev || beat - prev > 2) return [];
    const out: MusicalEvent[] = [{ type: "beat", index: beat, at: now }];
    if (beat % BEATS_PER_BAR === 0) {
      const bar = beat / BEATS_PER_BAR; out.push({ type: "bar", index: bar, at: now });
      if (bar % BARS_PER_PHRASE === 0) out.push({ type: "phrase", index: bar / BARS_PER_PHRASE, at: now });
    }
    return out;
  }
  reset(): void { this.last = Number.NaN; }
}

export interface EventRule { id: string; on: "bar" | "phrase"; every: number; sceneId: string; mode: "take" | "prepare"; enabled: boolean }

export function sanitiseRules(x: unknown): EventRule[] {
  const out: EventRule[] = [];
  for (const r of (Array.isArray(x) ? x : []).slice(0, MAX_RULES)) {
    const q = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const id = typeof q.id === "string" && /^[\w.-]{1,40}$/.test(q.id) ? q.id : `r${out.length}${Math.random().toString(36).slice(2, 6)}`;
    const sceneId = typeof q.sceneId === "string" ? q.sceneId.slice(0, 40) : ""; if (!sceneId) continue;
    const every = Math.max(1, Math.min(64, Math.round(Number(q.every)) || 1));
    out.push({ id, on: q.on === "phrase" ? "phrase" : "bar", every, sceneId, mode: q.mode === "take" ? "take" : "prepare", enabled: q.enabled !== false });
  }
  return out;
}

/** Rules that fire for these events. Never more than one action per MIN_ACTION_GAP_MS (caller supplies lastAt). */
export function matchRules(rules: readonly EventRule[], events: readonly MusicalEvent[], lastAt: number, now: number): EventRule | null {
  if (now - lastAt < MIN_ACTION_GAP_MS) return null;
  for (const e of events) {
    if (e.type === "beat") continue;
    const r = rules.find((x) => x.enabled && x.on === e.type && e.index % x.every === 0);
    if (r) return r;
  }
  return null;
}
