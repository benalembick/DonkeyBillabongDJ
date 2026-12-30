/**
 * VML: the DOM-side owner of one compositor instance — an output 2D canvas, the media runtime, the composite safety guard and the sampling
 * surface. The operator preview and the audience window each create one and feed it the same composition document and the same RenderState.
 *
 * Failure policy: anything that goes wrong inside a layer is contained here (a failed frame becomes a black frame); it can never throw into the
 * visualiser loop, and the DJ audio path is never touched.
 */
import type { RenderSafety } from "../contracts/render";
import type { VisualAudioFrame } from "../contracts/audioFrame";
import { Compositor, type DrawStats } from "./compositor";
import { CompositeGuard, meanLuminance, type GuardStatus } from "./guard";
import { GRID_COLS, GRID_ROWS, RegionalGuard, type RegionalStatus } from "./regionalGuard";
import { MediaRuntime, mediaUrl } from "./mediaRuntime";
import { featuresOf } from "./reactive";
import type { ClockView } from "./visualClock";
import type { Meta } from "./textTemplate";
import { isLegacyOnly, validateComposition, type Composition } from "./types";
import { FALLBACK_FRAME_MS, FALLBACK_GAIN, decodeTransition, easedProgress, type TransitionKind } from "./transitions";

const SAMPLE_W = GRID_COLS, SAMPLE_H = GRID_ROWS, SAMPLE_EVERY_MS = 50;

export interface HostStats extends DrawStats { guard: GuardStatus; regional: RegionalStatus; media: ReturnType<MediaRuntime["stats"]>; frameMs: number; error: string | null; frames: number; transition: string | null; transitionFallbacks: number }

export class CompositorHost {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private sample: HTMLCanvasElement; private sctx: CanvasRenderingContext2D;
  private comp: Composition | null = null;
  private compositor: Compositor;
  readonly media: MediaRuntime;
  readonly guard = new CompositeGuard();
  /** Per-region luminance and saturated-red flash guards (see regionalGuard.ts). */
  readonly regional = new RegionalGuard();
  private lastFrame = 0; private lastSample = -Infinity;
  private lastStats: DrawStats = { layersDrawn: 0, mediaMissing: 0 };
  private error: string | null = null; private frames = 0; private ms = 0;
  rev = -1;

