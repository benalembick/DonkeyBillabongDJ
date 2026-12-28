/**
 * VDJ Studio quality levels, degradation ladder and audio-health probe (V1.2E).
 * Pure logic with injected time: deterministic and testable. Audio always outranks visuals: any audio-health deterioration
 * drops quality immediately, and the only recovery path is slow, stepwise and hysteretic.
 */
import type { QualityLevelId, RenderQuality } from "../contracts/render";

export const QUALITY_LEVELS: Readonly<Record<QualityLevelId, RenderQuality>> = Object.freeze({
  minimal: { level: "minimal", width: 640, height: 360, fps: 20, detail: 0.25 },
  low: { level: "low", width: 854, height: 480, fps: 30, detail: 0.5 },
  standard: { level: "standard", width: 1280, height: 720, fps: 30, detail: 0.75 },
  high: { level: "high", width: 1920, height: 1080, fps: 60, detail: 1 },
});
export const LEVEL_ORDER: readonly QualityLevelId[] = ["minimal", "low", "standard", "high"];

/** One step of the ladder: what is removed first. Ordered cheapest-to-user first; the last step is a hold, never a stop of audio. */
export const DEGRADATION_LADDER = [
  "reduce-particle-detail",
  "disable-optional-effects",
  "lower-render-scale",
  "lower-frame-rate",
  "lower-quality-level",
  "pause-visuals-keep-black",
] as const;
export type LadderStep = (typeof DEGRADATION_LADDER)[number];

export interface AudioHealthSample {
  /** Direct counters (Chromium playbackStats) or null when not exposed. */
  underrunEvents: number | null;
  underrunDurationMs: number | null;
  /** Proxy: windows where the audio clock fell behind the wall clock. Always available. */
  clockStalls: number;
  clockStallMs: number;
  /** AudioContext.renderCapacity, when exposed. */
  renderLoad: { averageLoad: number; peakLoad: number; underrunRatio: number } | null;
}
export type AudioHealthState = "healthy" | "degraded" | "unavailable";
export interface AudioHealthReport {
  state: AudioHealthState;
  /** Deltas since the last sample (never absolute totals: totals reset when the AudioContext is rebuilt). */
  newUnderruns: number;
  newUnderrunMs: number;
  newStalls: number;
  newStallMs: number;
  /** "direct" counters, "proxy" stall estimate only, or "none". */
  basis: "direct" | "proxy" | "none";
  /** Set once for the sample on which a counter went backwards (rebuild) — the probe re-baselined. */
  epochChanged: boolean;
}

/** Turns cumulative counters into deltas. Counters decreasing = new AudioContext epoch: re-baseline, do not report negatives. */
export class AudioHealthProbe {
  private prev: AudioHealthSample | null = null;
  epoch = 0;
  sample(s: AudioHealthSample | null): AudioHealthReport {
    if (!s) return { state: "unavailable", newUnderruns: 0, newUnderrunMs: 0, newStalls: 0, newStallMs: 0, basis: "none", epochChanged: false };
    const p = this.prev;
    this.prev = { ...s };
    const direct = s.underrunEvents !== null;
    let epochChanged = false;
    let nu = 0, nums = 0, ns = 0, nsm = 0;
    if (p) {
      const back = (direct && p.underrunEvents !== null && s.underrunEvents! < p.underrunEvents) || s.clockStalls < p.clockStalls;
      if (back) {
        epochChanged = true;
        this.epoch++;
      } else {
        if (direct && p.underrunEvents !== null) {
          nu = s.underrunEvents! - p.underrunEvents;
          nums = Math.max(0, (s.underrunDurationMs ?? 0) - (p.underrunDurationMs ?? 0));
        }
        ns = s.clockStalls - p.clockStalls;
        nsm = Math.max(0, s.clockStallMs - p.clockStallMs);
      }
    }
    const loadBad = !!s.renderLoad && (s.renderLoad.underrunRatio > 0 || s.renderLoad.peakLoad > 0.9);
    const degraded = nu > 0 || ns > 0 || loadBad;
    return { state: degraded ? "degraded" : "healthy", newUnderruns: nu, newUnderrunMs: nums, newStalls: ns, newStallMs: nsm, basis: direct ? "direct" : "proxy", epochChanged };
  }
}

