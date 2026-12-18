/**
 * Remote diagnostics (Phase R2.1): small, bounded, privacy-safe measurements shared by the phone, the host server and
 * the desktop panel. Pure logic only (no DOM, no Electron) so it is unit-tested directly.
 *
 * What is measured, and what is deliberately NOT mixed together:
 *   control  — WebSocket round trip, its jitter, command→acknowledgement time, host state propagation delay,
 *              reconnections, time since the last heartbeat. (How responsive the controls feel.)
 *   audio    — stream status, bitrate, packet loss, jitter buffer, concealment, stalls, estimated delay.
 *              (How the live sound is arriving. It is a separate connection and is never folded into the above.)
 * Nothing here contains a token, a PIN, a file path or audio.
 */

export interface Parsed<T> { ok: true; value: T }
export interface Failed { ok: false; reason: string }

/** Fixed-size window of recent samples. Memory is bounded by `cap` whatever the uptime. */
export class Rolling {
  private a: number[] = [];
  constructor(private cap = 30) {}
  push(n: number): void { if (!Number.isFinite(n)) return; this.a.push(n); if (this.a.length > this.cap) this.a.shift(); }
  get count(): number { return this.a.length; }
  get last(): number | null { return this.a.length ? this.a[this.a.length - 1]! : null; }
  clear(): void { this.a.length = 0; }
  private sorted(): number[] { return [...this.a].sort((x, y) => x - y); }
  median(): number | null { const s = this.sorted(); return s.length ? s[Math.floor((s.length - 1) / 2)]! : null; }
  p95(): number | null { const s = this.sorted(); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)]! : null; }
  /** Mean absolute difference of consecutive samples (the RFC 3550 idea of jitter, unsmoothed). */
  jitter(): number | null {
    if (this.a.length < 3) return null;
    let sum = 0;
    for (let i = 1; i < this.a.length; i++) sum += Math.abs(this.a[i]! - this.a[i - 1]!);
    return sum / (this.a.length - 1);
  }
}

const r1 = (n: number | null | undefined): number | null => (typeof n === "number" && Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

/** Feature flags a phone reports. A fixed whitelist: the host never stores free-form capability text. */
export const CAPABILITY_KEYS = ["webrtc", "audioContext", "setSinkId", "airplay", "wakeLock", "mediaSession", "touch", "pointer", "standalone", "visibility", "secureContext"] as const;
export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];
export type CapabilityMap = Partial<Record<CapabilityKey, boolean>>;

export interface BrowserInfo { name: string; os: string; version: string }

/** Coarse browser/OS from a user-agent string. No full UA string is kept (it can be a fingerprint). */
export function parseBrowser(ua: string): BrowserInfo {
  const u = ua || "";
  const os = /iPhone/.test(u) ? "iOS (iPhone)" : /iPad/.test(u) || (/Macintosh/.test(u) && /Mobile\//.test(u)) ? "iPadOS" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS X|Macintosh/.test(u) ? "macOS" : /CrOS/.test(u) ? "ChromeOS" : /Linux/.test(u) ? "Linux" : "Unknown";
  let name = "Unknown", version = "";
  let m: RegExpExecArray | null;
  if ((m = /(?:EdgA?|Edg)\/([\d.]+)/.exec(u))) { name = "Edge"; version = m[1]!; }
  else if ((m = /(?:CriOS|Chrome)\/([\d.]+)/.exec(u))) { name = /CriOS/.test(u) ? "Chrome (iOS)" : "Chrome"; version = m[1]!; }
  else if ((m = /(?:FxiOS|Firefox)\/([\d.]+)/.exec(u))) { name = "Firefox"; version = m[1]!; }
  else if (/Safari\//.test(u) && (m = /Version\/([\d.]+)/.exec(u))) { name = "Safari"; version = m[1]!; }
  else if (/AppleWebKit\//.test(u)) { name = "WebKit"; m = /AppleWebKit\/([\d.]+)/.exec(u); version = m?.[1] ?? ""; }
  return { name, os, version: version.split(".").slice(0, 2).join(".") };
}

/** One phone's self-report, sent every few seconds. Every field is bounded when parsed. */
export interface ClientDiag {
  browser: BrowserInfo;
  view: { w: number; h: number; dpr: number; portrait: boolean; standalone: boolean };
  visible: boolean;
  control: {
    rttMs: number | null; rttMedianMs: number | null; jitterMs: number | null;
    ackMedianMs: number | null; ackP95Ms: number | null; acks: number; ackFailures: number;
    propagationMs: number | null; reconnects: number; heartbeatAgeMs: number | null;
  };
  caps: CapabilityMap;
  audio: null | {
    status: string; source: string; quality: string; kbps: number | null; lossPct: number; jitterBufferMs: number | null; concealedPct: number;
    stalls: number; estimatedDelayMs: number | null; rttMs: number | null; volumeMode: string; screenAwake: boolean;
  };
}

const s = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max) : "");
const n = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v * 10) / 10)) : null);
const nz = (v: unknown, lo: number, hi: number): number => n(v, lo, hi) ?? 0;
const b = (v: unknown): boolean => v === true;

