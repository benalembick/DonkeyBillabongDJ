/**
 * Sample playback for Performance Keys: drum kits, Pitch Play and the Slicer. It is an independent voice path built from
 * AudioBufferSourceNodes feeding the keys channel; it never reads or moves a deck. It has the same note interface as the
 * synth (noteOn / noteOff / panic), so Smart Play, quantising, arpeggios and drum patterns drive it unchanged.
 */
import { DEFAULT_PAD, type PadDef, type SampleData, type SampleLayer, type SamplerSetup } from "./types";
import { RemixPrep, type Variant } from "./variants";
import { LiveSource } from "./liveStretch";

export const GLOBAL_SAMPLE_VOICES = 40;
const CHOKE_FADE_S = 0.008;

export interface ResolvedHit { pad: PadDef; /** Slice region in 0..1 of the sample, or the pad's trim. */ from: number; to: number; rate: number; padKey: string }

/** Which pad / slice / pitch a note plays. Pure, so it is tested without audio. */
/** Picks the multisample layer for a note and velocity: the one whose ranges hold both (nearest root wins), else the nearest-root layer that matches the velocity. */
export function pickLayer(layers: readonly SampleLayer[], note: number, velocity: number): SampleLayer | null {
  const byVel = layers.filter((l) => velocity >= l.velLo && velocity <= l.velHi); if (!byVel.length) return null;
  const inKey = byVel.filter((l) => note >= l.lo && note <= l.hi);
  const pool = inKey.length ? inKey : byVel;
  return pool.reduce((best, l) => (Math.abs(l.root - note) < Math.abs(best.root - note) ? l : best));
}
export function resolveHit(setup: SamplerSetup, note: number, rnd: () => number = Math.random, velocity = 100): ResolvedHit | null {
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
  if (setup.kind === "pitch" && setup.layers?.length) {
    const l = pickLayer(setup.layers, note, velocity); if (!l) return null;
    const pad: PadDef = { ...DEFAULT_PAD, gain: setup.gain * l.gain, attack: setup.attack, release: setup.release, loop: setup.loop, reverse: setup.reverse, trim: setup.trim, hold: setup.hold, poly: setup.poly, note, sampleId: l.sampleId };
    return { pad, from: setup.trim[0], to: setup.trim[1], rate: Math.pow(2, (note - l.root) / 12), padKey: "pitch" };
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

/** What a voice needs from its sound source: an AudioBufferSourceNode, or a live-stretch worklet voice. */
interface VoiceSrc { stop(when?: number): void; disconnect(): void; // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onended: ((this: any, ev?: any) => any) | null }
interface Voice { id: number; key: string; padKey: string; choke: number | null; hold: boolean; src: VoiceSrc; g: GainNode; startedAt: number; releasing: boolean; done: boolean; dying: boolean; rel: number }

export class SamplerInstrument {
  private voices = new Map<number, Voice>();
  private byKey = new Map<string, number>();
  private seq = 0;
  private buffers = new Map<string, AudioBuffer>();
  private lp: BiquadFilterNode;
  readonly out: GainNode;
  /** Recording tap: the sampler output after its own low-pass, before the Keys strip. */
  get tap(): AudioNode { return this.lp; }
  private setup: SamplerSetup;
  private disposed = false;
  private attackScale = 1; private releaseScale = 1;
  readonly stats = { started: 0, stolen: 0, choked: 0, missed: 0, variantPlays: 0, fallbacks: 0, livePlays: 0 };
  /** True once the live-stretch worklet module is loaded on this context. */
  liveReady = false;

  constructor(private readonly ctx: BaseAudioContext, dest: AudioNode, setup: SamplerSetup, private readonly sample: (id: string, rate: number) => SampleData | null, private readonly prep: RemixPrep | null = null, private readonly deckBpm: () => number | null = () => null) {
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
  private variantBuffer(key: string, v: Variant, reverse: boolean): AudioBuffer | null {
    const k = `v|${key}|${reverse ? "r" : "f"}`;
    const hit = this.buffers.get(k); if (hit) return hit;
    const len = v.channels[0]?.length ?? 0; if (!len) return null;
    const buf = this.ctx.createBuffer(Math.min(2, v.channels.length), len, v.rate);
    for (let c = 0; c < buf.numberOfChannels; c++) { const dst = buf.getChannelData(c), src = v.channels[c]!; if (reverse) for (let i = 0; i < len; i++) dst[i] = src[len - 1 - i]!; else dst.set(src); }
    this.buffers.set(k, buf); if (this.buffers.size > 64) { const first = this.buffers.keys().next().value; if (first !== undefined) this.buffers.delete(first); }
    return buf;
  }
  /** Forget decoded copies of a sample (after it was edited or deleted). */
  invalidate(id?: string): void { if (id === undefined) this.buffers.clear(); else for (const k of [...this.buffers.keys()]) if (k.startsWith(`${id}|`)) this.buffers.delete(k); }

  noteOn(key: string, pitch: number, velocity: number, when?: number): void {
    if (this.disposed) return;
    const t = Math.max(when ?? 0, this.ctx.currentTime);
    const hit = resolveHit(this.setup, pitch, Math.random, velocity);
    if (!hit) { this.stats.missed++; return; }
    const pad = hit.pad;
    // Independent pitch and tempo: use a prepared variant at rate 1; until it is ready, play classic for this note.
    let rate0 = hit.rate; let buf: AudioBuffer | null = null; let lv: { semis: number; stretch: number } | null = null;
    const rx = this.setup.remix;
    if (rx && rx.mode === "independent" && this.prep) {
      let semis = RemixPrep.semisFor(rx, 12 * Math.log2(hit.rate));
      if (this.setup.kind === "slicer") semis = Math.round(semis * 2) / 2;
      const stretch = RemixPrep.stretchFor(rx, this.deckBpm());
      if (Math.abs(semis) > 1e-6 || Math.abs(stretch - 1) > 1e-4) {
        if (rx.engine === "live" && this.liveReady) { lv = { semis, stretch }; rate0 = 1; }
        else {
        const req = { id: pad.sampleId, semis, stretch, formant: rx.formant, quality: rx.quality };
        const v = this.prep.get(req);
        if (v) { buf = this.variantBuffer(`${pad.sampleId}|${semis}|${stretch}|${rx.formant ? 1 : 0}|${rx.quality}`, v, pad.reverse); if (buf) { rate0 = 1; this.stats.variantPlays++; } }
        if (!buf) { rate0 = hit.rate * Math.pow(2, rx.fineCents / 1200); this.stats.fallbacks++; }
        }
      }
    }
    if (!buf) buf = this.bufferFor(pad.sampleId, pad.reverse);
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
    const rate = Math.max(0.05, Math.min(8, rate0));
    const playLen = pad.loop ? Infinity : lv ? len * lv.stretch : len / rate;
    const vel = pad.velocity ? Math.pow(Math.max(0.01, velocity / 127), 1.2) : 1;
    const peak = Math.max(0, Math.min(2, pad.gain * vel));
    const atk = Math.max(0.0005, pad.attack * this.attackScale), rel = Math.max(0.005, pad.release * this.releaseScale);

    let src: VoiceSrc & { connect(d: AudioNode): void }; let start: () => void;
    if (lv) {
      const from = Math.floor(off * buf.sampleRate), to = Math.min(buf.length, Math.ceil((off + len) * buf.sampleRate)); const ch: Float32Array[] = [];
      for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c).slice(from, to));
      const ls = new LiveSource(this.ctx, ch, buf.sampleRate, { loop: pad.loop, tempo: 1 / lv.stretch, semis: lv.semis, startAt: t }); src = ls; start = () => { /* starts itself at startAt */ }; this.stats.livePlays++;
    } else {
      const bs = this.ctx.createBufferSource(); bs.buffer = buf; bs.playbackRate.setValueAtTime(rate, t);
      if (pad.loop) { bs.loop = true; bs.loopStart = off; bs.loopEnd = off + len; }
      src = bs; start = () => { if (pad.loop) bs.start(t, off); else bs.start(t, off, len); };
    }
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + atk);
    if (!pad.hold && !pad.loop && Number.isFinite(playLen)) { const end = t + playLen; g.gain.setValueAtTime(peak, Math.max(t + atk, end - Math.min(rel, playLen * 0.5))); g.gain.linearRampToValueAtTime(0, end); }
    src.connect(g); g.connect(this.out);
    const v: Voice = { id: ++this.seq, key, padKey: hit.padKey, choke: pad.choke, hold: pad.hold || pad.loop, src, g, startedAt: t, releasing: false, done: false, dying: false, rel };
    src.onended = () => this.finish(v.id);
    try { start(); } catch { this.stats.missed++; try { g.disconnect(); } catch { /* ok */ } return; }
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
