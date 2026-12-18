/**
 * Client-side PRESENTATION preferences (Phase R2.2). Only how this device looks; never DJ state, tokens or PINs.
 * Versioned so a later release can migrate safely; anything unreadable falls back to defaults.
 */
export const PREFS_KEY = "dbdj.remote.prefs";
export const LEGACY_LAYOUT_KEY = "dbdj.remote.layout";
export const TABS = ["decks", "library", "mixer", "autodj", "audio", "more"] as const;
export type TabId = (typeof TABS)[number];
const LAYOUTS = ["auto", "single", "dual", "four", "performance"] as const;

export interface Prefs {
  v: 1;
  /** Preferred deck index 0-3 on single-deck screens. */
  deck: number;
  layout: (typeof LAYOUTS)[number];
  /** True once the user has picked a layout in More. Until then the default (Performance) applies, whatever an older version stored. */
  layoutChosen: boolean;
  density: "comfortable" | "compact";
  /** The screen to open on. */
  start: TabId;
  waveform: boolean;
  library: "list" | "compact";
  /** Show the one-line Remote Audio status strip. */
  audioStrip: boolean;
  /** Open/closed state of the workspace panels. */
  panels: { library: boolean; mixer: boolean; autodj: boolean };
  mixerView: "faders" | "eq";
  /** Track rows: basic (title, BPM, key) or detail (adds energy, rating, tags, content flags). */
  trackInfo: "basic" | "detail";
  /** Recently opened collection ids (newest first). Ids only; the host decides what they still mean. */
  recent: string[];
  /** R3A waveforms: seconds of output time across the live waveform. */
  waveZoom: 4 | 8 | 16 | 32;
  /** Hide the live waveform (the overview and transport stay). */
  waveCollapsed: boolean;
  /** "host": the host's playback position. "listening": shifted by the estimated Remote Audio delay (drawing only). */
  waveTiming: "host" | "listening";
  /** Waveform seeking on a playing deck needs this unlocked (also confirmed again by the host). */
  seekLock: boolean;
  /** Overview height. */
  waveHeight: "small" | "medium" | "large";
  /** Four-deck view: which decks get a detailed (scrolling) waveform; the rest show overviews. */
  waveDetail: number[];
}
const COLLECTION_ID = /^[a-z]{1,3}:[A-Za-z0-9_.-]{1,100}(:[A-Za-z0-9_.-]{1,100})?$/;

export const DEFAULT_PREFS: Prefs = { v: 1, deck: 0, layout: "performance", layoutChosen: false, density: "comfortable", start: "decks", waveform: true, library: "list", audioStrip: true, panels: { library: true, mixer: false, autodj: false }, mixerView: "faders", trackInfo: "basic", recent: [], waveZoom: 8, waveCollapsed: false, waveTiming: "host", seekLock: true, waveHeight: "medium", waveDetail: [] };

const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (typeof v === "string" && (ok as readonly string[]).includes(v) ? (v as T) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);

/** Validate anything read from storage. Unknown keys are dropped, bad values replaced by defaults. */
export function sanitizePrefs(raw: unknown): Prefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const p = (r.panels && typeof r.panels === "object" ? r.panels : {}) as Record<string, unknown>;
  const d = DEFAULT_PREFS;
  return {
    v: 1,
    deck: typeof r.deck === "number" && Number.isInteger(r.deck) && r.deck >= 0 && r.deck <= 3 ? r.deck : d.deck,
    layoutChosen: bool(r.layoutChosen, false),
    layout: bool(r.layoutChosen, false) ? pick(r.layout, LAYOUTS, d.layout) : d.layout,
    density: pick(r.density, ["comfortable", "compact"], d.density),
    start: pick(r.start, TABS, d.start),
    waveform: bool(r.waveform, d.waveform),
    library: pick(r.library, ["list", "compact"], d.library),
    audioStrip: bool(r.audioStrip, d.audioStrip),
    panels: { library: bool(p.library, d.panels.library), mixer: bool(p.mixer, d.panels.mixer), autodj: bool(p.autodj, d.panels.autodj) },
    mixerView: pick(r.mixerView, ["faders", "eq"], d.mixerView),
    trackInfo: pick(r.trackInfo, ["basic", "detail"], d.trackInfo),
    waveZoom: r.waveZoom === 4 || r.waveZoom === 8 || r.waveZoom === 16 || r.waveZoom === 32 ? r.waveZoom : d.waveZoom,
    waveCollapsed: bool(r.waveCollapsed, d.waveCollapsed),
    waveTiming: pick(r.waveTiming, ["host", "listening"], d.waveTiming),
    seekLock: bool(r.seekLock, d.seekLock),
    waveHeight: pick(r.waveHeight, ["small", "medium", "large"], d.waveHeight),
    waveDetail: Array.isArray(r.waveDetail) ? [...new Set(r.waveDetail.filter((x): x is number => Number.isInteger(x) && x >= 0 && x <= 3))].slice(0, 4) : [],
    recent: Array.isArray(r.recent) ? [...new Set(r.recent.filter((x): x is string => typeof x === "string" && COLLECTION_ID.test(x)))].slice(0, 8) : [],
  };
}

type Store = Pick<Storage, "getItem" | "setItem">;

/** Read preferences; migrates the pre-R2.2 standalone layout key the first time. */
export function loadPrefs(store: Store | null): Prefs {
  if (!store) return DEFAULT_PREFS;
  try {
    const raw = store.getItem(PREFS_KEY);
    if (raw) return sanitizePrefs(JSON.parse(raw));
    const legacy = store.getItem(LEGACY_LAYOUT_KEY);
    return legacy ? sanitizePrefs({ layout: legacy, layoutChosen: true }) : DEFAULT_PREFS;
  } catch { return DEFAULT_PREFS; }
}

export function savePrefs(store: Store | null, p: Prefs): void {
  try { store?.setItem(PREFS_KEY, JSON.stringify(sanitizePrefs(p))); } catch { /* private mode: keep working without persistence */ }
}

const safeStorage = (): Store | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

/** Tiny observable store used through `usePrefs()`. */
class PrefsStore {
  private p: Prefs = loadPrefs(safeStorage());
  private ls = new Set<() => void>();
  subscribe = (l: () => void) => { this.ls.add(l); return () => this.ls.delete(l); };
  get = (): Prefs => this.p;
  set(patch: Partial<Prefs>): void { this.p = sanitizePrefs({ ...this.p, ...patch, panels: { ...this.p.panels, ...(patch.panels ?? {}) } }); savePrefs(safeStorage(), this.p); this.ls.forEach((l) => l()); }
}
export const prefsStore = new PrefsStore();