/** Strict, clamped parse of a phone's diagnostics. Anything unexpected is dropped, never trusted. */
export function parseDiag(raw: unknown): Parsed<ClientDiag> | Failed {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "bad diag" };
  const d = raw as Record<string, unknown>;
  const br = (d.browser ?? {}) as Record<string, unknown>;
  const vw = (d.view ?? {}) as Record<string, unknown>;
  const c = (d.control ?? {}) as Record<string, unknown>;
  const caps: CapabilityMap = {};
  const rc = (d.caps ?? {}) as Record<string, unknown>;
  for (const k of CAPABILITY_KEYS) if (typeof rc[k] === "boolean") caps[k] = rc[k] as boolean;
  let audio: ClientDiag["audio"] = null;
  if (d.audio && typeof d.audio === "object") {
    const a = d.audio as Record<string, unknown>;
    audio = {
      status: s(a.status, 16), source: s(a.source, 8), quality: s(a.quality, 12), kbps: n(a.kbps, 0, 5000), lossPct: nz(a.lossPct, 0, 100), jitterBufferMs: n(a.jitterBufferMs, 0, 5000),
      concealedPct: nz(a.concealedPct, 0, 100), stalls: Math.round(nz(a.stalls, 0, 100000)), estimatedDelayMs: n(a.estimatedDelayMs, 0, 20000), rttMs: n(a.rttMs, 0, 20000),
      volumeMode: s(a.volumeMode, 10), screenAwake: b(a.screenAwake),
    };
  }
  return {
    ok: true,
    value: {
      browser: { name: s(br.name, 24), os: s(br.os, 24), version: s(br.version, 12) },
      view: { w: Math.round(nz(vw.w, 0, 10000)), h: Math.round(nz(vw.h, 0, 10000)), dpr: nz(vw.dpr, 0, 10), portrait: b(vw.portrait), standalone: b(vw.standalone) },
      visible: b(d.visible),
      control: {
        rttMs: n(c.rttMs, 0, 60000), rttMedianMs: n(c.rttMedianMs, 0, 60000), jitterMs: n(c.jitterMs, 0, 60000), ackMedianMs: n(c.ackMedianMs, 0, 60000), ackP95Ms: n(c.ackP95Ms, 0, 60000),
        acks: Math.round(nz(c.acks, 0, 1e9)), ackFailures: Math.round(nz(c.ackFailures, 0, 1e9)), propagationMs: n(c.propagationMs, -60000, 60000), reconnects: Math.round(nz(c.reconnects, 0, 1e6)), heartbeatAgeMs: n(c.heartbeatAgeMs, 0, 1e7),
      },
      caps, audio,
    },
  };
}

