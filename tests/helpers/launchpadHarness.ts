/**
 * Test harness for the Launchpad performance layer: the real CommandBus + DJEngine (FakeAudioEngine),
 * the real PerformanceHost, a minimal Sampler state, a manual clock and in-memory prefs storage.
 */
import { CommandBus } from "../../src/core/commands";
import { DJEngine } from "../../src/core/engine/DJEngine";
import type { TrackInfo } from "../../src/core/engine/types";
import { EventLog } from "../../src/core/log";
import { LaunchpadPerformance, type PrefsStorage, type Timers, type LaunchpadPrefs } from "../../src/controllers/launchpad/LaunchpadPerformance";
import { createPerformanceHost } from "../../src/controllers/launchpad/host";
import { blankSampler, defaultPadParams } from "../../src/production/types";
import type { ProductionState } from "../../src/production/types";
import { FakeAudioEngine } from "../fakes";
import { ActionScheduler } from "../../src/core/engine/scheduler";
import { StemPerformance, type KeyValue } from "../../src/stems/StemPerformance";
import { MixerRegistry } from "../../src/core/mixer/registry";
import { djMixerProvider, looperProvider, registerMixerBusActions, samplerProvider, vocalProvider } from "../../src/core/mixer/channels";
import { MeterBank } from "../../src/core/mixer/meters";

/** The studio channels the mixer registry adapts: Sampler pad volume, Live Looper output and tracks, Vocal monitor. */
export class FakeStudios {
  padVolume = 1;
  looperOutput = { level: 1, muted: false };
  tracks: { id: string; name: string; volume: number; muted: boolean; solo: boolean; loop: unknown }[] = [
    { id: "t1", name: "Drums", volume: 1, muted: false, solo: false, loop: null },
    { id: "t2", name: "Keys", volume: 0.5, muted: false, solo: false, loop: null },
  ];
  vocal = { settings: { monitor: false, monitorLevel: 0.8 }, input: { open: false }, level: { peak: 0 } };
  private listeners = new Set<() => void>();
  on = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  fire(): void {
    for (const l of this.listeners) l();
  }
}

/** In-memory key/value store (stem settings, presets). */
export class MemoryKV implements KeyValue {
  data: unknown = null;
  load(): unknown {
    return this.data ? JSON.parse(JSON.stringify(this.data)) : null;
  }
  save(v: unknown): void {
    this.data = JSON.parse(JSON.stringify(v));
  }
}

export class ManualTimers implements Timers {
  t = 0;
  private q: { at: number; fn: () => void; id: number }[] = [];
  private next = 1;
  now(): number {
    return this.t;
  }
  setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
    const id = this.next++;
    this.q.push({ at: this.t + Math.max(0, ms), fn, id });
    return id as unknown as ReturnType<typeof setTimeout>;
  }
  clearTimeout(id: ReturnType<typeof setTimeout>): void {
    this.q = this.q.filter((x) => x.id !== (id as unknown as number));
  }
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      this.q.sort((a, b) => a.at - b.at || a.id - b.id);
      const due = this.q[0];
      if (!due || due.at > end) break;
      this.q.shift();
      this.t = due.at;
      due.fn();
    }
    this.t = end;
  }
}

export class MemoryStorage implements PrefsStorage {
  data: unknown = null;
  load(): unknown {
    return this.data ? JSON.parse(JSON.stringify(this.data)) : null;
  }
  save(p: LaunchpadPrefs): void {
    this.data = JSON.parse(JSON.stringify(p));
  }
}

export const track = (title: string, bpm: number | null = null): TrackInfo => ({ ref: title, title, artist: "", album: "", source: "local", bpm, key: null });

