/**
 * Sample playback for Performance Keys: drum kits, Pitch Play and the Slicer. It is an independent voice path built from
 * AudioBufferSourceNodes feeding the keys channel; it never reads or moves a deck. It has the same note interface as the
 * synth (noteOn / noteOff / panic), so Smart Play, quantising, arpeggios and drum patterns drive it unchanged.
 */
import type { PadDef, SampleData, SamplerSetup } from "./types";

export const GLOBAL_SAMPLE_VOICES = 40;
const CHOKE_FADE_S = 0.008;

export interface ResolvedHit { pad: PadDef; /** Slice region in 0..1 of the sample, or the pad's trim. */ from: number; to: number; rate: number; padKey: string }

/** Which pad / slice / pitch a note plays. Pure, so it is tested without audio. */
export function resolveHit(setup: SamplerSetup, note: number, rnd: () => number = Math.random): ResolvedHit | null {
  if (setup.kind === "kit") {
    if (!setup.pads.length) return null;
    let pad = setup.pads.find((p) => p.note === note);
    if (!pad && setup.fold) {
      const lo = Math.min(...setup.pads.map((p) => p.note)), n = setup.pads.length;
      pad = setup.pads.find((p) => p.note === lo + ((((note - lo) % n) + n) % n));
    }
    if (!pad) return null;
    return { pad, from: pad.trim[0], to: pad.trim[1], rate: Math.pow(2, pad.semis / 12), padKey: `${pad.note}` };
  }
  if (!setup.sampleId) return null;
  const base: Omit<PadDef, "note" | "sampleId"> = { gain: setup.gain, semis: 0, attack: setup.attack, release: setup.release, loop: setup.loop, reverse: setup.reverse, trim: setup.trim, choke: null, hold: setup.hold, poly: setup.poly, velocity: true };
  if (setup.kind === "pitch") {
    const pad: PadDef = { ...base, note, sampleId: setup.sampleId };
    return { pad, from: setup.trim[0], to: setup.trim[1], rate: Math.pow(2, (note - setup.rootNote) / 12), padKey: "pitch" };
  }
  // slicer
  const k = note - setup.firstNote;
  const pts = setup.slices.length ? setup.slices : [0];
  if (k < 0 || k >= pts.length) return null;
  const i = setup.order && Number.isInteger(setup.order[k]) && setup.order[k]! >= 0 && setup.order[k]! < pts.length ? setup.order[k]! : k;
  const from = pts[i]!, to = i + 1 < pts.length ? pts[i + 1]! : 1;
  if (!(to > from)) return null;
  const var_ = setup.pitchVar > 0 ? (rnd() * 2 - 1) * setup.pitchVar : 0;
  const pad: PadDef = { ...base, note, sampleId: setup.sampleId, reverse: setup.altReverse ? setup.reverse !== (i % 2 === 1) : setup.reverse };
  return { pad, from, to, rate: Math.pow(2, var_ / 12), padKey: `slice${i}` };
}

interface Voice { id: number; key: string; padKey: string; choke: number | null; hold: boolean; src: AudioBufferSourceNode; g: GainNode; startedAt: number; releasing: boolean; done: boolean; dying: boolean; rel: number }

export class SamplerInstrument {
  private voices = new Map<number, Voice>();
  private byKey = new Map<string, number>();
  private seq = 0;
  private buffers = new Map<string, AudioBuffer>();
  private lp: BiquadFilterNode;
  readonly out: GainNode;
  private setup: SamplerSetup;
  private disposed = false;
  private attackScale = 1; private releaseScale = 1;
  readonly stats = { started: 0, stolen: 0, choked: 0, missed: 0 };

  constructor(private readonly ctx: BaseAudioContext, dest: AudioNode, setup: SamplerSetup, private readonly sample: (id: string, rate: number) => SampleData | null) {
    this.setup = setup;
    this.out = ctx.createGain();
    this.lp = ctx.createBiquadFilter(); this.lp.type = "lowpass"; this.lp.frequency.value = 20000; this.lp.Q.value = 0.7;
    this.out.connect(this.lp); this.lp.connect(dest);
  }

  setSetup(s: SamplerSetup): void { this.setup = s; } // sounding notes keep playing; new notes use the new setup
  getSetup(): SamplerSetup { return this.setup; }

  private bufferFor(id: string, reverse: boolean): AudioBuffer | null {
    const k = `${id}|${reverse ? "r" : "f"}`;
    const hit = this.buffers.get(k); if (hit) return hit;
    const d = this.sample(id, this.ctx.sampleRate); if (!d || !d.channels.length || !d.channels[0]!.length) return null;
    const len = d.channels[0]!.length;
    const buf = this.ctx.createBuffer(Math.min(2, d.channels.length), len, d.rate);
    for (let c = 0; c < buf.numberOfChannels; c++) { const dst = buf.getChannelData(c), src = d.channels[c]!; if (reverse) for (let i = 0; i < len; i++) dst[i] = src[len - 1 - i]!; else dst.set(src); }
    this.buffers.set(k, buf); if (this.buffers.size > 64) { const first = this.buffers.keys().next().value; if (first !== undefined) this.buffers.delete(first); }
    return buf;
  }
  /** Forget decoded copies of a sample (after it was edited or deleted). */
  invalidate(id?: string): void { if (id === undefined) this.buffers.clear(); else for (const k of [...this.buffers.keys()]) if (k.startsWith(`${id}|`)) this.buffers.delete(k); }

