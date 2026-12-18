/**
 * Remote Audio Output (Phase R2A) — shared, dependency-free pieces: vocabulary, presets, message shapes and the
 * pure logic (SDP shaping, candidate filtering, mode → mute resolution, bitrate adaptation, latency estimate).
 * Everything here is unit-tested; the browser / engine glue lives in RemoteAudioHost (host) and listener.ts (phone).
 */

export const AUDIO_SOURCES = ["master", "cue", "deck0", "deck1", "deck2", "deck3"] as const;
export type AudioSource = (typeof AUDIO_SOURCES)[number];
export const isAudioSource = (s: unknown): s is AudioSource => typeof s === "string" && (AUDIO_SOURCES as readonly string[]).includes(s);

/** Per-device audio permission, independent of the DJ-control profile. "master" = main mix only. */
export type AudioPerm = "off" | "master" | "all";
export const AUDIO_PERMS: readonly AudioPerm[] = ["off", "master", "all"];
export const isAudioPerm = (s: unknown): s is AudioPerm => s === "off" || s === "master" || s === "all";

export type AudioMode = "host" | "remote" | "both";
export const AUDIO_MODES: { id: AudioMode; label: string; hint: string }[] = [
  // These labels describe the HOST SPEAKERS only. Whether a phone can listen at all is the separate "streaming" switch,
  // and what each phone hears (master, CUE mix, a deck) is chosen per phone.
  { id: "host", label: "Host only", hint: "This computer's speakers play the music (default). Phones can still listen privately, for example to monitor CUE, when streaming is on and the device is allowed." },
  { id: "remote", label: "Remote only", hint: "This computer's speakers are muted while at least one phone is really receiving the stream. The stream itself is never muted." },
  { id: "both", label: "Host + remote", hint: "This computer's speakers play, and phones hear the same mix at the same time (not sample-synchronised)." },
];
export type AudioFallback = "host" | "muted";
export type AudioQuality = "low" | "balanced" | "high";
export const isAudioQuality = (s: unknown): s is AudioQuality => s === "low" || s === "balanced" || s === "high";

export interface AudioSettings {
  /** Master switch for streaming. Off by default: nothing is tapped or encoded while off. */
  enabled: boolean;
  mode: AudioMode;
  /** Remote-only: what the host does when the last remote listener leaves. */
  fallback: AudioFallback;
  /** Optional delay on the host's speaker output (Host + remote alignment). 0 = off, no node in the path. */
  hostDelayMs: number;
  /** Default quality offered to new listeners. */
  quality: AudioQuality;
}
export const DEFAULT_AUDIO_SETTINGS: AudioSettings = { enabled: false, mode: "host", fallback: "host", hostDelayMs: 0, quality: "balanced" };
export const MAX_HOST_DELAY_MS = 500;
export const MAX_DEVICE_OFFSET_MS = 1000;
export const MAX_AUDIO_LISTENERS = 4;

export function sanitiseAudioSettings(raw: unknown): AudioSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<AudioSettings>;
  const d = Number(r.hostDelayMs);
  return {
    enabled: r.enabled === true,
    mode: r.mode === "remote" || r.mode === "both" ? r.mode : "host",
    fallback: r.fallback === "muted" ? "muted" : "host",
    hostDelayMs: Number.isFinite(d) ? Math.max(0, Math.min(MAX_HOST_DELAY_MS, Math.round(d))) : 0,
    quality: isAudioQuality(r.quality) ? r.quality : "balanced",
  };
}

