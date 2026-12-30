import { describe, expect, it } from "vitest";
import { SharedAnalysis } from "../src/audio/analysis/SharedAnalysis";
import { MAX_AUDIO_FRAME_BYTES, SPECTRUM_BINS, VISUAL_AUDIO_VERSION, validateVisualAudioFrame, type VisualAudioFrame } from "../src/vdj/contracts/audioFrame";
import { DEFAULT_REACTIVITY, REACTIVITY_BOUNDS, ReactivityProcessor, sanitiseReactivity, type SpectrumLike, type TimingInput } from "../src/vdj/audio/reactivity";
import { DemoSignal } from "../src/vdj/audio/demoSignal";
import { VisualAudioAdapter, toTimingInput, type DeckLike, type TimingLike, type VisualAudioPorts } from "../src/vdj/audio/VisualAudioAdapter";

const NO_TIMING: TimingInput = { bpm: null, beatPhase: null, beatInBar: null, barPhase: null, confidence: 0, reliable: false };
const BIN_HZ = 48000 / 2048;

/** A spectrum with chosen band levels (dB per bin); everything else near the floor. */
function spectrum(bass: number, mid: number, treble: number, rms = 0.1): SpectrumLike {
  const db = new Float32Array(1024);
  for (let i = 0; i < db.length; i++) {
    const f = i * BIN_HZ;
    db[i] = f < 250 ? bass : f < 4000 ? mid : f < 16000 ? treble : -110;
  }
  return { db, binHz: BIN_HZ, rms };
}
const run = (p: ReactivityProcessor, s: SpectrumLike | null, seconds: number, timing = NO_TIMING) => {
  let out = p.process(s, 0.016, timing);
  for (let i = 0; i < Math.round(seconds / 0.016); i++) out = p.process(s, 0.016, timing);
  return out;
};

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

