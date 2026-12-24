/**
 * Desktop Remote: listening to the master. One or two WebRTC streams (master mix, headphone cue mix) are received here,
 * played on a local output device of this computer's choosing, and measured. The master stays the only thing that
 * generates and outputs programme audio; this class only receives a copy and can be stopped, muted or fail at any time
 * without any effect on the master.
 *
 * Honest limits: the latency figure is an *estimate* built from measured parts (network round trip, jitter buffer,
 * packet time, a fixed pipeline allowance). It is not an acoustic measurement; DR5 measures that with two real computers.
 */
import { Emitter } from "../../core/events";
import { QUALITY_PRESETS, estimateLatencyMs, limitCandidates, shapeOpusSdp, type AudioClientMsg, type AudioQuality, type AudioServerMsg } from "../../remote/audio";
import { DistError } from "../contracts";
import type { RemoteLink } from "../live/client";
import type { AudioStatus, DesktopSource, StreamId } from "./ops";

export type MonitorMode = "off" | "master" | "cue" | "both";
export type StreamStatus = "idle" | "starting" | "live" | "buffering" | "reconnecting" | "error";
export interface BufferConfig { quality: AudioQuality; /** Receiver jitter-buffer target in ms (0 = browser default). */ targetMs: number }
export const BUFFER_PRESETS: Record<"low" | "balanced" | "safe", BufferConfig & { label: string; hint: string }> = {
  low: { label: "Low delay", quality: "low", targetMs: 20, hint: "Least delay; most likely to crackle on Wi-Fi." },
  balanced: { label: "Balanced", quality: "balanced", targetMs: 60, hint: "A good default for a wired or good Wi-Fi network." },
  safe: { label: "Safe", quality: "high", targetMs: 200, hint: "Most resilient on poor Wi-Fi; the most delay." },
};

export interface StreamStats {
  rttMs: number | null; jitterBufferMs: number | null; lossPct: number; concealedPct: number; kbps: number; avgKbps: number; bytes: number; packetsLost: number;
  /** Times the stream stopped delivering (no new bytes for 2 polls) or the decoder had to conceal missing audio. */
  underruns: number; dropouts: number; latencyMs: number | null; level: number | null;
}
export interface StreamView { id: StreamId; source: DesktopSource; status: StreamStatus; error: string | null; stats: StreamStats; since: number | null; attempts: number }
export interface MonitorState {
  mode: MonitorMode; volume: number; muted: boolean; outputId: string; outputs: { id: string; label: string }[]; canPickOutput: boolean;
  buffer: BufferConfig; bufferPreset: keyof typeof BUFFER_PRESETS | "custom";
  available: AudioStatus | null; streams: StreamView[]; reason: string | null;
}

const emptyStats = (): StreamStats => ({ rttMs: null, jitterBufferMs: null, lossPct: 0, concealedPct: 0, kbps: 0, avgKbps: 0, bytes: 0, packetsLost: 0, underruns: 0, dropouts: 0, latencyMs: null, level: null });
const GATHER_MS = 1500, POLL_MS = 2000, STATUS_MS = 3000, MAX_TRIES = 6;

export interface MonitorEnv {
  createPeer(): RTCPeerConnection;
  createElement(): HTMLAudioElement;
  now(): number;
  enumerate(): Promise<MediaDeviceInfo[]>;
}
const realEnv = (): MonitorEnv => ({
  createPeer: () => new RTCPeerConnection({ iceServers: [], bundlePolicy: "max-bundle", rtcpMuxPolicy: "require" }),
  createElement: () => { const el = document.createElement("audio"); el.autoplay = false; el.style.display = "none"; document.body.appendChild(el); return el; },
  now: () => performance.now(),
  enumerate: () => navigator.mediaDevices.enumerateDevices(),
});

class Stream {
  status: StreamStatus = "idle"; error: string | null = null; stats = emptyStats(); since: number | null = null; attempts = 0;
  pc: RTCPeerConnection | null = null; el: HTMLAudioElement | null = null;
  gen = 0; want = false;
  private retry: ReturnType<typeof setTimeout> | null = null; private poll: ReturnType<typeof setInterval> | null = null;
  private lastBytes = 0; private lastAt = 0; private stalled = 0; private firstAt = 0; private lastConcealEvents = 0; private lastLost = 0;
  constructor(readonly id: StreamId, public source: DesktopSource, private owner: RemoteMonitor, private env: MonitorEnv) {}

