/**
 * Connects Performance Keys events to sound. Owns the audio graph lifecycle (lazy, asynchronous, rebuilt if the audio engine restarts)
 * and isolates faults: any error in here is caught, counted and — if it repeats — mutes ONLY the keys channel. The DJ decks, the master
 * and every other bus are never touched, and nothing here runs inside the MIDI handler's critical path beyond scheduling a note.
 */
import stretchUrl from "../../audio/pk-stretch-processor.ts?worker&url";
import { RemixPrep } from "../sampler/variants";
import { workerRemixRunner } from "../sampler/remixRunner";
import { Emitter } from "../../core/events";
import type { PerformanceKeys } from "../PerformanceKeys";
import { PresetLibrary } from "./library";
import { PerformanceMixer, type Routing } from "./mixer";
import { runLoopback, type LoopbackResult } from "./latencyTest";
import { SourceStrips, type SourceId, type StripPrefs } from "./sources";
import { PerformanceInstrument } from "./synth";
import type { PerformanceSoundStatus } from "./types";
import { PK_TARGETS } from "../profile";
import { SamplerInstrument } from "../sampler/instrument";
import { drumMachineKit, performanceKit, transitionKit } from "../sampler/kits";
import type { SamplerLibrary } from "../sampler/library";

export interface SoundDeps {
  /** The shared "keys" studio bus input (existing audio engine, tag "keys"). */
  openMaster(): Promise<{ context: BaseAudioContext; input: AudioNode }>;
  /** The headphone/monitor output of the existing audio engine; `headphones: false` means there is no private cue. */
  openCue?(): Promise<{ context: BaseAudioContext; input: AudioNode; headphones: boolean }>;
  warn?(msg: string): void;
}

/**
 * Where Performance Keys audio can be recorded from. `wet` says whether the instrument effects are included; `fader` whether
 * the Keys channel volume/tone/limiter are. Accompaniment and arpeggios are notes, so they are inside whichever
 * instrument plays them: there is no separate accompaniment tap.
 */
export interface KeysTap { id: KeysTapId; label: string; includes: string; wet: "dry" | "wet" | "mixed"; fader: "pre" | "post" }
export type KeysTapId = "keys-post" | "keys-pre" | "synth-dry" | "synth-wet" | "sampler" | "drums";
export const KEYS_TAPS: readonly KeysTap[] = [
  { id: "keys-post", label: "Keys output (as sent to master)", includes: "Everything the Keys play: instruments, samples, drums, riser/impact sounds and their effects, after the Keys fader, tone and limiter", wet: "mixed", fader: "post" },
  { id: "keys-pre", label: "Keys mix (before the fader)", includes: "The same, before the Keys fader, tone, pan and limiter", wet: "mixed", fader: "pre" },
  { id: "synth-dry", label: "Instrument, dry", includes: "Synth instrument voices only, before filter and effects", wet: "dry", fader: "pre" },
  { id: "synth-wet", label: "Instrument, with effects", includes: "Synth instrument voices after filter, reverb, delay and chorus", wet: "wet", fader: "pre" },
  { id: "sampler", label: "Sampler", includes: "Sample kit, Pitch Play and slicer notes", wet: "dry", fader: "pre" },
  { id: "drums", label: "Drum machine", includes: "The drum machine's own pattern", wet: "dry", fader: "pre" },
];
const FAULT_WINDOW_MS = 2000;
const FAULT_LIMIT = 5;

export class PerformanceSound extends Emitter<{ change: PerformanceSoundStatus }> {
  private ctx: BaseAudioContext | null = null;
  private mixer: PerformanceMixer | null = null;
  /** WP17C: one fader / mute / solo / cue strip per sound source, in front of the keys channel strip. */
  private strips: SourceStrips | null = null;
  private inst: PerformanceInstrument | null = null;
  private smp: SamplerInstrument | null = null;
  private drums: SamplerInstrument | null = null;
  private trans: SamplerInstrument | null = null; private transSeq = 0;
  /** WP10: background preparation of time-stretched and pitch-shifted sample variants. */
  readonly remix: RemixPrep | null;
  private deckBpmFn: () => number | null = () => null;
  /** Bumped whenever the audio graph is rebuilt, so a running recording tap can tell it went silent. */
  graphGen = 0;
  private preparing: Promise<void> | null = null;
  /** True when the live time-stretch worklet loaded on the current audio context. */
  liveStretch = false;
  /** The last completed loopback measurement (kept so Hardware Acceptance can capture it). */
  lastLoopback: { roundTripMs: number; oneWayMs: number; at: number } | null = null;
  private state: PerformanceSoundStatus["state"] = "idle";
  private message = "Sound is prepared the first time you play.";
  private dropped = 0;
  private faults = 0;
  private faultTimes: number[] = [];
  private cueAvailable: boolean | null = null;
  private cueNode: AudioNode | null = null;
  private unsub: (() => void)[] = [];

