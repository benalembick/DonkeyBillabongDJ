/**
 * Performance Keys polyphonic instrument (native Web Audio nodes; voices are plain oscillator → filter → envelope chains).
 * Notes are scheduled on the audio clock; everything is bounded: a polyphony cap per preset and a global layer-voice cap,
 * with stealing, and every voice is stopped and disconnected when it ends (no leaked nodes).
 */
import { pickVictims } from "./allocator";
import { buildFxChain, makeNoiseBuffer, type FxChain } from "./fx";
import type { InstrumentPreset, LayerDef } from "./types";
import { DEST_SCALE, LFO_COUNT, isLive, lfoRateHz, staticOffset, type ModDest, type ModRoute } from "./mod";

export const GLOBAL_LAYER_VOICES = 48;
const VOICE_HEADROOM = 0.3;
const FAST_RELEASE_S = 0.025;

interface Voice { /** Shared modulation signals connected into this voice's params; disconnected when the voice ends. */ links?: { from: AudioNode; to: AudioNode }[]; nodes: AudioNode[]; sources: (OscillatorNode | AudioBufferSourceNode)[]; amp: GainNode; filter: BiquadFilterNode; done: boolean; remaining: number }
interface Note { id: number; key: string; pitch: number; voices: Voice[]; startedAt: number; releasedAt: number | null; /** Fading out after a steal/restart/panic (a few ms): not a steal candidate again. */ dying?: boolean }

type CancelHold = AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
const hold = (p: AudioParam, t: number): void => { const h = p as CancelHold; if (h.cancelAndHoldAtTime) h.cancelAndHoldAtTime(t); else p.cancelScheduledValues(t); };
const curve = (v: number, c: InstrumentPreset["velocityCurve"]): number => Math.pow(Math.max(0, Math.min(1, v)), c === "soft" ? 0.7 : c === "hard" ? 1.4 : 1);
export const midiHz = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

export interface InstrumentStats { started: number; stolen: number; ended: number; noteOnMs: number[] }

export class PerformanceInstrument {
  readonly fx: FxChain;
  private pitchBus: GainNode;
  private bendSrc: ConstantSourceNode;
  private vibLfo: OscillatorNode;
  private vibDepth: GainNode;
  private noise: AudioBuffer;
  /** Shared, free-running LFOs and the live mod-wheel signal for the modulation matrix. */
  private bpm: number | null = null;
  private lfoOsc: OscillatorNode[] = []; private lfoOut: GainNode[] = []; private wheelSrc: ConstantSourceNode;
  private notes = new Map<number, Note>();
  private byKey = new Map<string, number>();
  private seq = 0;
  private lastPitch: number | null = null;
  private disposed = false;
  readonly stats: InstrumentStats = { started: 0, stolen: 0, ended: 0, noteOnMs: [] };
  private p = { attack: 1, release: 1, reverb: 0.5, delay: 0.5, fxMix: 0 };

  constructor(private readonly ctx: BaseAudioContext, out: AudioNode, private preset: InstrumentPreset) {
    this.fx = buildFxChain(ctx);
    this.fx.output.connect(out);
    this.pitchBus = ctx.createGain();
    this.bendSrc = ctx.createConstantSource(); this.bendSrc.offset.value = 0; this.bendSrc.connect(this.pitchBus); this.bendSrc.start();
    this.vibLfo = ctx.createOscillator(); this.vibLfo.frequency.value = 5.6;
    this.vibDepth = ctx.createGain(); this.vibDepth.gain.value = 0;
    this.vibLfo.connect(this.vibDepth); this.vibDepth.connect(this.pitchBus); this.vibLfo.start();
    this.noise = makeNoiseBuffer(ctx);
    for (let i = 0; i < LFO_COUNT; i++) { const o = ctx.createOscillator(); const g = ctx.createGain(); o.connect(g); o.start(); this.lfoOsc.push(o); this.lfoOut.push(g); }
    this.wheelSrc = ctx.createConstantSource(); this.wheelSrc.offset.value = 0; this.wheelSrc.start();
    this.applyMod();
    this.applyFx();
  }