  view(): StreamView { return { id: this.id, source: this.source, status: this.status, error: this.error, stats: { ...this.stats }, since: this.since, attempts: this.attempts }; }
  private set(p: Partial<Pick<Stream, "status" | "error">>) { Object.assign(this, p); this.owner.changed(); }

  async start(): Promise<void> {
    this.want = true; this.attempts = 0; this.error = null;
    await this.connect();
  }

  stop(tellMaster: boolean): void {
    this.want = false;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    this.closePc();
    if (this.el) { this.el.pause(); this.el.srcObject = null; this.el.remove(); this.el = null; }
    if (tellMaster) void this.owner.signal(this.id, { op: "leave" }).catch(() => undefined);
    this.stats = emptyStats(); this.since = null; this.set({ status: "idle", error: null });
  }

  schedule(ms: number): void { if (this.retry) clearTimeout(this.retry); this.retry = setTimeout(() => { this.retry = null; void this.connect(); }, ms); }

  private closePc(): void {
    if (this.poll) clearInterval(this.poll); this.poll = null;
    const pc = this.pc; this.pc = null; this.gen++;
    if (pc) { pc.ontrack = null; pc.onconnectionstatechange = null; try { pc.close(); } catch { /* closed */ } }
  }

  private async connect(): Promise<void> {
    if (!this.want) return;
    if (!this.owner.linkLive()) { this.set({ status: "reconnecting", error: "Waiting for the connection to the master" }); return; }
    this.closePc();
    const gen = ++this.gen; const buf = this.owner.state().buffer; const preset = QUALITY_PRESETS[buf.quality];
    this.set({ status: this.attempts ? "reconnecting" : "starting" });
    try {
      const pc = this.env.createPeer(); this.pc = pc;
      pc.addTransceiver("audio", { direction: "recvonly" });
      pc.ontrack = (e) => this.onTrack(e, gen);
      pc.onconnectionstatechange = () => this.onPcState(pc, gen);
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise<void>((resolve) => {
        if (pc.iceGatheringState === "complete") return resolve();
        const t = setTimeout(resolve, GATHER_MS);
        pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); resolve(); } });
      });
      if (gen !== this.gen || !this.want) return;
      const sdp = limitCandidates(shapeOpusSdp(pc.localDescription!.sdp, preset), 4);
      const replies = await this.owner.signal(this.id, { op: "offer", sdp, source: this.source, quality: buf.quality });
      if (gen !== this.gen || !this.want) return;
      for (const r of replies) await this.onServer(r, pc, gen);
      if (!replies.length) throw new Error("no answer from the master");
    } catch (e) { this.failed(e, gen); }
  }

  private async onServer(a: AudioServerMsg, pc: RTCPeerConnection, gen: number): Promise<void> {
    if (a.op === "answer") { await pc.setRemoteDescription({ type: "answer", sdp: a.sdp }); return; }
    if (a.op === "error") {
      // "failed" may be transient; everything else (off, not allowed, busy) will not fix itself.
      if (a.code === "failed") throw new Error(a.reason);
      this.want = false; this.closePc();
      this.set({ status: "error", error: a.reason }); void gen; return;
    }
    if (a.op === "end") { this.closePc(); if (this.want) { this.set({ status: "reconnecting", error: a.reason }); this.schedule(800); } }
  }

  private failed(e: unknown, gen: number): void {
    if (gen !== this.gen) return;
    const de = e instanceof DistError ? e : null;
    this.closePc();
    if (de && (de.code === "forbidden" || de.code === "unknown" || de.code === "invalid")) { this.want = false; this.set({ status: "error", error: de.message }); return; }
    if (!this.want) return;
    if (++this.attempts > MAX_TRIES) { this.want = false; this.set({ status: "error", error: "Could not keep the audio stream running. Check the network and press Listen again." }); return; }
    this.set({ status: "reconnecting", error: de?.message ?? (e as Error)?.message ?? "Reconnecting" });
    this.schedule(Math.min(8000, 700 * 2 ** (this.attempts - 1)));
  }

  private onTrack(e: RTCTrackEvent, gen: number): void {
    if (gen !== this.gen) return;
    const stream = e.streams[0] ?? new MediaStream([e.track]);
    this.owner.applyBuffer(e.receiver);
    this.el ??= this.env.createElement();
    this.el.srcObject = stream;
    this.owner.applyElement(this.el);
    void this.el.play().catch(() => this.set({ status: "error", error: "This computer would not start audio playback. Press Listen again." }));
    this.firstAt = this.env.now(); this.lastBytes = 0; this.lastAt = 0; this.stalled = 0;
    if (this.poll) clearInterval(this.poll);
    this.poll = setInterval(() => void this.pollStats(gen), POLL_MS);
  }

  private onPcState(pc: RTCPeerConnection, gen: number): void {
    if (gen !== this.gen) return;
    const st = pc.connectionState;
    if (st === "connected") { this.attempts = 0; this.since ??= Date.now(); this.set({ status: "live", error: null }); }
    else if (st === "disconnected") { this.set({ status: "reconnecting" }); setTimeout(() => { if (gen === this.gen && this.pc?.connectionState !== "connected" && this.want) { this.closePc(); this.schedule(300); } }, 6000); }
    else if (st === "failed") this.failed(new Error("The audio connection failed"), gen);
  }

  async pollStats(gen: number): Promise<void> {
    const pc = this.pc; if (!pc || gen !== this.gen) return;
    try {
      const rep = await pc.getStats();
      let jb: number | null = null, concealed = 0, samples = 0, bytes = 0, lost = 0, packets = 0, rtt: number | null = null, conceal = 0, level: number | null = null;
      rep.forEach((r: Record<string, unknown> & { type: string }) => {
        if (r.type === "inbound-rtp" && r.kind === "audio") {
          const emitted = Number(r.jitterBufferEmittedCount ?? 0); if (emitted) jb = (Number(r.jitterBufferDelay ?? 0) / emitted) * 1000;
          concealed = Number(r.concealedSamples ?? 0); samples = Number(r.totalSamplesReceived ?? 0); bytes = Number(r.bytesReceived ?? 0); lost = Number(r.packetsLost ?? 0); packets = Number(r.packetsReceived ?? 0); conceal = Number(r.concealmentEvents ?? 0);
          if (typeof r.audioLevel === "number") level = r.audioLevel;
        } else if (r.type === "candidate-pair" && r.nominated && typeof r.currentRoundTripTime === "number") rtt = (r.currentRoundTripTime as number) * 1000;
      });
      const now = this.env.now(), growing = bytes > this.lastBytes;
      const kbps = this.lastAt && growing ? Math.round(((bytes - this.lastBytes) * 8) / Math.max(0.2, (now - this.lastAt) / 1000) / 1000) : growing ? this.stats.kbps : 0;
      const stalledNow = !growing && this.lastAt > 0;
      this.stalled = stalledNow ? this.stalled + 1 : 0;
      const st = this.stats;
      const underruns = st.underruns + (this.stalled === 2 ? 1 : 0) + Math.max(0, conceal - this.lastConcealEvents);
      const dropouts = st.dropouts + Math.max(0, lost - this.lastLost);
      this.lastConcealEvents = conceal; this.lastLost = lost; this.lastBytes = bytes; this.lastAt = now;
      const q = QUALITY_PRESETS[this.owner.state().buffer.quality];
      const secs = Math.max(1, (now - this.firstAt) / 1000);
      this.stats = {
        rttMs: rtt === null ? null : Math.round(rtt), jitterBufferMs: jb === null ? null : Math.round(jb), lossPct: packets + lost ? Math.round((lost / (packets + lost)) * 1000) / 10 : 0,
        concealedPct: samples ? Math.round((concealed / samples) * 1000) / 10 : 0, kbps, avgKbps: Math.round((bytes * 8) / secs / 1000), bytes, packetsLost: lost, underruns, dropouts,
        latencyMs: estimateLatencyMs({ ptime: q.ptime, rttMs: rtt, jitterMs: jb }), level,
      };
      if (this.status === "live" || this.status === "buffering") this.status = this.stalled >= 2 ? "buffering" : "live";
      this.owner.changed();
      void this.owner.signal(this.id, { op: "report", jitterMs: jb ?? 0, concealedPct: this.stats.concealedPct, playing: growing && !!this.el && !this.el.paused }).catch(() => undefined);
    } catch { /* stats are best-effort */ }
  }

  /** The master no longer lists this stream (it ended, or the master restarted): negotiate again. */
  masterLost(): void {
    if (!this.want || this.status === "starting" || this.status === "reconnecting" || this.status === "error") return;
    this.closePc(); this.set({ status: "reconnecting", error: "The master ended the stream" }); this.schedule(500);
  }
  resumeAfterLink(): void { if (this.want && (this.status === "reconnecting" || this.status === "buffering")) { this.attempts = 0; this.schedule(200); } }
}

