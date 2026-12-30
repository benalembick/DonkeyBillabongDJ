/** Saved media playlists (WP5): ordered image/video lists with slideshow settings. A playlist becomes a composition layer ("slideshow"). */
import { ID_RE, newId, makeLayer, sanitiseItems, MIN_SLIDE_MS, MAX_SLIDE_MS, type SlideItem, type Layer, type Fit, FITS } from "./types";

export const PLAYLISTS_KEY = "dbdj.vml.playlists.v1";
export const MAX_PLAYLISTS = 40;
export interface Playlist { id: string; name: string; items: SlideItem[]; defaultMs: number; order: "sequence" | "shuffle"; repeat: boolean; fit: Fit; crossMs: number; zoom: number }

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const clamp = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
export function sanitisePlaylist(x: unknown): Playlist | null {
  if (!isObj(x) || typeof x.id !== "string" || !ID_RE.test(x.id)) return null;
  return { id: x.id, name: (typeof x.name === "string" ? x.name : "").slice(0, 40) || "Playlist", items: sanitiseItems(x.items), defaultMs: clamp(x.defaultMs, 5000, MIN_SLIDE_MS, MAX_SLIDE_MS), order: x.order === "shuffle" ? "shuffle" : "sequence", repeat: x.repeat !== false,
    fit: (FITS as readonly unknown[]).includes(x.fit) ? (x.fit as Fit) : "fit", crossMs: clamp(x.crossMs, 800, 0, 3000), zoom: clamp(x.zoom, 0, 0, 0.3) };
}
export function sanitisePlaylists(x: unknown): Playlist[] { return Array.isArray(x) ? x.slice(0, MAX_PLAYLISTS).map(sanitisePlaylist).filter((p): p is Playlist => !!p) : []; }
export const newPlaylist = (name = "New playlist"): Playlist => ({ id: newId("pl"), name, items: [], defaultMs: 5000, order: "sequence", repeat: true, fit: "fit", crossMs: 800, zoom: 0.08 });
export const reorderItems = (items: SlideItem[], from: number, to: number): SlideItem[] => { if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items; const a = items.slice(); const [m] = a.splice(from, 1); a.splice(to, 0, m); return a; };
/** A slideshow layer showing this playlist (a copy: later playlist edits don't change scenes that already use it). */
export function playlistLayer(p: Playlist, over: Record<string, unknown> = {}): Layer {
  return makeLayer("slideshow", { name: p.name.slice(0, 40), items: p.items, defaultMs: p.defaultMs, order: p.order, repeat: p.repeat, fit: p.fit, crossMs: p.crossMs, zoom: p.zoom, seed: Math.floor(Math.random() * 1e9), playing: true, restart: 1, skip: 0, ...over });
}
/** Which asset ids of a playlist are missing from the library (ids unknown or files missing). */
export function missingItems(p: Pick<Playlist, "items">, byId: (id: string) => { missing: boolean } | null | undefined): number { let n = 0; for (const i of p.items) { const a = byId(i.assetId); if (!a || a.missing) n++; } return n; }
