/**
 * Musical event bus (pure). Turns the authoritative visual clock's tempo grid into beat / bar / counted-phrase events
 * and evaluates bounded rules ("on every 4th bar take scene X").
 *
 * IMPORTANT: "bar" and "phrase" here are COUNTED from the clock (beatsPerBar x barsPerPhrase, default 4 x 4) and
 * anchored to the clock's beat zero. They are not detected musical structure. Detected sections (drops, builds) come
 * from the Intelligent Lighting analysis and are a different rule kind ("section").
 * A seek or pause never produces a burst: a jump of more than two beats resynchronises silently.
 */
export type MusicalEventType = "beat" | "bar" | "phrase" | "section";
export interface MusicalEvent { type: MusicalEventType; index: number; at: number; label?: string }
export interface ClockLike { pos: number; run: boolean; bpm: number; bt: number }
export interface Grid { beatsPerBar: number; barsPerPhrase: number }

export const DEFAULT_GRID: Grid = { beatsPerBar: 4, barsPerPhrase: 4 };
export const MAX_RULES = 32;
const clampInt = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
export function sanitiseGrid(x: unknown): Grid {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  return { beatsPerBar: clampInt(o.beatsPerBar, 4, 2, 12), barsPerPhrase: clampInt(o.barsPerPhrase, 4, 1, 16) };
}

export class BeatTracker {
  private last = Number.NaN;
  constructor(public grid: Grid = DEFAULT_GRID) {}
  /** Emits at most one beat, plus the bar and counted phrase it completes. */
  update(c: ClockLike, now: number): MusicalEvent[] {
    if (!c.run || !(c.bpm > 0) || !Number.isFinite(c.pos)) { this.last = Number.NaN; return []; }
    const beat = Math.floor(((c.pos - c.bt) / 60000) * c.bpm);
    const prev = this.last; this.last = beat;
    if (!Number.isFinite(prev) || beat === prev || beat < prev || beat - prev > 2) return [];
    const out: MusicalEvent[] = [{ type: "beat", index: beat, at: now }];
    if (beat % this.grid.beatsPerBar === 0) {
      const bar = beat / this.grid.beatsPerBar; out.push({ type: "bar", index: bar, at: now });
      if (bar % this.grid.barsPerPhrase === 0) out.push({ type: "phrase", index: bar / this.grid.barsPerPhrase, at: now });
    }
    return out;
  }
  reset(): void { this.last = Number.NaN; }
}

export interface EventRule { id: string; on: "bar" | "phrase" | "section"; every: number; sceneId: string; mode: "take" | "prepare"; enabled: boolean }

export function sanitiseRules(x: unknown): EventRule[] {
  const out: EventRule[] = [];
  for (const r of (Array.isArray(x) ? x : []).slice(0, MAX_RULES)) {
    const q = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const id = typeof q.id === "string" && /^[\w.-]{1,40}$/.test(q.id) ? q.id : `r${out.length}${Math.random().toString(36).slice(2, 6)}`;
    const sceneId = typeof q.sceneId === "string" ? q.sceneId.slice(0, 40) : ""; if (!sceneId) continue;
    out.push({ id, on: q.on === "phrase" ? "phrase" : q.on === "section" ? "section" : "bar", every: clampInt(q.every, 1, 1, 64), sceneId, mode: q.mode === "take" ? "take" : "prepare", enabled: q.enabled !== false });
  }
  return out;
}

/** Every enabled rule that matches one of these events. */
export function matchRules(rules: readonly EventRule[], events: readonly MusicalEvent[]): EventRule[] {
  const hit: EventRule[] = [];
  for (const e of events) {
    if (e.type === "beat") continue;
    for (const r of rules) if (r.enabled && r.on === e.type && e.index % r.every === 0 && !hit.includes(r)) hit.push(r);
  }
  return hit;
}

/**
 * Protects against runaway scene changes without suppressing real musical events: automated scene actions must be at
 * least one beat apart (never less than MIN_GAP_MS) AND at most MAX_BURST in any BURST_WINDOW_MS. A bar line at any
 * normal tempo is always allowed; a mis-set "every beat" rule or a jittery clock is not.
 */
export const MIN_GAP_MS = 250, BURST_WINDOW_MS = 10_000, MAX_BURST = 6;
export class ActionLimiter {
  private times: number[] = [];
  /** Returns true (and records) when an automated scene action is allowed now. */
  allow(now: number, bpm: number): boolean {
    const gap = Math.max(MIN_GAP_MS, bpm > 0 ? Math.min(2000, 60000 / bpm) : MIN_GAP_MS);
    this.times = this.times.filter((t) => now - t < BURST_WINDOW_MS);
    const last = this.times[this.times.length - 1];
    if (last !== undefined && now - last < gap) return false;
    if (this.times.length >= MAX_BURST) return false;
    this.times.push(now); return true;
  }
  reset(): void { this.times = []; }
}