export class RemoteMonitor extends Emitter<{ change: MonitorState }> {
  private s: MonitorState;
  private streams = new Map<StreamId, Stream>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private offConn: () => void;

  constructor(private link: RemoteLink, private env: MonitorEnv = realEnv()) {
    super();
    let saved: Partial<{ volume: number; muted: boolean; outputId: string; targetMs: number; quality: AudioQuality }> = {};
    try { saved = JSON.parse(localStorage.getItem("dbdj.remote.monitor") ?? "{}"); } catch { /* none */ }
    const b = BUFFER_PRESETS.balanced;
    this.s = {
      mode: "off", volume: typeof saved.volume === "number" ? Math.max(0, Math.min(1, saved.volume)) : 0.8, muted: saved.muted === true, outputId: typeof saved.outputId === "string" ? saved.outputId : "default",
      outputs: [], canPickOutput: typeof HTMLAudioElement !== "undefined" && "setSinkId" in HTMLAudioElement.prototype,
      buffer: { quality: saved.quality && saved.quality in QUALITY_PRESETS ? saved.quality : b.quality, targetMs: typeof saved.targetMs === "number" ? Math.max(0, Math.min(500, saved.targetMs)) : b.targetMs },
      bufferPreset: "balanced", available: null, streams: [], reason: null,
    };
    this.s.bufferPreset = this.presetOf(this.s.buffer);
    this.offConn = link.service.onConnection((c) => { if (c.status === "live") { for (const st of this.streams.values()) st.resumeAfterLink(); void this.refresh(); } });
    void this.refreshOutputs();
  }
  dispose(): void { this.offConn(); void this.setMode("off"); if (this.timer) clearInterval(this.timer); }

