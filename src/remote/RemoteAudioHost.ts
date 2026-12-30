/**
 * RemoteAudioHost — Remote Audio Output (Phase R2A), renderer side.
 *
 * The one DJ audio engine stays the only source of sound. For each authorised phone that asks to listen, this
 * builds a tiny, private chain inside the engine's own AudioContext:
 *
 *     engine tap (master | cue | deck)  →  gain (per-device volume/mute)  →  delay (optional per-device offset)
 *                                       →  MediaStreamAudioDestinationNode  →  RTCPeerConnection (Opus, DTLS-SRTP)
 *
 * Chromium's WebRTC stack does the Opus encoding, packetising and network I/O on its own threads, so nothing here
 * runs inside the real-time audio render callback and a failing stream only closes that listener. Signalling rides
 * the existing authenticated WebSocket (main relays, never inspects media). Nothing is created until a device asks
 * and streaming is enabled, and everything is torn down when it leaves.
 *
 * Host speaker handling ("remote only" mute, optional host delay) is a gate on the engine's speaker path; the taps
 * read the mix before it, so muting the room never mutes the stream.
 */
import type { WebAudioEngine } from "../audio/WebAudioEngine";
import type { RemoteBridge, RemoteStatusDto } from "./bridge";
import {
  BitrateAdapter, DEFAULT_AUDIO_SETTINGS, MAX_AUDIO_LISTENERS, MAX_DEVICE_OFFSET_MS, QUALITY_PRESETS, clamp01, effectiveHostDelayMs, estimateLatencyMs, hostFallbackActive, hostMuted,
  rewriteCandidates, sourceAllowed, type AudioClientMsg, type AudioListenerStatus, type AudioPerm, type AudioQuality, type AudioServerMsg, type AudioSettings, type AudioSource,
} from "./audio";

export interface ListenerView {
  client: string; name: string; source: AudioSource; quality: AudioQuality; status: AudioListenerStatus;
  volume: number; muted: boolean; offsetMs: number; since: number;
  rttMs: number | null; lossPct: number; kbps: number; bitrate: number; phoneJitterMs: number | null; concealedPct: number; latencyMs: number;
}
export interface AudioView {
  supported: boolean; settings: AudioSettings; listeners: ListenerView[]; live: number;
  hostMuted: boolean; fallbackActive: boolean; hostDelayMs: number; error: string | null;
}

interface Chain { tapNode: AudioNode | null; gain: GainNode; delay: DelayNode; dest: MediaStreamAudioDestinationNode }
interface Listener {
  client: string; source: AudioSource; quality: AudioQuality; status: AudioListenerStatus;
  pc: RTCPeerConnection; sender: RTCRtpSender | null; chain: Chain | null;
  volume: number; muted: boolean; offsetMs: number; since: number;
  adapter: BitrateAdapter; timer: ReturnType<typeof setInterval> | null; dropTimer: ReturnType<typeof setTimeout> | null;
  rttMs: number | null; lossPct: number; kbps: number; lastBytes: number; lastAt: number; phoneJitterMs: number | null; concealedPct: number; phonePlaying: boolean; closed: boolean;
}

interface Deps {
  audio: WebAudioEngine;
  bridge: RemoteBridge;
  log: { info(src: string, msg: string): void; warn(src: string, msg: string): void };
  deckCount: () => number;
  /** Test seam. */
  createPeer?: () => RTCPeerConnection;
}

const isDesk = (client: string): boolean => client.startsWith("d:");
const GATHER_MS = 2000;
const DROP_GRACE_MS = 8000;
const STATS_MS = 2000;

