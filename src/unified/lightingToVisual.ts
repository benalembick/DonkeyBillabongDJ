/**
 * Lighting → visual colour matching (the reverse of ColourSync), kept deliberately conservative:
 *  - only the layers the operator linked are touched, and only their colour (and, optionally, their opacity);
 *  - it NEVER runs at the same time as visual → lighting sync (UnifiedControl keeps the direction exclusive), and it
 *    ignores fixtures that colour sync is driving, so the two can never chase each other;
 *  - a manual edit of a linked layer is detected and that layer is released (manual override wins);
 *  - intensity response only ever scales a layer's opacity DOWN from its own base (never brighter than the operator set);
 *  - changes are smoothed in OKLab and rate-limited; the visual photosensitivity guards still see the result.
 */
import { Emitter } from "../core/events";
import { hexToRgb, labToRgb, rgbToHex, rgbToLab, smoothLab, type Lab } from "./colour";

export interface FollowConfig {
  enabled: boolean;
  /** Visual layers whose colour follows the lights. */
  layers: string[];
  /** Visual layers whose opacity follows the lights' level. */
  opacityLayers: string[];
  /** Lighting fixture ids to read; empty = every colour fixture not driven by colour sync. */
  sources: string[];
  hz: number; attackMs: number; releaseMs: number;
  /** Lowest fraction of its own opacity a layer is dimmed to (so a level of 0 never makes it vanish unless the lights are blacked out). */
  minOpacity: number;
}
export const DEFAULT_FOLLOW: FollowConfig = { enabled: false, layers: [], opacityLayers: [], sources: [], hz: 8, attackMs: 180, releaseMs: 600, minOpacity: 0.35 };
const num = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const ids = (v: unknown, n: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[\w.:-]{1,80}$/.test(x)).slice(0, n) : []);
export function sanitiseFollow(x: unknown): FollowConfig {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  return { enabled: false, layers: ids(o.layers, 16), opacityLayers: ids(o.opacityLayers, 16), sources: ids(o.sources, 64), hz: num(o.hz, 8, 1, 15), attackMs: num(o.attackMs, 180, 40, 5000), releaseMs: num(o.releaseMs, 600, 40, 8000), minOpacity: num(o.minOpacity, 0.35, 0, 1) };
}

export interface FollowSource { id: string; colour: string | null; level: number }
export interface FollowHost {
  sources(ids: string[]): FollowSource[];
  getColour(layerId: string): string | null; setColour(layerId: string, hex: string): void;
  getOpacity(layerId: string): number | null; setOpacity(layerId: string, v: number): void;
  isBlackout(): boolean;
}
export interface FollowStatus { running: boolean; message: string; overridden: string[]; colour: string | null; level: number }

export class LightingFollow extends Emitter<{ change: void }> {
  config: FollowConfig = { ...DEFAULT_FOLLOW };
  private lab: Lab | null = null; private level = 1; private last = 0; private msg = "Off";
  private base = new Map<string, { colour: string | null; opacity: number | null }>();
  private written = new Map<string, string>(); private writtenOp = new Map<string, number>(); private over = new Set<string>();
  private shown: string | null = null;
  constructor(private host: FollowHost, private now: () => number = () => performance.now()) { super(); }

  setConfig(p: Partial<FollowConfig>): void {
    const was = this.config.enabled; const next = { ...sanitiseFollow({ ...this.config, ...p }), enabled: p.enabled ?? this.config.enabled };
    const removed = [...this.config.layers, ...this.config.opacityLayers].filter((l) => ![...next.layers, ...next.opacityLayers].includes(l));
    this.config = next; for (const l of removed) this.restoreOne(l);
    if (was && !next.enabled) this.release(); if (!was && next.enabled) { this.lab = null; this.last = 0; this.over.clear(); this.msg = "Waiting for the lights…"; }
    this.emit("change", undefined);
  }
  status(): FollowStatus { return { running: this.config.enabled, message: this.msg, overridden: [...this.over], colour: this.shown, level: this.level }; }
  relink(layerId: string): void { this.over.delete(layerId); this.over.delete(layerId + "#o"); this.base.delete(layerId); this.written.delete(layerId); this.writtenOp.delete(layerId); this.emit("change", undefined); }