  state(): MonitorState { return this.s; }
  linkLive(): boolean { return this.link.isLive(); }
  private presetOf(b: BufferConfig): keyof typeof BUFFER_PRESETS | "custom" { for (const [k, p] of Object.entries(BUFFER_PRESETS)) if (p.quality === b.quality && p.targetMs === b.targetMs) return k as keyof typeof BUFFER_PRESETS; return "custom"; }

  changed(): void {
    this.s = { ...this.s, streams: [...this.streams.values()].map((x) => x.view()) };
    this.emit("change", this.s);
  }
  private save(): void { try { localStorage.setItem("dbdj.remote.monitor", JSON.stringify({ volume: this.s.volume, muted: this.s.muted, outputId: this.s.outputId, targetMs: this.s.buffer.targetMs, quality: this.s.buffer.quality })); } catch { /* best effort */ } }

  signal(stream: StreamId, msg: AudioClientMsg): Promise<AudioServerMsg[]> {
    return this.link.service.command("audio.signal", { stream, msg }).then((r) => r.replies);
  }

  /** What the master offers this device right now (and whether the master has switched monitoring on). */
  async refresh(): Promise<AudioStatus | null> {
    if (!this.link.isLive()) return this.s.available;
    try {
      const a = await this.link.service.query("audio.status", {});
      this.s = { ...this.s, available: a }; this.changed();
      for (const st of this.streams.values()) {
        const mine = a.streams.find((x) => x.stream === st.id);
        if (st.want && !mine && (st.status === "live" || st.status === "buffering")) st.masterLost();
      }
      if (this.s.mode !== "off" && !a.enabled) { this.s = { ...this.s, reason: "Audio monitoring is turned off on the master." }; void this.setMode("off", false); }
      return a;
    } catch (e) { if (e instanceof DistError && e.code === "forbidden") { this.s = { ...this.s, available: null, reason: "This device is not allowed to listen." }; this.changed(); } return null; }
  }

