/**
 * Real-timer accuracy of the Performance Keys beat engine (WP4), in the serial perf group.
 *
 * This measures SCHEDULING accuracy only: how far the moment a note is scheduled to start (wall time when it is handed to
 * the sound layer plus its audio-time offset) lies from the ideal beat-grid time. It does NOT include the audio device's
 * output latency, which the browser reports separately (see the Performance Keys diagnostics).
 */
import { describe, expect, it } from "vitest";
import { RhythmEngine, type GeneratedNote } from "../../src/performance-keys/rhythm/engine";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("rhythm engine with real timers", () => {
  it("16th-note arpeggio at 128 BPM: scheduled starts sit on the grid", async () => {
    const BPM = 128, t0 = Date.now() + 50;
    const clock = () => ({ beats: ((Date.now() - t0) * BPM) / 60000, bpm: BPM, playing: true, reliable: true, deck: 0 });
    const errs: number[] = []; let cpu = 0, passes = 0;
    const eng = new RhythmEngine({
      clock,
      play: (n: GeneratedNote) => {
        const at = Date.now() + n.delayMs, beat = ((at - t0) * BPM) / 60000, step = Math.round(beat * 4);
        errs.push(Math.abs(((beat * 4) - step) * (60000 / BPM / 4))); // ms from the nearest 16th line
      },
    });
    eng.update({ mode: "arp", arpDivision: "1/16", startAt: "step" });
    eng.start();
    eng.press("k", 1, 60, [60, 64, 67], 100);
    const orig = eng.pump.bind(eng);
    eng.pump = () => { const s = performance.now(); orig(); cpu += performance.now() - s; passes++; };
    await sleep(4000);
    eng.dispose();
    errs.sort((a, b) => a - b);
    const q = (p: number) => errs[Math.min(errs.length - 1, Math.floor(p * errs.length))]!;
    console.info(`rhythm scheduling accuracy: ${errs.length} notes, error p50 ${q(0.5).toFixed(2)} ms, p95 ${q(0.95).toFixed(2)} ms, max ${errs[errs.length - 1]!.toFixed(2)} ms; pump cost avg ${(cpu / Math.max(1, passes)).toFixed(3)} ms over ${passes} passes`);
    expect(errs.length).toBeGreaterThan(30);
    expect(q(0.95)).toBeLessThan(8);
    expect(cpu / Math.max(1, passes)).toBeLessThan(1);
  }, 15000);
});
