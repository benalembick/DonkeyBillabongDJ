/**
 * Phone-side Remote Audio Output: receives the host's live Opus stream over WebRTC and plays it through whatever
 * output the device is using (speaker, wired or Bluetooth headphones; AirPlay / output pickers where the browser
 * offers them). Local volume and mute only ever change THIS device's playback, never the host's master level.
 *
 * Safari needs a user gesture before audio may play, so start() must be called from a tap/click handler: it unlocks
 * the <audio> element (and an AudioContext, for browsers that cannot set element volume) before any network step.
 */
import { QUALITY_PRESETS, estimateLatencyMs, limitCandidates, shapeOpusSdp, type AudioClientMsg, type AudioMode, type AudioPerm, type AudioQuality, type AudioServerMsg, type AudioSource } from "../audio";

export type ListenStatus = "idle" | "starting" | "live" | "buffering" | "reconnecting" | "error";
export interface ListenerState {
  avail: { enabled: boolean; perm: AudioPerm; mode: AudioMode; sources: AudioSource[]; hostMuted: boolean; defaultQuality: AudioQuality } | null;
  status: ListenStatus;
  error: string | null;
  source: AudioSource;
  quality: AudioQuality;
  volume: number;
  muted: boolean;
  hostMuted: boolean;
  jitterMs: number | null;
  rttMs: number | null;
  lossPct: number;
  latencyMs: number | null;
  /** "element" = <audio>.volume; "webaudio" = a gain node (iOS Safari ignores element.volume); "device" = hardware buttons only. */
  volumeMode: "element" | "webaudio" | "device";
  canPickOutput: boolean;
  outputs: { id: string; label: string }[];
  outputId: string;
  canAirPlay: boolean;
  /** Received bitrate (kbps), concealed-audio share, and how many times the stream ran dry this session. */
  kbps: number | null;
  concealedPct: number;
  stalls: number;
  /** The browser/OS paused our audio (call, Siri, screen lock, another app): a tap is needed to resume. */
  needsTap: boolean;
}

type Send = (m: object) => boolean;
const SILENT_WAV = (() => {
  // 0.1 s of 8 kHz mono silence: playing it inside the tap handler unlocks the element for later srcObject playback.
  const n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
  return new Blob([buf], { type: "audio/wav" });
})();

export class AudioListener {
  private s: ListenerState = {
    avail: null, status: "idle", error: null, source: "master", quality: "balanced", volume: Number(localStorage.getItem("dbdj.remote.vol") ?? 1) || 1, muted: false, hostMuted: false,
    jitterMs: null, rttMs: null, lossPct: 0, latencyMs: null, volumeMode: "element", canPickOutput: false, outputs: [], outputId: "", canAirPlay: false,
    kbps: null, concealedPct: 0, stalls: 0, needsTap: false,
  };
  private subs = new Set<() => void>();
  private el: HTMLAudioElement | null = null;
  private pc: RTCPeerConnection | null = null;
  private actx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private srcNode: MediaStreamAudioSourceNode | null = null;
  private want = false;
  private gen = 0;
  private statTimer: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  private lastBytes = 0;
  private lastBytesAt = 0;
  private stalled = 0;
  /** True while WE pause the element (stop/teardown), so a system pause can be told apart. */
  private selfPause = false;
  private socketUp = false;
  private blobUrl: string | null = null;

  constructor(private send: Send) {}

  subscribe = (cb: () => void) => { this.subs.add(cb); return () => { this.subs.delete(cb); }; };
  getState = () => this.s;
  private set(p: Partial<ListenerState>) { this.s = { ...this.s, ...p }; for (const cb of this.subs) cb(); }
  supported(): boolean { return typeof RTCPeerConnection !== "undefined"; }
  private msg(a: AudioClientMsg): boolean { return this.send({ t: "audio", a }); }
  canListen(): boolean { const a = this.s.avail; return !!a && a.enabled && a.perm !== "off" && this.supported(); }

  // ── socket events from RemoteClient ──────────────────────────────────────────

  onSocketOpen(): void {
    this.socketUp = true;
    // The host closes a listener when our socket drops; if we still want to listen, ask again once it is back.
    if (this.want && this.s.avail?.enabled) { this.set({ status: "reconnecting" }); this.schedule(300); }
  }
  onSocketClosed(): void { this.socketUp = false; if (this.want && this.s.status === "live") this.set({ status: "reconnecting" }); }