  async refreshOutputs(): Promise<void> {
    try { const all = await this.env.enumerate(); this.s = { ...this.s, outputs: all.filter((d) => d.kind === "audiooutput").map((d, i) => ({ id: d.deviceId, label: d.label || (d.deviceId === "default" ? "System default" : `Output ${i + 1}`) })) }; this.changed(); } catch { /* not available */ }
  }

  /** "master" and "cue" each run one stream; "both" runs two (their levels add up in the local output). A press of Listen is the user gesture that lets playback start. */
  async setMode(mode: MonitorMode, byUser = true): Promise<void> {
    this.s = { ...this.s, mode, reason: byUser ? null : this.s.reason }; this.save();
    const want: [StreamId, DesktopSource][] = mode === "master" ? [["m", "master"]] : mode === "cue" ? [["c", "cue"]] : mode === "both" ? [["m", "master"], ["c", "cue"]] : [];
    for (const [id, st] of [...this.streams]) if (!want.some(([w]) => w === id)) { st.stop(true); this.streams.delete(id); }
    if (want.length) {
      const a = await this.refresh();
      if (a && !a.enabled) { this.s = { ...this.s, mode: "off", reason: "Audio monitoring is turned off on the master (Settings → Distributed DJ)." }; this.streams.forEach((x) => x.stop(false)); this.streams.clear(); this.changed(); return; }
      if (a && want.some(([, src]) => !a.sources.includes(src))) { this.s = { ...this.s, mode: "off", reason: want.some(([, src]) => src === "cue") ? "The master has no separate headphone (cue) output, or this device may not hear it." : "This device may not listen." }; this.streams.forEach((x) => x.stop(false)); this.streams.clear(); this.changed(); return; }
    }
    for (const [id, src] of want) { let st = this.streams.get(id); if (!st) { st = new Stream(id, src, this, this.env); this.streams.set(id, st); } if (!st.want) void st.start(); }
    if (!this.timer && want.length) this.timer = setInterval(() => void this.refresh(), STATUS_MS);
    if (!want.length && this.timer) { clearInterval(this.timer); this.timer = null; }
    this.changed();
  }

  setVolume(v: number): void { this.s = { ...this.s, volume: Math.max(0, Math.min(1, v)) }; this.save(); this.applyAll(); this.changed(); }
  setMuted(m: boolean): void { this.s = { ...this.s, muted: m }; this.save(); this.applyAll(); this.changed(); }
  async setOutput(id: string): Promise<void> {
    this.s = { ...this.s, outputId: id }; this.save();
    for (const st of this.streams.values()) if (st.el) await this.applyElement(st.el);
    this.changed();
  }
  setBuffer(b: BufferConfig | keyof typeof BUFFER_PRESETS): void {
    const next = typeof b === "string" ? { quality: BUFFER_PRESETS[b].quality, targetMs: BUFFER_PRESETS[b].targetMs } : { quality: b.quality, targetMs: Math.max(0, Math.min(500, Math.round(b.targetMs))) };
    const qualityChanged = next.quality !== this.s.buffer.quality;
    this.s = { ...this.s, buffer: next, bufferPreset: this.presetOf(next) }; this.save();
    for (const st of this.streams.values()) {
      if (qualityChanged && st.want) { void st.start(); } // a new packet time needs a fresh negotiation
      else if (st.pc) for (const r of st.pc.getReceivers()) this.applyBuffer(r);
    }
    this.changed();
  }

  applyBuffer(r: RTCRtpReceiver): void { try { (r as RTCRtpReceiver & { jitterBufferTarget?: number | null }).jitterBufferTarget = this.s.buffer.targetMs || null; } catch { /* Chromium only */ } }
  async applyElement(el: HTMLAudioElement): Promise<void> {
    el.volume = this.s.volume; el.muted = this.s.muted;
    const e = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    if (e.setSinkId && this.s.outputId) { try { await e.setSinkId(this.s.outputId === "default" ? "" : this.s.outputId); } catch { this.s = { ...this.s, reason: "That output device is not available; using the default." }; } }
  }
  private applyAll(): void { for (const st of this.streams.values()) if (st.el) { st.el.volume = this.s.volume; st.el.muted = this.s.muted; } }
}
