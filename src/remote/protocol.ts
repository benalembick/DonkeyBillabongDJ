/**
 * DonkeyBillabongDJ Remote — shared protocol (host main process, host renderer, phone web app, tests).
 *
 * Pure data + validation only: no Electron, DOM or Node APIs, so every side can import it.
 * The desktop renderer stays the single authority; remote clients send validated commands and receive state.
 * See docs/architecture/REMOTE_COMPANION.md.
 */

export const PROTOCOL_VERSION = 1;
/** Oldest client protocol the host still talks to. */
export const MIN_PROTOCOL_VERSION = 1;
export const DEFAULT_REMOTE_PORT = 8765;
/** Hard ceiling for any inbound WebSocket message / HTTP body (bytes). */
export const MAX_MESSAGE_BYTES = 4096;
export const MAX_DECKS = 4;

// ── Permissions ────────────────────────────────────────────────────────────────

export const CAPABILITIES = [
  "view", // receive state (decks, mixer, Auto DJ)
  "decks", // transport, tempo, seek, hot cues, eject
  "mixer", // channel / master / crossfader / cue
  "master", // master level specifically (can be withheld from "mixer")
  "library.browse", // search + artwork
  "library.load", // load a track to a deck
  "queue", // add to the Auto DJ queue
  "autodj.view",
  "autodj.control", // start / pause / resume / stop / skip, reorder / remove queue entries
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export interface PermissionProfile { id: string; label: string; description: string; caps: readonly Capability[] }

/** Guest / Lighting / Event profiles arrive in later phases (R4–R6); only what the host can enforce today is offered. */
export const PROFILES: readonly PermissionProfile[] = [
  { id: "full", label: "Full DJ", description: "Decks, mixer, library and Auto DJ", caps: ["view", "decks", "mixer", "master", "library.browse", "library.load", "queue", "autodj.view", "autodj.control"] },
  { id: "assistant", label: "DJ Assistant", description: "Browse the library and queue tracks; no deck or mixer control", caps: ["view", "library.browse", "queue", "autodj.view"] },
  { id: "autodj", label: "Auto DJ Supervisor", description: "Monitor and manage Auto DJ", caps: ["view", "library.browse", "queue", "autodj.view", "autodj.control"] },
  { id: "readonly", label: "Read Only", description: "Watch decks, mixer and Auto DJ only", caps: ["view", "autodj.view"] },
];
export const DEFAULT_PROFILE = "full";

export function profileById(id: string): PermissionProfile | null { return PROFILES.find((p) => p.id === id) ?? null; }
export function hasCap(caps: readonly string[], cap: Capability): boolean { return caps.includes(cap); }

// ── Remote command vocabulary ──────────────────────────────────────────────────
// Bus actions a remote client may send. Anything else is rejected: there is no generic command execution.

export type BusRule = { cap: Capability; kind: "button" | "absolute"; /** Needs confirm:true from the client (high impact). */ confirm?: boolean; /** Press/release pair; the host releases it when the client vanishes. */ momentary?: boolean };

const DECK_BUTTONS: Record<string, BusRule> = {
  play: { cap: "decks", kind: "button" },
  cue: { cap: "decks", kind: "button", momentary: true },
  sync: { cap: "decks", kind: "button" },
  keylock: { cap: "decks", kind: "button" },
  "tempo.reset": { cap: "decks", kind: "button" },
  eject: { cap: "decks", kind: "button", confirm: true },
};
const CHANNEL_ABS = ["gain", "eq.high", "eq.mid", "eq.low", "filter", "volume"] as const;
const CHANNEL_BUTTONS = ["cue", "xfader.a", "xfader.thru", "xfader.b"] as const;

/** Rule for an action id given the number of decks the host exposes, or null if it is not remotely controllable. */
export function busRule(action: string, deckCount: number): BusRule | null {
  let m = /^deck([1-4])\.(.+)$/.exec(action);
  if (m) {
    if (Number(m[1]) > deckCount) return null;
    const rest = m[2];
    if (DECK_BUTTONS[rest]) return DECK_BUTTONS[rest];
    if (rest === "tempo" || rest === "seek") return { cap: "decks", kind: "absolute" };
    const h = /^hotcue\.([1-8])(\.clear)?$/.exec(rest);
    if (h) return h[2] ? { cap: "decks", kind: "button", confirm: true } : { cap: "decks", kind: "button", momentary: true };
    return null;
  }
  m = /^mixer\.channel([1-4])\.(.+)$/.exec(action);
  if (m) {
    if (Number(m[1]) > deckCount) return null;
    if ((CHANNEL_ABS as readonly string[]).includes(m[2])) return { cap: "mixer", kind: "absolute" };
    if ((CHANNEL_BUTTONS as readonly string[]).includes(m[2])) return { cap: "mixer", kind: "button" };
    return null;
  }
  if (action === "mixer.crossfader" || action === "mixer.headphone.mix" || action === "mixer.headphone.level") return { cap: "mixer", kind: "absolute" };
  if (action === "mixer.master.level") return { cap: "master", kind: "absolute" };
  return null;
}

export const AUTODJ_ACTIONS = ["start", "restart", "pause", "resume", "stop", "skip", "queue.add", "queue.remove", "queue.move", "queue.playNext"] as const;
export type AutoDjAction = (typeof AUTODJ_ACTIONS)[number];
export const LOAD_CAP: Capability = "library.load";

// ── Wire messages ──────────────────────────────────────────────────────────────

/** Client → host (WebSocket, JSON). */
import { parseAudioMsg, type AudioClientMsg, type AudioServerMsg } from "./audio";

export type ClientMsg =
  | { t: "hello"; v: number; now: number; layout?: string }
  | { t: "ping"; n: number; now: number }
  | { t: "resync" }
  | { t: "audio"; a: AudioClientMsg }
  | { t: "cmd"; id: string; seq: number; ts: number; c: RemoteCommand };

export type RemoteCommand =
  | { k: "bus"; a: string; v: number; confirm?: boolean }
  | { k: "load"; deck: number; track: string; confirm?: boolean }
  | { k: "autodj"; a: AutoDjAction; playlist?: string; track?: string; index?: number; to?: number; expect?: string; confirm?: boolean };

/** Host → client. */
export type ServerMsg =
  | { t: "welcome"; v: number; session: string; caps: string[]; profile: string; host: HostInfo; now: number; serverTime: number; locked: boolean }
  | { t: "state"; rev: number; full: true; state: RemoteState }
  | { t: "patch"; rev: number; base: number; patch: Partial<RemoteState> }
  | { t: "tick"; rev: number; at: number; decks: DeckTick[]; levels: number[]; master: number; xf: number }
  | { t: "pong"; n: number; now: number; serverTime: number }
  | { t: "ack"; id: string; ok: boolean; reason?: string; code?: RejectCode }
  | { t: "locked"; locked: boolean }
  | { t: "audio"; a: AudioServerMsg }
  | { t: "bye"; reason: string };

export type RejectCode =
  | "unauthorised" | "locked" | "forbidden" | "invalid" | "unknown" | "duplicate" | "stale" | "rate" | "confirm" | "unavailable" | "refused";

export interface HostInfo { name: string; platform: "win32" | "darwin" | "linux" | string; appVersion: string; deckCount: number; features: HostFeatures }
/** Capability negotiation: only controls whose backend exists on this host are advertised. */
export interface HostFeatures { decks: boolean; mixer: boolean; library: boolean; autodj: boolean; hotcues: boolean; headphoneCue: boolean; artwork: boolean; audio?: boolean }

// ── State model (compact; no file paths, ever) ─────────────────────────────────

export interface RemoteTrack {
  /** Opaque id, never a file path. */
  id: string;
  title: string;
  artist: string;
  album: string;
  bpm: number | null;
  key: string | null;
  camelot: string | null;
  duration: number;
  art: string | null;
  year?: number;
  genre?: string;
  energy?: number | null;
  available: boolean;
  unavailableReason?: string;
}
export interface RemoteCue { n: number; time: number | null; name: string; color: string | null }
export interface RemoteDeck {
  index: number;
  letter: string;
  status: "empty" | "loading" | "ready" | "error";
  error?: string;
  playing: boolean;
  previewing: boolean;
  track: RemoteTrack | null;
  duration: number;
  /** Tempo slider −1..1 and the resulting playback rate (1 = original). */
  tempo: number;
  /** The value the deckN.tempo action expects (0..1, 0.5 = centre); writing it back round-trips. */
  tempoSlider: number;
  /** Slider range as a fraction (0.08 = ±8%). */
  tempoRange: number;
  rate: number;
  sync: boolean;
  keylock: boolean;
  master: boolean;
  loop: { start: number; end: number } | null;
  cues: RemoteCue[];
  grid: "none" | "manual" | "analysed" | "unreliable";
  beatOffset: number | null;
  originalBpm: number | null;
  /** Current (tempo-adjusted) BPM. */
  bpm: number | null;
  audible: boolean;
  loadProgress: number | null;
}
export interface RemoteChannel { gain: number; eqHigh: number; eqMid: number; eqLow: number; filter: number; volume: number; cue: boolean; mute: boolean; xfader: "left" | "thru" | "right" }
export interface RemoteMixer { channels: RemoteChannel[]; crossfader: number; master: number; headMix: number; headLevel: number }
export interface RemoteAutoDj {
  status: "OFF" | "ACTIVE" | "PAUSED" | "TRANSITIONING";
  message: string;
  deck: number;
  current: RemoteTrack | null;
  upcoming: RemoteTrack[];
  upcomingTotal: number;
  playedCount: number;
  preparing: boolean;
  queueLocked: boolean;
  nextSeconds: number | null;
  transition: { progress: number; seconds: number; outDeck: number; inDeck: number } | null;
  plan: { kind: string; seconds: number | null } | null;
  mode: { shuffle: boolean; keyAware: boolean; repeat: boolean };
  /** Prepared (event) stage sets own the queue; remote queue edits are refused. */
  prepared: boolean;
  playlistId: string | null;
  automationDecks: number[];
}
export interface RemoteState { decks: RemoteDeck[]; mixer: RemoteMixer; autodj: RemoteAutoDj; meta: { deckMode: 2 | 4; lockPlayingDecks: boolean; protectMaster: boolean; tempoDownIsFaster: boolean } }

/** Fast-changing per-deck values; interpolated locally between ticks. */
export interface DeckTick { i: number; pos: number; playing: boolean; rate: number }

// ── Library HTTP API ───────────────────────────────────────────────────────────

export interface LibraryQuery {
  q?: string; artist?: string; album?: string; genre?: string;
  bpmMin?: number; bpmMax?: number; key?: string; yearMin?: number; yearMax?: number; energyMin?: number;
  sort?: "title" | "artist" | "bpm" | "added" | "year"; dir?: "asc" | "desc";
  offset?: number; limit?: number;
  collection?: string;
}
export interface LibraryPage { total: number; offset: number; items: RemoteTrack[]; nextOffset: number | null; tookMs: number }
export interface CollectionSummary { id: string; kind: "playlist"; name: string; count: number }

// ── Validation (used by host main, host renderer, tests) ───────────────────────

export function isFiniteNumber(n: unknown): n is number { return typeof n === "number" && Number.isFinite(n); }
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const TRACK_ID_RE = /^[a-z0-9]{8,24}$/;
export const isTrackId = (s: unknown): s is string => typeof s === "string" && TRACK_ID_RE.test(s);

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

/** Strict structural parse of one inbound client message. Never throws. */
export function parseClientMsg(raw: unknown): Parsed<ClientMsg> {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "not an object" };
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case "hello": return isFiniteNumber(m.v) && isFiniteNumber(m.now) ? { ok: true, value: { t: "hello", v: m.v, now: m.now, layout: typeof m.layout === "string" ? m.layout.slice(0, 24) : undefined } } : { ok: false, reason: "bad hello" };
    case "ping": return isFiniteNumber(m.n) && isFiniteNumber(m.now) ? { ok: true, value: { t: "ping", n: m.n, now: m.now } } : { ok: false, reason: "bad ping" };
    case "resync": return { ok: true, value: { t: "resync" } };
    case "audio": { const a = parseAudioMsg(m.a); return a.ok ? { ok: true, value: { t: "audio", a: a.value } } : { ok: false, reason: a.reason }; }
    case "cmd": {
      if (typeof m.id !== "string" || !ID_RE.test(m.id)) return { ok: false, reason: "bad command id" };
      if (!isFiniteNumber(m.seq) || !isFiniteNumber(m.ts)) return { ok: false, reason: "bad seq/ts" };
      const c = parseCommand(m.c);
      if (!c.ok) return c;
      return { ok: true, value: { t: "cmd", id: m.id, seq: m.seq, ts: m.ts, c: c.value } };
    }
    default: return { ok: false, reason: "unknown message type" };
  }
}