export interface FrameSample { /** ms of the last frame's JS work (CPU submit), not GPU. */ cpuMs: number; /** wall ms between frames. */ frameMs: number }
export interface QualityConfig {
  startLevel: QualityLevelId;
  /** Highest level this machine/profile may use (from GPU classification or operator). */
  maxLevel: QualityLevelId;
  adaptive: boolean;
  /** Consecutive bad evaluation windows before dropping one step. */
  dropAfter: number;
  /** Minimum quiet ms (since last drop or audio event) before a single upward step. */
  upCooldownMs: number;
  /** Consecutive good windows required before an upward step. */
  upAfter: number;
  /**
   * Stability (cinematic workstream WP4). All default to the stable behaviour; `legacy: true` restores the pre-workstream controller (fixed cooldown, no memory) so the
   * improvement can be measured against it under identical simulated load (tests/vdj-quality-stability.test.ts).
   */
  legacy?: boolean;
  /** Windows after a level change or a workload change that are not judged (resize, shader compilation, feedback re-allocation are not sustained load). */
  graceMs?: number;
  /** Minimum time at a level before a non-audio change. */
  minDwellMs?: number;
  /** An upward step that fails (a frame-rate drop from that level) doubles the cooldown before that level may be tried again for the same workload, up to this cap. */
  backoffMaxMs?: number;
  /** Time at a level without a drop after which its failure memory is forgiven. */
  forgiveAfterMs?: number;
}
export const DEFAULT_QUALITY_CONFIG: QualityConfig = { startLevel: "standard", maxLevel: "high", adaptive: true, dropAfter: 3, upCooldownMs: 30000, upAfter: 10, graceMs: 4000, minDwellMs: 8000, backoffMaxMs: 900000, forgiveAfterMs: 300000 };
/** Consecutive degraded-audio windows at the lowest quality level before the visuals are held black. */
export const HOLD_BLACK_AFTER_WINDOWS = 5;
export type QualityState = "stable" | "degraded" | "recovering" | "audio-protect" | "settling";
export interface QualityTransition { atMs: number; from: QualityLevelId; to: QualityLevelId; reason: string; workload: string; fps?: number; p95Ms?: number }

export interface QualityDecision { level: QualityLevelId; changed: boolean; reason: string | null; holdBlack: boolean; state?: QualityState }

