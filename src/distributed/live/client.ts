/**
 * WP3 client side: stand-ins for the master's DJEngine, CommandBus, audio levels, waveform analysis and Auto DJ, fed by
 * the master's published state and sending registered operations back. They expose the same read interface the existing
 * desktop components already use (`getState()`, `on("state")`, `getPosition()` ...), so the real Deck / Mixer / FX
 * components run unchanged on a Desktop Remote.
 *
 * Rules honoured here (brief WP3 / WP8):
 *   - No engine, no audio output, no database on the remote. These classes hold a mirror and send commands.
 *   - A command is sent once. A failure is shown to the operator and never retried.
 *   - While the link is down or resynchronising controls are inert and the mirror is flagged stale.
 *   - Playheads are extrapolated locally from the master's stamped positions (clock.ts).
 */
import { Emitter } from "../../core/events";
import { actionCatalog } from "../../core/actions";
import type { Command, CommandSource } from "../../core/commands";
import { DEFAULT_ENGINE_SETTINGS, type AutoEqState, type CrossfaderAssign, type EngineEvent, type EngineSettings, type EngineState } from "../../core/engine/DJEngine";
import type { AudioStatus } from "../../core/engine/types";
import type { TrackAnalysis } from "../../analysis/analyzeTrack";
import { decodeWaveform, fnv1a, unq, type DecodedWave } from "../../remote/waveform";
import type { RemoteAutoDj } from "../../remote/protocol";
import { DistError } from "../contracts";
import type { AppService, ConnectionState, TopicUpdate } from "../service";
import { PlayheadClock, type ClockStats } from "./clock";
import { RemoteLibrary } from "../library/client";
import { RemoteMonitor } from "../audio/monitor";
import { RemotePreview } from "../audio/preview";
import { RemoteMidi } from "../midi/client";
import { RemoteLighting, RemoteStageSync } from "../lighting/client";
import { RemoteShows } from "../shows/client";
import { RemotePresence } from "../collab/client";
import { VirtualStage } from "../../lighting/stage/VirtualStage";
import { wireToEngineState, type LiveEngineWire, type LiveTick } from "./model";
import type { DesktopOps } from "./ops";
import { deskBusRule } from "./rules";

export type RemoteService = AppService<DesktopOps>;

// ── notices (what went wrong, said to the operator) ─────────────────────────────

export interface LinkNotice { id: number; at: number; level: "info" | "warn" | "error"; text: string }

export class RemoteLink extends Emitter<{ notice: LinkNotice; connection: ConnectionState }> {
  private seq = 0;
  private lastText = ""; private lastAt = 0;
  private recent: LinkNotice[] = [];
  /** Asked before a confirm-gated control (eject, clear a cue) is sent. The shell installs a proper dialog. */
  confirmer: (text: string) => boolean | Promise<boolean> = (t) => (typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm(t) : false);
  constructor(readonly service: RemoteService, readonly clock: PlayheadClock, private now: () => number = Date.now) {
    super();
    service.onConnection((c) => { this.applyConnection(c); this.emit("connection", c); });
    this.applyConnection(service.connection());
  }
  private applyConnection(c: ConnectionState): void { this.clock.setLink(c.clockOffsetMs, c.rttMs); if (c.status !== "live") this.clock.freeze(); }
  connection(): ConnectionState { return this.service.connection(); }
  isLive(): boolean { return this.service.connection().status === "live"; }
  notices(): readonly LinkNotice[] { return this.recent; }
  notify(level: LinkNotice["level"], text: string): void {
    const t = this.now();
    if (text === this.lastText && t - this.lastAt < 1500) return; // a held fader must not spam the same sentence
    this.lastText = text; this.lastAt = t;
    const n: LinkNotice = { id: ++this.seq, at: t, level, text };
    this.recent = [...this.recent.slice(-7), n];
    this.emit("notice", n);
  }
  /** Turns a rejected operation into a sentence an operator can act on. */
  explain(e: unknown, what: string): void {
    if (e instanceof DistError) {
      if (e.code === "disconnected" || e.code === "timeout") this.notify("warn", e.outcomeUnknown ? `${what}: the connection dropped and the master may or may not have run it. Check the deck before pressing again.` : `${what}: not connected to the master.`);
      else if (e.code === "forbidden") this.notify("warn", `${what}: this computer is not allowed to do that (${e.message}).`);
      else if (e.code === "rate") this.notify("warn", `${what}: too many commands too quickly; slow down.`);
      else if (e.code === "confirm") this.notify("warn", `${what}: needs confirmation.`);
      else this.notify("warn", `${what}: ${e.message}`);
    } else this.notify("error", `${what}: ${e instanceof Error ? e.message : "failed"}`);
  }
}