export interface QualityPreset {
  label: string;
  /** Opus target bitrate (bits/s, stereo) and the lowest the adaptation may fall to. */
  bitrate: number;
  minBitrate: number;
  /** Packetisation interval (ms). Shorter = lower latency, more packets. */
  ptime: number;
  /** Minimum receive-side jitter buffer the phone asks for (ms; 0 = browser default). Honoured by Chromium only. */
  jitterMs: number;
  hint: string;
}
export const QUALITY_PRESETS: Record<AudioQuality, QualityPreset> = {
  low: { label: "Low latency", bitrate: 96_000, minBitrate: 48_000, ptime: 10, jitterMs: 0, hint: "Fastest response; may crackle on a busy Wi-Fi network." },
  balanced: { label: "Balanced", bitrate: 128_000, minBitrate: 64_000, ptime: 20, jitterMs: 40, hint: "Good quality with moderate delay." },
  high: { label: "High quality", bitrate: 192_000, minBitrate: 96_000, ptime: 20, jitterMs: 120, hint: "Best sound and the most resilient; the most delay." },
};

// ── signalling messages (nested in the existing WebSocket as { t: "audio", a }) ───────────────────

export type AudioClientMsg =
  | { op: "offer"; sdp: string; source: AudioSource; quality: AudioQuality }
  | { op: "set"; source?: AudioSource; quality?: AudioQuality }
  | { op: "leave" }
  | { op: "report"; jitterMs: number; concealedPct: number; playing: boolean };

export type AudioListenerStatus = "connecting" | "live" | "buffering" | "reconnecting" | "ended";
export type AudioServerMsg =
  | { op: "avail"; enabled: boolean; perm: AudioPerm; mode: AudioMode; sources: AudioSource[]; hostMuted: boolean; defaultQuality: AudioQuality }
  | { op: "answer"; sdp: string; source: AudioSource; quality: AudioQuality }
  | { op: "state"; source: AudioSource; quality: AudioQuality; muted: boolean; bitrate: number }
  | { op: "error"; code: "disabled" | "forbidden" | "busy" | "invalid" | "failed" | "rate"; reason: string }
  | { op: "end"; reason: string };

export const MAX_SDP_CHARS = 3000;

/** A phone's offer must be exactly one audio m-section: no video, no data channel, no extra media. */
export function validAudioSdp(sdp: unknown): sdp is string {
  if (typeof sdp !== "string" || sdp.length < 20 || sdp.length > MAX_SDP_CHARS || !sdp.startsWith("v=0")) return false;
  const ms = sdp.match(/^m=.*$/gm) ?? [];
  return ms.length === 1 && /^m=audio /.test(ms[0]!) && !/[\u0000]/.test(sdp);
}

export function parseAudioMsg(raw: unknown): { ok: true; value: AudioClientMsg } | { ok: false; reason: string } {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "bad audio message" };
  const m = raw as Record<string, unknown>;
  switch (m.op) {
    case "offer":
      if (!validAudioSdp(m.sdp)) return { ok: false, reason: "bad offer" };
      if (!isAudioSource(m.source) || !isAudioQuality(m.quality)) return { ok: false, reason: "bad source or quality" };
      return { ok: true, value: { op: "offer", sdp: m.sdp, source: m.source, quality: m.quality } };
    case "set": {
      if (m.source !== undefined && !isAudioSource(m.source)) return { ok: false, reason: "bad source" };
      if (m.quality !== undefined && !isAudioQuality(m.quality)) return { ok: false, reason: "bad quality" };
      return { ok: true, value: { op: "set", source: m.source as AudioSource | undefined, quality: m.quality as AudioQuality | undefined } };
    }
    case "leave": return { ok: true, value: { op: "leave" } };
    case "report": {
      const j = Number(m.jitterMs), c = Number(m.concealedPct);
      if (!Number.isFinite(j) || !Number.isFinite(c)) return { ok: false, reason: "bad report" };
      return { ok: true, value: { op: "report", jitterMs: Math.max(0, Math.min(5000, j)), concealedPct: Math.max(0, Math.min(100, c)), playing: m.playing === true } };
    }
    default: return { ok: false, reason: "unknown audio op" };
  }
}

