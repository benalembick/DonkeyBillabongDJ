/**
 * VDJ Studio audio input adapter (V1.1).
 *
 * Reads, never writes: it subscribes to the shared analysis taps (SharedAnalysis), takes beat timing from the
 * existing master clock (the same DeckTiming the scheduler, Launchpad and Lighting already use) and track energy
 * from stored analysis, runs ReactivityProcessor and publishes bounded `VisualAudioFrame`s.
 *
 * It does not create analysers, clocks, workers or timers of its own for live audio (the SharedAnalysis driver
 * is the only timer). The demonstration source has no audio at all and uses one timer owned by this adapter,
 * running only while the adapter is started. It never starts, stops or seeks a deck.
 */
import type { AnalysisLease, SharedAnalysis, SharedFrame } from "../../audio/analysis/SharedAnalysis";
import { SPECTRUM_BINS, VISUAL_AUDIO_VERSION, quantity, unavailable, type PlaybackKind, type Quantity, type ValueQuality, type VisualAudioFrame, type VisualAudioSource } from "../contracts/audioFrame";
import { DemoSignal } from "./demoSignal";
import { ReactivityProcessor, type ReactivityConfig, type TimingInput } from "./reactivity";

/** The slice of DeckTiming this adapter needs (structural, so tests need no engine). */
export interface TimingLike {
  bpm: number;
  phase: number;
  beatInBar: number;
  playing: boolean;
  grid: "none" | "manual" | "analysed" | "unreliable";
  reliable: boolean;
}

export interface DeckLike {
  status: string;
  playing: boolean;
  /** Changes whenever the track's beat grid changes (track change or grid edit). */
  gridKey: string | null;
  /** Identifies the loaded track (changes on track change even if the grid is identical). */
  trackRef: string | null;
}

export interface VisualAudioPorts {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(h: unknown): void;
  masterTiming(): TimingLike | null;
  deckTiming(deck: number): TimingLike | null;
  decks(): DeckLike[];
  masterDeck(): number | null;
  /** Stored analysed energy 0..1 for a deck's track (null = none). */
  trackEnergy(deck: number): number | null;
}

export interface AdapterStats {
  running: boolean;
  source: VisualAudioSource;
  frames: number;
  /** Measured frames per second (smoothed). */
  updateHz: number;
  /** Age in ms of the newest frame at the time of the call. */
  frameAgeMs: number | null;
  listenerErrors: number;
  epoch: number;
}

const CONFIDENCE: Record<TimingLike["grid"], number> = { manual: 1, analysed: 0.8, unreliable: 0.25, none: 0 };
const DEMO_HZ = 30;
const LIVE_HZ = 30;

export class VisualAudioAdapter {
  private proc: ReactivityProcessor;
  private demo = new DemoSignal();
  private src: VisualAudioSource = "master";
  private lease: AnalysisLease | null = null;
  private demoTimer: unknown = null;
  private listeners = new Set<(f: VisualAudioFrame) => void>();
  private seq = 0;
  private epoch = 0;
  private lastSharedEpoch = 0;
  private lastAt: number | null = null;
  private lastFrameAt: number | null = null;
  private hz = 0;
  private listenerErrors = 0;
  private trackKey: string | null = null;
  private running = false;
  private latestFrame: VisualAudioFrame | null = null;

  constructor(
    private readonly shared: SharedAnalysis,
    private readonly ports: VisualAudioPorts,
    config: Partial<ReactivityConfig> = {},
  ) {
    this.proc = new ReactivityProcessor(config);
  }

  get source(): VisualAudioSource {
    return this.src;
  }

  get config(): ReactivityConfig {
    return this.proc.config;
  }

  setConfig(c: Partial<ReactivityConfig>): void {
    this.proc.setConfig(c);
  }

  /** Forget the learned sensitivity references (operator "Reset calibration"). Touches visual analysis only. */
  resetCalibration(): void { this.proc.resetCalibration(); }

  on(listener: (f: VisualAudioFrame) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  latest(): VisualAudioFrame | null {
    return this.latestFrame;
  }

  /** Acquire the analysis lease (live) or start the demo timer. Idempotent. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.attach();
  }

  /** Release everything. Idempotent. Leaves no timer, lease or listener behind (listeners are the caller's to remove). */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.detach();
  }