/** Evaluate once per window (e.g. 1 s) with the window's frame stats. */
export class QualityController {
  level: QualityLevelId;
  private bad = 0;
  private good = 0;
  private lastDownAt = -Infinity;
  private lastAudioBadAt = -Infinity;
  readonly history: QualityTransition[] = [];
  holdBlack = false;
  /** Consecutive evaluation windows with a degraded audio report (reset by a healthy window). */
  private audioBadRun = 0;
  /** Per-workload memory: levels from which the frame rate collapsed, with their growing cooldown, and the level last held stably. */
  private mem = new Map<string, { blocked: Partial<Record<QualityLevelId, { until: number; cool: number }>>; stableLevel: QualityLevelId | null }>();
  private workload = "default";
  private graceUntil = -Infinity;
  private lastChangeAt = -Infinity;
  state: QualityState = "stable";
  /** Last window statistics, for the diagnostic reason. */
  private lastStats = { fps: 0, p95: 0 };
  /** Highest level that is neither blocked by the failure memory nor above the requested ceiling right now. */
  sustainable(nowMs: number): QualityLevelId {
    const m = this.mem.get(this.workload); let best: QualityLevelId = LEVEL_ORDER[0];
    for (const l of LEVEL_ORDER) { if (LEVEL_ORDER.indexOf(l) > LEVEL_ORDER.indexOf(this.cfg.maxLevel)) break; const b = m?.blocked[l]; if (!b || b.until <= nowMs) best = l; else break; }
    return best;
  }
  get requestedCeiling(): QualityLevelId { return this.cfg.maxLevel; }
  /**
   * The workload changed (another visual, a preset, a camera mode): a new context. Windows inside the grace period are not judged, and the level that was
   * sustainable for that workload last time is restored instead of rediscovering it by failing again.
   */
  notifyWorkload(nowMs: number, key: string): void {
    if (key === this.workload) return;
    const cur = this.mem.get(this.workload) ?? { blocked: {}, stableLevel: null }; cur.stableLevel = this.level; this.mem.set(this.workload, cur);
    this.workload = key; this.graceUntil = nowMs + (this.cfg.graceMs ?? 0); this.bad = this.good = 0; this.state = "settling";
    if (this.cfg.legacy || !this.cfg.adaptive) return;
    const next = this.mem.get(key);
    if (next?.stableLevel && next.stableLevel !== this.level) { const to = LEVEL_ORDER.indexOf(next.stableLevel) <= LEVEL_ORDER.indexOf(this.cfg.maxLevel) ? next.stableLevel : this.cfg.maxLevel; if (to !== this.level) this.move(nowMs, to, "workload-limit"); }
  }
  private move(nowMs: number, to: QualityLevelId, reason: string): void {
    this.history.push({ atMs: nowMs, from: this.level, to, reason, workload: this.workload, fps: this.lastStats.fps, p95Ms: this.lastStats.p95 });
    this.level = to; this.lastChangeAt = nowMs; this.graceUntil = Math.max(this.graceUntil, nowMs + (this.cfg.graceMs ?? 0)); this.bad = this.good = 0; this.holdBlack = false;
  }

  constructor(private cfg: QualityConfig = DEFAULT_QUALITY_CONFIG) {
    this.level = this.clampToMax(cfg.startLevel);
  }
  private clampToMax(l: QualityLevelId): QualityLevelId {
    return LEVEL_ORDER.indexOf(l) > LEVEL_ORDER.indexOf(this.cfg.maxLevel) ? this.cfg.maxLevel : l;
  }
  setMaxLevel(l: QualityLevelId): void {
    this.cfg = { ...this.cfg, maxLevel: l };
    this.level = this.clampToMax(this.level);
  }
  /** Manual choice (operator). Does not bypass maxLevel. */
  setLevel(l: QualityLevelId, nowMs: number): void {
    const to = this.clampToMax(l);
    if (to !== this.level) this.history.push({ atMs: nowMs, from: this.level, to, reason: "operator", workload: this.workload });
    this.level = to;
    this.bad = this.good = 0;
    this.holdBlack = false;
  }

