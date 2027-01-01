/**
 * Screen Wall (SW-01): the contract between the screen-only server, the browser screens and the app. Pure: no DOM, no Node.
 * Screens can only announce themselves and report what they are. There is deliberately no message that reaches a DJ command.
 */
export const WALL_PROTOCOL = 1;
export const DEFAULT_WALL_PORT = 8767;
/** Screens connected at once. */
export const MAX_SCREENS = 32;
/** Screens remembered (number, colour and name) between sessions. */
export const MAX_SLOTS = 64;
export const MAX_WALL_MESSAGE = 4096;
export const MAX_NAME = 32;
export const PING_MS = 3000;
export const DEAD_MS = 10_000;

/** Dark enough for white numbers, far enough apart to name across a room. */
export const SLOT_COLOURS = [
  { name: "Blue", hex: "#1769d1" }, { name: "Orange", hex: "#c25700" }, { name: "Green", hex: "#177a3c" }, { name: "Pink", hex: "#b8256f" },
  { name: "Purple", hex: "#6b3fc4" }, { name: "Red", hex: "#b52a2a" }, { name: "Teal", hex: "#0d7680" }, { name: "Gold", hex: "#8a6a00" },
  { name: "Navy", hex: "#263a8f" }, { name: "Brown", hex: "#7a4a2b" }, { name: "Slate", hex: "#4a5568" }, { name: "Plum", hex: "#702459" },
] as const;
export const colourFor = (n: number) => SLOT_COLOURS[(Math.max(1, n) - 1) % SLOT_COLOURS.length]!;

export interface ScreenCaps {
  /** Viewport in CSS pixels, and the pixel ratio that turns them into device pixels. */
  css: [number, number];
  screen: [number, number];
  pixelRatio: number;
  orientation: "portrait" | "landscape";
  webrtc: boolean;
  fullscreen: boolean;
  wakeLock: boolean;
  secureContext: boolean;
  visible: boolean;
  isFullscreen: boolean;
}

export type ByeCode = "removed" | "disconnected" | "ended" | "bad-token" | "locked" | "full" | "replaced" | "version" | "rate";
export type ScreenMsg =
  | { t: "hello"; v: number; token: string; tab: string; deviceId: string | null; name: string; caps: ScreenCaps }
  | { t: "caps"; caps: ScreenCaps }
  | { t: "name"; name: string }
  | { t: "pong"; n: number };
export type HostMsg =
  | { t: "welcome"; deviceId: string; number: number; name: string }
  | { t: "you"; number: number; name: string }
  | { t: "ping"; n: number }
  | { t: "identify" }
  | { t: "bye"; code: ByeCode; reason: string };

export interface ScreenInfo {
  deviceId: string;
  number: number;
  name: string;
  connected: boolean;
  simulated: boolean;
  rttMs: number | null;
  caps: ScreenCaps | null;
  /** Things this browser cannot do, in words. */
  limits: string[];
}

export interface WallAddress { iface: string; address: string; label: string }
export interface WallStatus {
  running: boolean;
  error: string | null;
  port: number;
  suggestedPort: number | null;
  iface: string | null;
  addresses: WallAddress[];
  /** Address a screen opens, including this session's join code (null when stopped). */
  joinUrl: string | null;
  url: string | null;
  locked: boolean;
  screens: ScreenInfo[];
}

export const cleanName = (s: unknown): string => String(s ?? "").replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

const dim = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(20_000, Math.max(0, Math.round(v))) : 0);
const pair = (v: unknown): [number, number] => (Array.isArray(v) ? [dim(v[0]), dim(v[1])] : [0, 0]);

export function cleanCaps(raw: unknown): ScreenCaps {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const css = pair(r.css);
  const ratio = Number(r.pixelRatio);
  return {
    css, screen: pair(r.screen), pixelRatio: Number.isFinite(ratio) ? Math.min(8, Math.max(0.5, ratio)) : 1,
    orientation: r.orientation === "portrait" || r.orientation === "landscape" ? r.orientation : css[1] > css[0] ? "portrait" : "landscape",
    webrtc: r.webrtc === true, fullscreen: r.fullscreen === true, wakeLock: r.wakeLock === true,
    secureContext: r.secureContext === true, visible: r.visible !== false, isFullscreen: r.isFullscreen === true,
  };
}

export function limitsOf(c: ScreenCaps): string[] {
  const out: string[] = [];
  if (!c.webrtc) out.push("Cannot receive live video (no WebRTC)");
  if (!c.fullscreen) out.push("No full-screen button (on iPhone use Add to Home Screen)");
  if (!c.wakeLock) out.push("Cannot keep itself awake (turn off Auto-Lock on the device)");
  return out;
}

const ID = /^[A-Za-z0-9_-]{8,40}$/;

/** A screen's message, or null when it is not one we accept. */
export function parseScreenMsg(text: string): ScreenMsg | null {
  if (text.length > MAX_WALL_MESSAGE) return null;
  let m: Record<string, unknown>;
  try { m = JSON.parse(text) as Record<string, unknown>; } catch { return null; }
  if (!m || typeof m !== "object") return null;
  switch (m.t) {
    case "hello":
      if (typeof m.v !== "number" || typeof m.token !== "string" || m.token.length > 100 || typeof m.tab !== "string" || !ID.test(m.tab)) return null;
      return { t: "hello", v: m.v, token: m.token, tab: m.tab, deviceId: typeof m.deviceId === "string" && ID.test(m.deviceId) ? m.deviceId : null, name: cleanName(m.name), caps: cleanCaps(m.caps) };
    case "caps": return { t: "caps", caps: cleanCaps(m.caps) };
    case "name": return { t: "name", name: cleanName(m.name) };
    case "pong": return typeof m.n === "number" ? { t: "pong", n: m.n } : null;
    default: return null;
  }
}