// ── bus ─────────────────────────────────────────────────────────────────────────

const NOT_REMOTE = "That control is not available on a remote computer.";

/** Same surface as CommandBus for the parts the UI uses. `send` is fire-and-forget; failures reach the operator through RemoteLink. */
export class RemoteBus extends Emitter<{ dispatched: Command; unhandled: Command; failed: { cmd: Command; error: unknown } }> {
  constructor(private link: RemoteLink, private deckCount: () => number) { super(); }

  handle(): void { /* a remote bus has no handlers: the master's engine owns them */ }
  has(action: string): boolean { return deskBusRule(action, this.deckCount()) !== null; }
  isKnownAction(action: string): boolean { return actionCatalog().has(action); }
  send(action: string, value = 1, source: CommandSource = "ui"): boolean { return this.dispatch({ action, value, source }); }

  dispatch(cmd: Command): boolean {
    const rule = deskBusRule(cmd.action, this.deckCount());
    if (!rule) { this.emit("unhandled", cmd); this.link.notify("info", NOT_REMOTE); return false; }
    if (!this.link.isLive()) { this.link.notify("warn", "Not connected to the master: controls are off until it reconnects."); this.emit("failed", { cmd, error: new DistError("disconnected", "not live") }); return false; }
    const confirm = rule.confirm === true && cmd.value > 0;
    const go = (confirmed: boolean) => {
      this.link.service.command("bus.send", { action: cmd.action, value: cmd.value }, { confirm: confirmed })
        .then(() => this.emit("dispatched", cmd))
        .catch((e) => { this.emit("failed", { cmd, error: e }); this.link.explain(e, cmd.action); });
    };
    if (!confirm) { go(false); return true; }
    const what = cmd.action.endsWith(".eject") ? "Unload this deck on the master?" : cmd.action.endsWith(".clear") ? "Clear this hot cue on the master?" : "Run this on the master?";
    void Promise.resolve(this.link.confirmer(what)).then((ok) => { if (ok) go(true); });
    return true;
  }
}

// ── engine mirror ───────────────────────────────────────────────────────────────

const EMPTY_AUTOEQ: AutoEqState = { lowDb: 0, midDb: 0, highDb: 0, lowActive: true, midActive: true, highActive: true };


export class RemoteEngine extends Emitter<{ state: EngineState; event: EngineEvent }> {
  private wire: LiveEngineWire | null = null;
  private state: EngineState;
  private stale = true;
  private levels: { channels: number[]; master: number; xf: number } = { channels: [0, 0, 0, 0], master: 0, xf: 0.5 };
  private phase: (number | undefined)[] = [];
  private offs: (() => void)[] = [];

  constructor(private link: RemoteLink) {
    super();
    this.state = wireToEngineState(emptyWire());
    this.offs.push(
      link.service.subscribe<LiveEngineWire>("engine", (u) => this.onEngine(u)),
      link.service.subscribe<LiveTick>("clock", (u) => this.onClock(u)),
    );
  }
  dispose(): void { this.offs.forEach((o) => o()); this.offs = []; }

  private onEngine(u: TopicUpdate<LiveEngineWire>): void {
    this.stale = u.stale;
    if (u.stale) { this.link.clock.freeze(); return; }
    this.wire = u.state; this.state = wireToEngineState(u.state);
    this.emit("state", this.state);
  }
  private onClock(u: TopicUpdate<LiveTick>): void {
    if (u.stale) { this.link.clock.freeze(); return; }
    this.link.clock.onTick(u.state);
    this.levels = { channels: u.state.levels, master: u.state.master, xf: u.state.xf };
    this.phase = u.state.decks.map((d) => d.ph);
  }