/** Simple traffic-light summary. Control and audio are judged separately and never combined. */
export type Health = "good" | "fair" | "poor" | "unknown";
export function controlHealth(c: { rttMedianMs: number | null; jitterMs: number | null; heartbeatAgeMs: number | null }): Health {
  if (c.rttMedianMs === null) return "unknown";
  if ((c.heartbeatAgeMs ?? 0) > 5000 || c.rttMedianMs >= 250 || (c.jitterMs ?? 0) >= 120) return "poor";
  if (c.rttMedianMs >= 80 || (c.jitterMs ?? 0) >= 40) return "fair";
  return "good";
}
export function audioHealth(a: { status: string; lossPct: number; concealedPct: number; jitterBufferMs: number | null } | null): Health {
  if (!a || a.status === "idle") return "unknown";
  if (a.status === "error" || a.status === "reconnecting" || a.status === "buffering" || a.lossPct >= 5 || a.concealedPct >= 8) return "poor";
  if (a.lossPct >= 1 || a.concealedPct >= 2 || (a.jitterBufferMs ?? 0) >= 200) return "fair";
  return a.status === "live" ? "good" : "unknown";
}

// ── Exportable report ─────────────────────────────────────────────────────────

export interface ReportDevice {
  name: string; profile: string; audioPermission: string; connected: boolean;
  server: { rttMs: number | null; processingMedianMs: number | null; connectedForSec: number | null; reconnects: number; heartbeatAgeMs: number | null };
  remote: ClientDiag | null;
  audioHost: null | { status: string; source: string; quality: string; kbps: number; bitrate: number; lossPct: number; jitterMs: number | null; concealedPct: number; estimatedDelayMs: number; offsetMs: number };
}
export interface DiagnosticReport {
  kind: "donkeybillabongdj-remote-diagnostics"; version: 1;
  generatedAt: string;
  app: { version: string; platform: string };
  server: { running: boolean; port: number | null; interface: string | null; transport: "http+ws (not encrypted); WebRTC media encrypted"; messagesIn: number; messagesOut: number; rejected: number; droppedTicks: number; locked: boolean };
  audio: { enabled: boolean; mode: string; quality: string; fallback: string; hostSpeakersMuted: boolean; liveListeners: number; hostDelayMs: number };
  hostCpu: { appPercent: number | null; note: string } | null;
  devices: ReportDevice[];
  notes: string[];
}

/**
 * Builds the shareable report from already-sanitised parts. Because it is assembled from named fields (never by
 * spreading host objects) nothing unlisted can leak; `assertNoSecrets` is the second line of defence.
 */
export function buildReport(input: Omit<DiagnosticReport, "kind" | "version" | "notes"> & { notes?: string[] }): DiagnosticReport {
  const rep: DiagnosticReport = {
    kind: "donkeybillabongdj-remote-diagnostics", version: 1,
    generatedAt: input.generatedAt, app: input.app, server: input.server, audio: input.audio, hostCpu: input.hostCpu, devices: input.devices,
    notes: input.notes ?? [
      "Measurements are rolling windows from the last minute or so, taken on the devices named above.",
      "Control and audio measurements are separate connections and are not combined.",
      "Estimated audio delay excludes the phone's own output hardware (Bluetooth/AirPlay add more).",
      "No tokens, PINs, file paths or audio are included.",
    ],
  };
  assertNoSecrets(rep);
  return rep;
}

const SECRET_PATTERNS: RegExp[] = [
  /[A-Za-z]:\\[^\s"]+/,                       // Windows paths
  /\/(Users|home|Volumes)\/[^\s"]+/,           // macOS / Linux paths
  /\b(token|cookie|set-cookie|authorization|tokenHash)\b/i,
  /\bpin\b\W{0,3}\d{6}\b/i,
];
/** Throws if the serialised report contains anything that looks like a credential or a file path. */
export function assertNoSecrets(rep: unknown): void {
  const text = JSON.stringify(rep);
  for (const re of SECRET_PATTERNS) if (re.test(text)) throw new Error(`diagnostic report would leak: ${re}`);
}

export const roundMs = r1;
