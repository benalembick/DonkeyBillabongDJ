/**
 * VML-1/5: the layer compositor. Pure drawing logic over a 2D context; it owns no DOM, no timers and no media element — everything it draws
 * arrives through `FrameInput` (the visualiser's canvas, decoded image/video frames resolved by asset id, audio features, safety numbers). The
 * operator preview and the audience window each run one instance over the SAME composition document, so they cannot disagree.
 *
 * Blackout: when `input.blackout` is set nothing from any layer, cached frame or transition is drawn; the surface is filled black.
 */
import { filterCss } from "./filters";
import { adjustCss, applyFxPass, needsFxPass } from "./fx";
import { ASPECTS, ANCHORS, type Anchor, type Composition, type EffectLayer, type GroupLayer, type ImageLayer, type Layer, type SlideItem, type SlideshowLayer, type TextLayer, type VideoLayer } from "./types";
import { ReactiveEvaluator, type AudioFeatures } from "./reactive";
import { advanceSlides, slideView, type SlideClock } from "./slideshow";

export interface DrawableSource { el: CanvasImageSource; w: number; h: number }
export interface FrameInput {
  dt: number;
  /** Optional wall-clock milliseconds; slideshows use it so a slow frame rate doesn't slow the show down. */
  now?: number;
  audio: AudioFeatures;
  /** Max opacity/intensity change per second for reactive mappings (from the active safety profile). */
  slew: number;
  /** 0..1 brightness applied to photographic media (image/video) — the safety profile's brightness cap. */
  mediaBrightness: number;
  visualiser: DrawableSource | null;
  media(layer: ImageLayer | VideoLayer): DrawableSource | null;
  blackout: boolean;
}
export type SurfaceFactory = (w: number, h: number) => { canvas: CanvasImageSource & { width: number; height: number }; ctx: CanvasRenderingContext2D };
export interface DrawStats { layersDrawn: number; mediaMissing: number }

const BLEND: Record<string, GlobalCompositeOperation> = { normal: "source-over", add: "lighter", multiply: "multiply", screen: "screen", overlay: "overlay" };
const ANCHOR_XY: Record<Anchor, [number, number]> = {
  center: [0.5, 0.5], "top-left": [0, 0], top: [0.5, 0], "top-right": [1, 0], left: [0, 0.5], right: [1, 0.5], "bottom-left": [0, 1], bottom: [0.5, 1], "bottom-right": [1, 1],
};
void ANCHORS;

export function aspectRatio(c: Composition): number { const [a, b] = ASPECTS[c.aspect]; return a / b; }

/** Rectangle (dx,dy,dw,dh) and source crop (sx,sy,sw,sh) to draw a w×h source into a bw×bh box with the given fit. */
export function fitRect(fit: "fit" | "fill" | "stretch" | "none", sw: number, sh: number, bw: number, bh: number): { dx: number; dy: number; dw: number; dh: number; sx: number; sy: number; sW: number; sH: number } {
  if (fit === "stretch") return { dx: 0, dy: 0, dw: bw, dh: bh, sx: 0, sy: 0, sW: sw, sH: sh };
  if (fit === "none") {
    const dw = Math.min(sw, bw), dh = Math.min(sh, bh);
    return { dx: (bw - dw) / 2, dy: (bh - dh) / 2, dw, dh, sx: (sw - dw) / 2, sy: (sh - dh) / 2, sW: dw, sH: dh };
  }
  const k = fit === "fit" ? Math.min(bw / sw, bh / sh) : Math.max(bw / sw, bh / sh);
  if (fit === "fit") { const dw = sw * k, dh = sh * k; return { dx: (bw - dw) / 2, dy: (bh - dh) / 2, dw, dh, sx: 0, sy: 0, sW: sw, sH: sh }; }
  const sW = bw / k, sH = bh / k;   // fill: crop the source to the box aspect
  return { dx: 0, dy: 0, dw: bw, dh: bh, sx: (sw - sW) / 2, sy: (sh - sH) / 2, sW, sH };
}

export class Compositor {
  private rx = new ReactiveEvaluator();
  private scratch: { canvas: CanvasImageSource & { width: number; height: number }; ctx: CanvasRenderingContext2D } | null = null;
  constructor(private makeSurface?: SurfaceFactory) {}