  onServer(a: AudioServerMsg): void {
    switch (a.op) {
      case "avail": {
        this.set({ avail: { enabled: a.enabled, perm: a.perm, mode: a.mode, sources: a.sources, hostMuted: a.hostMuted, defaultQuality: a.defaultQuality } });
        if (!this.want && this.s.status === "idle" && !localStorage.getItem("dbdj.remote.q")) this.set({ quality: a.defaultQuality });
        if (this.want && (!a.enabled || a.perm === "off")) this.teardown(a.enabled ? "Listening permission was removed" : "Remote audio was turned off", true);
        else if (this.want && !a.sources.includes(this.s.source)) { this.set({ source: "master" }); this.msg({ op: "set", source: "master" }); }
        break;
      }
      case "answer": void this.onAnswer(a); break;
      case "state": this.set({ muted: this.s.muted, hostMuted: a.muted }); this.applyVolume(); break;
      case "error":
        if (a.code === "rate") break;
        this.want = a.code === "failed" ? this.want : false;
        this.teardown(a.reason, a.code !== "failed");
        if (a.code === "failed" && this.want) this.schedule(2000);
        break;
      case "end": this.pcClose(); if (this.want) { this.set({ status: "reconnecting", error: a.reason }); this.schedule(800); } break;
    }
  }

  // ── user actions (call start() from a tap) ───────────────────────────────────

  async start(source?: AudioSource, quality?: AudioQuality): Promise<void> {
    if (!this.canListen()) { this.set({ error: "Listening is not available for this device." }); return; }
    if (source) this.set({ source });
    if (quality) this.set({ quality });
    this.want = true; this.tries = 0;
    this.set({ status: "starting", error: null });
    try { this.unlock(); } catch { /* best effort */ }
    await this.connect();
  }

  stop(): void { this.want = false; this.teardown(null, false); this.msg({ op: "leave" }); this.set({ status: "idle", error: null, jitterMs: null, latencyMs: null }); }