describe("ReactivityProcessor", () => {
  it("keeps silence at zero and does not amplify the noise floor", () => {
    const p = new ReactivityProcessor();
    const quiet = spectrum(-105, -105, -105, 0.00001);
    const out = run(p, quiet, 20);
    expect(out.silent).toBe(true);
    for (const v of [out.level, out.bass, out.mid, out.treble, out.beatPulse, out.transient]) expect(v).toBe(0);
    expect(out.spectrum.every((v) => v === 0)).toBe(true);
    // Just above the floor but still "silence": the AGC must not stretch it into movement.
    const hiss = spectrum(-80, -80, -80, 0.0001);
    expect(run(p, hiss, 30).bass).toBe(0);
  });

  it("responds to bass-, mid- and treble-dominant signals in the right band", () => {
    const b = run(new ReactivityProcessor(), spectrum(-18, -70, -80), 3);
    const m = run(new ReactivityProcessor(), spectrum(-80, -22, -80), 3);
    const t = run(new ReactivityProcessor(), spectrum(-80, -80, -24), 3);
    expect(b.bass).toBeGreaterThan(0.5);
    expect(b.bass).toBeGreaterThan(b.treble);
    expect(m.mid).toBeGreaterThan(0.5);
    expect(m.mid).toBeGreaterThan(m.bass);
    expect(t.treble).toBeGreaterThan(0.5);
    expect(t.treble).toBeGreaterThan(t.bass);
  });

  it("all outputs stay finite and inside 0..1 for hostile input", () => {
    const p = new ReactivityProcessor({ sensitivity: 1, bassSens: 2, midSens: 2, trebleSens: 2 });
    const bad = spectrum(0, 0, 0, 5);
    bad.db[10] = NaN;
    bad.db[11] = Infinity;
    bad.db[12] = -Infinity;
    for (const s of [bad, spectrum(30, 30, 30, 100), null, { db: new Float32Array(2), binHz: 0, rms: NaN } as SpectrumLike]) {
      for (let i = 0; i < 50; i++) {
        const o = p.process(s, i % 7 === 0 ? NaN : 0.016, NO_TIMING);
        for (const v of [o.level, o.peak, o.bass, o.mid, o.treble, o.bassPeak, o.midPeak, o.treblePeak, o.transient, o.beatPulse]) {
          expect(Number.isFinite(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
        expect(o.spectrum.length).toBe(SPECTRUM_BINS);
        expect(o.spectrum.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
      }
    }
  });

  it("attack is faster than release", () => {
    const p = new ReactivityProcessor({ attackMs: 20, releaseMs: 1000, smoothing: 0 });
    run(p, spectrum(-80, -80, -80, 0.0001), 1);
    const up = new ReactivityProcessor({ attackMs: 20, releaseMs: 1000, smoothing: 0 });
    let rise = 0;
    for (let i = 0; i < 5; i++) rise = up.process(spectrum(-15, -15, -15), 0.016, NO_TIMING).bass;
    expect(rise).toBeGreaterThan(0.3);
    // Now remove the signal: after the same 5 frames it has fallen much less than it rose.
    let fall = rise;
    for (let i = 0; i < 5; i++) fall = up.process(spectrum(-110, -110, -110, 0.00001), 0.016, NO_TIMING).bass;
    expect(rise - fall).toBeLessThan(rise * 0.5);
  });

  it("peak hold decays", () => {
    const p = new ReactivityProcessor({ peakDecayMs: 500, releaseMs: 20, smoothing: 0 });
    run(p, spectrum(-15, -15, -15), 1);
    const hot = p.process(spectrum(-110, -110, -110, 0.00001), 0.016, NO_TIMING);
    expect(hot.bassPeak).toBeGreaterThan(hot.bass);
    expect(run(p, spectrum(-110, -110, -110, 0.00001), 1).bassPeak).toBeLessThan(0.001);
  });

  it("missing frames decay to zero instead of freezing", () => {
    const p = new ReactivityProcessor();
    expect(run(p, spectrum(-15, -15, -15), 2).level).toBeGreaterThan(0.3);
    const gone = run(p, null, 4);
    expect(gone.level).toBeLessThan(0.05);
    expect(gone.silent).toBe(true);
  });

  it("per-band sensitivity and overall reactivity scale the output", () => {
    const s = spectrum(-30, -30, -30);
    const base = run(new ReactivityProcessor({ bassSens: 1 }), s, 2).bass;
    const lessBass = run(new ReactivityProcessor({ bassSens: 0.3 }), s, 2).bass;
    const half = run(new ReactivityProcessor({ amount: 0.5 }), s, 2).bass;
    expect(lessBass).toBeLessThan(base);
    expect(half).toBeCloseTo(base * 0.5, 1);
    expect(run(new ReactivityProcessor({ amount: 0 }), s, 2).bass).toBe(0);
  });

  it("agc off uses a fixed reference", () => {
    const loud = run(new ReactivityProcessor({ agc: false }), spectrum(-8, -8, -8), 2);
    const quiet = run(new ReactivityProcessor({ agc: false }), spectrum(-40, -40, -40), 2);
    expect(loud.bass).toBeGreaterThan(quiet.bass);
  });

  it("detects an onset on a sudden bass hit and honours the refractory period", () => {
    const p = new ReactivityProcessor();
    run(p, spectrum(-50, -50, -60), 2);
    let onsets = 0;
    let strongest = 0;
    for (let i = 0; i < 4; i++) {
      const o = p.process(spectrum(-12, -40, -60), 0.016, NO_TIMING);
      if (o.onset) onsets++;
      strongest = Math.max(strongest, o.transient);
    }
    expect(onsets).toBe(1);
    expect(strongest).toBeGreaterThan(0.1);
  });

  it("beat pulse comes from a reliable grid when there is one, from onsets (estimated) when not, and is none when silent", () => {
    const grid: TimingInput = { bpm: 124, beatPhase: 0.01, beatInBar: 0, barPhase: 0.0025, confidence: 0.8, reliable: true };
    const g = new ReactivityProcessor();
    run(g, spectrum(-20, -30, -40), 1, grid);
    const onBeat = g.process(spectrum(-20, -30, -40), 0.016, grid);
    expect(onBeat.pulseFrom).toBe("grid");
    expect(onBeat.beatPulse).toBeGreaterThan(0.5);
    const noGrid = new ReactivityProcessor();
    expect(run(noGrid, spectrum(-20, -30, -40), 1).pulseFrom).toBe("onsets");
    expect(run(new ReactivityProcessor(), spectrum(-110, -110, -110, 0.00001), 1, grid).pulseFrom).toBe("none");
  });

  it("rebaseline lets the gain re-learn faster after a track change", () => {
    const slow = new ReactivityProcessor();
    const fast = new ReactivityProcessor();
    for (const p of [slow, fast]) run(p, spectrum(-5, -5, -5), 3); // very loud track
    fast.rebaseline();
    const quiet = spectrum(-40, -40, -40);
    expect(run(fast, quiet, 4).bass).toBeGreaterThan(run(slow, quiet, 4).bass);
  });

  it("sanitiseReactivity clamps, defaults and drops unknown keys", () => {
    const c = sanitiseReactivity({ sensitivity: 9, bassSens: -3, attackMs: NaN, releaseMs: "x", noiseFloorDb: -500, evil: 1, agc: "yes" });
    expect(c.sensitivity).toBe(REACTIVITY_BOUNDS.sensitivity[1]);
    expect(c.bassSens).toBe(0);
    expect(c.attackMs).toBe(DEFAULT_REACTIVITY.attackMs);
    expect(c.releaseMs).toBe(DEFAULT_REACTIVITY.releaseMs);
    expect(c.noiseFloorDb).toBe(REACTIVITY_BOUNDS.noiseFloorDb[0]);
    expect(c.agc).toBe(true);
    expect("evil" in c).toBe(false);
    expect(sanitiseReactivity(null)).toEqual(DEFAULT_REACTIVITY);
  });
});

describe("VisualAudioFrame contract", () => {
  const frameFrom = (): VisualAudioFrame => {
    const clock = new FakeClock();
    const a = new VisualAudioAdapter(new SharedAnalysis({ read: () => null, ...clock }), ports(clock).ports);
    a.setSource("demo");
    a.start();
    clock.advance(300);
    const f = a.latest()!;
    a.stop();
    return f;
  };

  it("a produced frame validates, is small, and round-trips", () => {
    const f = frameFrom();
    const v = validateVisualAudioFrame(JSON.parse(JSON.stringify(f)));
    expect(v.ok).toBe(true);
    expect(JSON.stringify(f).length).toBeLessThan(MAX_AUDIO_FRAME_BYTES);
    expect(f.version).toBe(VISUAL_AUDIO_VERSION);
  });

  it("rejects wrong versions, bad numbers, wrong spectrum size, oversize and inconsistent quality", () => {
    const f = frameFrom();
    const bad = (m: (x: Record<string, unknown>) => void) => {
      const x = JSON.parse(JSON.stringify(f));
      m(x);
      return validateVisualAudioFrame(x);
    };
    expect(bad((x) => (x.version = 2)).ok).toBe(false);
    expect(bad((x) => ((x.bass as { v: number }).v = 1.5)).ok).toBe(false);
    expect(bad((x) => ((x.level as { v: number | null }).v = NaN)).ok).toBe(false);
    expect(bad((x) => (x.spectrum = [1, 2, 3])).ok).toBe(false);
    expect(bad((x) => ((x.spectrum as number[])[3] = 300)).ok).toBe(false);
    expect(bad((x) => (x.issue = "x".repeat(5000))).ok).toBe(false);
    expect(bad((x) => (x.source = "mic")).ok).toBe(false);
    expect(bad((x) => (x.live = true)).ok).toBe(false); // demo must not claim to be live
    expect(bad((x) => ((x.bpm as { v: number | null; q: string }).q = "unavailable")).ok).toBe(false); // value present but "unavailable"
    expect(bad((x) => ((x.trackEnergy as { v: number | null; q: string }).q = "measured")).ok).toBe(false); // null but "measured"
    expect(bad((x) => (x.seq = -1)).ok).toBe(false);
    expect(validateVisualAudioFrame(null).ok).toBe(false);
    expect(validateVisualAudioFrame("frame").ok).toBe(false);
  });

  it("drops unknown properties", () => {
    const x = JSON.parse(JSON.stringify(frameFrom()));
    x.evil = "<script>";
    const v = validateVisualAudioFrame(x);
    expect(v.ok && "evil" in v.frame).toBe(false);
  });
});

describe("DemoSignal", () => {
  it("is deterministic and bounded", () => {
    const a = new DemoSignal();
    const b = new DemoSignal();
    for (let i = 0; i < 40; i++) {
      const x = a.step(0.033);
      const y = b.step(0.033);
      expect(Array.from(x.spectrum.db.slice(0, 40))).toEqual(Array.from(y.spectrum.db.slice(0, 40)));
      expect(x.timing.beatPhase).toBeGreaterThanOrEqual(0);
      expect(x.timing.beatPhase).toBeLessThan(1);
    }
  });
});

function ports(clock: FakeClock, init: { decks?: DeckLike[]; timing?: TimingLike | null; energy?: number | null } = {}) {
  const state = {
    decks: init.decks ?? [
      { status: "ready", playing: true, gridKey: "124:0.1:", trackRef: "a" },
      { status: "empty", playing: false, gridKey: null, trackRef: null },
    ],
    timing: init.timing === undefined ? ({ bpm: 124, phase: 0.1, beatInBar: 1, playing: true, grid: "analysed", reliable: true } as TimingLike) : init.timing,
    energy: init.energy === undefined ? 0.7 : init.energy,
    master: 0 as number | null,
  };
  const p: VisualAudioPorts = {
    ...clock,
    masterTiming: () => state.timing,
    deckTiming: () => state.timing,
    decks: () => state.decks,
    masterDeck: () => state.master,
    trackEnergy: () => state.energy,
  };
  return { ports: p, state };
}

describe("VisualAudioAdapter", () => {
  function live() {
    const clock = new FakeClock();
    let spectrumNow: SpectrumLike | null = spectrum(-18, -30, -40);
    let reads = 0;
    const shared = new SharedAnalysis({ read: () => { reads++; return spectrumNow; }, ...clock });
    const p = ports(clock);
    const a = new VisualAudioAdapter(shared, p.ports);
    return { clock, shared, a, p, setSpec: (s: SpectrumLike | null) => (spectrumNow = s), reads: () => reads };
  }

  it("produces measured live frames with analysed beat data when a reliable grid exists", () => {
    const { clock, a } = live();
    a.start();
    clock.advance(500);
    const f = a.latest()!;
    expect(f.live).toBe(true);
    expect(f.source).toBe("master");
    expect(f.playback).toBe("playing");
    expect(f.bass.q).toBe("measured");
    expect(f.bpm).toEqual({ v: 124, q: "analysed" });
    expect(f.beatPhase.q).toBe("analysed");
    expect(f.beatConfidence).toBeCloseTo(0.8);
    expect(f.trackEnergy).toEqual({ v: 0.7, q: "analysed" });
    expect(validateVisualAudioFrame(JSON.parse(JSON.stringify(f))).ok).toBe(true);
    a.stop();
  });

  it("does not fabricate beat data without a usable grid", () => {
    const { clock, a, p } = live();
    p.state.timing = { bpm: 120, phase: 0.3, beatInBar: 2, playing: true, grid: "unreliable", reliable: false };
    a.start();
    clock.advance(500);
    const f = a.latest()!;
    expect(f.beatPhase).toEqual({ v: null, q: "unavailable" });
    expect(f.beatInBar.v).toBeNull();
    expect(f.barPhase.v).toBeNull();
    expect(f.bpm.q).toBe("estimated");
    expect(f.beatConfidence).toBeCloseTo(0.25);
    expect(f.beatPulse.q === "estimated" || f.beatPulse.q === "unavailable").toBe(true);
    p.state.timing = null;
    clock.advance(500);
    const g = a.latest()!;
    expect(g.bpm).toEqual({ v: null, q: "unavailable" });
    expect(g.beatConfidence).toBe(0);
    a.stop();
  });

  it("reports unavailable analysis and unknown energy honestly", () => {
    const { clock, a, p, setSpec } = live();
    p.state.energy = null;
    setSpec(null);
    a.start();
    clock.advance(300);
    const f = a.latest()!;
    expect(f.level).toEqual({ v: null, q: "unavailable" });
    expect(f.issue).toMatch(/not available/);
    expect(f.trackEnergy).toEqual({ v: null, q: "unavailable" });
    a.stop();
  });

  it("playback state follows the decks: playing, paused, stopped", () => {
    const { clock, a, p } = live();
    a.start();
    clock.advance(100);
    expect(a.latest()!.playback).toBe("playing");
    p.state.decks[0].playing = false;
    clock.advance(100);
    expect(a.latest()!.playback).toBe("paused");
    p.state.decks[0].status = "empty";
    clock.advance(100);
    expect(a.latest()!.playback).toBe("stopped");
    a.stop();
  });

  it("a track change bumps the epoch; a source change resets and re-subscribes", () => {
    const { clock, a, p, shared } = live();
    a.start();
    clock.advance(200);
    const e0 = a.latest()!.epoch;
    p.state.decks[0].trackRef = "b";
    p.state.decks[0].gridKey = "128:0.2:";
    clock.advance(100);
    expect(a.latest()!.epoch).toBe(e0 + 1);
    a.setSource("deckB");
    clock.advance(200);
    expect(a.latest()!.source).toBe("deckB");
    expect(a.latest()!.epoch).toBeGreaterThan(e0 + 1);
    expect(shared.stats().subscriptions).toBe(1);
    a.stop();
  });

  it("demonstration mode is flagged, simulated, uses no analysis tap and no lease", () => {
    const { clock, a, shared, reads } = live();
    a.setSource("demo");
    a.start();
    clock.advance(1500);
    const f = a.latest()!;
    expect(f.live).toBe(false);
    expect(f.source).toBe("demo");
    expect(f.bass.q).toBe("simulated");
    expect(f.beatPhase.q).toBe("simulated");
    expect(f.trackEnergy.v).toBeNull();
    expect(f.bass.v!).toBeGreaterThan(0.05);
    expect(shared.stats().subscriptions).toBe(0);
    expect(reads()).toBe(0);
    a.stop();
  });

  it("stop() releases the lease and every timer; start/stop is repeatable", () => {
    const { clock, a, shared } = live();
    for (let i = 0; i < 50; i++) {
      a.setSource(i % 3 === 0 ? "demo" : i % 3 === 1 ? "deckA" : "master");
      a.start();
      clock.advance(120);
      a.stop();
    }
    expect(clock.pending).toBe(0);
    expect(shared.stats().subscriptions).toBe(0);
    expect(shared.stats().driverRunning).toBe(false);
    expect(a.stats().running).toBe(false);
  });

  it("listener errors are isolated and counted", () => {
    const { clock, a } = live();
    let ok = 0;
    a.on(() => { throw new Error("x"); });
    a.on(() => ok++);
    a.start();
    clock.advance(300);
    expect(ok).toBeGreaterThan(3);
    expect(a.stats().listenerErrors).toBeGreaterThan(3);
    a.stop();
  });

  it("VDJ works with Lighting idle, Lighting works with VDJ closed, both share one read per tick", () => {
    const { clock, a, shared, reads } = live();
    // Lighting only (pull): no driver, no VDJ lease.
    shared.read("lighting", "master");
    expect(shared.stats().driverRunning).toBe(false);
    // VDJ opens: driver starts; lighting keeps pulling and shares reads.
    a.start();
    clock.advance(34);
    const n = reads();
    shared.read("lighting", "master");
    expect(reads()).toBe(n); // shared with the driver's read at the same instant
    expect(shared.stats().implicitConsumers).toEqual(["lighting"]);
    // VDJ closes: driver stops, lighting still reads.
    a.stop();
    expect(shared.stats().driverRunning).toBe(false);
    clock.advance(10);
    expect(shared.read("lighting", "master")).not.toBeNull();
  });

  it("toTimingInput only offers beat positions for a reliable, playing grid", () => {
    expect(toTimingInput(null).reliable).toBe(false);
    const t: TimingLike = { bpm: 128, phase: 0.25, beatInBar: 3, playing: true, grid: "manual", reliable: true };
    const on = toTimingInput(t);
    expect(on.beatPhase).toBe(0.25);
    expect(on.barPhase).toBeCloseTo((3 + 0.25) / 4);
    expect(on.confidence).toBe(1);
    expect(toTimingInput({ ...t, playing: false }).beatPhase).toBeNull();
    expect(toTimingInput({ ...t, reliable: false, grid: "unreliable" }).beatPhase).toBeNull();
    expect(toTimingInput({ ...t, grid: "none", reliable: false }).bpm).toBeNull();
    expect(toTimingInput({ ...t, phase: NaN }).reliable).toBe(false);
  });
});