  setSource(s: VisualAudioSource): void {
    if (s === this.src) return;
    this.src = s;
    this.discontinuity();
    if (this.running) {
      this.detach();
      this.attach();
    }
  }

  stats(): AdapterStats {
    const now = this.ports.now();
    return { running: this.running, source: this.src, frames: this.seq, updateHz: Math.round(this.hz * 10) / 10, frameAgeMs: this.lastFrameAt === null ? null : Math.max(0, now - this.lastFrameAt), listenerErrors: this.listenerErrors, epoch: this.epoch };
  }

  // ───────────────────────── internals ─────────────────────────

  private attach(): void {
    this.lastAt = null;
    if (this.src === "demo") {
      this.demo.reset();
      const tick = () => {
        this.demoTimer = null;
        if (!this.running || this.src !== "demo") return;
        const now = this.ports.now();
        const dt = this.lastAt === null ? 1 / DEMO_HZ : (now - this.lastAt) / 1000;
        this.lastAt = now;
        const d = this.demo.step(dt);
        this.publish(now, dt, d.spectrum, d.timing, "simulated", null);
        if (this.running && this.src === "demo") this.demoTimer = this.ports.setTimer(tick, 1000 / DEMO_HZ);
      };
      this.demoTimer = this.ports.setTimer(tick, 0);
      return;
    }
    const tap = this.src === "master" ? "master" : this.src === "deckA" ? 0 : 1;
    this.lastSharedEpoch = 0;
    this.lease = this.shared.subscribe({ consumer: "vdj", tap, hz: LIVE_HZ, onFrame: (f) => this.onShared(f) });
  }

  private detach(): void {
    this.lease?.release();
    this.lease = null;
    if (this.demoTimer !== null) {
      this.ports.clearTimer(this.demoTimer);
      this.demoTimer = null;
    }
  }

  private discontinuity(): void {
    this.epoch++;
    this.proc.reset();
    this.trackKey = null;
  }

  private onShared(f: SharedFrame): void {
    const dt = this.lastAt === null ? 1 / LIVE_HZ : (f.at - this.lastAt) / 1000;
    this.lastAt = f.at;
    if (f.epoch !== this.lastSharedEpoch) {
      this.lastSharedEpoch = f.epoch;
      this.discontinuity();
    }
    const timing = this.liveTiming();
    this.publish(f.at, dt, f.spectrum, timing.input, "measured", f.issue, timing);
  }

  private deckIndex(): number | null {
    return this.src === "deckA" ? 0 : this.src === "deckB" ? 1 : this.ports.masterDeck();
  }

  private liveTiming(): { input: TimingInput; raw: TimingLike | null; deck: number | null } {
    const deck = this.deckIndex();
    const raw = this.src === "master" ? this.ports.masterTiming() : deck !== null ? this.ports.deckTiming(deck) : null;
    return { input: toTimingInput(raw), raw, deck };
  }

  private playback(raw: TimingLike | null): PlaybackKind {
    let decks: DeckLike[];
    try {
      decks = this.ports.decks();
    } catch {
      return "unknown";
    }
    const use = this.src === "deckA" ? [decks[0]] : this.src === "deckB" ? [decks[1]] : decks;
    const loaded = use.filter((d) => d && d.status === "ready");
    if (loaded.some((d) => d.playing)) return "playing";
    if (loaded.length) return "paused";
    void raw;
    return "stopped";
  }

