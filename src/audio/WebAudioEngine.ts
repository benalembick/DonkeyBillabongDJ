/**
 * Web Audio implementation of the AudioEngine contract.
 *
 * Graph per deck:
 *   DeckWorklet → trim → EQ low/mid/high → HPF → LPF → (FX) ─┬─→ pan (stereo balance) → fader/xfader gain → meter → master bus
 *                                                            └─→ PFL send → cue bus (pre-pan, pre-fader)
 * Studio returns: createProductionOutput(tag) inputs sum per tag ("studio": Sampler, Production Studio,
 * previews…; "looper": Live Looper) at unity gain into the master bus, with a level meter each (Phase 2C).
 * Master bus → master gain → clip guard → [stereo: destination 1/2]
 *                                         [quad:   destination 1/2]
 *               master gain → headphone mix (with the cue bus) → [quad: destination 3/4]
 *
 * Any number of decks (four in the app): each has its own chain; channels sum on the master bus with no
 * automatic gain changes. The clip guard (clipGuard.ts) is linear below -1 dBFS and soft-limits above.
 */
import { audibleTime } from "./audibleTime";
import deckProcessorUrl from "./deck-processor.ts?worker&url";
import mixCaptureProcessorUrl from "./mix-capture-processor.ts?worker&url";
import type {
  AudioConfig,
  AudioEngine,
  AudioEngineEvent,
  AudioStatus,
  ChannelDsp,
  DecodedAudio,
  FxDsp,
  MasterDsp,
  OutputDevice,
  StemMixPoint,
  StudioBus,
} from "../core/engine/types";
import { DEFAULT_AUDIO_CONFIG } from "../core/engine/types";
import { FxSlot, INSERT_TYPES } from "./fx";
import { aiffToWav, isAiff } from "./aiff";
import { EQ_HIGH_HZ, EQ_LOW_HZ, EQ_MID_HZ } from "../core/engine/mixerMath";
import { CLIP_KNEE, CLIP_RANGE, clipGuardCurve } from "./clipGuard";

const CLIP_CURVE = clipGuardCurve();

/** Runtime audio health for diagnostics. Fields are null when this runtime doesn't expose them. */
export interface AudioPerformance {
  /** Chromium AudioContext.renderCapacity (render thread load), when available. */
  renderCapacity: { averageLoad: number; peakLoad: number; underrunRatio: number } | null;
  /** Chromium AudioContext.playbackStats (glitches reported by the audio service), when available. */
  playbackStats: { underrunEvents: number; underrunDurationMs: number; totalDurationS: number } | null;
  /**
   * Estimate: windows in which the audio clock advanced 30 ms+ less than the wall clock — the renderer
   * starved (an underrun / dropout). Present in every runtime.
   */
  clockStalls: number;
  clockStallMs: number;
  /** Seconds the stall check has been running. */
  monitoredS: number;
  /** Clip guard on, and how many times the master peak entered it (rising edges seen by the meters). */
  clipGuard: boolean;
  clipGuardEpisodes: number;
}

const PARAM_SMOOTH_S = 0.008;

interface DeckGraph {
  node: AudioWorkletNode;
  trim: GainNode;
  eqLow: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  hpf: BiquadFilterNode;
  lpf: BiquadFilterNode;
  /** Dry path around the FX slots. */
  dry: GainNode;
  /** Sum of dry + FX returns, feeding the fader and PFL. */
  post: GainNode;
  /** [unit][slot] */
  fx: FxSlot[][];
  out: GainNode;
  pfl: GainNode;
  meter: AnalyserNode;
  /** Post-fader stereo balance: left/right gains between a splitter and a merger (centre = 1, 1). */
  panL: GainNode;
  panR: GainNode;
}

/** Deck state mirrored on the main thread so the graph can be rebuilt and positions extrapolated. */
interface DeckModel {
  buffer: AudioBuffer | null;
  playing: boolean;
  scratching: boolean;
  rate: number;
  keylock: boolean;
  pitchShift: number;
  seq: number;
  // last known playhead
  pos: number;
  speed: number;
  /** Context time at which `pos` was valid. */
  time: number;
  dsp: ChannelDsp | null;
  stemsLoaded: boolean;
  stemsReady: boolean;
  loop: { start: number; end: number } | null;
  stemsMix: { enabled: boolean; gains: number[]; schedule: StemMixPoint[] };
}

type WorkletReport =
  | { type: "pos"; seconds: number; speed: number; time: number; seq: number; stemsReady?: boolean }
  | { type: "ended"; seq: number };

export class WebAudioEngine implements AudioEngine {
  readonly deckCount: number;
  private ctx: AudioContext | null = null;
  private config: AudioConfig;
  private decks: DeckGraph[] = [];
  private models: DeckModel[];
  private fxDsp: (FxDsp | null)[] = [null, null];
  private masterDsp: MasterDsp = { masterGain: 0.64, headCueGain: 1, headMasterGain: 0, headphoneGain: 0.64 };
  private masterGain: GainNode | null = null;
  private masterBus: GainNode | null = null;
  private noise: { src: AudioBufferSourceNode; hp: BiquadFilterNode; gain: GainNode } | null = null;
  private masterMeter: AnalyserNode | null = null;
  private headCue: GainNode | null = null;
  private headMaster: GainNode | null = null;
  private headLevel: GainNode | null = null;
  // Remote Audio Output (R2A): read-only taps for streaming plus a gate/delay on the host speaker path.
  private guardOut: GainNode | null = null;
  private cueBus: GainNode | null = null;
  private hostGate: GainNode | null = null;
  private hostDelay: DelayNode | null = null;
  private hostSink: AudioNode | null = null;
  private hostOut = { muted: false, delayMs: 0 };
  private remoteCue: { ctx: AudioContext; sum: GainNode; cue: GainNode; master: GainNode } | null = null;
  private listeners = new Set<(e: AudioEngineEvent) => void>();
  private meterBuf = new Float32Array(1024);
  private lastError: string | undefined;
  private starting: Promise<void> | null = null;
  private clipShaper: WaveShaperNode | null = null;
  private mixCapture: AudioWorkletNode | null = null;
  private mixCaptureSilent: GainNode | null = null;
  private mixCaptureListener: ((data: Float32Array, firstFrame: number) => void) | null = null;
  private mixCaptureStop: (() => void) | null = null;
  private clipGuardOn = true;
  private perf = {
    timer: null as ReturnType<typeof setInterval> | null,
    lastWall: 0,
    lastAudio: 0,
    stalls: 0,
    stallMs: 0,
    since: 0,
    capacity: null as AudioPerformance["renderCapacity"],
    clipEpisodes: 0,
    inClip: false,
  };