/** Sources a permission allows (cue and deck feeds exist only with "all"). */
export function allowedSources(perm: AudioPerm, deckCount: number): AudioSource[] {
  if (perm === "off") return [];
  if (perm === "master") return ["master"];
  return ["master", "cue", ...(["deck0", "deck1", "deck2", "deck3"] as const).slice(0, Math.max(0, Math.min(4, deckCount)))];
}
export const sourceAllowed = (perm: AudioPerm, source: AudioSource, deckCount: number): boolean => allowedSources(perm, deckCount).includes(source);

export function sourceLabel(s: AudioSource): string {
  if (s === "master") return "Master mix";
  if (s === "cue") return "Headphone / CUE mix";
  return `Deck ${String.fromCharCode(65 + Number(s.slice(4)))}`;
}

// ── host output resolution ────────────────────────────────────────────────────────────────────────

/**
 * Whether the host's physical speaker output is muted. Only "remote only" mutes, only while streaming is on, and
 * (unless the fallback is "muted") only while at least one listener is really receiving — so the room is never left
 * silent by a dropped phone.
 */
export function hostMuted(s: AudioSettings, liveListeners: number): boolean {
  if (!s.enabled || s.mode !== "remote") return false;
  return liveListeners > 0 || s.fallback === "muted";
}
export const hostFallbackActive = (s: AudioSettings, liveListeners: number): boolean => s.enabled && s.mode === "remote" && liveListeners === 0 && s.fallback === "host";
/** Host delay applies only when the user turned it on AND the host is actually playing alongside remotes. */
export const effectiveHostDelayMs = (s: AudioSettings, liveListeners: number): number => (s.enabled && s.mode === "both" && liveListeners > 0 ? s.hostDelayMs : 0);

// ── SDP shaping (Opus stereo, bitrate, packet time; one m-section only) ────────────────────────────

/** Keeps only Opus in the audio section (shrinks the offer well under the 4 KB message limit) and sets its parameters. */
export function shapeOpusSdp(sdp: string, preset: QualityPreset): string {
  const nl = sdp.includes("\r\n") ? "\r\n" : "\n";
  const lines = sdp.split(/\r?\n/).filter((l) => l.length);
  const opus = lines.map((l) => /^a=rtpmap:(\d+) opus\/48000\/2/i.exec(l)).find(Boolean);
  if (!opus) return sdp;
  const pt = opus[1]!;
  const out: string[] = [];
  let inAudio = false;
  for (const l of lines) {
    if (l.startsWith("m=")) {
      inAudio = l.startsWith("m=audio");
      out.push(inAudio ? l.replace(/^(m=audio \d+ [A-Z/]+ ).*$/, `$1${pt}`) : l);
      continue;
    }
    if (inAudio) {
      const pm = /^a=(?:rtpmap|fmtp|rtcp-fb):(\d+)/.exec(l);
      if (pm && pm[1] !== pt) continue;
      if (/^a=(?:fmtp):/.test(l) && pm?.[1] === pt) continue; // replaced below
      if (/^a=(?:ptime|maxptime):/.test(l)) continue;
    }
    out.push(l);
    if (inAudio && l.startsWith(`a=rtpmap:${pt} `)) {
      out.push(`a=fmtp:${pt} minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=${preset.bitrate};maxplaybackrate=48000;cbr=0`);
      out.push(`a=ptime:${preset.ptime}`, `a=maxptime:${Math.max(preset.ptime, 20)}`);
    }
  }
  return out.join(nl) + nl;
}

/** Keeps at most `max` UDP candidates (the phone's offer must stay under the message limit and need not list every interface). */
export function limitCandidates(sdp: string, max = 4): string {
  const nl = sdp.includes("\r\n") ? "\r\n" : "\n";
  let kept = 0;
  const out: string[] = [];
  for (const l of sdp.split(/\r?\n/)) {
    if (!l) continue;
    if (l.startsWith("a=candidate:")) { if (!/ udp /i.test(l) || kept >= max) continue; kept++; }
    out.push(l);
  }
  return out.join(nl) + nl;
}

