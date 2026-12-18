/**
 * Canvas 2D waveform drawing (R3A). Pure functions over a 2D context: no React, no timers, no network. The caller owns
 * scheduling (waveSched.ts) and data (waveStore.ts). Canvas 2D was chosen after measuring (docs: R3A implementation, §Rendering):
 * a phone waveform is a few hundred columns, which a 2D context redraws well inside a frame; WebGL would add context-loss
 * handling on iOS for no visible gain.
 *
 * Colours reuse the desktop deck themes (src/ui/deckTheme.ts) so a deck looks the same on the phone as on the host.
 * Frequency colouring is only used because the host analysis really contains low / mid / high bands; nothing is invented.
 */
import { FOUR_DECK_THEME } from "../../ui/deckTheme";
import { bandsAt, type DecodedWave } from "../waveform";

export interface Marker { t: number; color: string; label: string }
export interface Region { start: number; end: number; role: "out" | "in" | "loop" }
export interface GridView { bpm: number; first: number; phrase: number | null; reliable: boolean }
export interface DrawCommon {
  w: number; h: number; dpr: number;
  deck: number;
  wave: DecodedWave | null;
  pos: number;
  duration: number;
  grid: GridView | null;
  cues: Marker[];
  loop: { start: number; end: number } | null;
  regions: Region[];
  /** Automated section suggestions (never drawn as confirmed). */
  sections: { kind: string; start: number; end: number; confidence: number }[];
  playing: boolean;
  /** Shown while a seek preview is being dragged (overview). */
  scrub?: number | null;
  /** Emphasis for the deck currently on air. */
  onAir?: boolean;
}
export interface LiveView extends DrawCommon { /** Output seconds across the width. */ zoomSec: number; rate: number }

/** Mirrors HOTCUE_COLORS in src/ui/layout.ts (the desktop's colour for a pad without its own colour); a unit test keeps them equal. */
export const HOTCUE_FALLBACK = ["#ff3b6b", "#ff9f1c", "#ffd60a", "#2ee59d", "#00c2ff", "#4f7dff", "#b36bff", "#ff6bd6"];
const themeOf = (deck: number) => FOUR_DECK_THEME[((deck % 4) + 4) % 4]!;
export const SECTION_LABEL: Record<string, string> = { intro: "INTRO", outro: "OUTRO", build: "BUILD", drop: "DROP", breakdown: "BREAK", chorus: "CHORUS", verse: "VERSE" };
/** Sections shown on the phone: only the structural ones, and only above this confidence (they are suggestions, labelled AUTO). */
export const SECTION_MIN_CONF = 0.5;

export function visibleSections<T extends { kind: string; confidence: number }>(s: T[]): T[] {
  return s.filter((x) => x.kind !== "section" && x.confidence >= SECTION_MIN_CONF);
}

/** Beat times (track seconds) inside [t0, t1], with their index from the first beat (k % 4 === 0 is a bar line, as on the desktop). */
export function beatsIn(g: GridView, t0: number, t1: number, cap = 600): { t: number; k: number }[] {
  if (!(g.bpm > 0) || !Number.isFinite(g.first)) return [];
  const period = 60 / g.bpm;
  const out: { t: number; k: number }[] = [];
  let k = Math.ceil((t0 - g.first) / period) + 0;
  for (let t = g.first + k * period; t <= t1 && out.length < cap; t += period, k++) if (t >= 0) out.push({ t, k });
  return out;
}
/** Phrase starts: every 8 bars from the hand-set phrase anchor, or none when the host has no anchor. */
export function isPhraseBeat(g: GridView, t: number): boolean {
  if (g.phrase === null) return false;
  const period = 60 / g.bpm, n = (t - g.phrase) / (period * 32);
  return Math.abs(n - Math.round(n)) * 32 * period < period * 0.05;
}

function fillWave(g: CanvasRenderingContext2D, v: DrawCommon, x: number, colW: number, h: number, b: [number, number, number], dim: boolean): void {
  const th = themeOf(v.deck), mid = h / 2;
  const amp = Math.max(b[0], b[1], b[2]);
  if (amp <= 0.004) { g.fillStyle = dim ? "#3a4252" : th.waveform.low; g.fillRect(x, mid - 0.5, colW, 1); return; }
  g.globalAlpha = dim ? 0.42 : 1;
  const a = amp * mid * 0.96;
  g.fillStyle = th.waveform.mid; g.fillRect(x, mid - a, colW, a * 2);
  const lo = Math.min(amp, b[0]) * mid * 0.96; g.fillStyle = th.waveform.low; g.fillRect(x, mid - lo, colW, lo * 2);
  const hi = Math.min(amp, b[2]) * mid * 0.96; g.fillStyle = th.waveform.high; g.fillRect(x, mid - hi, colW, hi * 2);
  g.globalAlpha = 1;
}

