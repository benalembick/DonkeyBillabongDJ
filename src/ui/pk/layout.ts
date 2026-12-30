import { useSyncExternalStore } from "react";

/** Performance Keys workspace layout: which tab, which side panels are open and how wide, which panels are collapsed. Stored locally, never exported. */
export const PK_TABS = [
  { id: "live", label: "Live", tone: "pink" },
  { id: "smart", label: "Smart Play", tone: "green" },
  { id: "instruments", label: "Instruments", tone: "blue" },
  { id: "rhythm", label: "Rhythm", tone: "amber" },
  { id: "remix", label: "Remix", tone: "amber" },
  { id: "recording", label: "Recording", tone: "red" },
  { id: "visuals", label: "Visuals", tone: "pink" },
  { id: "sessions", label: "Sessions", tone: "blue" },
  { id: "packs", label: "Packs", tone: "blue" },
  { id: "settings", label: "Settings", tone: "grey" },
] as const;
export type PkTab = (typeof PK_TABS)[number]["id"];
export type LiveLayout = "easy" | "pro" | "custom";

export interface PkLayout {
  v: 1;
  tab: PkTab;
  browserOpen: boolean; browserW: number;
  mixerOpen: boolean; mixerW: number;
  keysOpen: boolean; keysH: number; keyCount: 25 | 37 | 49 | 61; computerKeys: boolean;
  scale: number;
  collapsed: Record<string, boolean>;
  /** Panels detached from the grid into free-floating windows inside the workspace (position and size in px), by panel id. */
  floating: Record<string, FloatRect>;
  /** Last screen position and size of each panel that was opened in its own window (screen pixels, so a second monitor is remembered). */
  popRects: Record<string, FloatRect>;
  liveLayout: LiveLayout;
  /** Custom Live layout: panel ids that are shown. */
  livePanels: string[];
}

export interface FloatRect { x: number; y: number; w: number; h: number }
export const LIVE_PANELS = [
  { id: "session", label: "Active session" },
  { id: "instrument", label: "Instrument" },
  { id: "chords", label: "Chord pads" },
  { id: "drums", label: "Drum machine" },
  { id: "samples", label: "Sample quick-triggers" },
  { id: "rhythm", label: "Arpeggiator and patterns" },
  { id: "macros", label: "Macros" },
  { id: "record", label: "Recording" },
] as const;
export const EASY_PANELS = ["session", "instrument", "chords", "drums", "macros"];
export const PRO_PANELS = LIVE_PANELS.map((p) => p.id) as string[];

export const DEFAULT_LAYOUT: PkLayout = {
  v: 1, tab: "live", browserOpen: true, browserW: 210, mixerOpen: true, mixerW: 176, keysOpen: true, keysH: 132, keyCount: 37, computerKeys: false, scale: 1,
  collapsed: {}, floating: {}, popRects: {}, liveLayout: "pro", livePanels: [...EASY_PANELS, "samples"],
};

const KEY = "dbdj.pk.layout.v1";
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));
const num = (x: unknown, d: number, lo: number, hi: number): number => (typeof x === "number" && Number.isFinite(x) ? clamp(x, lo, hi) : d);
const bool = (x: unknown, d: boolean): boolean => (typeof x === "boolean" ? x : d);

