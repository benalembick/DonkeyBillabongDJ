/**
 * Live Performance FX audio: pitch shift, reverse, vinyl brake and tape-stop, measured on the real deck AudioWorklet
 * (src/audio/deck-processor.ts) run offline with a fake worklet scope.
 */
import { beforeAll, describe, expect, it } from "vitest";

const SR = 48000;
const BLOCK = 128;

interface Processor {
  port: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (m: unknown) => void };
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}
let Deck: new () => Processor;

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.sampleRate = SR;
  g.currentTime = 0;
  g.AudioWorkletProcessor = class {
    port = { onmessage: null as ((e: { data: unknown }) => void) | null, postMessage: (m: unknown) => reports.push(m) };
  };
  g.registerProcessor = (_name: string, ctor: new () => Processor) => (Deck = ctor);
  // The worklet registers itself on import (it has no exports, so import it by path).
  const worklet = "../src/audio/deck-processor";
  await import(/* @vite-ignore */ worklet);
});

const reports: unknown[] = [];

function deck(channels: Float32Array[], srcRate = SR) {
  const d = new Deck();
  const send = (m: Record<string, unknown>) => d.port.onmessage!({ data: m });
  send({ type: "load", channels, srcRate, seq: 1 });
  const render = (seconds: number) => {
    const n = Math.round((seconds * SR) / BLOCK);
    const out = new Float32Array(n * BLOCK);
    const L = new Float32Array(BLOCK), R = new Float32Array(BLOCK);
    for (let b = 0; b < n; b++) {
      d.process([], [[L, R]]);
      out.set(L, b * BLOCK);
    }
    return out;
  };
  const position = () => {
    reports.length = 0;
    for (let i = 0; i < 3; i++) d.process([], [[new Float32Array(BLOCK), new Float32Array(BLOCK)]]);
    const r = reports.at(-1) as { seconds: number };
    return r.seconds;
  };
  return { d, send, render, position };
}

const sine = (hz: number, seconds: number, rate = SR) => Float32Array.from({ length: seconds * rate }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));

/** Frequency from zero crossings (pure tones). */
function pitch(x: Float32Array, from = 0.2): number {
  const a = Math.round(from * SR);
  let crossings = 0;
  for (let i = a + 1; i < x.length; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) crossings++;
  return crossings / 2 / ((x.length - a) / SR);
}

/** RMS in 10 ms windows → [min, max] after the start. */
function envelope(x: Float32Array, from = 0.2): [number, number] {
  const w = SR / 100;
  let lo = Infinity, hi = 0;
  for (let s = Math.round(from * SR); s + w <= x.length; s += w) {
    let e = 0;
    for (let i = s; i < s + w; i++) e += x[i] * x[i];
    const r = Math.sqrt(e / w);
    lo = Math.min(lo, r);
    hi = Math.max(hi, r);
  }
  return [lo, hi];
}

const maxJump = (x: Float32Array, from = 0.05) => {
  let m = 0;
  for (let i = Math.round(from * SR) + 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  return m;
};


const rms = (x: Float32Array, from: number, to: number) => {
  let e = 0;
  const a = Math.round(from * SR), b = Math.round(to * SR);
  for (let i = a; i < b; i++) e += x[i] * x[i];
  return Math.sqrt(e / (b - a));
};

// Offline DSP rendering is CPU-bound: allow for a loaded machine (the full suite runs ~170 files in parallel).
const SLOW = 60_000;

describe("pitch shift (deck worklet)", { timeout: SLOW }, () => {
  it("shifts by the semitone ratio and leaves the tempo alone", () => {
    const src = sine(440, 10);
    for (const [semi, expected] of [[12, 880], [-12, 220], [7, 440 * 2 ** (7 / 12)], [0, 440]] as const) {
      const k = deck([src, src]);
      k.send({ type: "pitch", factor: 2 ** (semi / 12) });
      k.send({ type: "play", playing: true, seq: 2 });
      const out = k.render(3);
      expect(pitch(out, 0.5), `${semi} st`).toBeCloseTo(expected, -1); // within ~5 Hz
      expect(k.position(), `${semi} st position`).toBeCloseTo(3, 1);
    }
  });
  it("keeps a steady level while shifted (no grain wobble)", () => {
    const k = deck([sine(220, 8), sine(220, 8)]);
    k.send({ type: "pitch", factor: 2 ** (5 / 12) });
    k.send({ type: "play", playing: true, seq: 2 });
    const [lo, hi] = envelope(k.render(3), 0.5);
    expect(lo).toBeGreaterThan(0.5 / Math.SQRT2 * 0.8);
    expect(hi).toBeLessThan(0.5 / Math.SQRT2 * 1.15);
  });
  it("returns to the original pitch when switched off", () => {
    const k = deck([sine(440, 12), sine(440, 12)]);
    k.send({ type: "pitch", factor: 2 });
    k.send({ type: "play", playing: true, seq: 2 });
    k.render(1);
    k.send({ type: "pitch", factor: 1 });
    k.render(1);
    expect(pitch(k.render(2), 0.2)).toBeCloseTo(440, -1);
  });
});

describe("motion: reverse, brake and tape (deck worklet)", { timeout: SLOW }, () => {
  const ramp = (seconds: number) => Float32Array.from({ length: seconds * SR }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 300 * i) / SR));
  it("reverse runs the playhead backwards, and letting go carries on forwards", () => {
    const k = deck([ramp(20), ramp(20)]);
    k.send({ type: "play", playing: true, seq: 2 });
    k.render(4);
    const before = k.position();
    k.send({ type: "motion", mode: "reverse" });
    k.render(1);
    const during = k.position();
    expect(during).toBeLessThan(before - 0.3); // went back (after a ~0.1 s turn-around)
    k.send({ type: "motion", mode: null });
    k.render(1);
    expect(k.position()).toBeGreaterThan(during + 0.3);
  });
  it("brake slows to a stop in about 0.7 s, falls silent, and spins back up on release", () => {
    const k = deck([ramp(20), ramp(20)]);
    k.send({ type: "play", playing: true, seq: 2 });
    k.render(2);
    k.send({ type: "motion", mode: "brake" });
    const out = k.render(2);
    expect(rms(out, 0, 0.05)).toBeGreaterThan(0.2); // still sounding at the start of the stop
    expect(rms(out, 1.2, 2)).toBeLessThan(0.01); // silent once stopped
    const p1 = k.position();
    k.render(0.5);
    expect(k.position()).toBeCloseTo(p1, 1); // not moving
    k.send({ type: "motion", mode: null });
    const up = k.render(1);
    expect(rms(up, 0.5, 1)).toBeGreaterThan(0.2); // back at speed
    expect(k.position()).toBeGreaterThan(p1 + 0.4);
  });
  it("tape-stop takes much longer than a brake", () => {
    const pos = (mode: "brake" | "tape") => {
      const k = deck([ramp(30), ramp(30)]);
      k.send({ type: "play", playing: true, seq: 2 });
      k.render(2);
      const a = k.position();
      k.send({ type: "motion", mode });
      k.render(3);
      return k.position() - a; // how far it travelled while stopping
    };
    expect(pos("tape")).toBeGreaterThan(pos("brake") + 0.4);
  });
  it("no clicks: the output never jumps more than a normal sine's slope while braking", () => {
    const k = deck([ramp(20), ramp(20)]);
    k.send({ type: "play", playing: true, seq: 2 });
    k.render(1);
    k.send({ type: "motion", mode: "tape" });
    expect(maxJump(k.render(3), 0)).toBeLessThan(0.1);
  });
});
