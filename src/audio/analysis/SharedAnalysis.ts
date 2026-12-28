/**
 * Shared, on-demand audio analysis (VDJ Studio V1.1, decision AD-VDJ-004).
 *
 * One place that decides WHEN the application reads its analysis taps and who is using them. It does not
 * own the FFT: the FFT runs inside Chromium's AnalyserNode (see WebAudioEngine.getAnalysisTap) and every read
 * is a buffer copy made on the renderer's main thread — nothing here touches the real-time audio thread.
 *
 * What this adds on top of `readSpectrum` (which already shares one read per analyser for SHARE_MS):
 *  - an explicit consumer registry (who needs which tap, how fast), so analysis starts with the first consumer
 *    and stops when the last one leaves;
 *  - ONE driver timer for all push consumers (VDJ Studio), running at the fastest requested rate, never one
 *    timer per consumer;
 *  - at most ONE tap read per distinct tap per driver tick, however many consumers share the tap;
 *  - a pull path (`read`) for consumers that already have their own clock (Lighting's 40 Hz tick). Pull reads
 *    inside `cacheMs` of a previous read of the same tap reuse it, so Lighting and VDJ never duplicate an FFT read;
 *  - counters, so the above is testable and visible in diagnostics.
 *
 * Buffers inside a delivered `SpectrumRead` are shared and reused: read them during the callback, never keep them.
 * Pure TypeScript with injected ports (no DOM, Electron or Web Audio types) so it is unit-testable.
 */
import type { SpectrumRead } from "../../lighting/intelligence/spectrum";

/** A tap as understood by WebAudioEngine.getAnalysisTap (master or a deck index). */
export type AnalysisTapId = "master" | number;

export interface SharedAnalysisPorts {
  /** One tap read; null = no signal path (audio not started, deck tap missing, engine restarting). */
  read(tap: AnalysisTapId): SpectrumRead | null;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface SharedFrame {
  tap: AnalysisTapId;
  /** Monotonic ms (ports.now) of the read. */
  at: number;
  /** Increments for every delivered frame of this subscription. */
  seq: number;
  /** null = unavailable (see `issue`). Buffers are shared; do not retain. */
  spectrum: SpectrumRead | null;
  issue: string | null;
  /** Increments whenever the underlying analyser changed (audio rebuilt, source went away and returned). */
  epoch: number;
}

export interface SubscribeOptions {
  consumer: string;
  tap: AnalysisTapId;
  /** Requested frames per second, clamped to [MIN_HZ, MAX_HZ]. */
  hz: number;
  onFrame(frame: SharedFrame): void;
}

export interface AnalysisLease {
  readonly consumer: string;
  /** Idempotent. */
  release(): void;
  active(): boolean;
  setTap(tap: AnalysisTapId): void;
  setHz(hz: number): void;
}

export interface SharedAnalysisStats {
  /** Push subscriptions currently held. */
  subscriptions: number;
  /** Pull consumers seen within the last `IMPLICIT_LEASE_MS` (e.g. "lighting"). */
  implicitConsumers: string[];
  /** Distinct taps the driver is reading. */
  taps: AnalysisTapId[];
  driverRunning: boolean;
  driverHz: number;
  driverTicks: number;
  /** Actual tap reads performed (driver + pull). The number the "no duplicate FFT" criterion is measured on. */
  tapReads: number;
  /** Pull calls answered from the shared cache instead of a new read. */
  cacheHits: number;
  deliveries: number;
  /** Frames not delivered because a consumer was not due yet. */
  skipped: number;
  /** Exceptions thrown by a consumer callback (isolated; never stop the driver). */
  consumerErrors: number;
  /** Driver started / stopped counts (for lifecycle tests and soak checks). */
  starts: number;
  stops: number;
}

export const MIN_HZ = 5;
export const MAX_HZ = 60;
/** A pull read within this window of the last read of the same tap reuses it. Matches readSpectrum's own sharing window. */
export const DEFAULT_CACHE_MS = 4;
export const IMPLICIT_LEASE_MS = 2000;
export const MAX_SUBSCRIPTIONS = 16;

const clampHz = (hz: number) => (Number.isFinite(hz) ? Math.max(MIN_HZ, Math.min(MAX_HZ, hz)) : 30);
const tapKey = (t: AnalysisTapId) => String(t);

interface Sub {
  id: number;
  consumer: string;
  tap: AnalysisTapId;
  hz: number;
  onFrame: (f: SharedFrame) => void;
  last: number;
  seq: number;
  epoch: number;
  hadSignal: boolean;
  everHad: boolean;
  lastBin: number;
  lastDb: Float32Array | null;
}

export class SharedAnalysis {
  private subs = new Map<number, Sub>();
  private nextId = 1;
  private timer: unknown = null;
  private disposed = false;
  private implicit = new Map<string, number>();
  private cache = new Map<string, { at: number; read: SpectrumRead | null }>();
  private s = { driverTicks: 0, tapReads: 0, cacheHits: 0, deliveries: 0, skipped: 0, consumerErrors: 0, starts: 0, stops: 0 };
  private tickMs = 1000 / MAX_HZ;
  private nextDue: number | null = null;

  constructor(private readonly ports: SharedAnalysisPorts, private readonly cacheMs = DEFAULT_CACHE_MS) {}

