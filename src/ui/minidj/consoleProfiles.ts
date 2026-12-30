/** Mini DJ Console layouts: which control groups show, plus compact/expanded. Pure data + sanitising; nothing here touches playback. */
import type { DeckPair } from "./consolePrefs";

export const CONSOLE_GROUPS = ["decks", "waves", "meters", "mixer", "autodj", "vdj", "accents", "camera", "quick", "preview"] as const;
export type ConsoleGroup = (typeof CONSOLE_GROUPS)[number];
export const GROUP_LABELS: Record<ConsoleGroup, string> = { decks: "Deck transport", waves: "Waveforms", meters: "Level meters", mixer: "Crossfader", autodj: "Auto DJ", vdj: "VDJ look / palette / blackout", accents: "Accent controls", camera: "Camera", quick: "Quick load", preview: "Visual preview" };
export type GroupFlags = Record<ConsoleGroup, boolean>;
export interface ConsoleLayout { pair: DeckPair; waveFps: number; compact: boolean; groups: GroupFlags }
export interface ConsoleProfile extends ConsoleLayout { id: string; name: string; builtin: boolean }

const flags = (on: ConsoleGroup[]): GroupFlags => Object.fromEntries(CONSOLE_GROUPS.map((g) => [g, on.includes(g)])) as GroupFlags;
export const BUILTIN_PROFILES: ConsoleProfile[] = [
  { id: "compact-dj", name: "Compact DJ", builtin: true, pair: "ab", waveFps: 10, compact: true, groups: flags(["decks", "waves", "meters", "mixer", "quick"]) },
  { id: "four-deck", name: "Four Deck", builtin: true, pair: "all", waveFps: 10, compact: false, groups: flags(["decks", "waves", "meters", "mixer", "quick"]) },
  { id: "vdj-performance", name: "VDJ Performance", builtin: true, pair: "ab", waveFps: 5, compact: true, groups: flags(["decks", "meters", "mixer", "vdj", "accents", "camera", "preview"]) },
  { id: "mixer-only", name: "Mixer Only", builtin: true, pair: "all", waveFps: 0, compact: true, groups: flags(["decks", "meters", "mixer"]) },
  { id: "autodj-monitor", name: "Auto DJ Monitor", builtin: true, pair: "all", waveFps: 0, compact: true, groups: flags(["autodj", "meters", "quick"]) },
];
export const DEFAULT_PROFILE_ID = "four-deck";
export const MAX_SAVED_PROFILES = 8;
export const profileById = (id: string, saved: ConsoleProfile[]): ConsoleProfile | null => BUILTIN_PROFILES.find((p) => p.id === id) ?? saved.find((p) => p.id === id) ?? null;

const PAIRS = ["auto", "ab", "cd", "all"] as const;
const FPS = [0, 5, 10, 15, 30];
export function sanitiseLayout(x: unknown, fallback: ConsoleLayout = BUILTIN_PROFILES[1]): ConsoleLayout {
  const o = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>;
  const g = (typeof o.groups === "object" && o.groups !== null ? o.groups : {}) as Record<string, unknown>;
  return {
    pair: (PAIRS as readonly unknown[]).includes(o.pair) ? (o.pair as DeckPair) : fallback.pair,
    waveFps: FPS.includes(o.waveFps as number) ? (o.waveFps as number) : fallback.waveFps,
    compact: typeof o.compact === "boolean" ? o.compact : fallback.compact,
    groups: Object.fromEntries(CONSOLE_GROUPS.map((k) => [k, typeof g[k] === "boolean" ? g[k] : fallback.groups[k]])) as GroupFlags,
  };
}
export function sanitiseSaved(x: unknown): ConsoleProfile[] {
  if (!Array.isArray(x)) return [];
  const out: ConsoleProfile[] = [];
  for (const p of x.slice(0, MAX_SAVED_PROFILES)) {
    if (typeof p !== "object" || p === null) continue;
    const o = p as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 32) : "";
    if (!name) continue;
    let id = typeof o.id === "string" && /^u-[a-z0-9-]{1,40}$/.test(o.id) ? o.id : `u-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 20)}-${out.length}`;
    if (out.some((p) => p.id === id)) id = `${id}-${out.length}`;
    out.push({ ...sanitiseLayout(o), id, name, builtin: false });
  }
  return out;
}
export const newProfileId = (name: string): string => `u-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "p"}-${Date.now().toString(36).slice(-6)}`;
export const layoutOf = (p: ConsoleLayout): ConsoleLayout => ({ pair: p.pair, waveFps: p.waveFps, compact: p.compact, groups: { ...p.groups } });
