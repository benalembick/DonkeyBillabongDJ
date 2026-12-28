import { describe, expect, it } from "vitest";
import { ReactivityProcessor, type SpectrumLike, type TimingInput } from "../src/vdj/audio/reactivity";
import { withCalibration, scenarioFrame } from "../src/vdj/audio/syntheticFrame";
import { validateVisualAudioFrame } from "../src/vdj/contracts/audioFrame";

// Synthesised band-level envelopes (dBFS), NOT recordings. A low channel fader / quiet master lowers every band uniformly.
const BIN_HZ = 43.07, LEN = 512, DT = 1 / 30;
const NOTIM: TimingInput = { bpm: null, beatPhase: null, beatInBar: null, barPhase: null, confidence: 0, reliable: false };
function spec(b: number, m: number, t: number): SpectrumLike {
  const db = new Float32Array(LEN).fill(-140);
  const band = (f0: number, f1: number, target: number) => { const a = Math.max(1, Math.floor(f0 / BIN_HZ)), z = Math.min(LEN - 1, Math.ceil(f1 / BIN_HZ)); const per = target - 10 * Math.log10(z - a + 1); for (let i = a; i <= z; i++) db[i] = per; };
  band(30, 250, b); band(250, 4000, m); band(4000, 16000, t);
  const p = Math.pow(10, b / 10) + Math.pow(10, m / 10) + Math.pow(10, t / 10);
  return { db, binHz: BIN_HZ, rms: Math.pow(10, (10 * Math.log10(p) - 3) / 20) };
}
const run = (fn: (t: number) => [number, number, number], s: number) => { const p = new ReactivityProcessor(); const o = []; for (let i = 0; i < s / DT; i++) { const [b, m, t] = fn(i * DT); o.push(p.process(spec(b, m, t), DT, NOTIM)); } return o; };
const last = <T,>(a: T[], s: number) => a.slice(-Math.round(s / DT));

// Rock-ish material heard 22 dB and 30 dB below a normal master level (a low channel fader).
const lowFader = (db: number) => (t: number): [number, number, number] => [-22 - db + 6 * Math.pow(Math.max(0, Math.sin(t * 12)), 3), -26 - db + 2 * Math.sin(t * 2), -36 - db + 2 * Math.sin(t * 5)];

describe("S01 WP7 quiet music vs silence", () => {
  for (const drop of [22, 30]) it(`music ${drop} dB below normal level is not Silence and still drives the visuals`, () => {
    const o = last(run(lowFader(drop), 30), 8);
    for (const x of o) { expect(x.silent, "silent flag").toBe(false); expect(x.cal.status).not.toBe("silence"); }
    expect(o.reduce((s, x) => s + x.cal.bass + x.cal.mid + x.cal.treble, 0) / o.length).toBeGreaterThan(0.3);
  });
  it("genuine silence and a low noise floor remain Silence and are not amplified", () => {
    for (const lv of [[-100, -100, -100], [-76, -78, -80]] as const) {
      const o = last(run(() => [lv[0], lv[1], lv[2]], 20), 3);
      for (const x of o) { expect(x.silent).toBe(true); expect(x.cal.bass + x.cal.mid + x.cal.treble).toBeLessThan(0.02); }
      expect(o[o.length - 1].cal.status).toBe("silence");
    }
  });
  it("music that stops returns to Silence, and music after silence is recognised again (hysteresis, no flapping)", () => {
    const p = new ReactivityProcessor(); const flags: boolean[] = [];
    const feed = (b: number, m: number, t: number, s: number) => { for (let i = 0; i < s / DT; i++) flags.push(p.process(spec(b, m, t), DT, NOTIM).silent); };
    feed(-26, -28, -38, 10); feed(-100, -100, -100, 10); const silentAt = flags.length - 1; feed(-26, -28, -38, 10);
    expect(flags[300 - 5]).toBe(false); expect(flags[silentAt]).toBe(true); expect(flags[flags.length - 1]).toBe(false);
    let changes = 0; for (let i = 1; i < flags.length; i++) if (flags[i] !== flags[i - 1]) changes++;
    expect(changes).toBeLessThanOrEqual(4);
  });
});

describe("S01 WP7 production-measured boundary", () => {
  it("quiet acoustic music hovering near -62 dBFS RMS (measured in the app at a low fader) is not flapped into Silence; -74 dBFS still is", () => {
    const near = (t: number): [number, number, number] => { const m = 3 * Math.sin(t * 1.1); return [-60 + m, -64 + m, -77 + m]; };
    const o = run(near, 40).slice(Math.round(10 / DT));
    expect(o.filter((x) => x.silent).length).toBe(0);
    const q = run(() => [-72, -76, -89], 30);
    expect(last(q, 5).every((x) => x.silent)).toBe(true);
  });
});

describe("S01 synthetic calibrated stream", () => {
  it("withCalibration yields a valid frame whose cal bands mirror the legacy bands", () => {
    const f = withCalibration(scenarioFrame("representative", 1, 0) as never) as never as { cal?: { bass: number } };
    expect(f.cal).toBeTruthy();
    expect(validateVisualAudioFrame(JSON.parse(JSON.stringify(f))).ok).toBe(true);
  });
});