  /** Start receiving frames. The first subscription starts the driver; the last release stops it. */
  subscribe(o: SubscribeOptions): AnalysisLease {
    if (this.disposed) throw new Error("SharedAnalysis is disposed");
    if (this.subs.size >= MAX_SUBSCRIPTIONS) throw new Error("Too many analysis subscriptions");
    const sub: Sub = { id: this.nextId++, consumer: o.consumer, tap: o.tap, hz: clampHz(o.hz), onFrame: o.onFrame, last: -Infinity, seq: 0, epoch: 0, hadSignal: false, everHad: false, lastBin: 0, lastDb: null };
    this.subs.set(sub.id, sub);
    this.retime();
    const self = this;
    return {
      consumer: sub.consumer,
      active: () => self.subs.has(sub.id),
      release() {
        if (self.subs.delete(sub.id)) self.retime();
      },
      setTap(tap) {
        if (self.subs.has(sub.id)) {
          sub.tap = tap;
          sub.epoch++; // a different analyser: consumers must re-learn their gain
          sub.everHad = false; // so the next frame is not counted as a second discontinuity
          sub.lastDb = null;
        }
      },
      setHz(hz) {
        if (self.subs.has(sub.id)) {
          sub.hz = clampHz(hz);
          self.retime();
        }
      },
    };
  }

  /**
   * Pull path for a consumer that owns its own tick (Lighting). Shares the read with the driver and with other
   * pull consumers inside `cacheMs`. The consumer shows up in `stats().implicitConsumers` while it keeps reading.
   */
  read(consumer: string, tap: AnalysisTapId): SpectrumRead | null {
    const now = this.ports.now();
    this.implicit.set(consumer, now);
    return this.readTap(tap, now);
  }

  stats(): SharedAnalysisStats {
    const now = this.ports.now();
    return {
      subscriptions: this.subs.size,
      implicitConsumers: [...this.implicit].filter(([, at]) => now - at <= IMPLICIT_LEASE_MS).map(([c]) => c).sort(),
      taps: this.distinctTaps(),
      driverRunning: this.timer !== null,
      driverHz: this.timer !== null ? Math.round(1000 / this.tickMs) : 0,
      ...this.s,
    };
  }

  /** Release everything (application shutdown). Idempotent. */
  dispose(): void {
    this.disposed = true;
    this.subs.clear();
    this.stopDriver();
    this.implicit.clear();
    this.cache.clear();
  }

  // ───────────────────────── internals ─────────────────────────

  private distinctTaps(): AnalysisTapId[] {
    const seen = new Map<string, AnalysisTapId>();
    for (const s of this.subs.values()) seen.set(tapKey(s.tap), s.tap);
    return [...seen.values()];
  }

  /** (Re)compute the driver rate from the fastest subscription; start or stop the driver as needed. */
  private retime(): void {
    if (this.subs.size === 0) {
      this.stopDriver();
      return;
    }
    const hz = Math.max(...[...this.subs.values()].map((s) => s.hz));
    this.tickMs = 1000 / hz;
    if (this.timer === null) {
      this.s.starts++;
      this.schedule();
    }
  }

  /**
   * Schedule against the absolute due time, not "now + period": timers fire late (15 ms granularity on Windows), and
   * chaining relative delays drifts well below the requested rate (measured 23 Hz for a 30 Hz request). If we have fallen
   * more than two periods behind (tab was suspended) we resynchronise instead of bursting to catch up.
   */
  private schedule(): void {
    const now = this.ports.now();
    if (this.nextDue === null || now - this.nextDue > this.tickMs * 2) this.nextDue = now + this.tickMs;
    else this.nextDue += this.tickMs;
    this.timer = this.ports.setTimer(() => this.tick(), Math.max(0, this.nextDue - now));
  }

  private stopDriver(): void {
    if (this.timer !== null) {
      this.ports.clearTimer(this.timer);
      this.timer = null;
      this.s.stops++;
    }
    this.nextDue = null;
    this.cache.clear();
  }

  private readTap(tap: AnalysisTapId, now: number): SpectrumRead | null {
    const key = tapKey(tap);
    const hit = this.cache.get(key);
    if (hit && now >= hit.at && now - hit.at < this.cacheMs) {
      this.s.cacheHits++;
      return hit.read;
    }
    let r: SpectrumRead | null = null;
    try {
      r = this.ports.read(tap);
    } catch {
      r = null; // a failing tap is "unavailable", never an exception into the driver
    }
    this.s.tapReads++;
    this.cache.set(key, { at: now, read: r });
    return r;
  }

  private tick(): void {
    this.timer = null;
    if (this.disposed || this.subs.size === 0) return;
    this.s.driverTicks++;
    const now = this.ports.now();
    // Subscribers whose period has elapsed (small slack so a 30 Hz consumer on a 60 Hz driver gets every second tick).
    const due: Sub[] = [];
    for (const s of this.subs.values()) {
      if (now - s.last >= 1000 / s.hz - this.tickMs * 0.35) due.push(s);
      else this.s.skipped++;
    }
    for (const s of due) {
      const spectrum = this.readTap(s.tap, now);
      if (spectrum) {
        // The db buffer is per analyser, so a different buffer / bin width means the analyser was replaced (audio rebuilt);
        // so does reappearing after being unavailable. Consumers use `epoch` to forget adaptive state.
        if (s.everHad && (!s.hadSignal || spectrum.db !== s.lastDb || spectrum.binHz !== s.lastBin)) s.epoch++;
        s.everHad = true;
        s.hadSignal = true;
        s.lastBin = spectrum.binHz;
        s.lastDb = spectrum.db;
      } else s.hadSignal = false;
      s.last = now;
      s.seq++;
      const frame: SharedFrame = { tap: s.tap, at: now, seq: s.seq, spectrum, issue: spectrum ? null : "Audio analysis is not available (audio not running or source missing)", epoch: s.epoch };
      this.s.deliveries++;
      try {
        s.onFrame(frame);
      } catch {
        this.s.consumerErrors++;
      }
    }
    // A consumer may have released itself during delivery; only reschedule while someone remains.
    if (!this.disposed && this.subs.size > 0 && this.timer === null) this.schedule();
  }
}