  constructor(o: { canvas?: HTMLCanvasElement; now?: () => number } = {}) {
    this.canvas = o.canvas ?? document.createElement("canvas");
    const c = this.canvas.getContext("2d", { alpha: false }); if (!c) throw new Error("2D canvas unavailable");
    this.ctx = c;
    this.sample = document.createElement("canvas"); this.sample.width = SAMPLE_W; this.sample.height = SAMPLE_H;
    this.sctx = this.sample.getContext("2d", { willReadFrequently: true })!; this.sctx.imageSmoothingQuality = "high";
    this.now = o.now ?? (() => performance.now());
    this.media = new MediaRuntime({ urlFor: mediaUrl, now: this.now });
    this.compositor = new Compositor((w, h) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; return { canvas: cv, ctx: cv.getContext("2d")! }; });
  }
  private now: () => number;

  /** Replace the document (validated again here: the audience receives it as untrusted JSON). Returns false if it was rejected. */
  setJson(rev: number, json: string, transitionMs = 0, typed?: { kind: string; ms: number; at: number }): boolean {
    let x: unknown; try { x = JSON.parse(json); } catch { return false; }
    const v = validateComposition(x); if (!v.ok) return false;
    if (rev === this.rev) return true;
    this.rev = rev;
    // The explicit typed transition (kind, ms, owner start time) wins over the legacy numeric encoding.
    const legacy = decodeTransition(transitionMs);
    const known: readonly string[] = ["cut", "fade", "dissolve", "wipe", "slide", "zoom"];
    if (typed && known.includes(typed.kind)) this.set(v.comp, typed.ms, typed.kind as TransitionKind, typed.at); else this.set(v.comp, legacy.ms, legacy.kind);
    return true;
  }
  /** transitionMs > 0: "fade" — dip the current picture to black, swap at the bottom, fade the new one up (never a hard flash between two pictures). */
  set(c: Composition | null, transitionMs = 0, kind: TransitionKind = "fade", startMono?: number): void {
    if (transitionMs > 0 && kind !== "fade" && kind !== "cut" && this.comp && c && this.active && this.snapshot()) {
      // Dissolve / wipe / slide / zoom: the outgoing picture is a single frozen copy of the output (already safety-dimmed); the new composition runs live under it.
      this.comp = c; this.pending = null; this.fadeStart = null; this.tr = { kind, start: startMono ?? null, ms: Math.max(200, Math.min(5000, transitionMs)) }; return;
    }
    this.tr = null;
    if (transitionMs > 0 && this.comp && c && this.active) { this.pending = c; this.fadeMs = Math.max(100, Math.min(5000, transitionMs)); this.fadeStart = startMono ?? null; this.fadePending = startMono === undefined; return; }
    this.comp = c; this.pending = null; this.fadeStart = null; this.guard.reset(); this.regional.reset(); if (!c) this.media.pauseAll();
  }
  private tr: { kind: TransitionKind; start: number | null; ms: number } | null = null; private fadePending = false; private snap: HTMLCanvasElement | null = null; private fallbacks = 0;
  /** Copy the current output into the single snapshot surface (bounded: one canvas, same size as the output). */
  private snapshot(): boolean {
    try {
      if (!this.snap) this.snap = document.createElement("canvas");
      if (this.snap.width !== this.canvas.width || this.snap.height !== this.canvas.height) { this.snap.width = this.canvas.width; this.snap.height = this.canvas.height; }
      const c = this.snap.getContext("2d"); if (!c) return false; c.globalAlpha = 1; c.globalCompositeOperation = "source-over"; c.filter = "none"; c.drawImage(this.canvas, 0, 0); return true;
    } catch { return false; }
  }
  private dropTransition(): void { this.tr = null; if (this.snap) { this.snap.width = 1; this.snap.height = 1; } }
  /** Lay the frozen outgoing frame over the new picture according to the transition kind. */
  private drawTransition(t: number, w: number, h: number): void {
    const tr = this.tr; if (!tr || !this.snap) return;
    if (tr.start === null) tr.start = t;          // started locally: begins at this frame
    const e = t - tr.start; if (e >= tr.ms) { this.dropTransition(); return; }
    const p = easedProgress(e, tr.ms), ctx = this.ctx;
    ctx.save(); ctx.globalCompositeOperation = "source-over"; ctx.filter = "none"; ctx.globalAlpha = 1;
    switch (tr.kind) {
      case "dissolve": ctx.globalAlpha = 1 - p; ctx.drawImage(this.snap, 0, 0, w, h); break;
      case "wipe": { const x = Math.round(p * w); ctx.beginPath(); ctx.rect(x, 0, w - x, h); ctx.clip(); ctx.drawImage(this.snap, 0, 0, w, h); break; }
      case "slide": ctx.drawImage(this.snap, Math.round(-p * w), 0, w, h); break;
      case "zoom": { const k = 1 + p * 0.6; ctx.globalAlpha = 1 - p; ctx.translate(w / 2, h / 2); ctx.scale(k, k); ctx.translate(-w / 2, -h / 2); ctx.drawImage(this.snap, 0, 0, w, h); break; }
      default: break;
    }
    ctx.restore();
  }
  /** Unsafe or expensive: replace the transition with fade-through-black (the new picture fades up from black). */
  private fallBack(t: number): void { this.dropTransition(); this.fallbacks++; this.fadeMs = 700; this.fadeStart = t - this.fadeMs / 2; this.pending = null; }
  private pending: Composition | null = null; private fadeStart: number | null = null; private fadeMs = 0;
  /** 1 = full picture, 0 = black, for the current transition phase. */
  private fadeGain(t: number): number {
    if (this.fadeStart === null && !this.fadePending) return 1;
    if (this.fadePending) { this.fadeStart = t; this.fadePending = false; }
    if (this.fadeStart === null) return 1;
    const half = this.fadeMs / 2, e = t - this.fadeStart;
    if (e < half) return 1 - e / half;
    if (this.pending) { this.comp = this.pending; this.pending = null; this.guard.reset(); this.regional.reset(); }
    if (e < this.fadeMs) return (e - half) / half;
    this.fadeStart = null; return 1;
  }
  get transitioning(): boolean { return this.fadeStart !== null || this.fadePending; }
  composition(): Composition | null { return this.comp; }
  slideInfo(id: string): { idx: number; tIn: number } | null { return this.compositor.slideInfo(id); }
  /** True when the composition needs the compositor (anything beyond the plain single visualiser). */
  get active(): boolean { return !!this.comp && !isLegacyOnly(this.comp); }

  resize(w: number, h: number): void {
    w = Math.max(16, Math.min(7680, Math.round(w))); h = Math.max(16, Math.min(4320, Math.round(h)));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; this.compositor.reset(); }
  }

  frame(a: { visualiser: HTMLCanvasElement | OffscreenCanvas | null; audio: VisualAudioFrame | null; safety: RenderSafety; blackout: boolean; clock?: ClockView | null; meta?: Meta }): void {
    const t0 = this.now();
    const w = this.canvas.width, h = this.canvas.height;
    try {
      const ctx = this.ctx; const dt = this.lastFrame ? Math.min(0.25, (t0 - this.lastFrame) / 1000) : 0; this.lastFrame = t0;
      if (!this.comp || a.blackout || a.safety.mode === "blackout") {
        // Blackout overrides everything: no layer, video frame or cached picture is drawn; videos are paused and the guard forgets its history.
        ctx.save(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; ctx.filter = "none"; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h); ctx.restore();
        this.media.pauseAll(); this.guard.reset(); this.regional.reset(); this.error = null; this.dropTransition(); this.pending = null; this.fadeStart = null; return;
      }
      const T = a.clock ? a.clock.mono : t0;           // transitions run on the shared free-running clock when there is one
      this.media.begin();
      const vis = a.visualiser as HTMLCanvasElement | null;
      this.lastStats = this.compositor.draw(ctx, w, h, this.comp, {
        dt, now: t0, audio: featuresOf(a.audio), slew: a.safety.maxLuminanceSlewPerSec, mediaBrightness: Math.max(0.05, Math.min(1, a.safety.brightness)),
        visualiser: vis && vis.width > 0 ? { el: vis, w: vis.width, h: vis.height } : null, blackout: false,
        clock: a.clock ?? undefined, meta: a.meta,
        media: (l, s) => (l.kind === "image" ? this.media.image(l) : this.media.video(l, s)),
      });
      this.media.end();
      if (this.tr) this.drawTransition(T, w, h);
      // Final-composite safety evaluation (sampled), then the veil.
      if (t0 - this.lastSample >= SAMPLE_EVERY_MS) {
        this.lastSample = t0;
        this.sctx.drawImage(this.canvas, 0, 0, SAMPLE_W, SAMPLE_H);
        const lim = { maxMeanLuminance: Math.max(0.05, a.safety.meanLuminance), maxLuminanceSlewPerSec: Math.max(0.2, a.safety.maxLuminanceSlewPerSec), maxFlashesPerSecond: Math.max(0.5, a.safety.maxFlashesPerSecond), minFlashSpacingMs: Math.max(100, a.safety.minFlashSpacingMs) };
        let px: Uint8ClampedArray | null = null; try { px = this.sctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data; } catch { px = null; /* unreadable → assume bright */ }
        this.guard.step(px ? meanLuminance(px) : 1, t0, lim);
        this.regional.step(px ?? new Uint8ClampedArray(0), t0, lim);
      }
      if (this.tr && (Math.min(this.guard.status.gain, this.regional.status.gain) < FALLBACK_GAIN || this.ms > FALLBACK_FRAME_MS)) this.fallBack(T);
      const g = Math.min(this.guard.status.gain, this.regional.status.gain) * this.fadeGain(T) * Math.max(0, Math.min(1, this.comp.master));
      if (g < 1) { ctx.save(); ctx.globalAlpha = 1 - g; ctx.globalCompositeOperation = "source-over"; ctx.filter = "none"; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h); ctx.restore(); }
      this.error = null; this.frames++;
    } catch (e) {
      this.error = e instanceof Error ? e.message.slice(0, 120) : "layer error";
      try { this.ctx.fillStyle = "#000"; this.ctx.fillRect(0, 0, w, h); } catch { /* */ }
    } finally { this.ms = this.now() - t0; }
  }

  stats(): HostStats { return { ...this.lastStats, guard: this.guard.status, regional: this.regional.status, media: this.media.stats(), frameMs: Math.round(this.ms * 100) / 100, error: this.error, frames: this.frames, transition: this.tr?.kind ?? (this.fadeStart !== null ? "fade" : null), transitionFallbacks: this.fallbacks }; }
  dispose(): void { this.media.dispose(); this.snap = null; }
}
