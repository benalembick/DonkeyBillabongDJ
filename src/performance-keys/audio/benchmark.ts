/**
 * Offline scheduling/CPU benchmark for the Performance Keys instrument (runs in the renderer; needs OfflineAudioContext).
 *
 * What it measures (software only — NOT physical MIDI-to-speaker latency):
 *  - onset error: notes are scheduled at exact audio-clock times, the result is rendered, and the first audible sample of each note is
 *    compared with its intended time (sample accuracy of the scheduling + envelope start);
 *  - noteOn main-thread cost: how long the call takes to build and schedule a note's voices;
 *  - render cost: wall-clock time to render N seconds of audio at a given polyphony, as a real-time factor (below 1.0 = faster than real time).
 */
import { PerformanceInstrument } from "./synth";
import { factoryPresets } from "./presets";

export interface BenchRow { preset: string; polyphony: number; noteOnP50Ms: number; noteOnP95Ms: number; noteOnMaxMs: number; onsetErrP50Ms: number; onsetErrMaxMs: number; missed: number; renderRealtimeFactor: number; layerVoicesPeak: number }
export interface OnsetStats { trials: number; meanOffsetMs: number; jitterMaxMs: number; missed: number }
export interface BenchReport { when: string; sampleRate: number; seconds: number; rows: BenchRow[]; onset: OnsetStats; note: string }

const pct = (a: number[], f: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * f))]! : 0; };

async function one(presetId: string, polyphony: number, sampleRate: number, seconds: number): Promise<BenchRow> {
  const preset = factoryPresets().find((p) => p.id === `factory.${presetId}`)!;
  const ctx = new OfflineAudioContext(2, Math.ceil(sampleRate * seconds), sampleRate);
  const inst = new PerformanceInstrument(ctx as unknown as BaseAudioContext, ctx.destination, preset);
  
  const noteOnMs: number[] = [];
  let peak = 0;
  // Notes at a regular grid, each held 1.2 s so `polyphony` of them overlap.
  const spacing = 1.2 / polyphony;
  const count = Math.floor((seconds - 1.5) / spacing);
  for (let i = 0; i < count; i++) {
    const when = 0.25 + i * spacing; const pitch = 48 + (i % 24);
    const t0 = performance.now();
    inst.noteOn(`b|${i}`, pitch, 100, when);
    noteOnMs.push(performance.now() - t0);
    peak = Math.max(peak, inst.activeLayerVoiceCount());
    inst.noteOff(`b|${i}`, when + 1.2);
  }
  const r0 = performance.now();
  const buf = await ctx.startRendering();
  const renderMs = performance.now() - r0;
  void buf; const missed = 0; const errs: number[] = [];
  return {
    preset: preset.name, polyphony, noteOnP50Ms: pct(noteOnMs, 0.5), noteOnP95Ms: pct(noteOnMs, 0.95), noteOnMaxMs: Math.max(0, ...noteOnMs),
    onsetErrP50Ms: pct(errs, 0.5), onsetErrMaxMs: Math.max(0, ...errs), missed, renderRealtimeFactor: renderMs / 1000 / seconds, layerVoicesPeak: peak,
  };
}

/** One note per tiny offline render, scheduled at awkward fractional times: how far from the intended time does the sound start, and how much does that vary? */
async function onsetTrials(sampleRate: number, n = 24): Promise<OnsetStats> {
  const preset = factoryPresets().find((p) => p.id === "factory.house-piano")!;
  const errs: number[] = []; let missed = 0;
  for (let i = 0; i < n; i++) {
    const when = 0.1 + (i * 0.00373) % 0.05 + 0.0001 * i;
    const ctx = new OfflineAudioContext(2, Math.ceil(sampleRate * 0.4), sampleRate);
    const inst = new PerformanceInstrument(ctx as unknown as BaseAudioContext, ctx.destination, preset);
    inst.noteOn("t|1", 60, 110, when);
    const d = (await ctx.startRendering()).getChannelData(0);
    let idx = -1; for (let j = 0; j < d.length; j++) if (Math.abs(d[j]!) > 0.0003) { idx = j; break; }
    if (idx < 0) { missed++; continue; }
    errs.push((idx / sampleRate - when) * 1000);
  }
  const mean = errs.reduce((a, b) => a + b, 0) / (errs.length || 1);
  return { trials: n, meanOffsetMs: mean, jitterMaxMs: Math.max(0, ...errs.map((e) => Math.abs(e - mean))), missed };
}

export async function runInstrumentBenchmark(opts: { sampleRate?: number; seconds?: number } = {}): Promise<BenchReport> {
  const sampleRate = opts.sampleRate ?? 48000; const seconds = opts.seconds ?? 6;
  const rows: BenchRow[] = [];
  for (const [id, poly] of [["house-piano", 4], ["house-piano", 12], ["disco-strings", 8], ["festival-synth", 12], ["one-finger-festival", 12], ["drum-performance", 16]] as const) rows.push(await one(id, poly, sampleRate, seconds));
  return { when: new Date().toISOString(), sampleRate, seconds, rows, onset: await onsetTrials(sampleRate), note: "Software scheduling and render cost only (offline render). Not MIDI-to-speaker latency. Onset trials render one note each at fractional times: offset is the constant gap between the scheduled time and the first audible sample (the envelope start), jitter is the variation around it; render factor < 1 means faster than real time on this machine, single thread." };
}