  /** Build, process and publish one frame. `quality` is "measured" for live audio and "simulated" for the demonstration signal. */
  private publish(at: number, dtS: number, spectrum: { db: Float32Array; binHz: number; rms: number } | null, timingInput: TimingInput, quality: "measured" | "simulated", issue: string | null, live?: { raw: TimingLike | null; deck: number | null }): void {
    // Track / grid change on the deck we follow: re-learn gain quickly and mark a discontinuity.
    const deck = live?.deck ?? null;
    if (this.src !== "demo") {
      let decks: DeckLike[] = [];
      try {
        decks = this.ports.decks();
      } catch {
        /* playback "unknown" below */
      }
      const d = deck !== null ? decks[deck] : undefined;
      const key = d ? `${deck}:${d.trackRef ?? ""}:${d.gridKey ?? ""}` : null;
      if (key !== this.trackKey) {
        if (this.trackKey !== null) {
          this.epoch++;
          this.proc.rebaseline();
        }
        this.trackKey = key;
      }
    }
    const out = this.proc.process(spectrum, dtS, timingInput);
    const demo = quality === "simulated";
    const q = (v: number | null, kind: ValueQuality): Quantity => quantity(v, kind);
    const raw = live?.raw ?? null;
    const gridQ: ValueQuality = demo ? "simulated" : "analysed";
    const haveGrid = timingInput.reliable && timingInput.beatPhase !== null;
    const frame: VisualAudioFrame = {
      version: VISUAL_AUDIO_VERSION,
      seq: ++this.seq,
      t: at,
      source: this.src,
      live: !demo,
      playback: demo ? "playing" : this.playback(raw),
      issue: demo ? null : issue,
      silent: out.silent,
      epoch: this.epoch,
      level: spectrum ? q(out.level, quality) : unavailable(),
      peak: spectrum ? q(out.peak, quality) : unavailable(),
      bass: spectrum ? q(out.bass, quality) : unavailable(),
      mid: spectrum ? q(out.mid, quality) : unavailable(),
      treble: spectrum ? q(out.treble, quality) : unavailable(),
      bassPeak: out.bassPeak,
      midPeak: out.midPeak,
      treblePeak: out.treblePeak,
      onset: out.onset,
      transient: out.transient,
      beatPulse: out.pulseFrom === "grid" ? q(out.beatPulse, gridQ) : out.pulseFrom === "onsets" ? q(out.beatPulse, demo ? "simulated" : "estimated") : unavailable(),
      bpm: timingInput.bpm !== null ? q(timingInput.bpm, haveGrid ? gridQ : "estimated") : unavailable(),
      beatPhase: haveGrid ? q(timingInput.beatPhase, gridQ) : unavailable(),
      beatInBar: haveGrid && timingInput.beatInBar !== null ? q(timingInput.beatInBar, gridQ) : unavailable(),
      barPhase: haveGrid && timingInput.barPhase !== null ? q(timingInput.barPhase, gridQ) : unavailable(),
      beatConfidence: timingInput.confidence,
      trackEnergy: demo || deck === null ? unavailable() : q(this.safeEnergy(deck), "analysed"),
      spectrum: out.spectrum.length === SPECTRUM_BINS ? out.spectrum : new Array(SPECTRUM_BINS).fill(0),
      cal: spectrum ? out.cal : null,
    };
    if (this.lastFrameAt !== null && at > this.lastFrameAt) {
      const inst = 1000 / (at - this.lastFrameAt);
      this.hz = this.hz === 0 ? inst : this.hz + (inst - this.hz) * 0.1;
    }
    this.lastFrameAt = at;
    this.latestFrame = frame;
    for (const l of [...this.listeners]) {
      try {
        l(frame);
      } catch {
        this.listenerErrors++;
      }
    }
  }

  private safeEnergy(deck: number): number | null {
    try {
      const e = this.ports.trackEnergy(deck);
      return e === null || !Number.isFinite(e) ? null : Math.max(0, Math.min(1, e));
    } catch {
      return null;
    }
  }
}

/** DeckTiming → the processor's timing input. Beat values are only offered for a reliable, playing grid. */
export function toTimingInput(t: TimingLike | null): TimingInput {
  if (!t) return { bpm: null, beatPhase: null, beatInBar: null, barPhase: null, confidence: 0, reliable: false };
  const bpm = Number.isFinite(t.bpm) && t.bpm > 0 ? t.bpm : null;
  const reliable = t.reliable && t.playing && bpm !== null && Number.isFinite(t.phase);
  return {
    bpm: t.grid === "none" ? null : bpm,
    beatPhase: reliable ? Math.max(0, Math.min(0.999999, t.phase)) : null,
    beatInBar: reliable ? Math.max(0, Math.min(3, Math.floor(t.beatInBar))) : null,
    barPhase: reliable ? Math.max(0, Math.min(0.999999, (Math.floor(t.beatInBar) + t.phase) / 4)) : null,
    confidence: t.playing ? CONFIDENCE[t.grid] : 0,
    reliable,
  };
}
