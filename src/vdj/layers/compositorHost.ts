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
import { isLegacyOnly, validateComposition, type Composition } from "./types";

const SAMPLE_W = GRID_COLS, SAMPLE_H = GRID_ROWS, SAMPLE_EVERY_MS = 50;

export interface HostStats extends DrawStats { guard: GuardStatus; regional: RegionalStatus; media: ReturnType<MediaRuntime["stats"]>; frameMs: number; error: string | null; frames: number }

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
  setJson(rev: number, json: string, transitionMs = 0): boolean {
    let x: unknown; try { x = JSON.parse(json); } catch { return false; }
    const v = validateComposition(x); if (!v.ok) return false;
    if (rev === this.rev) return true;
    this.rev = rev; this.set(v.comp, transitionMs); return true;
  }
  /** transitionMs > 0: "fade" — dip the current picture to black, swap at the bottom, fade the new one up (never a hard flash between two pictures). */
  set(c: Composition | null, transitionMs = 0): void {
    if (transitionMs > 0 && this.comp && c && this.active) { this.pending = c; this.fadeMs = Math.max(100, Math.min(5000, transitionMs)); this.fadeStart = this.now(); return; }
    this.comp = c; this.pending = null; this.fadeStart = null; this.guard.reset(); this.regional.reset(); if (!c) this.media.pauseAll();
  }
  private pending: Composition | null = null; private fadeStart: number | null = null; private fadeMs = 0;
  /** 1 = full picture, 0 = black, for the current transition phase. */
  private fadeGain(t: number): number {
    if (this.fadeStart === null) return 1;
    const half = this.fadeMs / 2, e = t - this.fadeStart;
    if (e < half) return 1 - e / half;
    if (this.pending) { this.comp = this.pending; this.pending = null; this.guard.reset(); this.regional.reset(); }
    if (e < this.fadeMs) return (e - half) / half;
    this.fadeStart = null; return 1;
  }
  get transitioning(): boolean { return this.fadeStart !== null; }
  composition(): Composition | null { return this.comp; }
  /** True when the composition needs the compositor (anything beyond the plain single visualiser). */
  get active(): boolean { return !!this.comp && !isLegacyOnly(this.comp); }

  resize(w: number, h: number): void {
    w = Math.max(16, Math.min(7680, Math.round(w))); h = Math.max(16, Math.min(4320, Math.round(h)));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; this.compositor.reset(); }
  }

  frame(a: { visualiser: HTMLCanvasElement | OffscreenCanvas | null; audio: VisualAudioFrame | null; safety: RenderSafety; blackout: boolean }): void {
    const t0 = this.now();
    const w = this.canvas.width, h = this.canvas.height;
    try {
      const ctx = this.ctx; const dt = this.lastFrame ? Math.min(0.25, (t0 - this.lastFrame) / 1000) : 0; this.lastFrame = t0;
      if (!this.comp || a.blackout || a.safety.mode === "blackout") {
        // Blackout overrides everything: no layer, video frame or cached picture is drawn; videos are paused and the guard forgets its history.
        ctx.save(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; ctx.filter = "none"; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h); ctx.restore();
        this.media.pauseAll(); this.guard.reset(); this.regional.reset(); this.error = null; return;
      }
      this.media.begin();
      const vis = a.visualiser as HTMLCanvasElement | null;
      this.lastStats = this.compositor.draw(ctx, w, h, this.comp, {
        dt, audio: featuresOf(a.audio), slew: a.safety.maxLuminanceSlewPerSec, mediaBrightness: Math.max(0.05, Math.min(1, a.safety.brightness)),
        visualiser: vis && vis.width > 0 ? { el: vis, w: vis.width, h: vis.height } : null, blackout: false,
        media: (l) => (l.kind === "image" ? this.media.image(l) : this.media.video(l)),
      });
      this.media.end();
      // Final-composite safety evaluation (sampled), then the veil.
      if (t0 - this.lastSample >= SAMPLE_EVERY_MS) {
        this.lastSample = t0;
        this.sctx.drawImage(this.canvas, 0, 0, SAMPLE_W, SAMPLE_H);
        const lim = { maxMeanLuminance: Math.max(0.05, a.safety.meanLuminance), maxLuminanceSlewPerSec: Math.max(0.2, a.safety.maxLuminanceSlewPerSec), maxFlashesPerSecond: Math.max(0.5, a.safety.maxFlashesPerSecond), minFlashSpacingMs: Math.max(100, a.safety.minFlashSpacingMs) };
        let px: Uint8ClampedArray | null = null; try { px = this.sctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data; } catch { px = null; /* unreadable → assume bright */ }
        this.guard.step(px ? meanLuminance(px) : 1, t0, lim);
        this.regional.step(px ?? new Uint8ClampedArray(0), t0, lim);
      }
      const g = Math.min(this.guard.status.gain, this.regional.status.gain) * this.fadeGain(t0) * Math.max(0, Math.min(1, this.comp.master));
      if (g < 1) { ctx.save(); ctx.globalAlpha = 1 - g; ctx.globalCompositeOperation = "source-over"; ctx.filter = "none"; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h); ctx.restore(); }
      this.error = null; this.frames++;
    } catch (e) {
      this.error = e instanceof Error ? e.message.slice(0, 120) : "layer error";
      try { this.ctx.fillStyle = "#000"; this.ctx.fillRect(0, 0, w, h); } catch { /* */ }
    } finally { this.ms = this.now() - t0; }
  }

  stats(): HostStats { return { ...this.lastStats, guard: this.guard.status, regional: this.regional.status, media: this.media.stats(), frameMs: Math.round(this.ms * 100) / 100, error: this.error, frames: this.frames }; }
  dispose(): void { this.media.dispose(); }
}