  constructor(private readonly deps: SoundDeps, private readonly pk: PerformanceKeys, readonly library: PresetLibrary, readonly samplers: SamplerLibrary | null = null) {
    super();
    this.remix = samplers ? new RemixPrep((id, rate) => samplers.sample(id, rate)) : null;
    if (this.remix) {
      this.unsub.push(this.remix.on("ready", () => this.touch()));
      const w = workerRemixRunner(); if (w) { this.remix.setRunner(w.run); this.unsub.push(w.dispose); }
    }
    this.unsub.push(
      pk.on("note", (e) => this.guard(() => this.onNote(e.kind, `${e.deviceId}|${e.voice}|${e.pitch}`, e.pitch, e.velocity, e.delayMs, e.target))),
      pk.on("param", (e) => this.guard(() => this.onParam(e.target, e.value))),
      pk.on("action", (e) => { if (e.pressed && e.id === "pk.preset.next") this.guard(() => this.selectPreset(this.library.next().id)); }),
      pk.on("panic", () => this.guard(() => { this.inst?.panic(); this.smp?.panic(); this.drums?.panic(); this.trans?.panic(); })),
      library.subscribe(() => this.touch()),
    );
  }

  // ───────────────────────────── lifecycle ─────────────────────────────

  /** Build the audio graph now (call when the Performance Keys screen opens so the first note isn't dropped). */
  prepare(): Promise<void> {
    if (this.state === "ready" && this.ctx && this.ctx.state !== "closed") return Promise.resolve();
    if (this.preparing) return this.preparing;
    this.state = "preparing"; this.message = "Preparing instruments…"; this.touch();
    this.preparing = (async () => {
      try {
        this.teardown();
        const master = await this.deps.openMaster();
        const ctx = master.context;
        const mixer = new PerformanceMixer(ctx, master.input, null);
        const strips = new SourceStrips(ctx, mixer.input, this.library.prefs.strips); this.strips = strips;
        const inst = new PerformanceInstrument(ctx, strips.input("synth"), this.library.active());
        this.ctx = ctx; this.mixer = mixer; this.inst = inst; this.graphGen++;
        if (this.samplers) {
          const lib = this.samplers;
          this.smp = new SamplerInstrument(ctx, strips.input("sampler"), lib.active() ?? performanceKit(), lib.sample, this.remix, () => this.deckBpmFn());
          this.drums = new SamplerInstrument(ctx, strips.input("drums"), drumMachineKit(), lib.sample);
          this.trans = new SamplerInstrument(ctx, strips.input("transitions"), transitionKit(), lib.sample);
          // Live (streaming) stretch needs its worklet module; without it the instruments keep using prepared variants.
          this.liveStretch = false;
          try { const aw = (ctx as AudioContext).audioWorklet; if (aw) { await aw.addModule(stretchUrl); this.liveStretch = true; } } catch (e) { this.deps.warn?.(`Live stretch unavailable: ${String(e)}`); }
          for (const x of [this.smp, this.drums, this.trans]) if (x) x.liveReady = this.liveStretch;
        }
        const p = this.library.prefs;
        mixer.setPan(p.pan); mixer.setTone(p.lowDb, p.highDb); mixer.setMuted(p.muted);
        for (const t of PK_TARGETS) if (t.kind === "param") { const v = this.pk.getParam(t.id); if (v !== null) this.onParam(t.id, v); }
        await this.applyRouting(p.routing);
        if (Object.values(p.strips).some((x) => x.cue)) await this.attachStripCue();
        if ((ctx as AudioContext).state === "suspended") { try { await (ctx as AudioContext).resume(); } catch { /* user gesture may be needed */ } }
        this.state = "ready"; this.message = "Ready"; this.startTempoSync();
      } catch (err) {
        this.state = "unavailable"; this.message = `Audio engine unavailable: ${String(err)}`; this.deps.warn?.(`Performance Keys sound: ${String(err)}`);
      } finally { this.preparing = null; this.touch(); }
    })();
    return this.preparing;
  }