const mmss = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;

function markers(g: CanvasRenderingContext2D, v: DrawCommon, x: (t: number) => number, top: number, h: number): void {
  const d = v.dpr;
  g.font = `700 ${Math.round(10 * d)}px system-ui, sans-serif`; g.textBaseline = "top";
  for (const m of v.cues) {
    const px = Math.round(x(m.t)); if (px < -20 * d || px > v.w * d + 20 * d) continue;
    g.fillStyle = m.color; g.fillRect(px - Math.round(d / 2), top, Math.max(1, Math.round(1.5 * d)), h);
    const tw = Math.max(14 * d, g.measureText(m.label).width + 6 * d);
    g.fillRect(px, top, tw, 13 * d); g.fillStyle = "#04121F"; g.fillText(m.label, px + 3 * d, top + 2 * d);
  }
}

/** Full-track overview: whole structure, played/unplayed, cues, loop, planned transition, sections. */
export function drawOverview(g: CanvasRenderingContext2D, v: DrawCommon): void {
  const d = v.dpr, W = Math.round(v.w * d), H = Math.round(v.h * d);
  g.clearRect(0, 0, W, H);
  g.fillStyle = "#10131a"; g.fillRect(0, 0, W, H);
  const dur = v.wave?.duration ?? v.duration;
  if (!(dur > 0)) return;
  const tx = (t: number) => (t / dur) * W;
  const head = tx(v.scrub != null ? v.scrub : v.pos);
  const secBand = Math.round(Math.min(10 * d, H * 0.22));
  if (v.wave) {
    const colW = Math.max(1, Math.round(d)), b: [number, number, number] = [0, 0, 0];
    for (let x = 0; x < W; x += colW) {
      bandsAt(v.wave, (x / W) * dur, ((x + colW) / W) * dur, b);
      fillWave(g, v, x, colW, H - secBand, b, x + colW <= head);
    }
  } else {
    g.fillStyle = themeOf(v.deck).deep; g.globalAlpha = 0.5; g.fillRect(0, H * 0.4, head, H * 0.2); g.globalAlpha = 0.18; g.fillRect(head, H * 0.4, W - head, H * 0.2); g.globalAlpha = 1;
  }
  for (const r of v.regions) {
    g.fillStyle = r.role === "out" ? "rgba(255,159,67,.30)" : r.role === "in" ? "rgba(46,229,157,.28)" : "rgba(255,214,10,.22)";
    g.fillRect(tx(r.start), 0, Math.max(2, tx(r.end) - tx(r.start)), H - secBand);
  }
  if (v.loop) { g.fillStyle = "rgba(255,214,10,.28)"; g.fillRect(tx(v.loop.start), 0, Math.max(2, tx(v.loop.end) - tx(v.loop.start)), H - secBand); }
  // Automated structure (suggestions): a thin strip along the bottom with dashed outlines, not solid like confirmed data.
  g.font = `700 ${Math.round(8 * d)}px system-ui, sans-serif`; g.textBaseline = "middle";
  for (const s of visibleSections(v.sections)) {
    const a = tx(s.start), b2 = tx(s.end);
    g.fillStyle = s.kind === "drop" || s.kind === "chorus" ? "rgba(255,95,87,.55)" : s.kind === "build" ? "rgba(255,189,46,.55)" : "rgba(143,152,170,.45)";
    g.fillRect(a, H - secBand, Math.max(1, b2 - a - d), secBand);
    if (b2 - a > 34 * d) { g.fillStyle = "#e8ebf1"; g.fillText(SECTION_LABEL[s.kind] ?? s.kind.toUpperCase(), a + 3 * d, H - secBand / 2); }
  }
  // Cues as ticks (no labels at this size).
  for (const m of v.cues) { g.fillStyle = m.color; g.fillRect(Math.round(tx(m.t)), 0, Math.max(1, Math.round(1.5 * d)), H - secBand); }
  g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(head, 0, W - head, 0);
  g.fillStyle = v.scrub != null ? "#ffd60a" : themeOf(v.deck).primary; g.fillRect(Math.round(head) - Math.round(d), 0, Math.max(2, Math.round(2 * d)), H);
}