  isStale(): boolean { return this.stale || !this.wire; }
  hasState(): boolean { return this.wire !== null; }
  deckCount(): number { return this.wire?.deckCount ?? 2; }
  wireState(): LiveEngineWire | null { return this.wire; }
  liveLevels(): { channels: number[]; master: number } { return this.levels; }

  getState(): EngineState { return this.state; }
  getSettings(): EngineSettings { return this.wire?.settings ?? DEFAULT_ENGINE_SETTINGS; }
  getPosition(deck: number): number { return this.link.clock.position(deck); }
  getBpm(deck: number): number | null {
    const d = this.state.decks[deck]; if (!d) return null;
    const base = d.beatGrid?.bpm ?? d.track?.bpm ?? null;
    return base ? base * d.rate : null;
  }
  getJogTicks(): number { return 0; }
  getFeedback(): number { return 0; }
  getSlipPosition(): number | null { return null; }
  getCrossfaderAssign(deck: number): CrossfaderAssign { return this.getSettings().crossfaderAssign[deck] ?? "thru"; }
  channelRouting(deck: number): { assign: CrossfaderAssign; crossfaderGain: number; outputGain: number } { return this.wire?.routing[deck] ?? { assign: "thru", crossfaderGain: 1, outputGain: 0 }; }
  phaseError(f: number): number | null { return this.phase[f] ?? null; }
  getAutoEq(deck: number): AutoEqState { return this.state.autoEq[deck] ?? EMPTY_AUTOEQ; }

  /** Software value (0..1) behind an absolute control, from the master's own state: used for takeover and knob display. */
  getActionValue(action: string): number | null {
    const w = this.wire; if (!w) return null;
    const ch = /^mixer\.channel(\d+)\.(gain|eq\.high|eq\.mid|eq\.low|filter|volume|pan)$/.exec(action);
    if (ch) {
      const c = w.mixer.channels[Number(ch[1]) - 1]; if (!c) return null;
      const by: Record<string, number> = { gain: c.gain, "eq.high": c.eqHigh, "eq.mid": c.eqMid, "eq.low": c.eqLow, filter: c.filter, volume: c.volume, pan: c.pan ?? 0.5 };
      return by[ch[2]];
    }
    const tempo = /^deck(\d+)\.tempo$/.exec(action);
    if (tempo) return w.decks[Number(tempo[1]) - 1]?.tempoSlider ?? null;
    const stem = /^deck(\d+)\.stem\.(\w+)\.volume$/.exec(action);
    if (stem) { const k = ["vocals", "drums", "bass", "instruments"].indexOf(stem[2]); const d = w.decks[Number(stem[1]) - 1]; return d && k >= 0 ? d.stems.volume[k] : null; }
    const mx = w.mixer;
    if (action === "mixer.crossfader") return mx.crossfader;
    if (action === "mixer.master.level") return mx.masterLevel;
    if (action === "mixer.headphone.mix") return mx.headMix;
    if (action === "mixer.headphone.level") return mx.headLevel;
    const fx = /^fx\.unit(\d+)\.(knob|mix|knob\.shift|param|slot(\d)\.param)$/.exec(action);
    if (fx) { const u = w.fx[Number(fx[1]) - 1]; if (!u) return null; if (fx[2] === "knob" || fx[2] === "mix") return u.mix; if (fx[3]) return u.slots[Number(fx[3]) - 1]?.param ?? null; return u.slots[0]?.param ?? null; }
    return null;
  }

  // Engine methods the existing components call directly. Each one is a registered operation, sent once.
  setBeatJumpSize(deck: number, beats: number): void {
    if (!this.link.isLive()) { this.link.notify("warn", "Not connected to the master: controls are off until it reconnects."); return; }
    this.link.service.command("deck.setBeatJump", { deck, beats }).catch((e) => this.link.explain(e, "Beat jump size"));
  }
  setFxSlotType(unit: number, slot: number, type: string): void {
    if (!this.link.isLive()) { this.link.notify("warn", "Not connected to the master: controls are off until it reconnects."); return; }
    this.link.service.command("fx.setSlotType", { unit, slot, type }).catch((e) => this.link.explain(e, "Effect choice"));
  }
  /** Load a track the master knows by its opaque id. Library browsing arrives with the library work package. */
  loadTrackById(deck: number, track: string): Promise<void> {
    return this.link.service.command("deck.load", { deck, track }).then(() => undefined, (e) => { this.link.explain(e, "Load"); });
  }