  /** Tempo for tempo-synced LFOs (beats per minute; null = 120). */
  setTempo(bpm: number | null): void { if (bpm === this.bpm) return; this.bpm = bpm; this.applyMod(); }

  private applyMod(): void {
    const m = this.preset.mod; const t = this.ctx.currentTime;
    for (let i = 0; i < LFO_COUNT; i++) { const d = m?.lfos[i]; this.lfoOsc[i]!.type = d?.wave ?? "sine"; this.lfoOsc[i]!.frequency.setTargetAtTime(d ? lfoRateHz(d, this.bpm) : 1, t, 0.02); }
  }

  getPreset(): InstrumentPreset { return this.preset; }
  /** New notes use the new preset; notes already sounding finish with the sound they started with (nothing is cut). */
  setPreset(p: InstrumentPreset): void { this.preset = p; this.applyMod(); this.applyFx(); }
  /** Notes still in the table (including ones fading out for a few ms). */
  noteCount(): number { return this.notes.size; }
  /** Notes the performer would call "sounding": excludes ones being cut off. */
  activeNoteCount(): number { let n = 0; for (const x of this.notes.values()) if (!x.dying) n++; return n; }
  /** Layer voices excluding notes already being cut off. */
  activeLayerVoiceCount(): number { let n = 0; for (const note of this.notes.values()) if (!note.dying) for (const v of note.voices) if (!v.done) n++; return n; }
  layerVoiceCount(): number { let n = 0; for (const note of this.notes.values()) for (const v of note.voices) if (!v.done) n++; return n; }

  // ───────────────────────────── parameters ─────────────────────────────

  /** Maps a Performance Keys parameter (0..1) to the instrument. Unknown targets are ignored. */
  setParam(target: string, v: number): void {
    const t = this.ctx.currentTime; const x = Math.max(0, Math.min(1, v));
    switch (target) {
      case "pk.filter.cutoff": this.fx.tone.frequency.setTargetAtTime(150 * Math.pow(18000 / 150, x), t, 0.02); break;
      case "pk.filter.resonance": this.fx.tone.Q.setTargetAtTime(0.7 + x * x * 10, t, 0.02); break;
      case "pk.attack": this.p.attack = Math.pow(4, (x - 0.5) * 2); break;
      case "pk.release": this.p.release = Math.pow(4, (x - 0.5) * 2); break;
      case "pk.reverb": this.p.reverb = x; this.applyFx(); break;
      case "pk.delay": this.p.delay = x; this.applyFx(); break;
      case "pk.fx.mix": this.p.fxMix = x; this.applyFx(); break;
      case "pk.bend": { const c = (x - 0.5) * 2; this.bendSrc.offset.setTargetAtTime(Math.abs(c) < 0.03 ? 0 : c * 200, t, 0.005); break; }
      case "pk.mod": this.vibDepth.gain.setTargetAtTime(x * 35, t, 0.03); this.wheelSrc.offset.setTargetAtTime(x, t, 0.02); break;
      default: break;
    }
  }

  private applyFx(): void {
    const t = this.ctx.currentTime; const f = this.preset.fx; const sc = (base: number, k: number) => Math.max(0, Math.min(1, base * 2 * k + Math.max(0, k - 0.5) * 0.6));
    this.fx.reverbSend.gain.setTargetAtTime(sc(f.reverb, this.p.reverb), t, 0.05);
    this.fx.delaySend.gain.setTargetAtTime(sc(f.delay, this.p.delay) * 0.8, t, 0.05);
    this.fx.chorusSend.gain.setTargetAtTime(Math.min(1, f.chorus + this.p.fxMix * 0.8) * 0.7, t, 0.05);
  }

  // ───────────────────────────── notes ─────────────────────────────

