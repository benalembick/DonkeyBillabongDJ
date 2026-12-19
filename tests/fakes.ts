import type { AudioEngine, AudioEngineEvent, AudioStatus, ChannelDsp, DecodedAudio, FxDsp, MasterDsp, StemMixPoint } from "../src/core/engine/types";

/** In-memory AudioEngine that records calls and simulates a playhead. `deckCount` decks (default 2). */
export class FakeAudioEngine implements AudioEngine {
  readonly deckCount: number;
  calls: { fn: string; deck?: number; args: unknown[] }[] = [];
  positions: number[];
  playing: boolean[];
  rates: number[];
  scratching: boolean[];
  constructor(deckCount = 2) {
    this.deckCount = deckCount;
    const n = <T>(v: T) => Array.from({ length: deckCount }, () => v);
    this.positions = n(0);
    this.playing = n(false);
    this.rates = n(1);
    this.scratching = n(false);
    this.keylock = n(false);
    this.stems = Array.from({ length: deckCount }, () => ({ regions: [] }));
    this.loops = n(null);
  }
  channels: ChannelDsp[] = [];
  /** `at` of the last scheduled point sent per deck (null = nothing scheduled). */
  stemsMixAt: (number | null)[] = [];
  master: MasterDsp | null = null;
  private listeners = new Set<(e: AudioEngineEvent) => void>();

  private rec(fn: string, deck: number | undefined, ...args: unknown[]) {
    this.calls.push({ fn, deck, args });
  }
  async start() {}
  async reconfigure() {}
  getStatus(): AudioStatus {
    return { backend: "fake", state: "running", sampleRate: 48000, baseLatency: 0, outputLatency: 0, maxOutputChannels: 2, routing: this.routing, outputDeviceId: "default" };
  }
  async listOutputDevices() {
    return [];
  }
  async decode(bytes: ArrayBuffer): Promise<DecodedAudio> {
    return { duration: bytes.byteLength, sampleRate: 48000, channels: 2, handle: null };
  }
  loadDeck(deck: number) {
    this.positions[deck] = 0;
    this.rec("loadDeck", deck);
  }
  unloadDeck(deck: number) {
    this.rec("unloadDeck", deck);
  }
  setPlaying(deck: number, playing: boolean) {
    this.playing[deck] = playing;
    this.rec("setPlaying", deck, playing);
  }
  seek(deck: number, seconds: number) {
    this.positions[deck] = seconds;
    this.rec("seek", deck, seconds);
  }
  keylock: boolean[];
  setKeylock(deck: number, on: boolean) {
    this.keylock[deck] = on;
    this.rec("setKeylock", deck, on);
  }
  motion: ("reverse" | "brake" | "tape" | null)[] = [null, null, null, null];
  setMotion(deck: number, mode: "reverse" | "brake" | "tape" | null) {
    this.motion[deck] = mode;
    this.rec("setMotion", deck, mode);
  }
  noise = { level: 0, cutoffHz: 0 };
  setNoise(level: number, cutoffHz: number) {
    this.noise = { level, cutoffHz };
    this.rec("setNoise", level, cutoffHz);
  }
  pitchShift: number[] = [0, 0, 0, 0];
  setPitchShift(deck: number, semitones: number) {
    this.pitchShift[deck] = semitones;
    this.rec("setPitchShift", deck, semitones);
  }
  setRate(deck: number, rate: number) {
    this.rates[deck] = rate;
    this.rec("setRate", deck, rate);
  }
  nudge(deck: number, off: number) {
    this.rec("nudge", deck, off);
  }
  setScratching(deck: number, active: boolean) {
    this.scratching[deck] = active;
    this.rec("setScratching", deck, active);
  }
  scratchMove(deck: number, seconds: number) {
    this.rec("scratchMove", deck, seconds);
  }
  setChannel(deck: number, dsp: ChannelDsp) {
    this.channels[deck] = dsp;
  }
  setMaster(dsp: MasterDsp) {
    this.master = dsp;
  }
  fx: FxDsp[] = [];
  setFx(unit: number, dsp: FxDsp) {
    this.fx[unit] = dsp;
  }
  stems: { init?: unknown; regions: number[]; mix?: { enabled: boolean; gains: number[] } }[];
  stemsInit(deck: number, info: unknown) {
    this.stems[deck] = { init: info, regions: [] };
  }
  stemsRegion(deck: number, region: number) {
    this.stems[deck].regions.push(region);
  }
  /** Scheduled timeline sent with the last stemsMix per deck. */
  stemsSchedule: StemMixPoint[][] = [];
  stemsMix(deck: number, enabled: boolean, gains: number[], schedule: readonly StemMixPoint[] = []) {
    this.stemsMixAt[deck] = schedule.length ? schedule[schedule.length - 1].at : null;
    this.stemsSchedule[deck] = schedule.map((p) => ({ ...p, gains: p.gains.slice() }));
    this.stems[deck].mix = { enabled, gains };
    this.rec("stemsMix", deck, enabled, gains, this.stemsSchedule[deck]);
  }
  /** Audio clock (s) for scheduled stem changes; null = none (changes apply immediately). */
  clock: (() => number) | null = null;
  contextNow() {
    return this.clock ? this.clock() : null;
  }
  stemsClear(deck: number) {
    this.stems[deck] = { regions: [] };
  }
  /** What stemsReadyAtPlayhead() reports (separated audio at the playhead). */
  stemsReady = false;
  stemsReadyAtPlayhead() {
    return this.stemsReady;
  }
  loops: ({ start: number; end: number } | null)[];
  setLoop(deck: number, loop: { start: number; end: number } | null) {
    this.loops[deck] = loop;
    this.rec("setLoop", deck, loop);
  }
  getPosition(deck: number) {
    return this.positions[deck];
  }
  /** Levels getLevels() reports (tests set them); default silence. */
  levels: { channels: number[]; master: number; buses?: Partial<Record<"studio" | "looper", number>> } | null = null;
  getLevels() {
    return this.levels ?? { channels: this.positions.map(() => 0), master: 0 };
  }
  routing: "stereo" | "quad" = "stereo";
  on(l: (e: AudioEngineEvent) => void) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  fire(e: AudioEngineEvent) {
    for (const l of this.listeners) l(e);
  }
  last(fn: string) {
    return [...this.calls].reverse().find((c) => c.fn === fn);
  }
}