  // On-screen scratching: a bounded, supervised session on the master. No latency or sample-accuracy claim is made.
  private scratching = new Set<number>();
  beginScratch(deck: number): boolean {
    if (!this.link.isLive()) return false;
    this.scratching.add(deck);
    this.link.service.command("scratch.step", { deck, phase: "begin" }).catch((e) => { this.scratching.delete(deck); this.link.explain(e, "Scratch"); });
    return true;
  }
  scratchBy(deck: number, seconds: number): void {
    if (!this.scratching.has(deck)) return;
    this.link.service.command("scratch.step", { deck, phase: "move", s: Math.max(-2, Math.min(2, seconds)) }).catch((e) => { this.scratching.delete(deck); this.link.explain(e, "Scratch"); });
  }
  endScratch(deck: number): void {
    if (!this.scratching.delete(deck)) return;
    this.link.service.command("scratch.step", { deck, phase: "end" }).catch(() => undefined);
  }
}

function emptyWire(): LiveEngineWire {
  const ch = { gain: 0.5, eqHigh: 0.5, eqMid: 0.5, eqLow: 0.5, killHigh: false, killMid: false, killLow: false, filter: 0.5, volume: 1, pfl: false, mute: false, pan: 0.5 };
  return {
    deckCount: 2, decks: [], mixer: { channels: [ch, ch, ch, ch], crossfader: 0.5, masterLevel: 1, headMix: 0.5, headLevel: 0.5 }, fx: [], masterDeck: null,
    autoEq: [], tempoLeadInActive: [], reservations: [], settings: DEFAULT_ENGINE_SETTINGS, routing: [],
    audio: { routing: "stereo", state: "running", sampleRate: 48000, baseLatency: 0, outputLatency: 0 },
  };
}

// ── levels / audio status ───────────────────────────────────────────────────────

/** `audio.getLevels()` / `getStatus()` as the mixer meters expect them: the master's levels, with no audio engine here. */
export class RemoteAudio {
  constructor(private engine: RemoteEngine) {}
  getLevels(): { channels: number[]; master: number; buses: Record<string, number> } { const l = this.engine.liveLevels(); return { channels: l.channels, master: l.master, buses: {} }; }
  getStatus(): AudioStatus {
    const a = this.engine.wireState()?.audio;
    return { backend: "remote", state: a?.state ?? "idle", sampleRate: a?.sampleRate ?? 0, baseLatency: a?.baseLatency ?? 0, outputLatency: a?.outputLatency ?? 0, maxOutputChannels: a?.routing === "quad" ? 4 : 2, routing: a?.routing ?? "stereo", outputDeviceId: "master", ...(a?.error ? { error: a.error } : {}) };
  }
  getPosition(deck: number): number { return this.engine.getPosition(deck); }
}

// ── waveforms ───────────────────────────────────────────────────────────────────

const WAVE_CACHE_MAX = 12;

function toAnalysis(w: DecodedWave, bpm: number | null, firstBeat: number | null, confidence: number): TrackAnalysis {
  const base = w.levels[0];
  const n = base.low.length;
  const low = new Float32Array(n), mid = new Float32Array(n), high = new Float32Array(n);
  for (let i = 0; i < n; i++) { low[i] = unq(base.low[i]) * w.scale; mid[i] = unq(base.mid[i]) * w.scale; high[i] = unq(base.high[i]) * w.scale; }
  const ob = w.overview.low.length;
  const peaks = new Float32Array(ob), rms = new Float32Array(ob);
  for (let i = 0; i < ob; i++) { const p = Math.max(unq(w.overview.low[i]), unq(w.overview.mid[i]), unq(w.overview.high[i])) * w.scale; peaks[i] = p; rms[i] = p * 0.7; }
  return {
    peaks, rms, low, mid, high, fps: 1 / base.dt, bpm, firstBeat, confidence, bpmSource: bpm ? "analysis" : "none", key: null, keyConfidence: 0, energy: null, energyConfidence: 0, gainDb: null, peak: w.scale,
    sections: w.sections.map((s) => ({ kind: s.kind as TrackAnalysis["sections"][number]["kind"], start: s.start, end: s.end, confidence: s.confidence, energy: 0 })), recommendedCues: [], hotCueSuggestions: [],
  };
}