  noteOn(key: string, pitch: number, velocity: number, when?: number): void {
    if (this.disposed) return;
    const t0 = performance.now();
    const t = Math.max(when ?? 0, this.ctx.currentTime);
    const preset = this.preset;
    const layers = preset.layers.filter((l) => l.enabled && velocity >= l.velMin && velocity <= l.velMax && pitch >= l.keyLow && pitch <= l.keyHigh);
    if (!layers.length) return;
    // A repeated key restarts: the old voices fade quickly rather than doubling up.
    const prev = this.byKey.get(key);
    if (prev !== undefined) this.killNote(prev, t);
    if (preset.mono) for (const n of [...this.notes.values()]) if (n.releasedAt === null) this.killNote(n.id, t);
    const existing = [...this.notes.values()].filter((n) => !n.dying).map((n) => ({ id: n.id, startedAt: n.startedAt, releasedAt: n.releasedAt }));
    for (const id of pickVictims(existing, preset.maxVoices, 1)) { this.killNote(id, t); this.stats.stolen++; }
    while (this.layerVoiceCount() + layers.length > GLOBAL_LAYER_VOICES) {
      const list = [...this.notes.values()].filter((n) => !n.dying).map((n) => ({ id: n.id, startedAt: n.startedAt, releasedAt: n.releasedAt }));
      const victim = pickVictims(list, list.length, 1)[0];
      if (victim === undefined) break;
      this.killNote(victim, t); this.stats.stolen++;
    }
    const note: Note = { id: ++this.seq, key, pitch, voices: [], startedAt: t, releasedAt: null };
    const glideFrom = preset.mono && preset.glide > 0 && this.lastPitch !== null ? this.lastPitch : null;
    for (const l of layers) {
      try { note.voices.push(this.startVoice(l, pitch, velocity, t, glideFrom, note)); } catch { /* one bad layer never stops the others */ }
    }
    this.notes.set(note.id, note); this.byKey.set(key, note.id); this.lastPitch = pitch;
    this.stats.started++;
    this.stats.noteOnMs.push(performance.now() - t0);
    if (this.stats.noteOnMs.length > 1000) this.stats.noteOnMs.splice(0, 500);
  }

  noteOff(key: string, when?: number): void {
    const id = this.byKey.get(key);
    if (id === undefined) return;
    this.byKey.delete(key);
    this.releaseNote(id, Math.max(when ?? 0, this.ctx.currentTime), false);
  }

  /** Performance Panic for sound: every voice fades out in ~25 ms; nothing keeps ringing. */
  panic(): void {
    const t = this.ctx.currentTime;
    for (const id of [...this.notes.keys()]) this.killNote(id, t);
    this.byKey.clear();
  }

  dispose(): void {
    this.panic();
    this.disposed = true;
    try { this.bendSrc.stop(); this.vibLfo.stop(); this.wheelSrc.stop(); for (const o of this.lfoOsc) o.stop(); } catch { /* ok */ }
    for (const n of [this.bendSrc, this.vibLfo, this.vibDepth, this.pitchBus, this.wheelSrc, ...this.lfoOsc, ...this.lfoOut]) { try { n.disconnect(); } catch { /* ok */ } }
    this.fx.dispose();
  }

  private releaseNote(id: number, t: number, fast: boolean): void {
    const note = this.notes.get(id);
    if (!note || note.releasedAt !== null) return;
    note.releasedAt = t;
    for (const v of note.voices) {
      if (v.done) continue;
      const layer = this.layerOf(v);
      const rel = fast ? FAST_RELEASE_S : Math.max(0.02, (layer?.env.r ?? 0.3) * this.p.release);
      try {
        hold(v.amp.gain, t);
        v.amp.gain.setTargetAtTime(0, t, rel / 4);
        const stop = t + rel * 1.4 + 0.06;
        for (const s of v.sources) { try { s.stop(stop); } catch { /* already stopped */ } }
      } catch { /* node already gone */ }
    }
  }

