/**
 * Connects Performance Keys events to sound. Owns the audio graph lifecycle (lazy, asynchronous, rebuilt if the audio engine restarts)
 * and isolates faults: any error in here is caught, counted and — if it repeats — mutes ONLY the keys channel. The DJ decks, the master
 * and every other bus are never touched, and nothing here runs inside the MIDI handler's critical path beyond scheduling a note.
 */
import { Emitter } from "../../core/events";
import type { PerformanceKeys } from "../PerformanceKeys";
import { PresetLibrary } from "./library";
import { PerformanceMixer, type Routing } from "./mixer";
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

const FAULT_WINDOW_MS = 2000;
const FAULT_LIMIT = 5;

export class PerformanceSound extends Emitter<{ change: PerformanceSoundStatus }> {
  private ctx: BaseAudioContext | null = null;
  private mixer: PerformanceMixer | null = null;
  private inst: PerformanceInstrument | null = null;
  private smp: SamplerInstrument | null = null;
  private drums: SamplerInstrument | null = null;
  private trans: SamplerInstrument | null = null; private transSeq = 0;
  private preparing: Promise<void> | null = null;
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
        const inst = new PerformanceInstrument(ctx, mixer.input, this.library.active());
        this.ctx = ctx; this.mixer = mixer; this.inst = inst;
        if (this.samplers) {
          const lib = this.samplers;
          this.smp = new SamplerInstrument(ctx, mixer.input, lib.active() ?? performanceKit(), lib.sample);
          this.drums = new SamplerInstrument(ctx, mixer.input, drumMachineKit(), lib.sample);
          this.trans = new SamplerInstrument(ctx, mixer.input, transitionKit(), lib.sample);
        }
        const p = this.library.prefs;
        mixer.setPan(p.pan); mixer.setTone(p.lowDb, p.highDb); mixer.setMuted(p.muted);
        for (const t of PK_TARGETS) if (t.kind === "param") { const v = this.pk.getParam(t.id); if (v !== null) this.onParam(t.id, v); }
        await this.applyRouting(p.routing);
        if ((ctx as AudioContext).state === "suspended") { try { await (ctx as AudioContext).resume(); } catch { /* user gesture may be needed */ } }
        this.state = "ready"; this.message = "Ready";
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
    try { this.mixer?.dispose(); } catch { /* ok */ }
    this.inst = null; this.mixer = null; this.ctx = null; this.cueNode = null;
  }

  /** After a fault or an audio-engine restart: rebuild cleanly. */
  async reset(): Promise<void> { this.faultTimes = []; this.state = "idle"; this.teardown(); await this.prepare(); }

  dispose(): void { for (const u of this.unsub) u(); this.teardown(); }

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
  refreshSampler(sampleId?: string): void { const s = this.samplers?.active(); if (s) this.smp?.setSetup(s); this.smp?.invalidate(sampleId); this.drums?.invalidate(sampleId); this.touch(); }

  /** Re-read the active preset after it was edited (layer level, pan, octave, enable…). Takes effect on the next note. */
  refreshPreset(): void { this.inst?.setPreset(this.library.active()); this.touch(); }

  setMuted(m: boolean): void { this.library.setPrefs({ muted: m }); if (this.state !== "fault") this.mixer?.setMuted(m); this.touch(); }
  setPan(p: number): void { this.library.setPrefs({ pan: p }); this.mixer?.setPan(p); this.touch(); }
  setTone(low: number, high: number): void { this.library.setPrefs({ lowDb: low, highDb: high }); this.mixer?.setTone(low, high); }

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
