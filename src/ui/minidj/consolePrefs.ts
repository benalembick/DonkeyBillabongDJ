/** Mini DJ Console presentation preferences (S02-A): visibility, collapsed, displayed deck pair. Nothing about playback is stored. */
export const CONSOLE_PREFS_KEY = "dbdj.minidj.v1";
export type DeckPair = "auto" | "ab" | "cd" | "all";
export const DECK_PAIRS: readonly DeckPair[] = ["auto", "ab", "cd", "all"];
export interface ConsolePrefs { v: 1; open: boolean; collapsed: boolean; pair: DeckPair }
export const DEFAULT_CONSOLE_PREFS: ConsolePrefs = { v: 1, open: false, collapsed: false, pair: "auto" };
export interface PrefsStorage { getItem(k: string): string | null; setItem(k: string, v: string): void }

export function sanitiseConsolePrefs(x: unknown): ConsolePrefs {
  const o = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>;
  if (o.v !== 1) return { ...DEFAULT_CONSOLE_PREFS };
  return { v: 1, open: o.open === true, collapsed: o.collapsed === true, pair: DECK_PAIRS.includes(o.pair as DeckPair) ? (o.pair as DeckPair) : "auto" };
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