  private killNote(id: number, t: number): void {
    const note = this.notes.get(id);
    if (!note) return;
    if (this.byKey.get(note.key) === id) this.byKey.delete(note.key);
    note.dying = true;
    note.releasedAt = note.releasedAt ?? t;
    for (const v of note.voices) {
      if (v.done) continue;
      try {
        hold(v.amp.gain, t);
        v.amp.gain.setTargetAtTime(0, t, FAST_RELEASE_S / 4);
        for (const s of v.sources) { try { s.stop(t + FAST_RELEASE_S * 1.6); } catch { /* already stopped */ } }
      } catch { /* gone */ }
    }
  }

  private layerOf(v: Voice): LayerDef | undefined { return (v as Voice & { layer?: LayerDef }).layer; }

  private startVoice(l: LayerDef, pitch: number, vel: number, t: number, glideFrom: number | null, note: Note): Voice {
    const ctx = this.ctx; const preset = this.preset;
    const sounding = pitch + 12 * l.octave + l.transpose;
    const hz = l.fixedHz ?? midiHz(sounding);
    const startHz = glideFrom !== null && l.fixedHz === undefined ? midiHz(glideFrom + 12 * l.octave + l.transpose) : hz;
    const vg = curve(vel / 127, preset.velocityCurve);
    const a = Math.max(0.002, l.env.a * this.p.attack);
    const peak = vg * l.gain * preset.gain * VOICE_HEADROOM;
    const nyq = ctx.sampleRate / 2 - 200;

    const nodes: AudioNode[] = []; const sources: (OscillatorNode | AudioBufferSourceNode)[] = [];
    const links: { from: AudioNode; to: AudioNode }[] = []; const routes: ModRoute[] = (preset.mod?.routes ?? []).filter((r) => r.amount !== 0);
    const live = routes.filter((r) => isLive(r.src)); const oscDetunes: AudioParam[] = [];
    const sourceNode = (r: ModRoute): AudioNode => (r.src === "modwheel" ? this.wheelSrc : this.lfoOut[r.src === "lfo1" ? 0 : 1]!);
    /** Connect a live source into a voice AudioParam through its own scaling gain (cleaned up with the voice). */
    const feed = (r: ModRoute, param: AudioParam, scale: number): void => { const g = ctx.createGain(); g.gain.value = r.amount * scale; const from = sourceNode(r); from.connect(g); g.connect(param); nodes.push(g); links.push({ from, to: g }); };
    const filter = ctx.createBiquadFilter(); filter.type = l.filter.type; filter.Q.value = l.filter.q; nodes.push(filter);
    const amp = ctx.createGain(); amp.gain.value = 0; nodes.push(amp);
    const base = Math.max(30, Math.min(18000, nyq, l.filter.cutoff * Math.pow(2, l.filter.keyTrack * (sounding - 60) / 12) * Math.pow(2, l.filter.velToCutoff * (vg - 0.5) * 2)));
    const peakHz = Math.max(30, Math.min(18000, nyq, base * Math.pow(2, l.filter.envOct)));
    filter.frequency.setValueAtTime(base, t);
    // Static sources (velocity, key) are applied once at note start; live ones (LFOs, mod wheel) stay connected.
    const stat: Record<ModDest, number> = { cutoff: 0, resonance: 0, pitch: 0, amp: 0, pan: 0 };
    for (const r of routes) if (!isLive(r.src)) stat[r.dst] += staticOffset(r, vg, pitch);
    if (stat.cutoff) filter.detune.setValueAtTime(stat.cutoff, t);
    if (stat.resonance) filter.Q.value = Math.max(0.0001, l.filter.q + stat.resonance);
    for (const r of live) { if (r.dst === "cutoff") feed(r, filter.detune, DEST_SCALE.cutoff); else if (r.dst === "resonance") feed(r, filter.Q, DEST_SCALE.resonance); }
    if (l.filter.envOct !== 0) {
      if (a >= 0.3) filter.frequency.exponentialRampToValueAtTime(peakHz, t + a);
      else { filter.frequency.setValueAtTime(peakHz, t); filter.frequency.setTargetAtTime(base, t + a, Math.max(0.02, l.env.d / 2.5)); }
    }
    filter.connect(amp);

    const osc = (wave: OscillatorType, freq: number, detune: number, g: number): void => {
      const o = ctx.createOscillator(); o.type = wave; o.frequency.setValueAtTime(startHz === hz ? freq : freq * (startHz / hz), t);
      if (startHz !== hz) o.frequency.setTargetAtTime(freq, t, Math.max(0.005, preset.glide / 3));
      if (l.drop) { o.frequency.cancelScheduledValues(t); o.frequency.setValueAtTime(freq * Math.pow(2, l.drop.semitones / 12), t); o.frequency.setTargetAtTime(freq, t, Math.max(0.005, l.drop.time / 3)); }
      o.detune.value = detune + stat.pitch; this.pitchBus.connect(o.detune); oscDetunes.push(o.detune);
      nodes.push(o); sources.push(o);
      if (g >= 0.999) o.connect(filter); else { const gn = ctx.createGain(); gn.gain.value = g; o.connect(gn); gn.connect(filter); nodes.push(gn); }
      o.start(t);
    };
    const noiseSrc = (g: number): void => {
      const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; nodes.push(s); sources.push(s);
      if (g >= 0.999) s.connect(filter); else { const gn = ctx.createGain(); gn.gain.value = g; s.connect(gn); gn.connect(filter); nodes.push(gn); }
      s.start(t, Math.random() * 1.5);
    };
    if (l.wave === "noise") noiseSrc(1); else osc(l.wave, hz, 0, 1);
    if (l.wave2 !== "none" && l.mix2 > 0) { if (l.wave2 === "noise") noiseSrc(l.mix2); else osc(l.wave2, hz * l.ratio2, l.detune2, l.mix2); }
    if (l.sub > 0) osc("sine", hz / 2, 0, l.sub);

    // Amplitude envelope. A layer with no sustain is a one-shot: it ends by itself, key held or not.
    amp.gain.setValueAtTime(0, t);
    const peakM = stat.amp ? Math.max(0.0001, peak * Math.max(0, 1 + stat.amp)) : peak;
    amp.gain.linearRampToValueAtTime(Math.max(0.0001, peakM), t + a);
    amp.gain.setTargetAtTime(peakM * l.env.s, t + a, Math.max(0.001, l.env.d / 3));
    let tail: AudioNode = amp;
    const panLive = live.filter((r) => r.dst === "pan"); const panStatic = stat.pan;
    if (l.pan !== 0 || panLive.length || panStatic) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, l.pan + panStatic)); amp.connect(p); nodes.push(p); tail = p; for (const r of panLive) feed(r, p.pan, DEST_SCALE.pan); }
    for (const r of live) {
      if (r.dst === "pitch") for (const d of oscDetunes) feed(r, d, DEST_SCALE.pitch);
      else if (r.dst === "amp") feed(r, amp.gain, peakM * DEST_SCALE.amp);
    }
    tail.connect(this.fx.input);
    const voice: Voice & { layer?: LayerDef } = { nodes, sources, amp, filter, done: false, remaining: sources.length, layer: l, links };
    if (l.env.s <= 0.001) for (const s of sources) { try { s.stop(t + a + l.env.d * 2.2 + 0.1); } catch { /* ok */ } }
    for (const s of sources) s.onended = () => this.reap(voice, note);
    return voice;
  }

  private reap(v: Voice, note: Note): void {
    if (v.done) return;
    if (--v.remaining > 0) return;
    v.done = true;
    for (const k of v.links ?? []) { try { k.from.disconnect(k.to); } catch { /* ok */ } }
    for (const n of v.nodes) { try { if ((n as OscillatorNode).detune) this.pitchBus.disconnect((n as OscillatorNode).detune); } catch { /* ok */ } try { n.disconnect(); } catch { /* ok */ } }
    this.stats.ended++;
    if (note.voices.every((x) => x.done)) { this.notes.delete(note.id); if (this.byKey.get(note.key) === note.id) this.byKey.delete(note.key); }
  }
}