  private teardown(): void {
    try { this.inst?.dispose(); } catch { /* ok */ }
    try { this.smp?.dispose(); this.drums?.dispose(); this.trans?.dispose(); } catch { /* ok */ }
    this.smp = null; this.drums = null; this.trans = null;
    try { this.strips?.dispose(); } catch { /* ok */ }
    try { this.mixer?.dispose(); } catch { /* ok */ }
    this.strips = null; this.inst = null; this.mixer = null; this.ctx = null; this.cueNode = null;
  }

  /** The audio context taps are built on, once the sound is prepared (null before). */
  tapContext(): BaseAudioContext | null { return this.state === "ready" ? this.ctx : null; }
  /** The node a recording taps. Reading it never changes the sound. Null when that source does not exist right now. */
  tapNode(id: KeysTapId): AudioNode | null {
    if (this.state !== "ready" || !this.mixer || !this.inst) return null;
    switch (id) {
      case "keys-post": return this.mixer.tapPost;
      case "keys-pre": return this.mixer.tapPre;
      case "synth-dry": return this.inst.fx.input;
      case "synth-wet": return this.inst.fx.output;
      case "sampler": return this.smp?.tap ?? null;
      case "drums": return this.drums?.tap ?? null;
    }
  }
  /** After a fault or an audio-engine restart: rebuild cleanly. */
  async reset(): Promise<void> { this.faultTimes = []; this.state = "idle"; this.teardown(); await this.prepare(); }

  dispose(): void { for (const u of this.unsub) u(); this.remix?.dispose(); this.teardown(); }

  private alive(): boolean {
    if (this.state !== "ready" || !this.inst || !this.ctx) return false;
    if (this.ctx.state === "closed") { this.state = "idle"; this.teardown(); void this.prepare(); return false; } // audio engine restarted
    return true;
  }

  private guard(fn: () => void): void {
    try { fn(); } catch (err) {
      this.faults++;
      const now = Date.now();
      this.faultTimes = this.faultTimes.filter((t) => now - t < FAULT_WINDOW_MS).concat(now);
      this.deps.warn?.(`Performance Keys sound error: ${String(err)}`);
      if (this.faultTimes.length >= FAULT_LIMIT) {
        // Contain it: silence this channel only. Decks, master and the other controllers are unaffected.
        try { this.inst?.panic(); this.mixer?.setMuted(true); } catch { /* ok */ }
        this.state = "fault"; this.message = "Performance Keys sound stopped after repeated errors. The DJ decks are unaffected. Press Reset sound to try again.";
      }
      this.touch();
    }
  }

  // ───────────────────────────── events ─────────────────────────────

  private onNote(kind: "on" | "off", key: string, pitch: number, velocity: number, delayMs?: number, target?: "drums"): void {
    if (this.state === "fault") return;
    if (!this.alive()) {
      if (kind === "on") { this.dropped++; this.touch(); }
      if (this.state === "idle" || this.state === "unavailable") void this.prepare(); // first press prepares; that note is dropped, never delayed into the beat
      return;
    }
    const when = delayMs && delayMs > 0 && this.ctx ? this.ctx.currentTime + delayMs / 1000 : undefined;
    const inst = target === "drums" && this.drums ? this.drums : this.samplers?.active() && this.smp ? this.smp : this.inst!;
    if (kind === "on") inst.noteOn(key, pitch, velocity, when); else inst.noteOff(key, when);
  }

  private onParam(target: string, v: number): void {
    if (!this.inst || !this.mixer) return;
    if (target === "pk.volume") this.mixer.setVolume(v); else { this.inst.setParam(target, v); this.smp?.setParam(target, v); this.drums?.setParam(target, v); }
  }

  // ───────────────────────────── controls ─────────────────────────────

  selectPreset(id: string): boolean {
    if (!this.library.select(id)) return false;
    this.inst?.setPreset(this.library.active()); // held notes keep sounding; new notes use the new preset
    this.touch();
    return true;
  }

