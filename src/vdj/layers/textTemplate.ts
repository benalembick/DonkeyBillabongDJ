/**
 * Creative Studio WP4: text tokens and editable title templates. Tokens are a fixed allow-list substituted from application metadata:
 * there is no expression language and no script execution. A missing value renders as an empty string (or the token's fallback).
 */
import type { TextLayer } from "./types";

export const TOKENS = ["track", "artist", "bpm", "key", "event", "stage", "nextStage", "dj", "time", "date", "countdown", "stageRemaining"] as const;
export type TokenId = (typeof TOKENS)[number];
export const TOKEN_HELP: Record<TokenId, string> = { track: "Playing track title", artist: "Playing track artist", bpm: "Current BPM", key: "Musical key", event: "Event name", stage: "Active event stage", nextStage: "Upcoming stage", dj: "DJ name", time: "Clock time", date: "Today's date", countdown: "Countdown to the event/stage end", stageRemaining: "Time left in the stage" };
export type Meta = Partial<Record<TokenId, string>>;
const RE = /\{([A-Za-z_]{2,16})(?:\|([^{}]{0,40}))?\}/g;

/** `{track}` or `{track|Unknown}` (fallback after |). Unknown tokens are left out entirely. */
export function resolveTokens(text: string, meta: Meta | undefined): string {
  if (!text.includes("{")) return text;
  return text.replace(RE, (_m, name: string, fb?: string) => {
    if (!(TOKENS as readonly string[]).includes(name)) return "";
    const v = meta?.[name as TokenId]; return typeof v === "string" && v.length ? v.replace(/[\u0000-\u001f]/g, "").slice(0, 80) : (fb ?? "");
  });
}
export const hasTokens = (text: string): boolean => { RE.lastIndex = 0; const r = RE.test(text); RE.lastIndex = 0; return r; };

export interface TitleTemplate { id: string; name: string; category: string; text: string; layer: Partial<TextLayer> & { transform?: { x: number; y: number; scale: number; rotation: number; anchor: "center" | "bottom-left" | "top" | "bottom" | "top-left" } } }
const T = (x: number, y: number, a: "center" | "bottom-left" | "top" | "bottom" | "top-left" = "center", scale = 1) => ({ x, y, scale, rotation: 0, anchor: a });
export const TITLE_TEMPLATES: TitleTemplate[] = [
  { id: "event-title", name: "Event title", category: "Titles", text: "{event|Your Event}", layer: { size: 0.14, weight: "bold", font: "display", shadow: true, transform: T(0.5, 0.45) } },
  { id: "dj-name", name: "DJ name", category: "Titles", text: "{dj|DJ Name}", layer: { size: 0.1, weight: "bold", font: "display", spacing: 0.08, outline: "#000000", outlineW: 0.08, transform: T(0.5, 0.5) } },
  { id: "welcome", name: "Welcome message", category: "Messages", text: "Welcome!\nLet's dance", layer: { size: 0.12, font: "rounded", fill2: "#ff9ad5", gradAngle: 90, transform: T(0.5, 0.5) } },
  { id: "announce", name: "Announcement", category: "Messages", text: "Announcement", layer: { size: 0.07, wrap: true, bg: "#000000", bgAlpha: 0.65, pad: 0.4, bgRadius: 0.25, transform: T(0.5, 0.5, "center", 0.9) } },
  { id: "lower-third", name: "Lower third", category: "Titles", text: "{dj|Name}\n{event|Event}", layer: { size: 0.055, align: "left", bg: "#101030", bgAlpha: 0.75, pad: 0.45, bgRadius: 0.12, transform: T(0.04, 0.95, "bottom-left", 0.6) } },
  { id: "sponsor", name: "Sponsor branding", category: "Branding", text: "Sponsored by Your Sponsor", layer: { size: 0.045, weight: "normal", color: "#e8e8ff", transform: T(0.5, 0.94, "bottom") } },
  { id: "now-playing", name: "Now playing", category: "Information", text: "Now playing\n{artist} — {track}", layer: { size: 0.05, align: "left", bg: "#000000", bgAlpha: 0.55, pad: 0.4, bgRadius: 0.2, wrap: true, transform: T(0.03, 0.06, "top-left", 0.7) } },
  { id: "countdown", name: "Countdown", category: "Information", text: "{countdown|--:--}", layer: { size: 0.22, weight: "bold", font: "mono", transform: T(0.5, 0.5) } },
  { id: "stage-name", name: "Event stage name", category: "Information", text: "{stage}", layer: { size: 0.09, font: "display", spacing: 0.06, transform: T(0.5, 0.12, "top") } },
  { id: "closing", name: "Closing message", category: "Messages", text: "Thank you!\nGood night", layer: { size: 0.12, font: "serif", fill2: "#ffd479", gradAngle: 90, transform: T(0.5, 0.5) } },
  { id: "ticker", name: "Scrolling ticker", category: "Messages", text: "Welcome to the party · Drinks at the bar · Photos by the door", layer: { size: 0.05, ticker: 0.12, bg: "#000000", bgAlpha: 0.6, pad: 0.35, bgRadius: 0, transform: T(0.5, 0.94, "bottom") } },
];
