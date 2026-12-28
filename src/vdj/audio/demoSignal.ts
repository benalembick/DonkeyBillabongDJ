/**
 * Internal demonstration signal for VDJ Studio (V1.1). Synthesises a plausible dance-music spectrum and beat clock so
 * scenes can be developed, tested and shown with no music playing. Everything it produces is flagged `simulated`
 * downstream: it is never presented as a live measurement and it never touches the audio engine.
 */
import type { SpectrumLike, TimingInput } from "./reactivity";

export const DEMO_BPM = 124;
const BINS = 1024;
const BIN_HZ = 48000 / 2048;

export class DemoSignal {
  private t = 0;
  private db = new Float32Array(BINS);
  private seed = 0x9e3779b9;

  constructor(private readonly bpm = DEMO_BPM) {}

  reset(): void {
    this.t = 0;
  }

  /** Deterministic noise in [0,1) so tests and screenshots repeat. */
  private rand(): number {
    this.seed = (Math.imul(this.seed ^ (this.seed >>> 15), 0x85ebca6b) + 0x7f4a7c15) | 0;
    return ((this.seed >>> 0) % 100000) / 100000;
  }

  /** Advance by dtS seconds and return the spectrum and beat clock at the new time. */
  step(dtS: number): { spectrum: SpectrumLike; timing: TimingInput } {
    this.t += Math.max(0, Math.min(0.25, Number.isFinite(dtS) ? dtS : 0));
    const beatLen = 60 / this.bpm;
    const beat = this.t / beatLen;
    const phase = beat - Math.floor(beat);
    const beatInBar = Math.floor(beat) % 4;
    const bar = beat / 4;
    const kick = Math.exp(-phase * 7); // on every beat
    const off = Math.exp(-((phase + 0.5) % 1) * 9); // hats on the off-beat
    const sweep = 0.5 + 0.5 * Math.sin(this.t * 0.7);
    const db = this.db;
    for (let i = 0; i < BINS; i++) {
      const f = i * BIN_HZ;
      let v = -95 + this.rand() * 4;
      if (f < 120) v = Math.max(v, -62 + kick * 36 - f * 0.05);
      else if (f < 250) v = Math.max(v, -70 + kick * 18);
      if (f >= 250 && f < 4000) v = Math.max(v, -78 + sweep * 16 + 8 * Math.sin(f / 380 + this.t * 1.3) - f * 0.004);
      if (f >= 4000 && f < 16000) v = Math.max(v, -86 + off * 30 + sweep * 4);
      db[i] = v;
    }
    return {
      spectrum: { db, binHz: BIN_HZ, rms: 0.05 + 0.13 * kick },
      timing: { bpm: this.bpm, beatPhase: phase, beatInBar, barPhase: (bar - Math.floor(bar)), confidence: 1, reliable: true },
    };
  }
}
