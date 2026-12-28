/** Slideshow timing (WP5): a pure state machine so preview and audience advance identically and tests need no DOM. */
import type { SlideItem, SlideshowLayer } from "./types";

export interface SlideClock { idx: number; tIn: number; restart: number; skip: number; done: boolean }
export interface SlideView { item: SlideItem; next: SlideItem | null; /** 0..1 progress through the current item */ progress: number; /** 0..1 crossfade into `next` (0 = not fading) */ mix: number; position: number; count: number; done: boolean }

/** Deterministic seeded shuffle (mulberry32) so every window shows the same order for the same layer document. */
export function slideOrder(n: number, order: "sequence" | "shuffle", seed: number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  if (order !== "shuffle") return a;
  let s = (seed >>> 0) || 1; const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const itemMs = (l: Pick<SlideshowLayer, "defaultMs">, it: SlideItem): number => Math.max(1000, it.durationMs ?? l.defaultMs);
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Advance by dtMs (clamped so a hidden window can't skip many slides at once). */
export function advanceSlides(st: SlideClock | undefined, l: SlideshowLayer, dtMs: number): SlideClock {
  const n = l.items.length;
  const s: SlideClock = st ? { ...st } : { idx: 0, tIn: 0, restart: l.restart, skip: l.skip, done: false };
  if (n === 0) return s;
  const order = slideOrder(n, l.order, l.seed);
  if (s.restart !== l.restart) { s.restart = l.restart; s.idx = 0; s.tIn = 0; s.done = false; s.skip = l.skip; }
  if (s.skip !== l.skip) { const d = l.skip - s.skip; s.skip = l.skip; s.idx = l.repeat ? mod(s.idx + d, n) : Math.max(0, Math.min(n - 1, s.idx + d)); s.tIn = 0; s.done = false; }
  s.idx = Math.min(s.idx, n - 1);
  if (l.playing && !s.done) {
    s.tIn += Math.max(0, Math.min(500, dtMs));
    for (let guard = 0; guard < n + 1; guard++) {
      const d = itemMs(l, l.items[order[s.idx]]);
      if (s.tIn < d) break;
      s.tIn -= d;
      if (s.idx + 1 >= n) { if (l.repeat) s.idx = 0; else { s.idx = n - 1; s.tIn = d; s.done = true; break; } } else s.idx++;
    }
  }
  return s;
}

export function slideView(s: SlideClock, l: SlideshowLayer): SlideView | null {
  const n = l.items.length; if (n === 0) return null;
  const order = slideOrder(n, l.order, l.seed);
  const item = l.items[order[Math.min(s.idx, n - 1)]];
  const hasNext = n > 1 && (l.repeat || s.idx + 1 < n);
  const next = hasNext ? l.items[order[(s.idx + 1) % n]] : null;
  const d = itemMs(l, item);
  const cross = Math.min(l.crossMs, d / 2);
  // Only images cross-fade (one video decoder per layer); a video on either side cuts.
  const fade = next && cross > 0 && item.kind === "image" && next.kind === "image" && s.tIn > d - cross ? (s.tIn - (d - cross)) / cross : 0;
  return { item, next, progress: Math.max(0, Math.min(1, s.tIn / d)), mix: Math.max(0, Math.min(1, fade)), position: s.idx, count: n, done: s.done };
}