/** Reads a stored layout defensively: unknown or damaged fields fall back to the defaults. */
export function sanitiseLayout(raw: unknown): PkLayout {
  const d = DEFAULT_LAYOUT;
  if (!raw || typeof raw !== "object") return { ...d, collapsed: {}, floating: {}, popRects: {}, livePanels: [...d.livePanels]};
  const o = raw as Record<string, unknown>;
  const collapsed: Record<string, boolean> = {};
  if (o.collapsed && typeof o.collapsed === "object") for (const [k, v] of Object.entries(o.collapsed as Record<string, unknown>).slice(0, 200)) if (typeof v === "boolean") collapsed[k.slice(0, 60)] = v;
  const floating: Record<string, FloatRect> = {};
  if (o.floating && typeof o.floating === "object") for (const [k, v] of Object.entries(o.floating as Record<string, unknown>).slice(0, 40)) { const r = v as Partial<FloatRect> | null; if (r && typeof r === "object") floating[k.slice(0, 60)] = { x: num(r.x, 40, 0, 4000), y: num(r.y, 40, 0, 3000), w: num(r.w, 420, 220, 1600), h: num(r.h, 300, 120, 1200) }; }
  const popRects: Record<string, FloatRect> = {};
  if (o.popRects && typeof o.popRects === "object") for (const [k, v] of Object.entries(o.popRects as Record<string, unknown>).slice(0, 40)) { const r = v as Partial<FloatRect> | null; if (r && typeof r === "object") popRects[k.slice(0, 60)] = { x: num(r.x, 100, -8000, 16000), y: num(r.y, 100, -4000, 8000), w: num(r.w, 560, 240, 4000), h: num(r.h, 420, 160, 3000) }; }
  const ids = new Set<string>(LIVE_PANELS.map((p) => p.id));
  const livePanels = Array.isArray(o.livePanels) ? o.livePanels.filter((x): x is string => typeof x === "string" && ids.has(x)) : [...d.livePanels];
  const tab = PK_TABS.some((t) => t.id === o.tab) ? (o.tab as PkTab) : d.tab;
  const keyCount = [25, 37, 49, 61].includes(o.keyCount as number) ? (o.keyCount as 25 | 37 | 49 | 61) : d.keyCount;
  return {
    v: 1, tab, browserOpen: bool(o.browserOpen, d.browserOpen), browserW: num(o.browserW, d.browserW, 140, 420), mixerOpen: bool(o.mixerOpen, d.mixerOpen), mixerW: num(o.mixerW, d.mixerW, 130, 320),
    keysOpen: bool(o.keysOpen, d.keysOpen), keysH: num(o.keysH, d.keysH, 70, 260), keyCount, computerKeys: bool(o.computerKeys, false), scale: num(o.scale, 1, 0.8, 1.4),
    collapsed, floating, popRects, liveLayout: o.liveLayout === "easy" || o.liveLayout === "pro" || o.liveLayout === "custom" ? o.liveLayout : d.liveLayout, livePanels,
  };
}

type Store = { get(): string | null; set(v: string): void };
const lsStore = (): Store => ({ get: () => { try { return localStorage.getItem(KEY); } catch { return null; } }, set: (v) => { try { localStorage.setItem(KEY, v); } catch { /* storage full or blocked: the layout simply isn't remembered */ } } });

export class LayoutStore {
  private state: PkLayout; private listeners = new Set<() => void>();
  constructor(private readonly store: Store = lsStore()) {
    let parsed: unknown = null;
    try { const t = store.get(); parsed = t ? JSON.parse(t) : null; } catch { parsed = null; }
    this.state = sanitiseLayout(parsed);
  }
  get = (): PkLayout => this.state;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  patch(p: Partial<PkLayout>): void {
    this.state = sanitiseLayout({ ...this.state, ...p });
    try { this.store.set(JSON.stringify(this.state)); } catch { /* ignore */ }
    for (const l of this.listeners) l();
  }
  toggleCollapsed(id: string): void { this.patch({ collapsed: { ...this.state.collapsed, [id]: !this.state.collapsed[id] } }); }
  /** Detach a panel (or move/resize an already floating one). */
  setFloating(id: string, r: FloatRect | null): void { const f = { ...this.state.floating }; if (r) f[id] = r; else delete f[id]; this.patch({ floating: f }); }
  setPopRect(id: string, r: FloatRect): void { this.patch({ popRects: { ...this.state.popRects, [id]: r } }); }
  reset(): void { this.state = sanitiseLayout(null); try { this.store.set(JSON.stringify(this.state)); } catch { /* ignore */ } for (const l of this.listeners) l(); }
}

export const layoutStore = new LayoutStore();
export function usePkLayout(): [PkLayout, LayoutStore] { return [useSyncExternalStore(layoutStore.subscribe, layoutStore.get), layoutStore]; }