  noteOn(key: string, pitch: number, velocity: number, when?: number): void {
    if (this.disposed) return;
    const t = Math.max(when ?? 0, this.ctx.currentTime);
    const hit = resolveHit(this.setup, pitch);
    if (!hit) { this.stats.missed++; return; }
    const pad = hit.pad;
    const buf = this.bufferFor(pad.sampleId, pad.reverse);
    if (!buf) { this.stats.missed++; return; }
    const prev = this.byKey.get(key); if (prev !== undefined) this.kill(prev, t);
    if (pad.choke !== null) for (const v of [...this.voices.values()]) if (v.choke === pad.choke && !v.dying) { this.kill(v.id, t); this.stats.choked++; }
    if (this.setup.kind === "pitch" && this.setup.mono) for (const v of [...this.voices.values()]) if (!v.dying) this.kill(v.id, t);
    const same = [...this.voices.values()].filter((v) => v.padKey === hit.padKey && !v.dying).sort((a, b) => a.startedAt - b.startedAt);
    while (same.length >= Math.max(1, pad.poly)) { this.kill(same.shift()!.id, t); this.stats.stolen++; }
    const live = [...this.voices.values()].filter((v) => !v.dying).sort((a, b) => a.startedAt - b.startedAt);
    while (live.length >= GLOBAL_SAMPLE_VOICES) { this.kill(live.shift()!.id, t); this.stats.stolen++; }

    const dur = buf.length / buf.sampleRate;
    // For a reversed buffer the region mirrors.
    const a = pad.reverse ? 1 - hit.to : hit.from, b = pad.reverse ? 1 - hit.from : hit.to;
    const off = Math.max(0, a * dur), len = Math.max(0.005, (b - a) * dur);
    const rate = Math.max(0.05, Math.min(8, hit.rate));
    const playLen = pad.loop ? Infinity : len / rate;
    const vel = pad.velocity ? Math.pow(Math.max(0.01, velocity / 127), 1.2) : 1;
    const peak = Math.max(0, Math.min(2, pad.gain * vel));
    const atk = Math.max(0.0005, pad.attack * this.attackScale), rel = Math.max(0.005, pad.release * this.releaseScale);

    const src = this.ctx.createBufferSource(); src.buffer = buf; src.playbackRate.setValueAtTime(rate, t);
    if (pad.loop) { src.loop = true; src.loopStart = off; src.loopEnd = off + len; }
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + atk);
    if (!pad.hold && !pad.loop && Number.isFinite(playLen)) { const end = t + playLen; g.gain.setValueAtTime(peak, Math.max(t + atk, end - Math.min(rel, playLen * 0.5))); g.gain.linearRampToValueAtTime(0, end); }
    src.connect(g); g.connect(this.out);
    const v: Voice = { id: ++this.seq, key, padKey: hit.padKey, choke: pad.choke, hold: pad.hold || pad.loop, src, g, startedAt: t, releasing: false, done: false, dying: false, rel };
    src.onended = () => this.finish(v.id);
    try { if (pad.loop) src.start(t, off); else src.start(t, off, len); } catch { this.stats.missed++; try { g.disconnect(); } catch { /* ok */ } return; }
    if (!pad.loop && Number.isFinite(playLen)) { try { src.stop(t + playLen + 0.02); } catch { /* ok */ } }
    this.voices.set(v.id, v); this.byKey.set(key, v.id); this.stats.started++;
  }

  noteOff(key: string, when?: number): void {
    const id = this.byKey.get(key); if (id === undefined) return;
    this.byKey.delete(key);
    const v = this.voices.get(id); if (!v || v.dying || !v.hold) return; // one-shots play out
    const t = Math.max(when ?? 0, this.ctx.currentTime), rel = v.rel;
    v.releasing = true;
    v.g.gain.cancelScheduledValues(t); v.g.gain.setValueAtTime(v.g.gain.value, t); v.g.gain.linearRampToValueAtTime(0, t + rel);
    try { v.src.stop(t + rel + 0.02); } catch { /* ok */ }
  }

  private kill(id: number, t: number): void {
    const v = this.voices.get(id); if (!v || v.dying) return;
    v.dying = true;
    try { v.g.gain.cancelScheduledValues(t); v.g.gain.setValueAtTime(v.g.gain.value, t); v.g.gain.linearRampToValueAtTime(0, t + CHOKE_FADE_S); v.src.stop(t + CHOKE_FADE_S + 0.01); } catch { /* ok */ }
    if (this.byKey.get(v.key) === id) this.byKey.delete(v.key);
  }
  private finish(id: number): void {
    const v = this.voices.get(id); if (!v) return;
    v.done = true; this.voices.delete(id);
    try { v.src.disconnect(); v.g.disconnect(); } catch { /* ok */ }
    if (this.byKey.get(v.key) === id) this.byKey.delete(v.key);
  }

  setParam(target: string, v: number): void {
    const t = this.ctx.currentTime;
    if (target === "pk.cutoff") this.lp.frequency.setTargetAtTime(150 * Math.pow(18000 / 150, v), t, 0.02);
    else if (target === "pk.attack") this.attackScale = Math.pow(4, (v - 0.5) * 2);
    else if (target === "pk.release") this.releaseScale = Math.pow(4, (v - 0.5) * 2);
  }

  panic(): void { const t = this.ctx.currentTime; for (const id of [...this.voices.keys()]) this.kill(id, t); this.byKey.clear(); }
  activeCount(): number { let n = 0; for (const v of this.voices.values()) if (!v.dying) n++; return n; }
  voiceCount(): number { return this.voices.size; }
  /** Test hook: end every voice the way the browser does when its source finishes. */
  endAll(): void { for (const id of [...this.voices.keys()]) this.finish(id); }
  dispose(): void {
    this.panic(); this.disposed = true;
    for (const id of [...this.voices.keys()]) this.finish(id);
    try { this.out.disconnect(); this.lp.disconnect(); } catch { /* ok */ }
    this.buffers.clear();
  }
}