/** Fetches, verifies, caches and decodes the master's waveform payloads (in small chunks: control frames are bounded). Never touches audio. */
export class RemoteAnalysis extends Emitter<{ overview: { deck: number; overview: TrackAnalysis | null }; change: { busy: boolean } }> {
  private cur: (TrackAnalysis | null)[] = [null, null, null, null];
  private want: (string | null)[] = [null, null, null, null];
  private cache = new Map<string, DecodedWave>();
  private offs: (() => void)[] = [];
  stats = { fetched: 0, cacheHits: 0, bytes: 0, failures: 0 };

  constructor(private link: RemoteLink, private engine: RemoteEngine) {
    super();
    this.offs.push(engine.on("state", () => this.sync()));
  }
  dispose(): void { this.offs.forEach((o) => o()); this.offs = []; }
  get(deck: number): TrackAnalysis | null { return this.cur[deck] ?? null; }

  private sync(): void {
    const w = this.engine.wireState(); if (!w) return;
    w.decks.forEach((d, i) => {
      const rev = d.wave;
      if (rev === this.want[i]) return;
      this.want[i] = rev;
      if (!rev) { if (this.cur[i]) { this.cur[i] = null; this.emit("overview", { deck: i, overview: null }); } return; }
      void this.load(i, rev);
    });
  }

