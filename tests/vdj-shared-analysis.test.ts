import { describe, expect, it } from "vitest";
import { MAX_HZ, MAX_SUBSCRIPTIONS, SharedAnalysis, type AnalysisTapId, type SharedFrame } from "../src/audio/analysis/SharedAnalysis";
import type { SpectrumRead } from "../src/lighting/intelligence/spectrum";

/** Deterministic clock + timer queue so driver behaviour can be stepped exactly. */
class FakeClock {
  t = 0;
  private q: { at: number; fn: () => void; id: number }[] = [];
  private n = 1;
  now = () => this.t;
  setTimer = (fn: () => void, ms: number) => {
    const id = this.n++;
    this.q.push({ at: this.t + ms, fn, id });
    return id;
  };
  clearTimer = (h: unknown) => {
    this.q = this.q.filter((x) => x.id !== h);
  };
  get pending() {
    return this.q.length;
  }
  advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      this.q.sort((a, b) => a.at - b.at);
      const next = this.q[0];
      if (!next || next.at > end) break;
      this.q.shift();
      this.t = next.at;
      next.fn();
    }
    this.t = end;
  }
}

function setup(cacheMs?: number) {
  const clock = new FakeClock();
  const bufs = new Map<string, SpectrumRead>();
  const reads: AnalysisTapId[] = [];
  let missing = new Set<string>();
  const sa = new SharedAnalysis(
    {
      read: (tap) => {
        reads.push(tap);
        if (missing.has(String(tap))) return null;
        const k = String(tap);
        if (!bufs.has(k)) bufs.set(k, { db: new Float32Array(1024).fill(-60), binHz: 23.4375, rms: 0.1 });
        return bufs.get(k)!;
      },
      ...clock,
    },
    cacheMs,
  );
  return { clock, sa, reads, bufs, setMissing: (m: string[]) => (missing = new Set(m)), replaceBuffer: (tap: string) => bufs.delete(tap) };
}

describe("SharedAnalysis timing", () => {
  it("keeps the requested rate when timers fire late (no cumulative drift)", () => {
    // Timers that always fire 12 ms late, like a coarse OS timer. Relative rescheduling would give ~22 Hz for a 30 Hz request.
    const q: { at: number; fn: () => void }[] = [];
    let t = 0;
    const late = 12;
    const sa = new SharedAnalysis({ read: () => ({ db: new Float32Array(16), binHz: 1, rms: 0 }), now: () => t, setTimer: (fn, ms) => { q.push({ at: t + ms + late, fn }); return q.length; }, clearTimer: () => {} });
    let n = 0;
    sa.subscribe({ consumer: "x", tap: "master", hz: 30, onFrame: () => n++ });
    while (q.length && t < 10_000) {
      q.sort((a, b) => a.at - b.at);
      const next = q.shift()!;
      t = next.at;
      next.fn();
    }
    expect(n / 10).toBeGreaterThan(26);
    expect(n / 10).toBeLessThan(31);
  });

  it("resynchronises instead of bursting after a long stall", () => {
    const q: { at: number; fn: () => void }[] = [];
    let t = 0;
    const sa = new SharedAnalysis({ read: () => ({ db: new Float32Array(16), binHz: 1, rms: 0 }), now: () => t, setTimer: (fn, ms) => { q.push({ at: t + ms, fn }); return q.length; }, clearTimer: () => {} });
    let n = 0;
    sa.subscribe({ consumer: "x", tap: "master", hz: 30, onFrame: () => n++ });
    q.shift()!.fn(); // first tick at ~t=0
    t = 5000; // tab suspended for 5 s
    q.sort((a, b) => a.at - b.at);
    q.shift()!.fn();
    const before = n;
    // The next timer must be roughly one period away, not zero (which would be a catch-up burst).
    expect(q[0].at - t).toBeGreaterThan(20);
    expect(before).toBeLessThan(5);
  });
});

