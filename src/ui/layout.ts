/**
 * UI layout preferences (presentation only — switching never touches the
 * engine, loaded tracks, cue points or analysis). Persisted in localStorage.
 */
import { useSyncExternalStore } from "react";
import { DEFAULT_WAVE_STYLE, WAVE_STYLES, type WaveStyle } from "./waveStyle";

export type LayoutMode = "horizontal" | "vertical" | "classic";
export type LibraryViewMode = "perform" | "browse" | "prepare";

export interface LayoutPrefs {
  mode: LayoutMode;
  /**
   * Library height in px per layout (user-resizable). 0 = fill: the library reaches up to the decks, which
   * sit at their natural height (the "home" position; dragging higher slides the panel over the decks).
   */
  libraryHeight: Record<LayoutMode, number>;
  /**
   * Height in px of the scrolling-waveform area, per "<layout>-<2|4>" (e.g. "horizontal-4"), set by dragging the
   * line under the waveforms. Missing = automatic (the default height, shrunk when the decks would not fit).
   */
  waveHeight: Record<string, number>;
  /** Seconds of audio visible across a scrolling waveform. */
  zoomSeconds: number;
  /** Scrolling waveform colouring: frequency bands or separated STEMS lanes. */
  waveMode: "standard" | "stems";
  /** Waveform colouring: tonal (Dual-Deck Tonal, default) / simple / filtered / rgb / rgbLR / hsv. */
  waveStyle: WaveStyle;
  /** Waveforms follow each deck's EQ (a cut band fades from the picture). Display only. */
  waveEqReactive: boolean;
  /** The loaded track's artwork on each deck's jog wheel, turning with the track like a record label. */
  jogArtwork: boolean;
  /** For slow computers: screen updates capped at about 30 per second, no shadows, blur or turning artwork. Audio is unaffected. */
  liteGraphics: boolean;
  /** Adaptive deck/library balance. Presentation only; audio and deck state are never rebuilt. */
  libraryViewMode: LibraryViewMode;
  /** Which one-off default changes have been applied to saved prefs (see load()). */
  defaultsVersion: number;
}

const KEY = "dbdj.ui.layout.v1";
const vh = typeof window !== "undefined" ? window.innerHeight : 1000;
const DEFAULTS: LayoutPrefs = {
  mode: "horizontal",
  // Proportional to the screen so 1080p laptops and 1440p+ monitors both start sensibly.
  libraryHeight: { horizontal: Math.round(vh * 0.32), vertical: Math.round(vh * 0.3), classic: 0 },
  waveHeight: {},
  zoomSeconds: 10,
  waveMode: "standard",
  waveStyle: DEFAULT_WAVE_STYLE,
  waveEqReactive: true,
  jogArtwork: true,
  liteGraphics: false,
  libraryViewMode: "perform",
  defaultsVersion: 2,
};
export const ZOOM_STEPS = [2, 4, 6, 8, 10, 14, 20, 30];

function load(): LayoutPrefs {
  try {
    return migratePrefs(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<LayoutPrefs>);
  } catch {
    return DEFAULTS;
  }
}

/**
 * Saved prefs → current prefs. Version 1: Dual-Deck Tonal became the default waveform style,
 * so prefs saved with the previous default ("rgb") switch to it once; any other saved choice
 * is kept, and picking RGB again afterwards sticks. Version 2: Classic's library height became
 * resizable; it always filled the space below the decks, so saved Classic heights (unused until
 * then) reset to fill.
 */
export function migratePrefs(raw: Partial<LayoutPrefs>): LayoutPrefs {
  let waveStyle = WAVE_STYLES.some((s) => s.id === raw.waveStyle) ? raw.waveStyle! : DEFAULTS.waveStyle;
  if ((raw.defaultsVersion ?? 0) < 1 && waveStyle === "rgb") waveStyle = DEFAULT_WAVE_STYLE;
  const libraryHeight = { ...DEFAULTS.libraryHeight, ...raw.libraryHeight };
  if ((raw.defaultsVersion ?? 0) < 2) libraryHeight.classic = 0;
  return {
    ...DEFAULTS,
    ...raw,
    waveStyle,
    waveEqReactive: raw.waveEqReactive !== false,
    jogArtwork: raw.jogArtwork !== false,
    liteGraphics: raw.liteGraphics === true,
    libraryViewMode: raw.libraryViewMode === "browse" || raw.libraryViewMode === "prepare" ? raw.libraryViewMode : "perform",
    defaultsVersion: DEFAULTS.defaultsVersion,
    libraryHeight,
    waveHeight: raw.waveHeight && typeof raw.waveHeight === "object" ? Object.fromEntries(Object.entries(raw.waveHeight).filter(([, v]) => typeof v === "number" && v > 0)) : {},
  };
}

let prefs = load();
const listeners = new Set<() => void>();

export function getLayout(): LayoutPrefs {
  return prefs;
}

export function setLayout(patch: Partial<LayoutPrefs>): void {
  prefs = { ...prefs, ...patch, libraryHeight: { ...prefs.libraryHeight, ...patch.libraryHeight } };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* best effort */
  }
  for (const l of listeners) l();
}

export function zoom(direction: 1 | -1): void {
  const i = ZOOM_STEPS.findIndex((z) => z >= prefs.zoomSeconds);
  const j = Math.max(0, Math.min(ZOOM_STEPS.length - 1, (i < 0 ? ZOOM_STEPS.length - 1 : i) + direction));
  setLayout({ zoomSeconds: ZOOM_STEPS[j] });
}

export function useLayout(): LayoutPrefs {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => prefs,
  );
}

/** Hot cue colours (also used on the pads). Functional per-cue identity: never recoloured by deck. */
export const HOTCUE_COLORS = ["#ff3b6b", "#ff9f1c", "#ffd60a", "#2ee59d", "#00c2ff", "#4f7dff", "#b36bff", "#ff6bd6"];

/** STEM colours (deck strip, waveform lanes). Stem identity, separate from the waveform's frequency-band colours. */
export const STEM_COLORS: Record<string, string> = { vocals: "#ff4fa3", drums: "#ffcc33", bass: "#3fa9ff", instruments: "#5ee07a" };