export interface CandidateRewrite { sdp: string; kept: number; dropped: number }
/**
 * Keeps only UDP host candidates for the interface the remote server is bound to. Chromium hides local IPs behind
 * random ".local" names; a phone may not resolve those, so they are replaced by the real LAN address the phone is
 * already talking to. Anything pointing at another interface (VPN, virtual switches) is dropped, which also keeps
 * the answer small and stops it advertising networks the user did not choose.
 */
export function rewriteCandidates(sdp: string, hostIp: string, maxKeep = 6): CandidateRewrite {
  const nl = sdp.includes("\r\n") ? "\r\n" : "\n";
  const seen = new Set<string>();
  let kept = 0, dropped = 0;
  const out: string[] = [];
  for (const l of sdp.split(/\r?\n/)) {
    if (!l) continue;
    if (!l.startsWith("a=candidate:")) { out.push(l); continue; }
    const p = l.split(" ");
    const [, , proto, , addr, port, , typ] = [p[0], p[1], p[2]?.toLowerCase(), p[3], p[4], p[5], p[6], p[7]];
    const isLocalName = !!addr && /\.local$/i.test(addr);
    if (proto !== "udp" || typ !== "host" || !addr || !port || (!isLocalName && addr !== hostIp) || (isLocalName && hostIp.includes(":"))) { dropped++; continue; }
    if (seen.has(port) || kept >= maxKeep) { dropped++; continue; }
    seen.add(port); kept++;
    p[4] = hostIp;
    out.push(p.join(" "));
  }
  return { sdp: out.join(nl) + nl, kept, dropped };
}

// ── adaptation and estimates ──────────────────────────────────────────────────────────────────────

/**
 * Deliberately simple bitrate adaptation for a stereo music stream on a LAN. WebRTC already does jitter-buffering,
 * loss concealment, FEC and clock-drift correction; this only steps the encoder's ceiling down when the path is
 * lossy or slow and back up when it has been clean for a while. (Congestion on a real network is not simulated
 * by the automated tests; this controller is unit-tested on synthetic samples.)
 */
export class BitrateAdapter {
  private bad = 0;
  private good = 0;
  current: number;
  constructor(private preset: QualityPreset) { this.current = preset.bitrate; }
  setPreset(p: QualityPreset): void { this.preset = p; this.current = p.bitrate; this.bad = this.good = 0; }
  /** Feed one sample (≈ every 2 s). Returns a new bitrate when it should change, otherwise null. */
  update(sample: { lossFraction: number; rttMs: number | null }): number | null {
    const isBad = sample.lossFraction > 0.05 || (sample.rttMs !== null && sample.rttMs > 400);
    const isGood = sample.lossFraction < 0.01 && (sample.rttMs === null || sample.rttMs < 200);
    this.bad = isBad ? this.bad + 1 : 0;
    this.good = isGood ? this.good + 1 : 0;
    if (this.bad >= 2 && this.current > this.preset.minBitrate) {
      this.bad = 0; this.current = Math.max(this.preset.minBitrate, Math.round(this.current * 0.75)); return this.current;
    }
    if (this.good >= 5 && this.current < this.preset.bitrate) {
      this.good = 0; this.current = Math.min(this.preset.bitrate, Math.round(this.current * 1.2)); return this.current;
    }
    return null;
  }
}

/**
 * Estimated one-way delay (ms) from the host mix to the listener's output, EXCLUDING the listener's own audio
 * hardware path (Bluetooth and AirPlay typically add 100–300 ms more). Pipeline constant covers the WebAudio
 * capture buffer, Opus look-ahead and decoder; it is an estimate, not a measurement.
 */
export function estimateLatencyMs(p: { ptime: number; rttMs: number | null; jitterMs: number | null; offsetMs?: number }): number {
  const PIPELINE_MS = 22;
  return Math.round(PIPELINE_MS + p.ptime + (p.rttMs ?? 10) / 2 + (p.jitterMs ?? 30) + (p.offsetMs ?? 0));
}

/** Clamp helper for volume style values. */
export const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);