  private async load(deck: number, rev: string): Promise<void> {
    try {
      let dec = this.cache.get(rev);
      if (dec) { this.stats.cacheHits++; this.cache.delete(rev); this.cache.set(rev, dec); }
      else {
        const info = await this.link.service.query("wave.info", { deck });
        if (info.rev !== rev) return; // moved on; the next state update asks again
        const bytes = new Uint8Array(info.bytes); let off = 0;
        for (let k = 0; k < info.chunks; k++) {
          const c = await this.link.service.query("wave.chunk", { deck, rev, index: k });
          const part = b64ToBytes(c.b64);
          if (off + part.length > bytes.length) throw new Error("waveform larger than announced");
          bytes.set(part, off); off += part.length;
          if (this.want[deck] !== rev) return; // a newer track arrived while fetching
        }
        if (off !== bytes.length || fnv1a(bytes) !== rev) throw new Error("waveform failed its integrity check");
        const decoded = decodeWaveform(bytes); if (!decoded) throw new Error("waveform could not be read");
        dec = decoded; this.stats.fetched++; this.stats.bytes += bytes.length;
        this.cache.set(rev, dec); while (this.cache.size > WAVE_CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
      }
      if (this.want[deck] !== rev) return;
      const g = this.engine.getState().decks[deck]?.beatGrid ?? null;
      this.cur[deck] = toAnalysis(dec, g?.bpm ?? null, g?.firstBeat ?? null, g?.confidence ?? 0);
      this.emit("overview", { deck, overview: this.cur[deck] });
    } catch (e) {
      this.stats.failures++;
      this.link.notify("warn", `Waveform for deck ${String.fromCharCode(65 + deck)} could not be loaded (${e instanceof Error ? e.message : "error"}). The deck still works.`);
    }
  }
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ── Auto DJ ─────────────────────────────────────────────────────────────────────

/** Read-mostly mirror of the master's Auto DJ, plus the verbs a remote operator may use. */
export class RemoteAutoDJ extends Emitter<{ change: unknown }> {
  private cur: RemoteAutoDj | null = null;
  private stale = true;
  private snap: ReturnType<RemoteAutoDJ["build"]> | null = null;
  private off: () => void;
  constructor(private link: RemoteLink) {
    super();
    this.off = link.service.subscribe<RemoteAutoDj>("autodj", (u) => { this.stale = u.stale; if (!u.stale) { this.cur = u.state; this.snap = null; this.emit("change", this.getState()); } });
  }
  dispose(): void { this.off(); }
  remote(): RemoteAutoDj | null { return this.cur; }
  isStale(): boolean { return this.stale || !this.cur; }
  /** The AutoDJState shape the waveform overlay reads. A remote draws no planned-transition regions yet (plan stays null). */
  getState() { return this.snap ?? (this.snap = this.build()); }
  private build() {
    const a = this.cur;
    return {
      status: a?.status ?? "OFF", playlistId: a?.playlistId ?? null, current: a?.current?.id ?? null, deck: a?.deck ?? 0, upcoming: (a?.upcoming ?? []).map((t) => t.id), played: [] as string[],
      preparing: a?.preparing ?? false, queueLocked: a?.queueLocked ?? false, plan: null, prepared: null, nextSeconds: a?.nextSeconds ?? null, message: a?.message ?? "",
      settings: { shuffle: a?.mode.shuffle ?? false, keyAware: a?.mode.keyAware ?? false, repeat: a?.mode.repeat ?? false }, execution: a?.prepared ? { status: "running" } : null,
    };
  }
  transitionProgress(): { outDeck: number; inDeck: number; progress: number; seconds: number } | null { return this.cur?.transition ?? null; }

  do(verb: DesktopOps["autodj.do"]["in"]["verb"], extra: Omit<DesktopOps["autodj.do"]["in"], "verb"> = {}): Promise<boolean> {
    const confirmFirst = verb === "stop";
    const run = (confirm: boolean) => this.link.service.command("autodj.do", { verb, ...extra }, { confirm }).then(() => true, (e) => { this.link.explain(e, `Auto DJ ${verb}`); return false; });
    if (!confirmFirst) return run(false);
    return Promise.resolve(this.link.confirmer("Stop Auto DJ on the master?")).then((ok) => (ok ? run(true) : false));
  }
  set(flag: DesktopOps["autodj.set"]["in"]["flag"], value: boolean): Promise<boolean> {
    return this.link.service.command("autodj.set", { flag, value }).then(() => true, (e) => { this.link.explain(e, "Auto DJ setting"); return false; });
  }
}

// ── assembly ────────────────────────────────────────────────────────────────────

export interface RemoteLive { link: RemoteLink; clock: PlayheadClock; engine: RemoteEngine; bus: RemoteBus; audio: RemoteAudio; analysis: RemoteAnalysis; autoDJ: RemoteAutoDJ; library: RemoteLibrary; monitor: RemoteMonitor; preview: RemotePreview; midi: RemoteMidi; lighting: RemoteLighting; stage: VirtualStage; stageSync: RemoteStageSync; shows: RemoteShows; presence: RemotePresence; clockStats(): ClockStats; dispose(): void }

export function createRemoteLive(service: RemoteService, now: () => number = Date.now): RemoteLive {
  const clock = new PlayheadClock(now);
  const link = new RemoteLink(service, clock, now);
  const engine = new RemoteEngine(link);
  const bus = new RemoteBus(link, () => engine.deckCount());
  const audio = new RemoteAudio(engine);
  const analysis = new RemoteAnalysis(link, engine);
  const autoDJ = new RemoteAutoDJ(link);
  const library = new RemoteLibrary(link);
  const monitor = new RemoteMonitor(link);
  const preview = new RemotePreview(link);
  const midi = new RemoteMidi(link);
  const lighting = new RemoteLighting(link);
  // This computer's own Virtual Stage (same class and viewport as the master's), kept in step with the master's venues. Separate storage keys.
  const stage = new VirtualStage(lighting, { prefix: "dbdj.remote." });
  const stageSync = new RemoteStageSync(link, stage);
  const shows = new RemoteShows(link);
  const presence = new RemotePresence(link);
  return { link, clock, engine, bus, audio, analysis, autoDJ, library, monitor, preview, midi, lighting, stage, stageSync, shows, presence, clockStats: () => clock.stats(), dispose: () => { engine.dispose(); analysis.dispose(); autoDJ.dispose(); library.dispose(); monitor.dispose(); preview.dispose(); midi.dispose(); stageSync.dispose(); lighting.dispose(); } };
}