  /** Play a sampler setup (kit, Pitch Play, slicer) instead of a synth instrument, or null to go back to the synth. */
  selectSource(id: string | null): boolean {
    if (!this.samplers || !this.samplers.select(id)) return false;
    const s = this.samplers.active();
    if (s && this.smp) this.smp.setSetup(s);
    this.touch(); return true;
  }
  /** One transition sound (riser, impact, sweep...) from the built-in toolkit, for macros. Holds fade out by themselves. Returns false when the sound is not ready. */
  playTransition(id: string, velocity = 110): boolean {
    const pad = transitionKit().pads.find((p) => p.sampleId === `f.${id}`);
    if (!this.trans || !pad) return false;
    const key = `t${++this.transSeq}`; const t = this.trans;
    this.guard(() => { t.noteOn(key, pad.note, velocity); if (pad.hold) setTimeout(() => this.guard(() => t.noteOff(key)), 4000); });
    return true;
  }
  /** Call after a setup or sample was edited so the next note uses the change. */
  refreshSampler(sampleId?: string): void {
    const s = this.samplers?.active(); if (s) this.smp?.setSetup(s); this.smp?.invalidate(sampleId); this.drums?.invalidate(sampleId);
    if (sampleId) this.remix?.invalidate(sampleId);
    this.prepareRemix(); this.touch();
  }
  /** The tempo "follow the deck" variants stretch to. */
  setDeckBpm(fn: () => number | null): void { this.deckBpmFn = fn; }
  /** Queue the variants the active Pitch Play / slicer setup needs (nearest the root first). Returns how many were queued. */
  prepareRemix(): number {
    const s = this.samplers?.active(); if (!s || !this.remix || s.remix?.mode !== "independent") return 0;
    if (s.remix.engine === "live" && this.liveStretch) return 0; // streaming stretch needs no prepared copies
    const notes: number[] = []; if (s.kind === "pitch") for (let n = 36; n <= 84; n++) notes.push(n); else if (s.kind === "slicer") notes.push(s.firstNote);
    return this.remix.prepareFor(s, notes, this.deckBpmFn());
  }
  remixStatus(): { pending: number; prepared: number; fallbacks: number; variantPlays: number; bytes: number; livePlays: number } {
    const st = this.smp?.stats; return { pending: this.remix?.pending() ?? 0, prepared: this.remix?.count() ?? 0, fallbacks: st?.fallbacks ?? 0, variantPlays: st?.variantPlays ?? 0, bytes: this.remix?.usedBytes() ?? 0, livePlays: st?.livePlays ?? 0 };
  }

  /** Re-read the active preset after it was edited (layer level, pan, octave, enable…). Takes effect on the next note. */
  refreshPreset(): void { this.inst?.setPreset(this.library.active()); this.touch(); }

  setMuted(m: boolean): void { this.library.setPrefs({ muted: m }); if (this.state !== "fault") this.mixer?.setMuted(m); this.touch(); }
  setPan(p: number): void { this.library.setPrefs({ pan: p }); this.mixer?.setPan(p); this.touch(); }
  setTone(low: number, high: number): void { this.library.setPrefs({ lowDb: low, highDb: high }); this.mixer?.setTone(low, high); }

  private tempoTimer: ReturnType<typeof setInterval> | null = null;
  /** Keep tempo-synced LFOs on the beat engine's tempo (the same tempo the drums and arpeggiator follow). */
  private startTempoSync(): void {
    if (this.tempoTimer) return;
    this.tempoTimer = setInterval(() => { if (this.state !== "ready") return; const b = this.deckBpmFn(); this.inst?.setTempo(b !== null && Number.isFinite(b) ? Math.round(b * 10) / 10 : null); }, 400);
  }
  /** Plays clicks through the Keys output and records them again to measure real round-trip latency. Needs an input device; clicks are audible. */
  async measureLoopback(): Promise<LoopbackResult> {
    await this.prepare();
    const ctx = this.ctx as AudioContext | null; if (!ctx || !this.mixer || this.state !== "ready") throw new Error("The instrument audio is not ready.");
    if (this.library.prefs.muted) throw new Error("The Keys channel is muted: unmute it so the test clicks can be heard.");
    const r = await runLoopback(ctx, this.mixer.input);
    if (r.roundTripMs && r.oneWayEstimateMs !== null) this.lastLoopback = { roundTripMs: r.roundTripMs.median, oneWayMs: r.oneWayEstimateMs, at: Date.now() };
    return r;
  }

