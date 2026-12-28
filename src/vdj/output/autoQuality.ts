/**
 * Automatic audience quality (S01). Moves along Low → Standard → Enhanced from the audience renderer's own measured frame times and the
 * operator's audio-health state. Audio is the first priority: a degraded audio report steps down at once and holds. Nothing is assumed about
 * hardware: a level that failed shortly after being tried is not retried for a growing cooldown.
 */
import { AUTOMATIC_LADDER, type AudienceProfileId } from "./displays";

export type AutoLevel = (typeof AUTOMATIC_LADDER)[number];
export interface AutoWindow { fps: number; p95Ms: number; targetFps: number; live: boolean }
export interface AutoConfig { graceMs: number; downAfter: number; upAfter: number; holdMs: number; minDwellMs: number; maxCooldownMs: number }
export const DEFAULT_AUTO: AutoConfig = { graceMs: 4000, downAfter: 3, upAfter: 25, holdMs: 30000, minDwellMs: 10000, maxCooldownMs: 300000 };

export class AudienceQualityController {
  level: AutoLevel;
  private bad = 0; private good = 0; private graceUntil = 0; private lastChange = -Infinity; private lastUp = -Infinity; private holdUntil = 0;
  private blocked: Partial<Record<AutoLevel, { until: number; cool: number }>> = {};
  readonly history: { atMs: number; from: AutoLevel; to: AutoLevel; reason: string; fps?: number; p95Ms?: number }[] = [];
  /** Why the level is below the top of the ladder right now (null when it is not reduced). */
  reason: string | null = null;
  constructor(start: AutoLevel = "standard", private cfg: AutoConfig = DEFAULT_AUTO) { this.level = start; }

  private idx(): number { return AUTOMATIC_LADDER.indexOf(this.level); }
  private move(now: number, to: AutoLevel, why: string, w?: AutoWindow): void {
    this.history.push({ atMs: now, from: this.level, to, reason: why, fps: w?.fps, p95Ms: w?.p95Ms });
    this.level = to; this.lastChange = now; this.graceUntil = now + this.cfg.graceMs; this.bad = this.good = 0;
  }
  /** Evaluate one reporting window. Returns true if the level changed. */
  evaluate(now: number, w: AutoWindow, audioDegraded: boolean): boolean {
    if (audioDegraded) {
      this.holdUntil = now + this.cfg.holdMs; this.reason = "audio health";
      if (this.idx() > 0) { this.move(now, AUTOMATIC_LADDER[this.idx() - 1], "audio-health", w); return true; }
      return false;
    }
    if (!w.live || now < this.graceUntil) return false;
    const interval = 1000 / Math.max(1, w.targetFps);
    const slow = w.fps < w.targetFps * 0.8 || w.p95Ms > interval * 2.2;
    const good = w.fps >= w.targetFps * 0.95 && w.p95Ms < interval * 1.5;
    this.bad = slow ? this.bad + 1 : 0; this.good = good ? this.good + 1 : 0;
    if (this.bad >= this.cfg.downAfter && this.idx() > 0) {
      const from = this.level;
      if (now - this.lastUp < 60000) { const b = this.blocked[from]; const cool = Math.min(this.cfg.maxCooldownMs, (b?.cool ?? 30000) * 2); this.blocked[from] = { until: now + cool, cool }; }
      this.move(now, AUTOMATIC_LADDER[this.idx() - 1], "frame-time", w); this.reason = `frame time (${Math.round(w.fps)} FPS achieved)`; return true;
    }
    if (this.good >= this.cfg.upAfter && this.idx() < AUTOMATIC_LADDER.length - 1 && now >= this.holdUntil && now - this.lastChange >= this.cfg.minDwellMs) {
      const to = AUTOMATIC_LADDER[this.idx() + 1]; const b = this.blocked[to];
      if (b && b.until > now) return false;
      this.lastUp = now; this.move(now, to, "headroom", w); if (this.idx() === AUTOMATIC_LADDER.length - 1) this.reason = null; return true;
    }
    if (this.idx() === AUTOMATIC_LADDER.length - 1) this.reason = null;
    return false;
  }
  profile(): Exclude<AudienceProfileId, "automatic"> { return this.level; }
}