  setSource(source: AudioSource): void {
    this.set({ source });
    localStorage.setItem("dbdj.remote.src", source);
    if (this.want && this.pc) this.msg({ op: "set", source });
  }
  setQuality(q: AudioQuality): void {
    this.set({ quality: q });
    try { localStorage.setItem("dbdj.remote.q", q); } catch { /* private mode */ }
    if (this.want) { this.pcClose(); this.msg({ op: "leave" }); this.set({ status: "starting" }); this.schedule(150); } // new packet time needs a fresh negotiation
  }
  setVolume(v: number): void { this.set({ volume: Math.max(0, Math.min(1, v)) }); try { localStorage.setItem("dbdj.remote.vol", String(this.s.volume)); } catch { /* ignore */ } this.applyVolume(); }
  setMuted(m: boolean): void { this.set({ muted: m }); this.applyVolume(); }
  async setOutput(id: string): Promise<void> {
    const el = this.el as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    try { await el?.setSinkId?.(id); this.set({ outputId: id }); } catch { this.set({ error: "That output is not available." }); }
  }
  airPlay(): void { (this.el as (HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void }) | null)?.webkitShowPlaybackTargetPicker?.(); }

  /**
   * The page became visible again (unlocked, switched back). Browsers pause or suspend audio when a page is hidden or
   * interrupted; try to resume quietly, and if the browser insists on a tap, say so rather than staying silent.
   */
  onVisible(): void {
    if (!this.want) return;
    void this.actx?.resume().catch(() => undefined);
    void this.el?.play().then(() => this.set({ needsTap: false }), () => this.set({ needsTap: true }));
  }
  /** User tapped "Resume": a gesture, so play() is allowed. */
  resume(): void {
    void this.actx?.resume().catch(() => undefined);
    void this.el?.play().then(() => this.set({ needsTap: false }), () => this.set({ needsTap: true, error: "Could not resume audio. Stop and start listening again." }));
  }

  // ── playback plumbing ────────────────────────────────────────────────────────

  /** Runs inside the tap handler: the element and (if needed) an AudioContext become playable for the rest of the page's life. */
  private unlock(): void {
    if (!this.el) {
      const el = document.createElement("audio");
      el.setAttribute("playsinline", ""); el.setAttribute("x-webkit-airplay", "allow");
      el.preload = "auto"; el.autoplay = false;
      el.style.display = "none"; document.body.appendChild(el);
      this.el = el;
      el.addEventListener("pause", () => { if (!this.selfPause && this.want && this.s.status !== "idle") this.set({ needsTap: true }); });
      el.addEventListener("playing", () => { if (this.s.needsTap) this.set({ needsTap: false }); });
      const probe = document.createElement("audio"); probe.volume = 0.5;
      const mode = probe.volume === 0.5 ? "element" : "webaudio";
      this.set({ volumeMode: mode, canAirPlay: typeof (el as unknown as { webkitShowPlaybackTargetPicker?: unknown }).webkitShowPlaybackTargetPicker === "function", canPickOutput: typeof (el as unknown as { setSinkId?: unknown }).setSinkId === "function" });
      void this.refreshOutputs();
    }
    this.blobUrl ??= URL.createObjectURL(SILENT_WAV);
    this.el.src = this.blobUrl;
    void this.el.play().catch(() => undefined);
    if (this.s.volumeMode === "webaudio" && !this.actx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) { this.actx = new AC(); this.gain = this.actx.createGain(); this.gain.connect(this.actx.destination); this.actx.onstatechange = () => { const st = this.actx?.state as string | undefined; if (this.want && (st === "suspended" || st === "interrupted")) this.set({ needsTap: true }); else if (st === "running" && this.s.needsTap && !this.el?.paused) this.set({ needsTap: false }); }; }
    }
    void this.actx?.resume().catch(() => undefined);
  }

  private async refreshOutputs(): Promise<void> {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const outs = all.filter((d) => d.kind === "audiooutput");
      this.set({ outputs: outs.map((d, i) => ({ id: d.deviceId, label: d.label || `Output ${i + 1}` })) });
    } catch { /* not supported */ }
  }

  private applyVolume(): void {
    const vol = this.s.muted || this.s.hostMuted ? 0 : this.s.volume;
    if (this.s.volumeMode === "webaudio" && this.gain && this.actx) this.gain.gain.setTargetAtTime(vol, this.actx.currentTime, 0.02);
    else if (this.el) this.el.volume = vol;
  }

  private schedule(ms: number): void {
    if (this.retry) clearTimeout(this.retry);
    this.retry = setTimeout(() => { this.retry = null; void this.connect(); }, ms);
  }

  private async connect(): Promise<void> {
    if (!this.want) return;
    if (!this.socketUp) { this.set({ status: "reconnecting" }); return; } // onSocketOpen re-triggers
    this.pcClose();
    const gen = ++this.gen;
    const preset = QUALITY_PRESETS[this.s.quality];
    try {
      const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: "max-bundle", rtcpMuxPolicy: "require" });
      this.pc = pc;
      pc.addTransceiver("audio", { direction: "recvonly" });
      pc.ontrack = (e) => this.onTrack(e, gen);
      pc.onconnectionstatechange = () => this.onPcState(pc, gen);
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise<void>((resolve) => {
        if (pc.iceGatheringState === "complete") return resolve();
        const t = setTimeout(resolve, 1500);
        pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); resolve(); } });
      });
      if (gen !== this.gen || !this.want) return;
      const sdp = limitCandidates(shapeOpusSdp(pc.localDescription!.sdp, preset), 4);
      if (!this.msg({ op: "offer", sdp, source: this.s.source, quality: this.s.quality })) { this.set({ status: "reconnecting" }); return; }
    } catch (err) {
      this.set({ status: "error", error: `Could not start audio: ${String((err as Error)?.message ?? err)}` });
      this.want = false;
    }
  }

  private async onAnswer(a: Extract<AudioServerMsg, { op: "answer" }>): Promise<void> {
    const pc = this.pc, gen = this.gen;
    if (!pc || !this.want) return;
    try { await pc.setRemoteDescription({ type: "answer", sdp: a.sdp }); this.set({ source: a.source }); }
    catch (err) { if (gen === this.gen) { this.set({ status: "error", error: "The host's answer was not accepted." }); this.pcClose(); void err; } }
  }

  private onTrack(e: RTCTrackEvent, gen: number): void {
    if (gen !== this.gen || !this.el) return;
    const stream = e.streams[0] ?? new MediaStream([e.track]);
    try { (e.receiver as RTCRtpReceiver & { jitterBufferTarget?: number | null }).jitterBufferTarget = QUALITY_PRESETS[this.s.quality].jitterMs || null; } catch { /* Chromium only */ }
    this.el.srcObject = stream;
    if (this.s.volumeMode === "webaudio" && this.actx && this.gain) {
      this.srcNode?.disconnect();
      this.srcNode = this.actx.createMediaStreamSource(stream); this.srcNode.connect(this.gain);
      this.el.muted = true; // the element only keeps the stream alive; sound comes from the gain node
    } else this.el.muted = false;
    this.applyVolume();
    void this.el.play().then(() => undefined, () => this.set({ status: "error", error: "Tap Start listening to allow audio on this device." }));
    this.startStats(gen);
  }

  private onPcState(pc: RTCPeerConnection, gen: number): void {
    if (gen !== this.gen) return;
    const st = pc.connectionState;
    if (st === "connected") { this.tries = 0; this.set({ status: "live", error: null }); }
    else if (st === "disconnected") { this.set({ status: "reconnecting" }); setTimeout(() => { if (gen === this.gen && this.pc?.connectionState !== "connected" && this.want) { this.pcClose(); this.schedule(300); } }, 6000); }
    else if (st === "failed") { this.pcClose(); if (this.want) { this.set({ status: "reconnecting" }); this.schedule(Math.min(8000, 700 * 2 ** this.tries++)); } }
  }

  private startStats(gen: number): void {
    if (this.statTimer) clearInterval(this.statTimer);
    this.stalled = 0; this.lastBytes = 0;
    this.statTimer = setInterval(() => void this.pollStats(gen), 2000);
  }
  private async pollStats(gen: number): Promise<void> {
    const pc = this.pc;
    if (!pc || gen !== this.gen) return;
    try {
      const stats = await pc.getStats();
      let jb = null as number | null, concealed = 0, samples = 0, bytes = 0, lost = 0, packets = 0, rtt: number | null = null;
      stats.forEach((r: { type: string; kind?: string; jitterBufferDelay?: number; jitterBufferEmittedCount?: number; concealedSamples?: number; totalSamplesReceived?: number; bytesReceived?: number; packetsLost?: number; packetsReceived?: number; currentRoundTripTime?: number; nominated?: boolean }) => {
        if (r.type === "inbound-rtp" && r.kind === "audio") {
          if (r.jitterBufferEmittedCount) jb = (r.jitterBufferDelay ?? 0) / r.jitterBufferEmittedCount * 1000;
          concealed = r.concealedSamples ?? 0; samples = r.totalSamplesReceived ?? 0; bytes = r.bytesReceived ?? 0; lost = r.packetsLost ?? 0; packets = r.packetsReceived ?? 0;
        } else if (r.type === "candidate-pair" && r.nominated && typeof r.currentRoundTripTime === "number") rtt = r.currentRoundTripTime * 1000;
      });
      const growing = bytes > this.lastBytes;
      const nowMs = performance.now();
      const kbps = this.lastBytesAt && growing ? Math.round(((bytes - this.lastBytes) * 8) / Math.max(0.2, (nowMs - this.lastBytesAt) / 1000) / 1000) : this.s.kbps;
      this.lastBytesAt = nowMs;
      if (growing) { this.lastBytes = bytes; this.stalled = 0; } else this.stalled++;
      const playing = growing && !!this.el && !this.el.paused;
      const concealedPct = samples ? Math.round((concealed / samples) * 1000) / 10 : 0;
      const lossPct = packets + lost ? Math.round((lost / (packets + lost)) * 1000) / 10 : 0;
      const q = QUALITY_PRESETS[this.s.quality];
      this.set({
        jitterMs: jb === null ? null : Math.round(jb), rttMs: rtt === null ? null : Math.round(rtt), lossPct, kbps, concealedPct,
        stalls: this.s.stalls + (this.stalled === 2 ? 1 : 0),
        latencyMs: estimateLatencyMs({ ptime: q.ptime, rttMs: rtt, jitterMs: jb }),
        status: this.s.status === "live" || this.s.status === "buffering" ? (this.stalled >= 2 ? "buffering" : "live") : this.s.status,
      });
      this.msg({ op: "report", jitterMs: jb ?? 0, concealedPct, playing });
    } catch { /* stats are best-effort */ }
  }

  private pcClose(): void {
    if (this.statTimer) clearInterval(this.statTimer);
    this.statTimer = null;
    const pc = this.pc; this.pc = null; this.gen++;
    if (pc) { pc.ontrack = null; pc.onconnectionstatechange = null; try { pc.close(); } catch { /* closed */ } }
    try { this.srcNode?.disconnect(); } catch { /* none */ }
    this.srcNode = null;
  }

  private teardown(error: string | null, giveUp: boolean): void {
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    this.pcClose();
    if (this.el) { this.selfPause = true; this.el.pause(); this.el.srcObject = null; this.selfPause = false; }
    if (giveUp) this.want = false;
    this.set({ status: this.want ? "reconnecting" : error ? "error" : "idle", error, jitterMs: null, latencyMs: null, needsTap: false });
  }

  dispose(): void { this.want = false; this.teardown(null, true); this.msg({ op: "leave" }); this.el?.remove(); this.el = null; if (this.blobUrl) URL.revokeObjectURL(this.blobUrl); void this.actx?.close(); this.actx = null; }
}