  // ── per-source strips (WP17C) ──
  stripPrefs() { return this.strips?.state ?? this.library.prefs.strips; }
  stripLevel(id: SourceId): number { return this.strips?.level(id) ?? 0; }
  /** Change one source's fader / mute / solo / cue. Cue needs the headphone output; without it the request is refused and says why. */
  async setStrip(id: SourceId, patch: Partial<StripPrefs>): Promise<string | null> {
    let refused: string | null = null;
    if (patch.cue) { await this.attachStripCue(); if (!this.strips?.hasCue()) { patch = { ...patch, cue: false }; refused = "No headphone output is available (a 4-channel device such as the DDJ-SB is needed), so cue is off."; } }
    this.strips?.set(id, patch);
    this.library.setPrefs({ strips: { ...this.library.prefs.strips, ...(this.strips ? this.strips.state : { [id]: { ...this.library.prefs.strips[id], ...patch } }) } });
    this.touch(); return refused;
  }
  clearSolo(): void { this.strips?.clearSolo(); if (this.strips) this.library.setPrefs({ strips: { ...this.strips.state } }); this.touch(); }
  private async attachStripCue(): Promise<void> {
    if (!this.strips) return;
    if (!this.cueNode && this.deps.openCue) {
      try { const cue = await this.deps.openCue(); if (cue.headphones) { this.cueNode = cue.input; this.cueAvailable = true; this.mixer?.setCue(cue.input); } else { try { cue.input.disconnect(); } catch { /* ok */ } this.cueAvailable = false; } } catch { this.cueAvailable = false; }
    }
    if (this.cueNode) this.strips.setCueNode(this.cueNode);
  }

  async setRouting(r: Routing): Promise<void> { this.library.setPrefs({ routing: r }); await this.applyRouting(r); this.touch(); }

  private async applyRouting(r: Routing): Promise<void> {
    if (!this.mixer) return;
    let routing = r;
    if (r !== "master") {
      if (!this.cueNode && this.deps.openCue) {
        try {
          const cue = await this.deps.openCue();
          if (cue.headphones) { this.cueNode = cue.input; this.cueAvailable = true; this.mixer.setCue(cue.input); }
          else { try { cue.input.disconnect(); } catch { /* ok */ } this.cueAvailable = false; }
        } catch { this.cueAvailable = false; }
      }
      if (!this.cueNode) { routing = "master"; this.message = "No headphone output is available (a 4-channel device such as the DDJ-SB is needed): the keys stay on the master."; }
    }
    this.mixer.setRouting(routing);
  }

  pollLevel(): { peak: number; clipped: boolean } { return this.mixer?.level() ?? { peak: 0, clipped: false }; }

  // ───────────────────────────── status ─────────────────────────────

  private touch(): void { this.emit("change", this.getStatus()); }

  /** Rebuilt on every call (cheap) so voice counts are always current; "change" events fire on state changes only. */
  getStatus(): PerformanceSoundStatus {
    const s = [...(this.inst?.stats.noteOnMs ?? [])].sort((a, b) => a - b);
    const q = (f: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(s.length * f))]! : 0);
    const ac = this.ctx as (AudioContext | null);
    return {
      state: this.state, message: this.message, presetId: this.library.active().id, sourceId: this.samplers?.activeId() ?? null, sampleVoices: (this.smp?.activeCount() ?? 0) + (this.drums?.activeCount() ?? 0), voices: this.inst?.activeNoteCount() ?? 0, layerVoices: this.inst?.layerVoiceCount() ?? 0, droppedNotes: this.dropped,
      stolen: this.inst?.stats.stolen ?? 0, faults: this.faults, muted: this.library.prefs.muted, pan: this.library.prefs.pan, routing: this.mixer?.getRouting() ?? this.library.prefs.routing,
      cueAvailable: this.cueAvailable, level: 0, clipped: false, sampleRate: ac?.sampleRate ?? 0,
      baseLatencyMs: typeof ac?.baseLatency === "number" ? ac.baseLatency * 1000 : null, outputLatencyMs: typeof ac?.outputLatency === "number" ? ac.outputLatency * 1000 : null,
      noteOnP50: q(0.5), noteOnP95: q(0.95), noteOnMax: s.length ? s[s.length - 1]! : 0,
    };
  }
}