describe("SharedAnalysis lifecycle", () => {
  it("is inert with no consumers: no timer, no reads", () => {
    const { clock, sa, reads } = setup();
    clock.advance(5000);
    expect(clock.pending).toBe(0);
    expect(reads.length).toBe(0);
    expect(sa.stats().driverRunning).toBe(false);
  });

  it("starts with the first subscription and stops when the last one releases", () => {
    const { clock, sa } = setup();
    const a = sa.subscribe({ consumer: "vdj", tap: "master", hz: 30, onFrame: () => {} });
    const b = sa.subscribe({ consumer: "other", tap: "master", hz: 30, onFrame: () => {} });
    expect(sa.stats().driverRunning).toBe(true);
    expect(sa.stats().starts).toBe(1);
    a.release();
    expect(sa.stats().driverRunning).toBe(true); // still one consumer
    clock.advance(100);
    b.release();
    expect(sa.stats().driverRunning).toBe(false);
    expect(clock.pending).toBe(0);
    expect(sa.stats().stops).toBe(1);
    a.release(); // idempotent
    expect(sa.stats().stops).toBe(1);
  });

  it("uses ONE timer however many consumers subscribe", () => {
    const { clock, sa } = setup();
    for (let i = 0; i < 6; i++) sa.subscribe({ consumer: `c${i}`, tap: "master", hz: 30, onFrame: () => {} });
    expect(clock.pending).toBe(1);
  });

  it("reads a shared tap once per tick however many consumers use it", () => {
    const { clock, sa, reads } = setup();
    let a = 0;
    let b = 0;
    sa.subscribe({ consumer: "vdj", tap: "master", hz: 30, onFrame: () => a++ });
    sa.subscribe({ consumer: "other", tap: "master", hz: 30, onFrame: () => b++ });
    clock.advance(1000);
    expect(a).toBeGreaterThan(25);
    expect(a).toBe(b);
    // One read per delivered frame, not two.
    expect(reads.length).toBe(a);
    expect(sa.stats().cacheHits).toBe(a); // second consumer reused the first read
  });

  it("reads two different taps separately", () => {
    const { clock, sa, reads } = setup();
    sa.subscribe({ consumer: "x", tap: "master", hz: 30, onFrame: () => {} });
    sa.subscribe({ consumer: "y", tap: 0, hz: 30, onFrame: () => {} });
    clock.advance(500);
    expect(new Set(reads)).toEqual(new Set(["master", 0]));
    expect(sa.stats().taps.length).toBe(2);
  });

  it("delivers a slower consumer at its own rate on a faster driver", () => {
    const { clock, sa } = setup();
    let fast = 0;
    let slow = 0;
    sa.subscribe({ consumer: "fast", tap: "master", hz: 60, onFrame: () => fast++ });
    sa.subscribe({ consumer: "slow", tap: "master", hz: 15, onFrame: () => slow++ });
    clock.advance(2000);
    expect(fast).toBeGreaterThan(105);
    expect(slow).toBeGreaterThan(25);
    expect(slow).toBeLessThan(35);
  });

  it("clamps requested rates", () => {
    const { clock, sa } = setup();
    let n = 0;
    sa.subscribe({ consumer: "x", tap: "master", hz: 100000, onFrame: () => n++ });
    clock.advance(1000);
    expect(n).toBeLessThanOrEqual(MAX_HZ + 2);
    expect(sa.stats().driverHz).toBeLessThanOrEqual(MAX_HZ);
  });

  it("pull reads share a read with the driver and appear as an implicit consumer", () => {
    const { clock, sa, reads } = setup();
    sa.subscribe({ consumer: "vdj", tap: "master", hz: 30, onFrame: () => {} });
    clock.advance(34); // one driver tick
    const before = reads.length;
    sa.read("lighting", "master"); // same instant as the tick → cache hit
    expect(reads.length).toBe(before);
    expect(sa.stats().implicitConsumers).toEqual(["lighting"]);
    clock.advance(10);
    sa.read("lighting", "master"); // later → a real read
    expect(reads.length).toBe(before + 1);
    clock.advance(3000);
    expect(sa.stats().implicitConsumers).toEqual([]); // lease lapsed
  });

  it("Lighting-only (pull) use never starts the driver", () => {
    const { clock, sa } = setup();
    sa.read("lighting", "master");
    clock.advance(1000);
    expect(sa.stats().driverRunning).toBe(false);
    expect(clock.pending).toBe(0);
  });

  it("closing one consumer does not interrupt another", () => {
    const { clock, sa } = setup();
    let keep = 0;
    const gone = sa.subscribe({ consumer: "a", tap: "master", hz: 30, onFrame: () => {} });
    sa.subscribe({ consumer: "b", tap: "master", hz: 30, onFrame: () => keep++ });
    clock.advance(200);
    const mid = keep;
    gone.release();
    clock.advance(500);
    expect(keep).toBeGreaterThan(mid + 10);
  });

  it("a throwing consumer is isolated", () => {
    const { clock, sa } = setup();
    let ok = 0;
    sa.subscribe({ consumer: "bad", tap: "master", hz: 30, onFrame: () => { throw new Error("boom"); } });
    sa.subscribe({ consumer: "good", tap: "master", hz: 30, onFrame: () => ok++ });
    clock.advance(500);
    expect(ok).toBeGreaterThan(10);
    expect(sa.stats().consumerErrors).toBeGreaterThan(10);
    expect(sa.stats().driverRunning).toBe(true);
  });

  it("releasing from inside a callback is safe", () => {
    const { clock, sa } = setup();
    let n = 0;
    const lease = sa.subscribe({ consumer: "once", tap: "master", hz: 30, onFrame: () => { n++; lease.release(); } });
    clock.advance(500);
    expect(n).toBe(1);
    expect(sa.stats().driverRunning).toBe(false);
  });

  it("reports unavailable frames and bumps the epoch when the source returns or the analyser is replaced", () => {
    const { clock, sa, setMissing, replaceBuffer } = setup();
    const frames: SharedFrame[] = [];
    sa.subscribe({ consumer: "vdj", tap: "master", hz: 30, onFrame: (f) => frames.push({ ...f }) });
    clock.advance(100);
    const e0 = frames[frames.length - 1].epoch;
    setMissing(["master"]);
    clock.advance(100);
    const missing = frames[frames.length - 1];
    expect(missing.spectrum).toBeNull();
    expect(missing.issue).toMatch(/not available/);
    setMissing([]);
    clock.advance(100);
    const back = frames[frames.length - 1];
    expect(back.spectrum).not.toBeNull();
    expect(back.epoch).toBe(e0 + 1);
    replaceBuffer("master"); // audio rebuilt → new analyser/buffer
    clock.advance(100);
    expect(frames[frames.length - 1].epoch).toBe(e0 + 2);
  });

  it("a failing tap read becomes an unavailable frame, not an exception", () => {
    const clock = new FakeClock();
    const sa = new SharedAnalysis({ read: () => { throw new Error("tap exploded"); }, ...clock });
    let last: SharedFrame | null = null;
    sa.subscribe({ consumer: "x", tap: "master", hz: 30, onFrame: (f) => (last = f) });
    clock.advance(100);
    expect((last as SharedFrame | null)?.spectrum).toBeNull();
  });

  it("changing a lease's tap bumps the epoch and reads the new tap", () => {
    const { clock, sa, reads } = setup();
    const frames: SharedFrame[] = [];
    const lease = sa.subscribe({ consumer: "vdj", tap: "master", hz: 30, onFrame: (f) => frames.push({ ...f }) });
    clock.advance(100);
    const e = frames[frames.length - 1].epoch;
    lease.setTap(1);
    clock.advance(100);
    expect(frames[frames.length - 1].epoch).toBe(e + 1);
    expect(reads).toContain(1);
  });

  it("bounds the number of subscriptions", () => {
    const { sa } = setup();
    for (let i = 0; i < MAX_SUBSCRIPTIONS; i++) sa.subscribe({ consumer: `c${i}`, tap: "master", hz: 10, onFrame: () => {} });
    expect(() => sa.subscribe({ consumer: "one-too-many", tap: "master", hz: 10, onFrame: () => {} })).toThrow(/Too many/);
  });

  it("dispose() releases everything and refuses new subscriptions", () => {
    const { clock, sa } = setup();
    const lease = sa.subscribe({ consumer: "a", tap: "master", hz: 30, onFrame: () => {} });
    sa.dispose();
    expect(clock.pending).toBe(0);
    expect(lease.active()).toBe(false);
    expect(() => sa.subscribe({ consumer: "b", tap: "master", hz: 30, onFrame: () => {} })).toThrow();
    sa.dispose(); // idempotent
  });

  it("repeated open/close leaves no timers or subscriptions behind", () => {
    const { clock, sa } = setup();
    for (let i = 0; i < 200; i++) {
      const l = sa.subscribe({ consumer: "vdj", tap: i % 2 ? "master" : 0, hz: 30, onFrame: () => {} });
      clock.advance(40);
      l.release();
    }
    expect(clock.pending).toBe(0);
    expect(sa.stats().subscriptions).toBe(0);
    expect(sa.stats().starts).toBe(200);
    expect(sa.stats().stops).toBe(200);
  });
});