  /** `frames`: window statistics. `audio`: latest probe report. Returns the decision for this window. */
  evaluate(nowMs: number, w: { fpsAchieved: number; p95FrameMs: number; droppedFrames: number }, audio: AudioHealthReport): QualityDecision {
    const target = QUALITY_LEVELS[this.level];
    if (!this.cfg.adaptive) return { level: this.level, changed: false, reason: null, holdBlack: false };
    this.lastStats = { fps: w.fpsAchieved, p95: w.p95FrameMs };
    const audioBad = audio.state === "degraded";
    const stable = !this.cfg.legacy;
    // Not judged: the windows right after a level change or a workload change (resize, shader compilation, feedback buffers). Audio is always judged.
    if (stable && !audioBad && nowMs < this.graceUntil) { this.state = "settling"; return { level: this.level, changed: false, reason: null, holdBlack: this.holdBlack, state: this.state }; }
    if (audioBad) { this.lastAudioBadAt = nowMs; this.audioBadRun++; } else this.audioBadRun = 0;
    const slow = w.fpsAchieved < target.fps * 0.8 || w.p95FrameMs > (1000 / target.fps) * 2.2;
    if (audioBad) {
      // Audio-direct: immediate, no hysteresis counting, no dwell.
      const dropped = this.down(nowMs, "audio-health");
      this.state = "audio-protect";
      return { level: this.level, changed: dropped, reason: "audio-health", holdBlack: this.holdBlack, state: this.state };
    }
    if (slow) {
      this.bad++;
      this.good = 0;
      if (this.bad >= this.cfg.dropAfter && (!stable || nowMs - this.lastChangeAt >= (this.cfg.minDwellMs ?? 0))) {
        this.bad = 0;
        const from = this.level;
        const dropped = this.down(nowMs, "frame-rate");
        // A drop that follows a recovery probe means `from` is not sustainable for this workload: remember it and back off exponentially before trying it again.
        if (stable && dropped && from !== LEVEL_ORDER[0]) {
          const m = this.mem.get(this.workload) ?? { blocked: {}, stableLevel: null }; const prev = m.blocked[from]; const cool = Math.min(this.cfg.backoffMaxMs ?? 900000, prev ? prev.cool * 2 : this.cfg.upCooldownMs);
          m.blocked[from] = { until: nowMs + cool, cool }; this.mem.set(this.workload, m);
        }
        this.state = "degraded";
        return { level: this.level, changed: dropped, reason: "frame-rate", holdBlack: this.holdBlack, state: this.state };
      }
      this.state = "degraded";
    } else {
      this.bad = 0;
      this.good++;
      const quiet = nowMs - Math.max(this.lastDownAt, this.lastAudioBadAt) >= this.cfg.upCooldownMs;
      const m = this.mem.get(this.workload);
      if (stable && m && nowMs - this.lastChangeAt >= (this.cfg.forgiveAfterMs ?? Infinity)) { for (const l of LEVEL_ORDER) if (m.blocked[l] && LEVEL_ORDER.indexOf(l) <= LEVEL_ORDER.indexOf(this.level) + 0) delete m.blocked[l]; }
      if (this.good >= this.cfg.upAfter && quiet) {
        this.good = 0;
        const i = LEVEL_ORDER.indexOf(this.level);
        const up = LEVEL_ORDER[i + 1];
        const blocked = stable && !!up && !!m?.blocked[up] && m.blocked[up]!.until > nowMs;
        if (up && !blocked && LEVEL_ORDER.indexOf(up) <= LEVEL_ORDER.indexOf(this.cfg.maxLevel) && (!stable || nowMs - this.lastChangeAt >= (this.cfg.minDwellMs ?? 0))) {
          this.move(nowMs, up, "recovered");
          this.state = "recovering";
          return { level: this.level, changed: true, reason: "recovered", holdBlack: false, state: this.state };
        }
      }
      this.state = this.level === this.cfg.maxLevel || (stable && this.sustainable(nowMs) === this.level) ? "stable" : "recovering";
    }
    return { level: this.level, changed: false, reason: null, holdBlack: this.holdBlack };
  }

  private down(nowMs: number, reason: string): boolean {
    this.lastDownAt = nowMs;
    const i = LEVEL_ORDER.indexOf(this.level);
    if (i === 0) {
      // Already at the floor: the last ladder rung is to stop drawing (visuals held), never to touch audio. It is reserved for SUSTAINED audio trouble:
      // S01 measured isolated short underruns even with the preview alone, and holding black on the first one made the visuals unusable (black, Restore,
      // black again). Slow frames on their own never hold the visuals black: that cannot help audio.
      if (reason !== "audio-health" || this.audioBadRun < HOLD_BLACK_AFTER_WINDOWS) return false;
      const was = this.holdBlack;
      this.holdBlack = true;
      return !was;
    }
    this.move(nowMs, LEVEL_ORDER[i - 1], reason);
    return true;
  }
}