  private slides = new Map<string, SlideClock>(); private slideAt = new Map<string, number>();
  private gradeSurf: { canvas: CanvasImageSource & { width: number; height: number }; ctx: CanvasRenderingContext2D } | null = null;
  reset(): void { this.rx.reset(); this.scratch = null; this.gradeSurf = null; this.fxSurf = null; this.slides.clear(); this.slideAt.clear(); }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, comp: Composition, input: FrameInput): DrawStats {
    const stats: DrawStats = { layersDrawn: 0, mediaMissing: 0 };
    ctx.save();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; ctx.filter = "none";
    ctx.fillStyle = input.blackout ? "#000000" : comp.background;
    ctx.fillRect(0, 0, w, h);
    if (input.blackout) { ctx.restore(); return stats; }
    const live = new Set<string>();
    const look = filterCss(comp.grade);
    if (look && this.makeSurface) {
      // Whole-composite grade: draw everything to a surface, then put it on the output through the filter.
      if (!this.gradeSurf || this.gradeSurf.canvas.width !== w || this.gradeSurf.canvas.height !== h) this.gradeSurf = this.makeSurface(w, h);
      const s = this.gradeSurf; s.ctx.save(); s.ctx.setTransform(1, 0, 0, 1, 0, 0); s.ctx.globalAlpha = 1; s.ctx.globalCompositeOperation = "source-over"; s.ctx.filter = "none"; s.ctx.fillStyle = comp.background; s.ctx.fillRect(0, 0, w, h);
      for (const l of comp.layers) this.drawLayer(s.ctx, l, w, h, input, stats, live);
      s.ctx.restore();
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.filter = look; ctx.drawImage(s.canvas, 0, 0); ctx.filter = "none";
    } else for (const l of comp.layers) this.drawLayer(ctx, l, w, h, input, stats, live);
    this.rx.prune(live);
    for (const id of [...this.slides.keys()]) if (!live.has(id)) { this.slides.delete(id); this.slideAt.delete(id); }
    ctx.restore();
    return stats;
  }

  private fxSurf: { canvas: CanvasImageSource & { width: number; height: number }; ctx: CanvasRenderingContext2D } | null = null; private fxAlpha = 1; private inFx = false;
  private drawLayer(ctx: CanvasRenderingContext2D, l: Layer, w: number, h: number, input: FrameInput, stats: DrawStats, live: Set<string>): void {
    live.add(l.id);
    if (!l.visible) return;
    if (l.kind !== "group" && needsFxPass(l.fx) && this.makeSurface && !this.inFx) {
      // Tint / vignette / mask: draw the layer alone on a scratch surface (fx applied in its own box), then composite with its opacity and blend.
      if (!this.fxSurf || this.fxSurf.canvas.width !== w || this.fxSurf.canvas.height !== h) this.fxSurf = this.makeSurface(w, h);
      const s = this.fxSurf; s.ctx.save(); s.ctx.setTransform(1, 0, 0, 1, 0, 0); s.ctx.globalAlpha = 1; s.ctx.globalCompositeOperation = "source-over"; s.ctx.filter = "none"; s.ctx.clearRect(0, 0, w, h); s.ctx.restore();
      this.inFx = true; this.fxAlpha = 1; try { this.drawLayerInner(s.ctx, l, w, h, input, stats, live, true); } finally { this.inFx = false; }
      if (this.fxAlpha > 0.001) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = this.fxAlpha; ctx.globalCompositeOperation = BLEND[l.blend] ?? "source-over"; ctx.filter = "none"; ctx.drawImage(s.canvas, 0, 0); ctx.restore(); }
      return;
    }
    this.drawLayerInner(ctx, l, w, h, input, stats, live, false);
  }
  private drawLayerInner(ctx: CanvasRenderingContext2D, l: Layer, w: number, h: number, input: FrameInput, stats: DrawStats, live: Set<string>, pass: boolean): void {
    const base = this.rx.resolve(l, { opacity: l.opacity, scale: l.transform.scale, intensity: l.kind === "effect" ? l.intensity : 1 }, input.audio, input.dt, input.slew);
    const alpha = Math.max(0, Math.min(1, base.opacity));
    if (alpha <= 0.001) return;
    const sc = Math.max(0.02, base.scale);
    const bw = w * sc, bh = h * sc;
    const [ax, ay] = ANCHOR_XY[l.transform.anchor];
    ctx.save();
    this.fxAlpha = alpha;
    ctx.globalAlpha = pass ? 1 : alpha;
    ctx.globalCompositeOperation = pass ? "source-over" : (BLEND[l.blend] ?? "source-over");
    const filters: string[] = [];
    if (base.hue) filters.push(`hue-rotate(${Math.round(base.hue)}deg)`);
    if ((l.kind === "image" || l.kind === "video") && input.mediaBrightness < 0.999) filters.push(`brightness(${Math.max(0.05, input.mediaBrightness).toFixed(3)})`);
    const look = filterCss(l.filter); if (look) filters.push(look);
    const adj = adjustCss(l.fx, Math.min(bw, bh)); if (adj) filters.push(adj);
    ctx.filter = filters.length ? filters.join(" ") : "none";
    ctx.translate(l.transform.x * w, l.transform.y * h);
    const rot = (l.transform.rotation + base.rotation) * Math.PI / 180;
    if (rot) ctx.rotate(rot);
    ctx.translate(-ax * bw, -ay * bh);
    switch (l.kind) {
      case "visualiser": if (input.visualiser) { const f = fitRect("fill", input.visualiser.w, input.visualiser.h, bw, bh); ctx.drawImage(input.visualiser.el, f.sx, f.sy, f.sW, f.sH, f.dx, f.dy, f.dw, f.dh); stats.layersDrawn++; } break;
      case "solid": ctx.fillStyle = l.color; ctx.fillRect(0, 0, bw, bh); stats.layersDrawn++; break;
      case "gradient": {
        const a = (l.angle * Math.PI) / 180, cx = bw / 2, cy = bh / 2, r = Math.abs(Math.cos(a)) * bw / 2 + Math.abs(Math.sin(a)) * bh / 2;
        const g = ctx.createLinearGradient(cx - Math.cos(a) * r, cy - Math.sin(a) * r, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        g.addColorStop(0, l.from); g.addColorStop(1, l.to); ctx.fillStyle = g; ctx.fillRect(0, 0, bw, bh); stats.layersDrawn++; break;
      }
      case "image": case "video": this.drawMedia(ctx, l, bw, bh, input, stats); break;
      case "slideshow": this.drawSlideshow(ctx, l, bw, bh, input, stats); break;
      case "text": this.drawText(ctx, l, bw, bh, h); stats.layersDrawn++; break;
      case "effect": this.drawEffect(ctx, l, bw, bh, Math.max(0, Math.min(1, base.intensity)), input); stats.layersDrawn++; break;
      case "group": this.drawGroup(ctx, l, w, h, input, stats, live); break;
    }
    if (pass) applyFxPass(ctx, l.fx, bw, bh);
    ctx.restore();
  }

  /** Draws the current slide (+ a crossfade into the next image). The virtual layers reuse the image/video paths, so media limits, brightness cap and missing-file handling are identical. */
  private drawSlideshow(ctx: CanvasRenderingContext2D, l: SlideshowLayer, bw: number, bh: number, input: FrameInput, stats: DrawStats): void {
    const prevAt = this.slideAt.get(l.id); const dtMs = input.now !== undefined && prevAt !== undefined ? input.now - prevAt : input.dt * 1000; if (input.now !== undefined) this.slideAt.set(l.id, input.now);
    const st = advanceSlides(this.slides.get(l.id), l, dtMs); this.slides.set(l.id, st);
    const v = slideView(st, l); if (!v) return;
    const virt = (it: SlideItem, id: string): ImageLayer | VideoLayer => ({ ...l, id, kind: it.kind, assetId: it.assetId, fit: l.fit, crop: { l: 0, t: 0, r: 0, b: 0 },
      ...(it.kind === "video" ? { loop: true, speed: 1, inPoint: 0, outPoint: null, playing: l.playing, restart: l.restart * 1000 + st.skip * 7 + v.position } : {}) } as unknown as ImageLayer | VideoLayer);
    const one = (it: SlideItem, id: string, alpha: number, k: number) => {
      const src = input.media(virt(it, id)); if (!src || src.w <= 0 || src.h <= 0) { stats.mediaMissing++; return; }
      const f = fitRect(l.fit, src.w, src.h, bw, bh); const z = 1 + l.zoom * k;
      ctx.save(); ctx.globalAlpha *= alpha; ctx.beginPath(); ctx.rect(0, 0, bw, bh); ctx.clip();
      if (z !== 1) { ctx.translate(bw / 2, bh / 2); ctx.scale(z, z); ctx.translate(-bw / 2, -bh / 2); }
      ctx.drawImage(src.el, f.sx, f.sy, f.sW, f.sH, f.dx, f.dy, f.dw, f.dh); ctx.restore();
    };
    one(v.item, l.id, 1, v.progress);
    if (v.next && v.mix > 0) one(v.next, `${l.id}~n`, v.mix, 0);
    // Preload one item ahead (an image decode only): bounded, and never a second video decoder.
    else if (v.next && v.next.kind === "image") input.media(virt(v.next, `${l.id}~n`));
    stats.layersDrawn++;
  }

  private drawMedia(ctx: CanvasRenderingContext2D, l: ImageLayer | VideoLayer, bw: number, bh: number, input: FrameInput, stats: DrawStats): void {
    const src = l.assetId ? input.media(l) : null;
    if (!src || src.w <= 0 || src.h <= 0) { stats.mediaMissing++; return; }
    const c = l.crop;
    const cw = src.w * (1 - c.l - c.r), ch = src.h * (1 - c.t - c.b);
    if (cw < 1 || ch < 1) return;
    const f = fitRect(l.fit, cw, ch, bw, bh);
    ctx.save();
    if (l.fit === "fill" || l.fit === "none") { ctx.beginPath(); ctx.rect(0, 0, bw, bh); ctx.clip(); }
    ctx.drawImage(src.el, src.w * c.l + f.sx, src.h * c.t + f.sy, f.sW, f.sH, f.dx, f.dy, f.dw, f.dh);
    ctx.restore();
    stats.layersDrawn++;
  }

  private drawText(ctx: CanvasRenderingContext2D, l: TextLayer, bw: number, bh: number, h: number): void {
    const px = Math.max(8, l.size * h);
    ctx.font = `${l.weight === "bold" ? "700" : "400"} ${px}px system-ui, "Segoe UI", sans-serif`;
    ctx.textBaseline = "middle"; ctx.textAlign = l.align;
    ctx.fillStyle = l.color;
    if (l.shadow) { ctx.shadowColor = "rgba(0,0,0,0.75)"; ctx.shadowBlur = px * 0.18; ctx.shadowOffsetY = px * 0.05; }
    const lines = l.text.split("\n").slice(0, 4);
    const x = l.align === "left" ? 0 : l.align === "right" ? bw : bw / 2;
    const lh = px * 1.15, y0 = bh / 2 - ((lines.length - 1) * lh) / 2;
    lines.forEach((t, i) => ctx.fillText(t, x, y0 + i * lh, bw));
  }

  private drawEffect(ctx: CanvasRenderingContext2D, l: EffectLayer, bw: number, bh: number, k: number, input: FrameInput): void {
    switch (l.effect) {
      case "vignette": { const g = ctx.createRadialGradient(bw / 2, bh / 2, Math.min(bw, bh) * 0.25, bw / 2, bh / 2, Math.hypot(bw, bh) / 2); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, hexA(l.color, k)); ctx.fillStyle = g; ctx.fillRect(0, 0, bw, bh); break; }
      case "tint": ctx.fillStyle = hexA(l.color, k * 0.6); ctx.fillRect(0, 0, bw, bh); break;
      case "pulse-ring": {
        const r = Math.min(bw, bh) * (0.18 + 0.28 * Math.min(1, input.audio.beat));
        ctx.strokeStyle = hexA(l.color === "#000000" ? "#ffffff" : l.color, 0.35 + 0.5 * k); ctx.lineWidth = Math.max(2, Math.min(bw, bh) * 0.012);
        ctx.beginPath(); ctx.arc(bw / 2, bh / 2, r, 0, Math.PI * 2); ctx.stroke(); break;
      }
      case "scanlines": { ctx.fillStyle = hexA(l.color, k * 0.5); const step = Math.max(3, Math.round(bh / 180)); for (let y = 0; y < bh; y += step * 2) ctx.fillRect(0, y, bw, step); break; }
    }
  }

  private drawGroup(ctx: CanvasRenderingContext2D, g: GroupLayer, w: number, h: number, input: FrameInput, stats: DrawStats, live: Set<string>): void {
    if (!this.makeSurface || !g.children.length) { for (const k of g.children) live.add(k.id); return; }
    // A group is drawn as one unit (so its opacity/blend apply to the combined picture): children go to a scratch surface, then that is composited.
    if (!this.scratch || this.scratch.canvas.width !== w || this.scratch.canvas.height !== h) this.scratch = this.makeSurface(w, h);
    const s = this.scratch;
    s.ctx.save(); s.ctx.setTransform(1, 0, 0, 1, 0, 0); s.ctx.globalAlpha = 1; s.ctx.globalCompositeOperation = "source-over"; s.ctx.filter = "none"; s.ctx.clearRect(0, 0, w, h); s.ctx.restore();
    // The group's own transform is applied by the caller around this call; children are laid out in the (unscaled) composition space.
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const k of g.children) this.drawLayer(s.ctx, k, w, h, input, stats, live);
    ctx.restore();
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(s.canvas, 0, 0);
    ctx.restore();
  }
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}