/** Live scrolling waveform with a fixed centre playhead. Track time at x: pos + (x - W/2) * secondsPerPx. */
export function drawLive(g: CanvasRenderingContext2D, v: LiveView): void {
  const d = v.dpr, W = Math.round(v.w * d), H = Math.round(v.h * d);
  g.clearRect(0, 0, W, H);
  g.fillStyle = "#0d1016"; g.fillRect(0, 0, W, H);
  const span = v.zoomSec * Math.max(0.01, v.rate); // track seconds across the width
  const spp = span / W;
  const t0 = v.pos - span / 2, t1 = v.pos + span / 2;
  const tx = (t: number) => (t - t0) / spp;
  const top = Math.round(12 * d);
  if (v.wave) {
    const colW = Math.max(1, Math.round(1.5 * d)), b: [number, number, number] = [0, 0, 0];
    for (let x = 0; x < W; x += colW) {
      const a = t0 + x * spp, e = a + colW * spp;
      if (e <= 0 || a >= v.wave.duration) continue;
      bandsAt(v.wave, a, e, b);
      fillWave(g, v, x, colW, H, b, x + colW / 2 < W / 2);
    }
  }
  for (const r of v.regions) {
    g.fillStyle = r.role === "out" ? "rgba(255,159,67,.22)" : r.role === "in" ? "rgba(46,229,157,.2)" : "rgba(255,214,10,.2)";
    const a = tx(r.start), b = tx(r.end); if (b > 0 && a < W) g.fillRect(a, 0, Math.max(2, b - a), H);
  }
  if (v.loop) { const a = tx(v.loop.start), b = tx(v.loop.end); if (b > 0 && a < W) { g.fillStyle = "rgba(255,214,10,.22)"; g.fillRect(a, 0, Math.max(2, b - a), H); g.fillStyle = "#ffd60a"; g.fillRect(a, 0, Math.max(1, d), H); g.fillRect(b - d, 0, Math.max(1, d), H); } }
  // Track bounds.
  g.fillStyle = "rgba(0,0,0,.55)"; if (tx(0) > 0) g.fillRect(0, 0, tx(0), H); if (tx(v.duration) < W) g.fillRect(Math.max(0, tx(v.duration)), 0, W, H);
  // Beat grid: bars brighter and thicker (the desktop convention); a grid the host does not trust is drawn dashed and dim.
  if (v.grid) {
    const beats = beatsIn(v.grid, t0, t1);
    const dense = beats.length > 90; // zoomed far out: bars only
    g.setLineDash(v.grid.reliable ? [] : [4 * d, 4 * d]);
    for (const { t, k } of beats) {
      const bar = ((k % 4) + 4) % 4 === 0; if (dense && !bar) continue;
      const phrase = bar && isPhraseBeat(v.grid, t);
      g.strokeStyle = phrase ? "#ffd166" : bar ? `rgba(255,255,255,${v.grid.reliable ? 0.9 : 0.5})` : `rgba(255,255,255,${v.grid.reliable ? 0.38 : 0.22})`;
      g.lineWidth = Math.max(1, Math.round((phrase ? 3 : bar ? 2 : 1) * d));
      const x = Math.round(tx(t)); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    }
    g.setLineDash([]);
  }
  markers(g, v, tx, top, H - top);
  // Sections as a thin labelled band (suggestions, so a muted tone and the AUTO caption in the overview legend).
  g.font = `700 ${Math.round(9 * d)}px system-ui, sans-serif`; g.textBaseline = "top";
  for (const s of visibleSections(v.sections)) {
    const a = tx(s.start), b = tx(s.end); if (b < 0 || a > W) continue;
    g.fillStyle = "rgba(143,152,170,.30)"; g.fillRect(Math.max(0, a), 0, Math.max(1, Math.min(W, b) - Math.max(0, a)), Math.round(10 * d));
    if (a >= 0 && a < W - 30 * d) { g.fillStyle = "#c9d0de"; g.fillText(SECTION_LABEL[s.kind] ?? s.kind.toUpperCase(), a + 3 * d, d); }
  }
  // Fixed centre playhead.
  g.fillStyle = v.onAir ? "#ffffff" : themeOf(v.deck).primary; g.fillRect(Math.round(W / 2) - Math.round(d), 0, Math.max(2, Math.round(2 * d)), H);
  g.fillStyle = themeOf(v.deck).primary; g.beginPath(); g.moveTo(W / 2 - 5 * d, 0); g.lineTo(W / 2 + 5 * d, 0); g.lineTo(W / 2, 6 * d); g.closePath(); g.fill();
}

export { mmss };