export class RemoteAudioHost {
  private settings: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS };
  private perms = new Map<string, AudioPerm>();
  private names = new Map<string, string>();
  private listeners = new Map<string, Listener>();
  private hostIp: string | null = null;
  private subs = new Set<() => void>();
  private view: AudioView;
  private error: string | null = null;
  private unsub: (() => void) | null = null;
  private disposed = false;
  private lastLive = -1;
  /** Desktop Remotes (ids start with "d:") are authorised by the distributed session, not by the phone settings: their own switch and permissions. */
  private desktopEnabled = false;
  private deskPerm = new Map<string, AudioPerm>();
  private deskInbox = new Map<string, AudioServerMsg[]>();
  private deskLast = new Map<string, AudioServerMsg>();

  constructor(private d: Deps) {
    this.view = this.makeView();
    this.unsub = d.audio.on?.((e) => { if (e.type === "rebuilt") this.rewireAll(); });
  }

  supported(): boolean { if (this.d.createPeer) return true; return typeof RTCPeerConnection !== "undefined" && typeof MediaStreamAudioDestinationNode !== "undefined"; }
  getView = (): AudioView => this.view;
  subscribe = (cb: () => void): (() => void) => { this.subs.add(cb); return () => this.subs.delete(cb); };
  private emit(): void { this.view = this.makeView(); for (const s of this.subs) try { s(); } catch { /* UI errors never reach audio */ } }

  dispose(): void {
    this.disposed = true;
    for (const l of [...this.listeners.values()]) this.close(l, "Remote access stopped", false);
    this.unsub?.(); this.unsub = null;
    this.d.audio.setHostOutput?.({ muted: false, delayMs: 0 });
  }

  // ── configuration (from main) ────────────────────────────────────────────────

  /** Settings + addresses pushed by the main process (status). */
  applyStatus(st: RemoteStatusDto): void {
    this.hostIp = st.address?.address ?? null;
    const desk = [...this.names].filter(([k]) => isDesk(k));
    this.names = new Map([...st.clients.map((c): [string, string] => [c.id, c.name]), ...desk]);
    const before = JSON.stringify(this.settings);
    this.settings = st.settings.audio ?? { ...DEFAULT_AUDIO_SETTINGS };
    if (!this.settings.enabled) for (const l of [...this.listeners.values()]) if (!isDesk(l.client)) this.close(l, "Remote audio was turned off", true);
    if (before !== JSON.stringify(this.settings)) this.updateHost();
    this.emit();
  }

  /** From main's `clients` message: who may listen. A device that lost its permission is dropped at once. */
  setClients(enabled: boolean, perms: Record<string, AudioPerm>): void {
    this.perms = new Map(Object.entries(perms));
    for (const l of [...this.listeners.values()]) {
      if (isDesk(l.client)) continue;
      const p = this.perms.get(l.client) ?? "off";
      if (!enabled || p === "off") this.close(l, "Listening permission removed", true);
      else if (!sourceAllowed(p, l.source, this.d.deckCount())) this.close(l, "That source is not allowed for this device", true);
    }
    this.emit();
  }

  clientGone(client: string): void { const l = this.listeners.get(client); if (l) this.close(l, "Device disconnected", false); }

  // ── host controls (desktop UI) ───────────────────────────────────────────────

  setListener(client: string, patch: { volume?: number; muted?: boolean; offsetMs?: number; source?: AudioSource }): void {
    const l = this.listeners.get(client);
    if (!l) return;
    if (patch.volume !== undefined) l.volume = clamp01(patch.volume);
    if (patch.muted !== undefined) l.muted = patch.muted;
    if (patch.offsetMs !== undefined) l.offsetMs = Math.max(0, Math.min(MAX_DEVICE_OFFSET_MS, Math.round(patch.offsetMs)));
    this.applyChain(l);
    if (patch.source && patch.source !== l.source && sourceAllowed(isDesk(client) ? this.deskPerm.get(client) ?? "off" : this.perms.get(client) ?? "off", patch.source, this.d.deckCount())) this.switchSource(l, patch.source);
    this.tell(l);
    this.emit();
  }
  disconnectListener(client: string): void { const l = this.listeners.get(client); if (l) this.close(l, "Disconnected by the host", true); }

  // ── messages from phones (already authenticated and permission-checked by main) ──

  async onClientMessage(client: string, perm: AudioPerm, a: AudioClientMsg): Promise<void> {
    try {
      if (a.op === "leave") { const l = this.listeners.get(client); if (l) this.close(l, "Stopped by the device", false); return; }
      if (a.op === "report") {
        const l = this.listeners.get(client);
        if (l) { l.phoneJitterMs = a.jitterMs; l.concealedPct = a.concealedPct; l.phonePlaying = a.playing; if (l.status === "live" && !a.playing) this.setStatus(l, "buffering"); else if (l.status === "buffering" && a.playing) this.setStatus(l, "live"); }
        return;
      }
      const effective = isDesk(client) ? perm : this.perms.has(client) ? this.perms.get(client)! : perm;
      const on = isDesk(client) ? this.desktopEnabled : this.settings.enabled;
      if (!on || effective === "off") return this.reply(client, { op: "error", code: on ? "forbidden" : "disabled", reason: on ? "This device is not allowed to listen" : isDesk(client) ? "Audio monitoring is turned off on the master (Settings → Distributed DJ)" : "Remote audio is turned off on the host" });
      if (a.op === "set") {
        const l = this.listeners.get(client);
        if (l && a.source && a.source !== l.source) {
          if (!sourceAllowed(effective, a.source, this.d.deckCount())) return this.reply(client, { op: "error", code: "forbidden", reason: "That source is not allowed for this device" });
          this.switchSource(l, a.source); this.tell(l); this.emit();
        }
        return;
      }
      await this.open(client, effective, a);
    } catch (err) {
      this.d.log.warn("remote-audio", `Audio request failed: ${String((err as Error)?.message ?? err)}`);
      this.reply(client, { op: "error", code: "failed", reason: "The host could not start the stream" });
      const l = this.listeners.get(client); if (l) this.close(l, "Stream failed", false);
    }
  }

  // ── stream lifecycle ─────────────────────────────────────────────────────────

  private async open(client: string, perm: AudioPerm, a: Extract<AudioClientMsg, { op: "offer" }>): Promise<void> {
    if (!this.supported()) return this.reply(client, { op: "error", code: "failed", reason: "This host cannot stream audio" });
    if (!sourceAllowed(perm, a.source, this.d.deckCount())) return this.reply(client, { op: "error", code: "forbidden", reason: "That source is not allowed for this device" });
    const existing = this.listeners.get(client);
    if (existing) this.close(existing, "Replaced by a new request", false);
    if (this.listeners.size >= MAX_AUDIO_LISTENERS) return this.reply(client, { op: "error", code: "busy", reason: `At most ${MAX_AUDIO_LISTENERS} devices can listen at once` });
    await this.d.audio.start?.().catch(() => undefined);
    const tap = this.tapFor(a.source);
    if (!tap) return this.reply(client, { op: "error", code: "failed", reason: "The audio engine is not running" });

    const preset = QUALITY_PRESETS[a.quality];
    const pc = this.d.createPeer ? this.d.createPeer() : new RTCPeerConnection({ iceServers: [], bundlePolicy: "max-bundle", rtcpMuxPolicy: "require" });
    const l: Listener = {
      client, source: a.source, quality: a.quality, status: "connecting", pc, sender: null, chain: null,
      volume: 1, muted: false, offsetMs: 0, since: Date.now(), adapter: new BitrateAdapter(preset), timer: null, dropTimer: null,
      rttMs: null, lossPct: 0, kbps: 0, lastBytes: 0, lastAt: 0, phoneJitterMs: null, concealedPct: 0, phonePlaying: false, closed: false,
    };
    this.listeners.set(client, l);
    this.wirePc(l);
    try {
      l.chain = this.buildChain(tap.context, tap.node);
      await pc.setRemoteDescription({ type: "offer", sdp: a.sdp });
      const track = l.chain.dest.stream.getAudioTracks()[0];
      if (!track) throw new Error("no audio track");
      l.sender = pc.addTrack(track, l.chain.dest.stream);
      const tr = pc.getTransceivers().find((t) => t.sender === l.sender);
      if (tr) tr.direction = "sendonly";
      await pc.setLocalDescription(await pc.createAnswer());
      await this.gathered(pc);
      if (l.closed) return;
      const sdp = this.hostIp ? rewriteCandidates(pc.localDescription!.sdp, this.hostIp).sdp : pc.localDescription!.sdp;
      this.applyBitrate(l, preset.bitrate);
      this.reply(client, { op: "answer", sdp, source: l.source, quality: l.quality });
      l.timer = setInterval(() => void this.poll(l), STATS_MS);
      this.d.log.info("remote-audio", `Listener started (${a.source}, ${a.quality})`);
    } catch (err) {
      this.close(l, "Could not start", false);
      throw err;
    }
    this.updateHost(); this.emit();
  }

  private wirePc(l: Listener): void {
    const pc = l.pc;
    pc.onconnectionstatechange = () => {
      if (l.closed) return;
      const st = pc.connectionState;
      if (st === "connected") { if (l.dropTimer) { clearTimeout(l.dropTimer); l.dropTimer = null; } this.setStatus(l, l.phonePlaying || l.status !== "buffering" ? "live" : "buffering"); }
      else if (st === "disconnected") { this.setStatus(l, "reconnecting"); if (!l.dropTimer) l.dropTimer = setTimeout(() => { if (!l.closed && pc.connectionState !== "connected") this.close(l, "Connection lost", true); }, DROP_GRACE_MS); }
      else if (st === "failed" || st === "closed") this.close(l, "Connection lost", true);
    };
  }

  private gathered(pc: RTCPeerConnection): Promise<void> {
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { pc.removeEventListener("icegatheringstatechange", on); clearTimeout(t); resolve(); };
      const on = () => { if (pc.iceGatheringState === "complete") done(); };
      const t = setTimeout(done, GATHER_MS);
      pc.addEventListener("icegatheringstatechange", on);
    });
  }

  private tapFor(source: AudioSource): { context: AudioContext; node: AudioNode } | null {
    if (source === "master" || source === "cue") return this.d.audio.getRemoteTap?.(source) ?? null;
    return this.d.audio.getRemoteTap?.(Number(source.slice(4))) ?? null;
  }

  private buildChain(ctx: AudioContext, tapNode: AudioNode): Chain {
    const gain = ctx.createGain();
    const delay = ctx.createDelay(MAX_DEVICE_OFFSET_MS / 1000 + 0.1);
    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = 2; dest.channelCountMode = "explicit";
    tapNode.connect(gain); gain.connect(delay); delay.connect(dest);
    return { tapNode, gain, delay, dest };
  }

  private applyChain(l: Listener): void {
    const c = l.chain; const ctx = c?.gain.context as AudioContext | undefined;
    if (!c || !ctx) return;
    c.gain.gain.setTargetAtTime(l.muted ? 0 : l.volume, ctx.currentTime, 0.02);
    c.delay.delayTime.setTargetAtTime(l.offsetMs / 1000, ctx.currentTime, 0.05);
  }

  private switchSource(l: Listener, source: AudioSource): void {
    const c = l.chain; const tap = this.tapFor(source);
    if (!c || !tap) return;
    const ctx = tap.context;
    c.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.01); // brief fade so the switch does not click
    setTimeout(() => {
      if (l.closed || !l.chain) return;
      try { c.tapNode?.disconnect(c.gain); } catch { /* already disconnected */ }
      tap.node.connect(c.gain); c.tapNode = tap.node; l.source = source;
      this.applyChain(l); this.emit();
    }, 40);
  }

  /** The engine rebuilt its graph (output device change): re-point every chain at the new context without renegotiating. */
  private rewireAll(): void {
    for (const l of this.listeners.values()) {
      try {
        const tap = this.tapFor(l.source);
        if (!tap || !l.sender) { this.close(l, "Audio engine restarted", true); continue; }
        l.chain = this.buildChain(tap.context, tap.node);
        void l.sender.replaceTrack(l.chain.dest.stream.getAudioTracks()[0]!);
        this.applyChain(l);
      } catch { this.close(l, "Audio engine restarted", true); }
    }
    this.updateHost();
  }

  private close(l: Listener, why: string, notify: boolean): void {
    if (l.closed) return;
    l.closed = true;
    if (l.timer) clearInterval(l.timer);
    if (l.dropTimer) clearTimeout(l.dropTimer);
    this.listeners.delete(l.client);
    try { l.chain?.tapNode?.disconnect(l.chain.gain); l.chain?.gain.disconnect(); l.chain?.delay.disconnect(); } catch { /* already gone */ }
    try { l.pc.onconnectionstatechange = null; l.pc.close(); } catch { /* closed */ }
    l.chain = null;
    if (notify) this.reply(l.client, { op: "end", reason: why });
    this.d.log.info("remote-audio", `Listener closed: ${why}`);
    this.updateHost(); this.emit();
  }

  // ── host output + statistics ─────────────────────────────────────────────────

  private liveCount(): number { let n = 0; for (const l of this.listeners.values()) if (l.status === "live" || l.status === "buffering") n++; return n; }

  /** Applies the output mode to the host's speakers and tells main how many listeners are really receiving. */
  private updateHost(): void {
    if (this.disposed) return;
    const live = this.liveCount();
    this.d.audio.setHostOutput?.({ muted: hostMuted(this.settings, live), delayMs: effectiveHostDelayMs(this.settings, live) });
    if (live !== this.lastLive) { this.lastLive = live; this.d.bridge.publish({ type: "audioLive", count: live }); }
  }

  private setStatus(l: Listener, s: AudioListenerStatus): void {
    if (l.status === s) return;
    l.status = s; this.updateHost(); this.emit();
  }

  private async poll(l: Listener): Promise<void> {
    if (l.closed) return;
    try {
      const stats = await l.pc.getStats();
      let loss = 0, rtt: number | null = null, bytes = 0;
      stats.forEach((r: { type: string; kind?: string; fractionLost?: number; roundTripTime?: number; bytesSent?: number; currentRoundTripTime?: number; nominated?: boolean; state?: string }) => {
        if (r.type === "remote-inbound-rtp" && r.kind === "audio") { loss = r.fractionLost ?? 0; if (typeof r.roundTripTime === "number") rtt = r.roundTripTime * 1000; }
        else if (r.type === "outbound-rtp" && r.kind === "audio") bytes = r.bytesSent ?? 0;
        else if (r.type === "candidate-pair" && (r.nominated || r.state === "succeeded") && typeof r.currentRoundTripTime === "number" && rtt === null) rtt = r.currentRoundTripTime * 1000;
      });
      const now = performance.now();
      if (l.lastAt) l.kbps = Math.round(((bytes - l.lastBytes) * 8) / Math.max(0.2, (now - l.lastAt) / 1000) / 1000);
      l.lastBytes = bytes; l.lastAt = now; l.rttMs = rtt === null ? null : Math.round(rtt); l.lossPct = Math.round(loss * 1000) / 10;
      const next = l.adapter.update({ lossFraction: loss, rttMs: rtt });
      if (next !== null) { this.applyBitrate(l, next); this.d.log.info("remote-audio", `Bitrate adapted to ${Math.round(next / 1000)} kbps`); this.tell(l); }
      this.emit();
    } catch { /* stats are best-effort */ }
  }

  private applyBitrate(l: Listener, bitrate: number): void {
    const s = l.sender;
    if (!s) return;
    try {
      const p = s.getParameters();
      if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      p.encodings[0]!.maxBitrate = bitrate;
      void s.setParameters(p).catch(() => undefined);
    } catch { /* not supported: the SDP already caps the bitrate */ }
  }

  private reply(client: string, a: AudioServerMsg): void {
    if (isDesk(client)) { const q = this.deskInbox.get(client); if (q) q.push(a); if (a.op !== "answer") this.deskLast.set(client, a); return; }
    try { this.d.bridge.publish({ type: "audio", client, a }); } catch { /* window closing */ }
  }

  // ── Desktop Remotes ─────────────────────────────────────────────────────────

  /** The master's switch for monitoring by Desktop Remotes (off by default: nothing is tapped or encoded while off). */
  setDesktopEnabled(on: boolean): void {
    this.desktopEnabled = on;
    if (!on) for (const l of [...this.listeners.values()]) if (isDesk(l.client)) this.close(l, "Audio monitoring was turned off on the master", true);
    this.emit();
  }
  desktopEnabledNow(): boolean { return this.desktopEnabled; }
  supportsCue(): boolean { return this.d.audio.getStatus().routing === "quad"; }
  /** One request from a Desktop Remote; resolves with every reply it produced (the answer to an offer, an error, …). */
  async onDesktopMessage(client: string, name: string, perm: AudioPerm, a: AudioClientMsg): Promise<AudioServerMsg[]> {
    if (!isDesk(client)) return [];
    this.names.set(client, name); this.deskPerm.set(client, perm);
    const out: AudioServerMsg[] = []; this.deskInbox.set(client, out);
    try { await this.onClientMessage(client, perm, a); } finally { this.deskInbox.delete(client); }
    return out;
  }
  /** What the master last said to this stream outside a request (a state change, or why it ended). */
  desktopLast(client: string): AudioServerMsg | null { return this.deskLast.get(client) ?? null; }
  desktopListener(client: string): ListenerView | null { return this.view.listeners.find((x) => x.client === client) ?? null; }
  /** A Desktop Remote's session ended: its streams end with it. */
  desktopGone(sessionPrefix: string): void { for (const l of [...this.listeners.values()]) if (l.client.startsWith(sessionPrefix)) this.close(l, "Device disconnected", false); for (const k of [...this.deskLast.keys()]) if (k.startsWith(sessionPrefix)) this.deskLast.delete(k); }
  private tell(l: Listener): void { this.reply(l.client, { op: "state", source: l.source, quality: l.quality, muted: l.muted, bitrate: l.adapter.current }); }

  private makeView(): AudioView {
    const live = this.liveCount();
    const listeners: ListenerView[] = [...this.listeners.values()].map((l) => ({
      client: l.client, name: this.names.get(l.client) ?? "Device", source: l.source, quality: l.quality, status: l.status, volume: l.volume, muted: l.muted, offsetMs: l.offsetMs, since: l.since,
      rttMs: l.rttMs, lossPct: l.lossPct, kbps: l.kbps, bitrate: l.adapter.current, phoneJitterMs: l.phoneJitterMs, concealedPct: l.concealedPct,
      latencyMs: estimateLatencyMs({ ptime: QUALITY_PRESETS[l.quality].ptime, rttMs: l.rttMs, jitterMs: l.phoneJitterMs, offsetMs: l.offsetMs }),
    }));
    return {
      supported: this.supported(), settings: this.settings, listeners, live, hostMuted: hostMuted(this.settings, live), fallbackActive: hostFallbackActive(this.settings, live),
      hostDelayMs: effectiveHostDelayMs(this.settings, live), error: this.error,
    };
  }
}