export function parseCommand(raw: unknown): Parsed<RemoteCommand> {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "bad command" };
  const c = raw as Record<string, unknown>;
  const confirm = c.confirm === true;
  if (c.k === "bus") {
    if (typeof c.a !== "string" || c.a.length > 64 || !/^[a-z0-9.]+$/.test(c.a)) return { ok: false, reason: "bad action" };
    if (!isFiniteNumber(c.v) || c.v < 0 || c.v > 1) return { ok: false, reason: "value out of range" };
    return { ok: true, value: { k: "bus", a: c.a, v: c.v, confirm } };
  }
  if (c.k === "load") {
    if (!Number.isInteger(c.deck) || (c.deck as number) < 0 || (c.deck as number) >= MAX_DECKS) return { ok: false, reason: "bad deck" };
    if (!isTrackId(c.track)) return { ok: false, reason: "bad track id" };
    return { ok: true, value: { k: "load", deck: c.deck as number, track: c.track, confirm } };
  }
  if (c.k === "autodj") {
    if (typeof c.a !== "string" || !(AUTODJ_ACTIONS as readonly string[]).includes(c.a)) return { ok: false, reason: "bad autodj action" };
    const out: RemoteCommand = { k: "autodj", a: c.a as AutoDjAction, confirm };
    if (c.playlist !== undefined) { if (typeof c.playlist !== "string" || c.playlist.length > 80) return { ok: false, reason: "bad playlist" }; out.playlist = c.playlist; }
    if (c.track !== undefined) { if (!isTrackId(c.track)) return { ok: false, reason: "bad track id" }; out.track = c.track; }
    if (c.expect !== undefined) { if (!isTrackId(c.expect)) return { ok: false, reason: "bad expect" }; out.expect = c.expect; }
    for (const k of ["index", "to"] as const) if (c[k] !== undefined) { if (!Number.isInteger(c[k]) || (c[k] as number) < 0 || (c[k] as number) > 5000) return { ok: false, reason: `bad ${k}` }; out[k] = c[k] as number; }
    return { ok: true, value: out };
  }
  return { ok: false, reason: "unknown command kind" };
}

/** Capability a command needs; null = invalid. */
export function commandCap(c: RemoteCommand, deckCount: number): { cap: Capability; confirm: boolean; momentary: boolean; absolute: boolean } | null {
  if (c.k === "bus") {
    const r = busRule(c.a, deckCount);
    return r ? { cap: r.cap, confirm: !!r.confirm, momentary: !!r.momentary, absolute: r.kind === "absolute" } : null;
  }
  if (c.k === "load") return c.deck < deckCount ? { cap: LOAD_CAP, confirm: false, momentary: false, absolute: false } : null;
  const queueOnly = c.a === "queue.add";
  return { cap: queueOnly ? "queue" : "autodj.control", confirm: false, momentary: false, absolute: false };
}

/** Removes anything that looks like a filesystem path from a user-visible string. */
export function scrubText(s: string, max = 200): string {
  const t = s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/([A-Za-z]:\\|\\\\|\/(Users|home|Volumes)\/)[^\s]*/g, "…").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}