  constructor(deckCount = 2, config: AudioConfig = DEFAULT_AUDIO_CONFIG) {
    this.deckCount = deckCount;
    this.config = { ...config };
    this.models = Array.from({ length: deckCount }, () => ({
      buffer: null,
      playing: false,
      scratching: false,
      rate: 1,
      keylock: false,
      pitchShift: 0,
      seq: 0,
      pos: 0,
      speed: 0,
      time: 0,
      dsp: null,
      stemsLoaded: false,
      stemsReady: false,
      stemsMix: { enabled: false, gains: [1, 1, 1, 1], schedule: [] },
      loop: null,
    }));
  }
  /** Copies decoded source PCM for deterministic offline mashup rendering. */
  exportPcm(deck: number): { sampleRate: number; channels: Float32Array[] } | null {
    const b = this.models[deck]?.buffer;
    if (!b) return null;
    return { sampleRate: b.sampleRate, channels: Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, i) => b.getChannelData(i).slice()) };
  }

  /** Copies just one region of a deck's decoded track (for sample capture); never touches playback. */
  exportRegion(deck: number, startSec: number, durSec: number): { sampleRate: number; channels: Float32Array[] } | null {
    const b = this.models[deck]?.buffer;
    if (!b || !(durSec > 0)) return null;
    const from = Math.max(0, Math.floor(startSec * b.sampleRate)), to = Math.min(b.length, Math.ceil((startSec + durSec) * b.sampleRate));
    if (to - from < 16) return null;
    return { sampleRate: b.sampleRate, channels: Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, i) => b.getChannelData(i).slice(from, to)) };
  }

  /** Shared output for Production Studio and other authorised internal sources. */
  /**
   * Vocal monitoring output: the headphone mix (4-channel routing, e.g. the DDJ-SB's phones on 3/4) so a live
   * microphone never reaches the speakers; otherwise the main output (`headphones: false` — the UI warns).
   */
  async createMonitorOutput(): Promise<{ context: AudioContext; input: GainNode; headphones: boolean }> {
    await this.start();
    if (!this.ctx || !this.masterGain) throw new Error("Audio engine output is unavailable");
    const input = this.ctx.createGain();
    if (this.headLevel) { input.connect(this.headLevel); return { context: this.ctx, input, headphones: true }; }
    input.connect(this.masterGain); return { context: this.ctx, input, headphones: false };
  }

  /**
   * Track Tracer's reference channel. It reaches the speakers through the host gate, AFTER the master-recorder tap and
   * the remote-audio taps, and bypasses the master bus, meters and studio buses, so a reference track is heard but is
   * never captured by a mix recording, a stream or the Production Studio export.
   */
  async createReferenceOutput(): Promise<{ context: AudioContext; input: GainNode }> {
    await this.start();
    if (!this.ctx || !this.hostGate) throw new Error("Audio engine output is unavailable");
    const input = this.ctx.createGain();
    input.connect(this.hostGate);
    return { context: this.ctx, input };
  }

  async createProductionOutput(tag: StudioBus = "studio"): Promise<{ context: AudioContext; input: GainNode }> {
    await this.start();
    if (!this.ctx || !this.masterGain) throw new Error("Audio engine output is unavailable");
    const input = this.ctx.createGain();
    input.connect(this.studioBus(this.ctx, tag).sum);
    return { context: this.ctx, input };
  }

  /** Shared unity-gain sum per studio source (one meter each); rebuilt with the audio graph. */
  private studioBuses = new Map<StudioBus, { sum: GainNode; meter: AnalyserNode }>();

  private studioBus(ctx: AudioContext, tag: StudioBus): { sum: GainNode; meter: AnalyserNode } {
    const have = this.studioBuses.get(tag);
    if (have && have.sum.context === ctx) return have;
    const sum = ctx.createGain();
    const meter = ctx.createAnalyser();
    meter.fftSize = 1024;
    sum.connect(this.masterGain!);
    sum.connect(meter);
    const bus = { sum, meter };
    this.studioBuses.set(tag, bus);
    return bus;
  }

  // ─────────────────────────── lifecycle ───────────────────────────

  start(): Promise<void> {
    if (this.ctx && this.ctx.state === "running") return Promise.resolve();
    if (this.ctx && this.ctx.state === "suspended") {
      return this.ctx.resume().then(() => this.emitStatus());
    }
    if (!this.starting) {
      this.starting = this.build().finally(() => {
        this.starting = null;
      });
    }
    return this.starting;
  }

  async reconfigure(config: AudioConfig): Promise<void> {
    // A device-only change can just redirect a stereo graph. With 4-channel routing the graph
    // depends on the device's channel count, so it is rebuilt (a graph that fell back to stereo
    // on a 2-channel device would otherwise stay stereo on the DDJ-SB and the cue would be silent).
    const deviceOnly =
      this.ctx &&
      config.routing === "stereo" &&
      config.sampleRate === this.config.sampleRate &&
      config.latencyHint === this.config.latencyHint &&
      config.routing === this.config.routing;
    this.config = { ...config };
    if (deviceOnly && this.ctx) {
      await this.applySink(this.ctx);
      this.emitStatus();
      return;
    }
    await this.teardown();
    await this.start();
  }

  private async build(): Promise<void> {
    const opts: AudioContextOptions & { sinkId?: string } = { latencyHint: this.config.latencyHint };
    if (this.config.sampleRate) opts.sampleRate = this.config.sampleRate;
    // Picking the sink at construction (not via setSinkId() afterwards) matters on macOS: Chromium
    // there has been seen to keep reporting destination.maxChannelCount for the default device even
    // after setSinkId() resolves to a 4-channel interface like the DDJ-SB, wrongly forcing stereo
    // fallback. Building the context for the device directly avoids that transplant.
    if (this.config.outputDeviceId && this.config.outputDeviceId !== "default") opts.sinkId = this.config.outputDeviceId;
    let ctx: AudioContext;
    try {
      ctx = new AudioContext(opts);
    } catch (err) {
      this.fail(`Could not create audio context: ${String(err)}`);
      throw err;
    }
    this.ctx = ctx;
    ctx.onstatechange = () => this.emitStatus();
    try {
      await this.applySink(ctx);
      await Promise.all([ctx.audioWorklet.addModule(deckProcessorUrl), ctx.audioWorklet.addModule(mixCaptureProcessorUrl)]);
      this.buildGraph(ctx);
      this.startPerf(ctx);
      await ctx.resume().catch(() => undefined); // may stay suspended in a browser until a user gesture
      this.lastError = undefined;
    } catch (err) {
      this.fail(`Audio engine start failed: ${err instanceof Error ? err.message : String(err)}`);
      throw err;
    }
    // Fresh AudioWorkletNodes: anyone keeping per-deck worklet-side state (e.g. loaded STEM
    // regions) needs to re-send it now. Harmless on the very first build (nothing loaded yet).
    this.emit({ type: "rebuilt" });
    this.emitStatus();
  }

  private async applySink(ctx: AudioContext): Promise<void> {
    const sinkCtx = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void>; sinkId?: string };
    if (!sinkCtx.setSinkId) return;
    const id = this.config.outputDeviceId === "default" ? "" : this.config.outputDeviceId;
    // Already on this sink (e.g. selected via the AudioContextOptions constructor) — switching
    // again is at best redundant and at worst re-triggers the device negotiation for no reason.
    if (typeof sinkCtx.sinkId === "string" && sinkCtx.sinkId === id) return;
    try {
      await sinkCtx.setSinkId(id);
    } catch (err) {
      this.emit({ type: "error", message: `Could not select output device (${String(err)}); using default.` });
    }
  }

  private async teardown(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    // Capture positions so tracks resume where they were after the rebuild.
    for (let i = 0; i < this.deckCount; i++) {
      const m = this.models[i];
      m.pos = this.getPosition(i);
      m.speed = 0;
    }
    this.decks = [];
    this.mixCapture = null;
    this.mixCaptureSilent = null;
    this.mixCaptureListener = null;
    this.mixCaptureStop?.();
    this.mixCaptureStop = null;
    this.ctx = null;
    if (this.perf.timer) clearInterval(this.perf.timer);
    this.perf.timer = null;
    await ctx.close().catch(() => undefined);
  }

  private buildGraph(ctx: AudioContext): void {
    const quad = this.config.routing === "quad" && ctx.destination.maxChannelCount >= 4;
    if (this.config.routing === "quad" && !quad) {
      this.emit({
        type: "error",
        message: `Output device exposes ${ctx.destination.maxChannelCount} channels; 4 are needed for headphone cueing. Falling back to stereo. (macOS: Audio MIDI Setup → Configure Speakers → Multichannel → Quadraphonic → Apply, then restart the app.)`,
      });
    }

    const masterBus = ctx.createGain();
    this.masterBus = masterBus;
    this.noise = null; // nodes of a previous context are gone
    const cueBus = ctx.createGain();
    this.cueBus = cueBus;
    this.masterGain = ctx.createGain();
    this.masterMeter = ctx.createAnalyser();
    this.masterMeter.fftSize = 1024;
    masterBus.connect(this.masterGain);
    this.masterGain.connect(this.masterMeter);
    // Clip guard on the speaker output (the meter above reads the unprotected peak).
    const guardIn = ctx.createGain();
    guardIn.gain.value = 1 / CLIP_RANGE;
    const shaper = ctx.createWaveShaper();
    shaper.oversample = "none"; // no added latency
    shaper.curve = this.clipGuardOn ? CLIP_CURVE : null;
    const guardOut = ctx.createGain();
    guardOut.gain.value = CLIP_RANGE;
    this.masterGain.connect(guardIn).connect(shaper).connect(guardOut);
    this.clipShaper = shaper;
    this.guardOut = guardOut;

    // A permanently connected, silent-pulled tap after the clip guard. It costs only the worklet pass-through
    // while idle and records the exact speaker mix; the separate cue bus never reaches it.
    this.mixCapture = new AudioWorkletNode(ctx, "dbdj-mix-capture", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
    this.mixCaptureSilent = ctx.createGain();
    this.mixCaptureSilent.gain.value = 0;
    guardOut.connect(this.mixCapture).connect(this.mixCaptureSilent).connect(ctx.destination);
    this.mixCapture.port.onmessage = (event: MessageEvent<{ type: string; data?: Float32Array; frame?: number }>) => {
      if (event.data.type === "chunk" && event.data.data) this.mixCaptureListener?.(event.data.data, event.data.frame ?? 0);
      if (event.data.type === "stopped") { this.mixCaptureStop?.(); this.mixCaptureStop = null; }
    };

    // Host speaker gate (and optional delay): everything that reaches the physical speakers passes here, while the
    // recorder tap above and the remote-audio taps read the mix BEFORE it. Headphone cue (quad 3/4) is not on it.
    const hostGate = ctx.createGain();
    hostGate.gain.value = this.hostOut.muted ? 0 : 1;
    guardOut.connect(hostGate);
    this.hostGate = hostGate;
    this.hostDelay = null;
    this.remoteCue = null;

    if (quad) {
      const dest = ctx.destination;
      dest.channelCount = 4;
      dest.channelCountMode = "explicit";
      dest.channelInterpretation = "discrete";
      const merger = ctx.createChannelMerger(4);
      const mSplit = ctx.createChannelSplitter(2);
      this.hostSink = mSplit;
      mSplit.connect(merger, 0, 0);
      mSplit.connect(merger, 1, 1);

      this.headCue = ctx.createGain();
      this.headMaster = ctx.createGain();
      this.headLevel = ctx.createGain();
      cueBus.connect(this.headCue);
      this.masterGain.connect(this.headMaster);
      this.headCue.connect(this.headLevel);
      this.headMaster.connect(this.headLevel);
      const hSplit = ctx.createChannelSplitter(2);
      this.headLevel.connect(hSplit);
      hSplit.connect(merger, 0, 2);
      hSplit.connect(merger, 1, 3);
      merger.connect(dest);
    } else {
      this.headCue = this.headMaster = this.headLevel = null;
      this.hostSink = ctx.destination;
    }
    this.wireHostOutput();

    this.decks = [];
    for (let i = 0; i < this.deckCount; i++) {
      // Output 0 = deck audio; outputs 1/2 = per-stem sends for FX units 1/2.
      const node = new AudioWorkletNode(ctx, "dbdj-deck", {
        numberOfInputs: 0,
        numberOfOutputs: 3,
        outputChannelCount: [2, 2, 2],
      });
      const trim = ctx.createGain();
      const eqLow = ctx.createBiquadFilter();
      eqLow.type = "lowshelf";
      eqLow.frequency.value = EQ_LOW_HZ;
      const eqMid = ctx.createBiquadFilter();
      eqMid.type = "peaking";
      eqMid.frequency.value = EQ_MID_HZ;
      eqMid.Q.value = 0.7;
      const eqHigh = ctx.createBiquadFilter();
      eqHigh.type = "highshelf";
      eqHigh.frequency.value = EQ_HIGH_HZ;
      const hpf = ctx.createBiquadFilter();
      hpf.type = "highpass";
      hpf.frequency.value = 10;
      hpf.Q.value = 1;
      const lpf = ctx.createBiquadFilter();
      lpf.type = "lowpass";
      lpf.frequency.value = Math.min(20000, ctx.sampleRate / 2 - 100);
      lpf.Q.value = 1;
      const out = ctx.createGain();
      const pfl = ctx.createGain();
      pfl.gain.value = 0;
      const meter = ctx.createAnalyser();
      meter.fftSize = 1024;

      node.connect(trim).connect(eqLow).connect(eqMid).connect(eqHigh).connect(hpf).connect(lpf);
      const dry = ctx.createGain();
      const post = ctx.createGain();
      lpf.connect(dry).connect(post);
      // Two units × three slots; effects are only built once a slot is used.
      const fx = [0, 1].map((u) => [0, 1, 2].map(() => new FxSlot(ctx, lpf, post, { node, output: u + 1 })));
      // Pan: a balance on the two channels (never sums them). A mono source is up-mixed to both sides first.
      post.channelCount = 2;
      post.channelCountMode = "explicit";
      post.channelInterpretation = "speakers";
      const split = ctx.createChannelSplitter(2);
      const merge = ctx.createChannelMerger(2);
      const panL = ctx.createGain();
      const panR = ctx.createGain();
      post.connect(split);
      split.connect(panL, 0);
      split.connect(panR, 1);
      panL.connect(merge, 0, 0);
      panR.connect(merge, 0, 1);
      merge.connect(out).connect(meter);
      out.connect(masterBus);
      post.connect(pfl).connect(cueBus);

      const g: DeckGraph = { node, trim, eqLow, eqMid, eqHigh, hpf, lpf, dry, post, fx, out, pfl, meter, panL, panR };
      node.port.onmessage = (e: MessageEvent<WorkletReport>) => this.onWorkletMessage(i, e.data);
      this.decks.push(g);
      this.restoreDeck(i);
    }
    this.applyMaster();
    this.applyFx();
  }

  /** Re-send deck state to a freshly built worklet (after start or reconfigure). */
  private restoreDeck(i: number): void {
    const m = this.models[i];
    if (m.dsp) this.applyChannel(i, m.dsp);
    this.post(i, { type: "rate", rate: m.rate });
    this.post(i, { type: "keylock", on: m.keylock });
    if (m.pitchShift) this.post(i, { type: "pitch", factor: 2 ** (m.pitchShift / 12) });
    if (m.buffer) {
      this.sendBuffer(i, m.buffer);
      this.post(i, { type: "seek", seconds: m.pos, seq: ++m.seq });
      if (m.loop) this.post(i, { type: "loop", start: m.loop.start, end: m.loop.end });
      if (m.playing) this.post(i, { type: "play", playing: true, seq: ++m.seq });
    }
  }

  // ─────────────────────────── status ───────────────────────────

  getStatus(): AudioStatus {
    const ctx = this.ctx;
    if (!ctx) {
      return {
        backend: "Web Audio",
        state: this.lastError ? "error" : "idle",
        sampleRate: 0,
        baseLatency: 0,
        outputLatency: 0,
        maxOutputChannels: 0,
        routing: this.config.routing,
        outputDeviceId: this.config.outputDeviceId,
        error: this.lastError,
      };
    }
    return {
      backend: "Web Audio (AudioWorklet)",
      state: ctx.state === "running" ? "running" : ctx.state === "suspended" ? "suspended" : "closed",
      sampleRate: ctx.sampleRate,
      baseLatency: ctx.baseLatency ?? 0,
      outputLatency: ctx.outputLatency ?? 0,
      maxOutputChannels: ctx.destination.maxChannelCount,
      routing: this.config.routing === "quad" && ctx.destination.maxChannelCount >= 4 ? "quad" : "stereo",
      outputDeviceId: this.config.outputDeviceId,
      error: this.lastError,
    };
  }

  getConfig(): AudioConfig {
    return { ...this.config };
  }

  async listOutputDevices(): Promise<OutputDevice[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [{ id: "default", label: "System default" }];
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outs = devices
      .filter((d) => d.kind === "audiooutput")
      .map((d, i) => ({ id: d.deviceId || "default", label: d.label || `Output ${i + 1}` }));
    if (!outs.some((d) => d.id === "default")) outs.unshift({ id: "default", label: "System default" });
    return outs;
  }

  on(listener: (e: AudioEngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(e: AudioEngineEvent): void {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch (err) {
        console.error("[audio] listener threw", err);
      }
    }
  }

  private emitStatus(): void {
    this.emit({ type: "status", status: this.getStatus() });
  }

  private fail(message: string): void {
    this.lastError = message;
    this.emit({ type: "error", message });
    this.emitStatus();
  }

  // ─────────────────────────── decks ───────────────────────────

  async decode(bytes: ArrayBuffer): Promise<DecodedAudio> {
    if (!this.ctx) await this.start();
    const ctx = this.ctx;
    if (!ctx) throw new Error("Audio engine is not running");
    // Chromium can't decode AIFF; rewrite it as WAV first.
    const input = (isAiff(bytes) && aiffToWav(bytes)) || bytes;
    // decodeAudioData detaches its input, so keep the bytes for the fallback decoder.
    const spare = this.decodeFallback && input === bytes ? bytes.slice(0) : null;
    let buffer: AudioBuffer;
    try {
      buffer = await ctx.decodeAudioData(input);
    } catch (err) {
      const wav = spare && (await this.decodeFallback!(spare).catch(() => null));
      if (!wav) throw err;
      buffer = await ctx.decodeAudioData(wav);
    }
    return { duration: buffer.duration, sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels, handle: buffer };
  }

  /**
   * Converter for formats Chromium can't decode (e.g. Apple Lossless on macOS): given the file's
   * bytes, returns them as WAV, or null. Only tried after decodeAudioData has failed.
   */
  private decodeFallback: ((bytes: ArrayBuffer) => Promise<ArrayBuffer | null>) | null = null;
  setDecodeFallback(fn: ((bytes: ArrayBuffer) => Promise<ArrayBuffer | null>) | null): void {
    this.decodeFallback = fn;
  }

  loadDeck(deck: number, audio: DecodedAudio): void {
    const m = this.models[deck];
    const buffer = audio.handle as AudioBuffer;
    m.buffer = buffer;
    m.playing = false;
    m.scratching = false;
    m.loop = null;
    m.stemsLoaded = false;
    m.stemsReady = false;
    m.pos = 0;
    m.speed = 0;
    m.time = this.now();
    this.sendBuffer(deck, buffer);
  }

  private sendBuffer(deck: number, buffer: AudioBuffer): void {
    const m = this.models[deck];
    const channels: Float32Array[] = [];
    for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) channels.push(buffer.getChannelData(c).slice());
    const g = this.decks[deck];
    if (!g) return;
    g.node.port.postMessage(
      { type: "load", channels, srcRate: buffer.sampleRate, seq: ++m.seq },
      channels.map((c) => c.buffer),
    );
  }

  unloadDeck(deck: number): void {
    const m = this.models[deck];
    m.buffer = null;
    m.loop = null;
    m.playing = false;
    m.pos = 0;
    m.speed = 0;
    this.post(deck, { type: "unload", seq: ++m.seq });
  }

  setPlaying(deck: number, playing: boolean): void {
    const m = this.models[deck];
    this.freeze(deck);
    m.playing = playing;
    if (playing) {
      // A user gesture is the safest opportunity to recover a browser/Electron
      // AudioContext suspended by the OS or an output-device change.
      void this.start().catch((error) => this.fail(`Could not resume audio output: ${String(error)}`));
      if (!m.scratching) m.speed = m.rate;
    } else if (!m.scratching) {
      // Stop UI/playhead extrapolation immediately. The worklet performs its
      // short click-free fade independently before reporting its final frame.
      m.speed = 0;
    }
    this.post(deck, { type: "play", playing, seq: ++m.seq });
  }

  seek(deck: number, seconds: number): void {
    const m = this.models[deck];
    this.freeze(deck);
    m.pos = Math.max(0, seconds);
    this.post(deck, { type: "seek", seconds: m.pos, seq: ++m.seq });
  }

  setRate(deck: number, rate: number): void {
    this.models[deck].rate = rate;
    this.post(deck, { type: "rate", rate });
  }

  setKeylock(deck: number, on: boolean): void {
    this.models[deck].keylock = on;
    this.post(deck, { type: "keylock", on });
  }

  setPitchShift(deck: number, semitones: number): void {
    const s = Math.max(-24, Math.min(24, Number.isFinite(semitones) ? semitones : 0));
    this.models[deck].pitchShift = s;
    this.post(deck, { type: "pitch", factor: 2 ** (s / 12) });
  }

  setMotion(deck: number, mode: "reverse" | "brake" | "tape" | null): void {
    this.post(deck, { type: "motion", mode });
  }

  /** Master-bus noise (Launchpad Live FX noise riser): built on first use, capped well below full scale. */
  setNoise(level: number, cutoffHz: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterBus) return;
    const on = level > 0.001;
    if (!this.noise) {
      if (!on) return;
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.Q.value = 0.7;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(hp).connect(gain).connect(this.masterBus);
      src.start();
      this.noise = { src, hp, gain };
    }
    const t = ctx.currentTime;
    this.noise.hp.frequency.setTargetAtTime(Math.max(200, Math.min(12000, cutoffHz)), t, 0.05);
    this.noise.gain.gain.setTargetAtTime(on ? Math.min(1, level) * 0.3 : 0, t, 0.06);
  }

  setLoop(deck: number, loop: { start: number; end: number } | null): void {
    const m = this.models[deck];
    this.freeze(deck);
    m.loop = loop;
    this.post(deck, { type: "loop", start: loop ? loop.start : null, end: loop ? loop.end : 0 });
  }

  nudge(deck: number, rateOffset: number): void {
    this.post(deck, { type: "nudge", offset: rateOffset });
  }

  setScratching(deck: number, active: boolean): void {
    const m = this.models[deck];
    this.freeze(deck);
    m.scratching = active;
    m.speed = active ? 0 : m.playing ? m.rate : 0;
    this.post(deck, { type: "scratch", active, seq: ++m.seq });
  }

  scratchMove(deck: number, seconds: number): void {
    this.post(deck, { type: "scratchMove", seconds });
  }

  getPosition(deck: number): number {
    const m = this.models[deck];
    if (!m.buffer) return 0;
    let p = m.pos + m.speed * (this.now() - m.time);
    // Between worklet reports, extrapolate around an active loop instead of running past its end.
    const lp = m.loop;
    if (lp && m.speed > 0 && m.pos < lp.end && p >= lp.end && lp.end > lp.start) p = lp.start + ((p - lp.start) % (lp.end - lp.start));
    return Math.max(0, Math.min(m.buffer.duration, p));
  }

  /** Snapshot the extrapolated position so a local state change starts from the right place. */
  private freeze(deck: number): void {
    const m = this.models[deck];
    m.pos = this.getPosition(deck);
    m.time = this.now();
  }

  /** Audible audio-context time (s) for scheduling, or null before the context exists. */
  contextNow(): number | null {
    return this.ctx ? this.now() : null;
  }

  /** How far the renderer works ahead of what is heard (s). */
  renderAhead(): number {
    const ctx = this.ctx;
    if (!ctx) return 0;
    return Math.max(0, ctx.currentTime - this.now());
  }

  /** Audible context time (what is coming out of the speakers now). */
  private now(): number {
    const ctx = this.ctx;
    if (!ctx) return 0;
    return audibleTime(ctx.currentTime, ctx.getOutputTimestamp?.(), ctx.outputLatency, ctx.baseLatency);
  }

  private onWorkletMessage(deck: number, msg: WorkletReport): void {
    const m = this.models[deck];
    if (msg.seq !== m.seq) return; // stale: a newer local command has not been processed yet
    if (msg.type === "pos") {
      m.stemsReady = !!msg.stemsReady;
      m.pos = msg.seconds;
      m.speed = msg.speed;
      m.time = msg.time;
    } else if (msg.type === "ended") {
      m.playing = false;
      m.speed = 0;
      this.emit({ type: "ended", deck });
    }
  }

  private post(deck: number, msg: Record<string, unknown>): void {
    this.decks[deck]?.node.port.postMessage(msg);
  }

  // ─────────────────────────── mixer ───────────────────────────

  setChannel(deck: number, dsp: ChannelDsp): void {
    this.models[deck].dsp = dsp;
    this.applyChannel(deck, dsp);
  }

  private applyChannel(deck: number, dsp: ChannelDsp): void {
    const g = this.decks[deck];
    const ctx = this.ctx;
    if (!g || !ctx) return;
    const t = ctx.currentTime;
    const set = (p: AudioParam, v: number) => p.setTargetAtTime(v, t, PARAM_SMOOTH_S);
    set(g.trim.gain, dsp.trimGain);
    set(g.eqLow.gain, dsp.eqLowDb);
    set(g.eqMid.gain, dsp.eqMidDb);
    set(g.eqHigh.gain, dsp.eqHighDb);
    set(g.hpf.frequency, dsp.filter.highpassHz);
    set(g.lpf.frequency, Math.min(dsp.filter.lowpassHz, ctx.sampleRate / 2 - 100));
    set(g.out.gain, dsp.outputGain);
    set(g.pfl.gain, dsp.pfl ? 1 : 0);
    set(g.panL.gain, dsp.panL ?? 1);
    set(g.panR.gain, dsp.panR ?? 1);
  }

  // ─────────────────────────── STEMS ───────────────────────────

  stemsInit(deck: number, info: { stride: number; regions: number; rate: number }): void {
    const m = this.models[deck];
    m.stemsLoaded = true;
    m.stemsReady = false;
    this.post(deck, { type: "stemsInit", ...info });
    this.post(deck, { type: "stemsMix", ...m.stemsMix });
    this.applyFx();
  }

  stemsRegion(deck: number, region: number, data: Int16Array): void {
    // Transferred (zero-copy): the audio thread never allocates or copies large buffers.
    this.decks[deck]?.node.port.postMessage({ type: "stemsRegion", region, data }, [data.buffer]);
  }

  stemsMix(deck: number, enabled: boolean, gains: number[], schedule: readonly StemMixPoint[] = []): void {
    const sched = schedule.map((p) => ({ at: p.at, enabled: p.enabled, gains: p.gains.slice(0, 4) }));
    this.models[deck].stemsMix = { enabled, gains: gains.slice(0, 4), schedule: sched };
    this.post(deck, { type: "stemsMix", enabled, gains: gains.slice(0, 4), schedule: sched });
  }

  stemsClear(deck: number): void {
    const m = this.models[deck];
    m.stemsLoaded = false;
    m.stemsReady = false;
    this.post(deck, { type: "stemsClear" });
    this.applyFx();
  }

  stemsReadyAtPlayhead(deck: number): boolean {
    return this.models[deck]?.stemsReady ?? false;
  }

  setFx(unit: number, fx: FxDsp): void {
    this.fxDsp[unit] = fx;
    this.applyFx();
  }

  private applyFx(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.decks.forEach((g, deck) => {
      let dryCut = 0;
      this.fxDsp.forEach((fx, unit) => {
        const slots = g.fx[unit];
        if (!fx || !slots) return;
        let stemSend = false;
        fx.slots.forEach((s, k) => {
          const slot = slots[k];
          if (!slot) return;
          const active = s.enabled && !!fx.decks[deck];
          const useStems = !!fx.stemMask && !INSERT_TYPES.has(s.type) && this.models[deck].stemsLoaded;
          const params = { type: s.type, mix: fx.mix, param: s.param, timeSec: fx.timeSec };
          slot.update(params, active, useStems);
          if (active && useStems) stemSend = true;
          dryCut += slot.dryReduction(params, active);
        });
        g.node.port.postMessage({ type: "stemsFx", unit, mask: stemSend ? fx.stemMask : [0, 0, 0, 0] });
      });
      g.dry.gain.setTargetAtTime(Math.max(0, 1 - dryCut), ctx.currentTime, 0.02);
    });
  }

  setMaster(dsp: MasterDsp): void {
    this.masterDsp = dsp;
    this.applyMaster();
  }

  /** Start the post-master, post-clip-guard stereo recorder tap. Headphone cue is structurally excluded. */
  startMasterCapture(listener: (data: Float32Array, firstFrame: number) => void): void {
    if (!this.mixCapture || !this.ctx) throw new Error("Master recording is unavailable until the audio engine is running");
    if (this.mixCaptureListener) throw new Error("A master recording is already active");
    this.mixCaptureListener = listener;
    this.mixCapture.port.postMessage({ type: "start" });
  }
  pauseMasterCapture(): void { this.mixCapture?.port.postMessage({ type: "pause" }); }
  resumeMasterCapture(): void { this.mixCapture?.port.postMessage({ type: "resume" }); }
  stopMasterCapture(): Promise<void> {
    if (!this.mixCapture || !this.mixCaptureListener) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.mixCaptureListener = null; this.mixCaptureStop = null; resolve(); }, 1000);
      this.mixCaptureStop = () => { clearTimeout(timer); this.mixCaptureListener = null; resolve(); };
      this.mixCapture!.port.postMessage({ type: "stop" });
    });
  }

  private applyMaster(): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    const d = this.masterDsp;
    this.masterGain.gain.setTargetAtTime(d.masterGain, t, PARAM_SMOOTH_S);
    this.headCue?.gain.setTargetAtTime(d.headCueGain, t, PARAM_SMOOTH_S);
    this.headMaster?.gain.setTargetAtTime(d.headMasterGain, t, PARAM_SMOOTH_S);
    this.headLevel?.gain.setTargetAtTime(d.headphoneGain, t, PARAM_SMOOTH_S);
    const rc = this.remoteCue;
    if (rc && rc.ctx === ctx) { rc.cue.gain.setTargetAtTime(d.headCueGain, t, PARAM_SMOOTH_S); rc.master.gain.setTargetAtTime(d.headMasterGain, t, PARAM_SMOOTH_S); }
  }

  // ─────────────────────── Remote Audio Output (R2A) ───────────────────────

  /** (Re)connects gate → [delay] → speakers. The delay node exists in the path only while a delay is set. */
  private wireHostOutput(): void {
    const ctx = this.ctx, gate = this.hostGate, sink = this.hostSink;
    if (!ctx || !gate || !sink) return;
    gate.disconnect();
    if (this.hostOut.delayMs > 0) {
      if (!this.hostDelay) this.hostDelay = ctx.createDelay(1);
      this.hostDelay.delayTime.value = this.hostOut.delayMs / 1000;
      gate.connect(this.hostDelay);
      this.hostDelay.connect(sink);
    } else {
      try { this.hostDelay?.disconnect(); } catch { /* not connected */ }
      gate.connect(sink);
    }
  }

  /**
   * Mute and/or delay the HOST speaker output only. The streaming taps, the master recorder, the meters, sound-to-
   * light analysis and the headphone cue are unaffected. delayMs = 0 removes the delay node from the path entirely.
   */
  setHostOutput(o: { muted: boolean; delayMs: number }): void {
    const delayMs = Math.max(0, Math.min(1000, Math.round(o.delayMs)));
    const rewire = (delayMs > 0) !== (this.hostOut.delayMs > 0);
    this.hostOut = { muted: o.muted, delayMs };
    const ctx = this.ctx;
    if (!ctx || !this.hostGate) return;
    this.hostGate.gain.setTargetAtTime(o.muted ? 0 : 1, ctx.currentTime, 0.015);
    if (rewire) this.wireHostOutput();
    else if (this.hostDelay && delayMs > 0) this.hostDelay.delayTime.setTargetAtTime(delayMs / 1000, ctx.currentTime, 0.05);
  }

  /**
   * A node carrying one stream source, for the remote-audio sender to connect (and later disconnect) its own
   * per-listener chain to. master = exactly what the speakers receive (post master gain and clip guard); cue =
   * the headphone mix (cue bus + master by the cue/master knob, WITHOUT the host headphone level); deck = after
   * EQ/filter/FX and before the channel fader. Costs nothing until something is connected to the returned node.
   */
  getRemoteTap(source: "master" | "cue" | number): { context: AudioContext; node: AudioNode } | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    if (source === "master") return this.guardOut ? { context: ctx, node: this.guardOut } : null;
    if (typeof source === "number") { const g = this.decks[source]; return g ? { context: ctx, node: g.post } : null; }
    if (!this.cueBus || !this.masterGain) return null;
    if (!this.remoteCue || this.remoteCue.ctx !== ctx) {
      const sum = ctx.createGain(), cue = ctx.createGain(), master = ctx.createGain();
      cue.gain.value = this.masterDsp.headCueGain; master.gain.value = this.masterDsp.headMasterGain;
      this.cueBus.connect(cue).connect(sum);
      this.masterGain.connect(master).connect(sum);
      this.remoteCue = { ctx, sum, cue, master };
    }
    return { context: ctx, node: this.remoteCue.sum };
  }

  private taps = new Map<string, AnalyserNode>();

  /**
   * Analyser on the master mix, a deck (after EQ/filter/FX, before the channel fader) or a studio bus
   * ("studio" = Sampler + Production Studio, which share one bus; "looper") for sound-to-light and
   * music-reactive lighting. Created on first use; recreated after an audio rebuild. Costs nothing on
   * the audio thread beyond a buffer copy. A studio bus has no tap until that source has been opened.
   */
  getAnalysisTap(source: "master" | number | StudioBus): AnalyserNode | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const key = String(source);
    const existing = this.taps.get(key);
    if (existing && existing.context === ctx) return existing;
    const bus = typeof source === "string" && source !== "master" ? this.studioBuses.get(source) : undefined;
    const node = source === "master" ? this.masterGain : typeof source === "number" ? this.decks[source]?.post : bus && bus.sum.context === ctx ? bus.sum : null;
    if (!node) return null;
    const a = ctx.createAnalyser();
    a.fftSize = 2048;
    a.smoothingTimeConstant = 0;
    node.connect(a);
    this.taps.set(key, a);
    return a;
  }

  private levelsCache: { at: number; value: { channels: number[]; master: number; buses: Partial<Record<StudioBus, number>> } } | null = null;

  /** Peak levels; cached for a few ms so many meters/badges in one frame cost one analyser read each. */
  getLevels(): { channels: number[]; master: number; buses: Partial<Record<StudioBus, number>> } {
    const now = performance.now();
    if (this.levelsCache && now - this.levelsCache.at < 8) return this.levelsCache.value;
    const value = this.readLevels();
    this.levelsCache = { at: now, value };
    return value;
  }

  private readLevels(): { channels: number[]; master: number; buses: Partial<Record<StudioBus, number>> } {
    const peak = (a: AnalyserNode | null | undefined): number => {
      if (!a) return 0;
      const buf = this.meterBuf.length === a.fftSize ? this.meterBuf : (this.meterBuf = new Float32Array(a.fftSize));
      a.getFloatTimeDomainData(buf);
      let p = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = Math.abs(buf[i]);
        if (v > p) p = v;
      }
      return p;
    };
    const master = peak(this.masterMeter);
    const inClip = master > CLIP_KNEE;
    if (inClip && !this.perf.inClip) this.perf.clipEpisodes++;
    this.perf.inClip = inClip;
    const buses: Partial<Record<StudioBus, number>> = {};
    for (const [tag, b] of this.studioBuses) if (b.sum.context === this.ctx) buses[tag] = peak(b.meter);
    return { channels: this.decks.map((g) => peak(g.meter)), master, buses };
  }

  // ─────────────────────────── protection & diagnostics ───────────────────────────

  /** Master clip protection on/off (on by default; off = the output hard-clips like before). */
  setClipGuard(on: boolean): void {
    this.clipGuardOn = on;
    if (this.clipShaper) this.clipShaper.curve = on ? CLIP_CURVE : null;
  }

  getPerformance(): AudioPerformance {
    const ctx = this.ctx as (AudioContext & { playbackStats?: { underrunEvents?: number; underrunDuration?: number; totalDuration?: number } }) | null;
    const ps = ctx?.playbackStats;
    return {
      renderCapacity: this.perf.capacity,
      playbackStats: ps && typeof ps.underrunEvents === "number"
        ? { underrunEvents: ps.underrunEvents, underrunDurationMs: (ps.underrunDuration ?? 0) * 1000, totalDurationS: ps.totalDuration ?? 0 }
        : null,
      clockStalls: this.perf.stalls,
      clockStallMs: Math.round(this.perf.stallMs),
      monitoredS: this.perf.since ? Math.round((performance.now() - this.perf.since) / 1000) : 0,
      clipGuard: this.clipGuardOn,
      clipGuardEpisodes: this.perf.clipEpisodes,
    };
  }

  private startPerf(ctx: AudioContext): void {
    type Capacity = EventTarget & { start?: (o: { updateInterval: number }) => void };
    const rc = (ctx as AudioContext & { renderCapacity?: Capacity }).renderCapacity;
    if (rc && typeof rc.start === "function") {
      try {
        rc.addEventListener("update", (e) => {
          const u = e as Event & { averageLoad?: number; peakLoad?: number; underrunRatio?: number };
          this.perf.capacity = { averageLoad: u.averageLoad ?? 0, peakLoad: u.peakLoad ?? 0, underrunRatio: u.underrunRatio ?? 0 };
        });
        rc.start({ updateInterval: 1 });
      } catch {
        /* not available in this runtime */
      }
    }
    if (this.perf.timer) clearInterval(this.perf.timer);
    this.perf.lastWall = 0;
    this.perf.since = this.perf.since || performance.now();
    this.perf.timer = setInterval(() => {
      if (this.ctx !== ctx) return;
      const wall = performance.now() / 1000;
      const audio = ctx.currentTime;
      if (ctx.state === "running" && this.perf.lastWall) {
        // The audio clock counts rendered frames; if rendering starves, it falls behind the wall clock.
        const lag = wall - this.perf.lastWall - (audio - this.perf.lastAudio);
        if (lag > 0.03) {
          this.perf.stalls++;
          this.perf.stallMs += lag * 1000;
        }
      }
      if (ctx.state === "running") {
        this.perf.lastWall = wall;
        this.perf.lastAudio = audio;
      } else this.perf.lastWall = 0;
    }, 2000);
  }
}
