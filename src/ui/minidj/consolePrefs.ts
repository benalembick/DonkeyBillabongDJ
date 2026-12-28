/** Mini DJ Console presentation preferences (S02-A): visibility, collapsed, displayed deck pair. Nothing about playback is stored. */
export const CONSOLE_PREFS_KEY = "dbdj.minidj.v1";
export type DeckPair = "auto" | "ab" | "cd" | "all";
export const DECK_PAIRS: readonly DeckPair[] = ["auto", "ab", "cd", "all"];
/** waveFps: 0 = waveforms off; meters: level meters on/off. Both stop all drawing when off. */
export const WAVE_FPS_CHOICES = [0, 5, 10, 15, 30] as const;
/** x/y: window position in px (null = default corner); w: width px; all clamped on use so the panel can never be lost off-screen. */
export interface ConsolePrefs { v: 1; open: boolean; collapsed: boolean; pair: DeckPair; waveFps: number; meters: boolean; x: number | null; y: number | null; w: number }
export const DEFAULT_CONSOLE_PREFS: ConsolePrefs = { v: 1, open: false, collapsed: false, pair: "auto", waveFps: 10, meters: true, x: null, y: null, w: 760 };
export interface PrefsStorage { getItem(k: string): string | null; setItem(k: string, v: string): void }

export function sanitiseConsolePrefs(x: unknown): ConsolePrefs {
  const o = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>;
  if (o.v !== 1) return { ...DEFAULT_CONSOLE_PREFS };
  return { v: 1, open: o.open === true, collapsed: o.collapsed === true, pair: DECK_PAIRS.includes(o.pair as DeckPair) ? (o.pair as DeckPair) : "auto",
    waveFps: (WAVE_FPS_CHOICES as readonly number[]).includes(o.waveFps as number) ? (o.waveFps as number) : DEFAULT_CONSOLE_PREFS.waveFps, meters: o.meters !== false,
    x: typeof o.x === "number" && Number.isFinite(o.x) ? Math.round(o.x) : null, y: typeof o.y === "number" && Number.isFinite(o.y) ? Math.round(o.y) : null,
    w: typeof o.w === "number" && Number.isFinite(o.w) ? Math.max(360, Math.min(2400, Math.round(o.w))) : DEFAULT_CONSOLE_PREFS.w };
}
const safeStorage = (): PrefsStorage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
export function loadConsolePrefs(s: PrefsStorage | null = safeStorage()): ConsolePrefs {
  try { const raw = s?.getItem(CONSOLE_PREFS_KEY); return raw ? sanitiseConsolePrefs(JSON.parse(raw)) : { ...DEFAULT_CONSOLE_PREFS }; } catch { return { ...DEFAULT_CONSOLE_PREFS }; }
}
export function saveConsolePrefs(p: ConsolePrefs, s: PrefsStorage | null = safeStorage()): void { try { s?.setItem(CONSOLE_PREFS_KEY, JSON.stringify(sanitiseConsolePrefs(p))); } catch { /* storage full or blocked: preferences are optional */ } }

/** Which deck indexes a pair shows, given how many decks the app exposes. */
export function decksFor(pair: DeckPair, deckCount: 2 | 4): number[] {
  if (deckCount === 2) return [0, 1];
  if (pair === "ab") return [0, 1];
  if (pair === "cd") return [2, 3];
  return [0, 1, 2, 3]; // "auto" and "all": every deck the app has
}