  private restoreOne(id: string): void {
    const b = this.base.get(id); if (b) { if (b.colour) this.host.setColour(id, b.colour); if (b.opacity !== null) this.host.setOpacity(id, b.opacity); }
    this.base.delete(id); this.written.delete(id); this.writtenOp.delete(id);
  }
  /** Give every linked layer back exactly as it was before linking. */
  release(): void { for (const id of [...this.base.keys()]) this.restoreOne(id); this.lab = null; this.shown = null; this.msg = "Off"; this.emit("change", undefined); }

  feed(t: number = this.now()): void {
    const c = this.config; if (!c.enabled) return;
    if (this.last && t - this.last < 1000 / c.hz - 1) return;
    const dt = this.last ? Math.min(1000, t - this.last) : 0; this.last = t;
    if (this.host.isBlackout()) { this.msg = "Blackout: holding"; this.emit("change", undefined); return; }
    const src = this.host.sources(c.sources).filter((s) => s.colour); if (!src.length) { this.msg = "No lights to read (patch colour fixtures, or pick sources)"; this.emit("change", undefined); return; }
    let L = 0, a = 0, b = 0, w = 0, lvl = 0;
    for (const s of src) { const rgb = hexToRgb(s.colour!); if (!rgb) continue; const lab = rgbToLab(rgb); const wt = 0.05 + s.level; L += lab.L * wt; a += lab.a * wt; b += lab.b * wt; w += wt; lvl += s.level; }
    if (w <= 0) return;
    const target: Lab = { L: L / w, a: a / w, b: b / w }; const avgLevel = lvl / src.length;
    this.lab = smoothLab(this.lab, target, dt, c.attackMs, c.releaseMs); this.level = this.level + (avgLevel - this.level) * Math.min(1, dt / (avgLevel > this.level ? c.attackMs : c.releaseMs));
    const hex = rgbToHex(labToRgb(this.lab)); this.shown = hex;
    for (const id of c.layers) {
      if (this.over.has(id)) continue; const cur = this.host.getColour(id); if (cur === null) continue;
      if (!this.base.has(id)) this.base.set(id, { colour: cur, opacity: null });
      const w0 = this.written.get(id); if (w0 !== undefined && cur.toLowerCase() !== w0) { this.over.add(id); continue; }   // the operator changed it: hands off
      if (w0 !== hex) { this.host.setColour(id, hex); this.written.set(id, hex); }
    }
    for (const id of c.opacityLayers) {
      if (this.over.has(id + "#o")) continue; const cur = this.host.getOpacity(id); if (cur === null) continue;
      if (!this.base.has(id)) this.base.set(id, { colour: null, opacity: cur }); else if (this.base.get(id)!.opacity === null) this.base.get(id)!.opacity = cur;
      const w0 = this.writtenOp.get(id); if (w0 !== undefined && Math.abs(cur - w0) > 0.02) { this.over.add(id + "#o"); continue; }
      const baseOp = this.base.get(id)!.opacity ?? cur; const v = Math.round(baseOp * (c.minOpacity + (1 - c.minOpacity) * Math.max(0, Math.min(1, this.level))) * 1000) / 1000;
      if (w0 === undefined || Math.abs(v - w0) > 0.01) { this.host.setOpacity(id, Math.min(baseOp, v)); this.writtenOp.set(id, Math.min(baseOp, v)); }
    }
    this.msg = this.over.size ? `Following the lights (${this.over.size} layer(s) released after a manual change)` : "Following the lights";
    this.emit("change", undefined);
  }
}