/** A tiny Sampler: the state the host reads, and the bus handlers createApp registers (padDown/padUp/stopPad). */
export class FakeSampler {
  state: ProductionState;
  calls: string[] = [];
  private listeners = new Set<(s: ProductionState) => void>();
  constructor() {
    const sampler = blankSampler();
    this.state = { project: { sampler } } as unknown as ProductionState;
    (this.state as { padsPlaying: number[] }).padsPlaying = [];
  }
  getState = (): ProductionState => this.state;
  subscribe = (l: (s: ProductionState) => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  load(index: number, name: string, mode: "one-shot" | "gate" | "toggle" | "loop" = "one-shot"): void {
    const pads = this.state.project.sampler.pads.slice();
    pads[index] = { ...pads[index], params: defaultPadParams(), sample: { id: `s${index}`, name, sourceRef: name, sourceDuration: 1, start: 0, end: 1, gain: 1, playbackMode: mode, edits: { reverse: false, normalize: false, fadeIn: 0, fadeOut: 0 }, peaks: [], createdAt: 0 } as never };
    this.set({ project: { ...this.state.project, sampler: { ...this.state.project.sampler, pads } } } as Partial<ProductionState>);
  }
  setPlaying(indices: number[]): void {
    this.set({ padsPlaying: indices } as Partial<ProductionState>);
  }
  private set(patch: Partial<ProductionState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }
  register(bus: CommandBus): void {
    for (let n = 1; n <= 64; n++) {
      bus.handle(`sampler.pad${n}.play`, (v) => {
        this.calls.push(`${v > 0 ? "down" : "up"}:${n - 1}`);
        if (v > 0) this.setPlaying([...this.state.padsPlaying, n - 1]);
        else if (this.state.project.sampler.pads[n - 1].sample?.playbackMode === "gate") this.setPlaying(this.state.padsPlaying.filter((p) => p !== n - 1));
      });
      bus.handle(`sampler.pad${n}.stop`, (v) => {
        if (v > 0) {
          this.calls.push(`stop:${n - 1}`);
          this.setPlaying(this.state.padsPlaying.filter((p) => p !== n - 1));
        }
      });
    }
    bus.handle("sampler.stopall", (v) => {
      if (v > 0) {
        this.calls.push("stopall");
        this.setPlaying([]);
      }
    });
  }
}

export class FakeWorkspace {
  deckMode: 2 | 4 = 2;
  private listeners = new Set<(p: { deckMode: 2 | 4 }) => void>();
  get = () => ({ deckMode: this.deckMode });
  on = (_e: "change", l: (p: { deckMode: 2 | 4 }) => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  setDeckMode(m: 2 | 4): void {
    this.deckMode = m;
    for (const l of this.listeners) l({ deckMode: m });
  }
}

export interface Harness {
  bus: CommandBus;
  audio: FakeAudioEngine;
  engine: DJEngine;
  sampler: FakeSampler;
  workspace: FakeWorkspace;
  timers: ManualTimers;
  storage: MemoryStorage;
  log: EventLog;
  lp: LaunchpadPerformance;
  scheduler: ActionScheduler;
  stems: StemPerformance;
  prepared: number[];
  /** Advance wall time by `ms` in small steps: playing decks move on, timers (scheduler, LEDs) run. */
  play(ms: number): void;
  /** Let throttled LED frames run. */
  frame(): void;
  makePerformance(): LaunchpadPerformance;
  mixer: MixerRegistry;
  meters: MeterBank;
  studios: FakeStudios;
  /** Auto DJ as the mixer sees it (tests flip these). */
  autoDj: { transitioning: boolean; echoUnit: number | null };
}

export async function createHarness(opts: { loadDecks?: number; storage?: MemoryStorage; stemsReady?: boolean } = {}): Promise<Harness> {
  const bus = new CommandBus();
  const audio = new FakeAudioEngine(4);
  const log = new EventLog();
  const timers = new ManualTimers();
  const engine = new DJEngine({ bus, audio, log, deckCount: 4, now: () => timers.now(), browser: { moveSelection: () => {}, getSelected: () => null }, loadBytes: async () => new ArrayBuffer(300) });
  for (let i = 0; i < (opts.loadDecks ?? 2); i++) await engine.loadTrack(i, track(`t${i}`, 120));
  const sampler = new FakeSampler();
  sampler.register(bus);
  const workspace = new FakeWorkspace();
  const storage = opts.storage ?? new MemoryStorage();
  // Live stems: the scheduler runs on the manual clock; a fake audio clock (= wall clock) stands in for the AudioContext.
  engine.setStemsSupport(true);
  audio.clock = () => timers.now() / 1000;
  if (opts.stemsReady !== false) for (let i = 0; i < (opts.loadDecks ?? 2); i++) engine.setStemStatus(i, { status: "ready", progress: 1 });
  const scheduler = new ActionScheduler({ engine, now: () => timers.now(), timers, guard: (d) => engine.performanceBlocked(d), audioClock: { contextNow: () => timers.now() / 1000, renderAhead: () => 0.02 } });
  const prepared: number[] = [];
  const stems = new StemPerformance(engine, scheduler, { prepare: (d) => (prepared.push(d), true), log, settings: new MemoryKV(), presets: new MemoryKV() });
  stems.registerBusActions(bus);
  const studios = new FakeStudios();
  const autoDj = { transitioning: false, echoUnit: null as number | null };
  const mixer = new MixerRegistry();
  mixer.register(djMixerProvider({
    deckCount: engine.deckCount,
    getState: () => engine.getState(),
    subscribe: (l) => engine.on("state", l),
    send: (action, value) => void bus.send(action, value, "midi"),
    deckInWorkspace: (d) => d < 2 || workspace.get().deckMode === 4,
    levels: () => audio.getLevels(),
    quad: () => audio.routing === "quad",
    autoDj: () => ({ transitioning: autoDj.transitioning, decks: [0, 1] }),
  }));
  mixer.register(samplerProvider({ getPadVolume: () => studios.padVolume, setPadVolume: (v) => { studios.padVolume = v; studios.fire(); }, subscribe: studios.on, level: () => audio.getLevels().buses?.studio ?? null }));
  mixer.register(looperProvider({
    getOutput: () => studios.looperOutput,
    setOutput: (p) => { studios.looperOutput = { ...studios.looperOutput, ...p }; studios.fire(); },
    onOutput: studios.on,
    tracks: () => studios.tracks,
    setTrack: (id, patch) => { studios.tracks = studios.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)); studios.fire(); },
    subscribe: studios.on,
    level: () => audio.getLevels().buses?.looper ?? null,
  }));
  mixer.register(vocalProvider({ getState: () => studios.vocal, setSettings: (p) => { studios.vocal = { ...studios.vocal, settings: { ...studios.vocal.settings, ...p } }; studios.fire(); }, subscribe: studios.on }));
  registerMixerBusActions(bus, mixer);
  const meters = new MeterBank((id) => mixer.level(id), {}, () => timers.now());
  const makePerformance = () => new LaunchpadPerformance({ host: createPerformanceHost({ bus, engine, production: sampler, workspace, stems, mixer, meters, fxOwner: (u) => (autoDj.echoUnit === u ? `Auto DJ's Echo Out is using FX${u + 1}` : null), now: () => timers.now() }), log, storage, timers });
  const lp = makePerformance();
  const play = (ms: number) => {
    for (let t = 0; t < ms; t += 5) {
      const step = Math.min(5, ms - t);
      engine.getState().decks.forEach((d, i) => {
        if (d.playing) audio.positions[i] += (step / 1000) * d.rate;
      });
      timers.advance(step);
    }
  };
  return { bus, audio, engine, sampler, workspace, timers, storage, log, lp, scheduler, stems, prepared, play, makePerformance, frame: () => timers.advance(100), mixer, meters, studios, autoDj };
}
