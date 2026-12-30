/**
 * VML-1/5: the layer compositor. Pure drawing logic over a 2D context; it owns no DOM, no timers and no media element — everything it draws
 * arrives through `FrameInput` (the visualiser's canvas, decoded image/video frames resolved by asset id, audio features, safety numbers). The
 * operator preview and the audience window each run one instance over the SAME composition document, so they cannot disagree.
 *
 * Blackout: when `input.blackout` is set nothing from any layer, cached frame or transition is drawn; the surface is filled black.
 */
import { filterCss } from "./filters";
import { applyAnim, evalAnim } from "./animation";
import { chromaKey } from "./chroma";
import { isOpenShape, tracePath } from "./shapes";
import { resolveTokens, type Meta } from "./textTemplate";
import type { ClockView } from "./visualClock";
import { adjustCss, applyFxPass, needsFxPass } from "./fx";
import { ASPECTS, ANCHORS, FONT_STACKS, type Anchor, type Composition, type EffectLayer, type GroupLayer, type ImageLayer, type Layer, type ShapeLayer, type SlideItem, type SlideshowLayer, type TextLayer, type VideoLayer } from "./types";
import { ReactiveEvaluator, type AudioFeatures } from "./reactive";
import { advanceSlides, slideAtTime, slideView, type SlideClock } from "./slideshow";

export interface DrawableSource { el: CanvasImageSource; w: number; h: number }
/** Where a video should be (ms into the clip, unwrapped) and whether the shared transport says it is running. */
export interface MediaSync { ms: number; run: boolean }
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
  media(layer: ImageLayer | VideoLayer, sync?: MediaSync): DrawableSource | null;
  blackout: boolean;
  /** Shared visual transport (absolute time for slideshows, video, animation). Absent = legacy local timing. */
  clock?: ClockView;
  /** Text-token values (track, event, stage …). */
  meta?: Meta;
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
  private scratchAt: { canvas: CanvasImageSource & { width: number; height: number }; ctx: CanvasRenderingContext2D }[] = []; private gDepth = 0;
  constructor(private makeSurface?: SurfaceFactory) {}

  private slides = new Map<string, SlideClock>(); private slideAt = new Map<string, number>();
  private gradeSurf: { canvas: CanvasImageSource & { width: number; height: number }; ctx: CanvasRenderingContext2D } | null = null;
  /** Slideshow position of a layer as last drawn (tests and diagnostics). */
  slideInfo(id: string): { idx: number; tIn: number } | null { const s = this.slides.get(id); return s ? { idx: s.idx, tIn: s.tIn } : null; }
  reset(): void { this.rx.reset(); this.scratchAt = []; this.gradeSurf = null; this.fxSurf = null; this.slides.clear(); this.slideAt.clear(); }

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
    this.curHue = 0; this.curReveal = 1;
    if (l.anim && input.clock) {
      const v = evalAnim(l.anim, input.clock, input.clock.anchors[`${l.id}#a`]);
      if (v) { const r = applyAnim(l, v); l = r.layer; this.curHue = r.hue; this.curReveal = r.reveal; }
    }
    const hue = this.curHue, reveal = this.curReveal;
    if (l.kind !== "group" && (needsFxPass(l.fx) || (l.chroma?.on ?? false)) && this.makeSurface && !this.inFx) {
      // Tint / vignette / mask: draw the layer alone on a scratch surface (fx applied in its own box), then composite with its opacity and blend.
      if (!this.fxSurf || this.fxSurf.canvas.width !== w || this.fxSurf.canvas.height !== h) this.fxSurf = this.makeSurface(w, h);
      const s = this.fxSurf; s.ctx.save(); s.ctx.setTransform(1, 0, 0, 1, 0, 0); s.ctx.globalAlpha = 1; s.ctx.globalCompositeOperation = "source-over"; s.ctx.filter = "none"; s.ctx.clearRect(0, 0, w, h); s.ctx.restore();
      this.inFx = true; this.fxAlpha = 1; try { this.curHue = hue; this.curReveal = reveal; this.drawLayerInner(s.ctx, l, w, h, input, stats, live, true); } finally { this.inFx = false; }
      if (this.fxAlpha > 0.001) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = this.fxAlpha; ctx.globalCompositeOperation = BLEND[l.blend] ?? "source-over"; ctx.filter = "none"; ctx.drawImage(s.canvas, 0, 0); ctx.restore(); }
      return;
    }
    this.curHue = hue; this.curReveal = reveal;
    this.drawLayerInner(ctx, l, w, h, input, stats, live, false);
  }
  private curHue = 0; private curReveal = 1;
  private maskCache = new Map<string, HTMLCanvasElement>();
  private drawLayerInner(ctx: CanvasRenderingContext2D, l: Layer, w: number, h: number, input: FrameInput, stats: DrawStats, live: Set<string>, pass: boolean): void {
    const base = this.rx.resolve(l, { opacity: l.opacity, scale: l.transform.scale, intensity: l.kind === "effect" ? l.intensity : 1 }, input.audio, input.dt, input.slew);
    const alpha = Math.max(0, Math.min(1, base.opacity));
    if (alpha <= 0.001) return;
    const sc = Math.max(0.02, base.scale);
    const bw = w * sc * (l.transform.sx ?? 1), bh = h * sc * (l.transform.sy ?? 1);
    const [ax, ay] = ANCHOR_XY[l.transform.anchor];
    const reveal = this.curReveal; const animHue = this.curHue;
    // Image mask that is missing or still loading: fail closed (draw nothing) rather than expose the unmasked layer.
    let maskSrc: DrawableSource | null = null;
    if (l.fx.imgMask?.assetId) { maskSrc = input.media({ ...(l as object), id: `${l.id}~mask`, kind: "image", assetId: l.fx.imgMask.assetId, fit: "fit", crop: { l: 0, t: 0, r: 0, b: 0 } } as unknown as ImageLayer); if (!maskSrc || maskSrc.w <= 0) { stats.mediaMissing++; return; } }
    ctx.save();
    this.fxAlpha = alpha;
    ctx.globalAlpha = pass ? 1 : alpha;
    ctx.globalCompositeOperation = pass ? "source-over" : (BLEND[l.blend] ?? "source-over");
    const filters: string[] = [];
    if (base.hue + animHue) filters.push(`hue-rotate(${Math.round(base.hue + animHue)}deg)`);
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
      case "text": this.drawText(ctx, l, bw, bh, h, input, reveal); stats.layersDrawn++; break;
      case "shape": this.drawShape(ctx, l, bw, bh); stats.layersDrawn++; break;
      case "effect": this.drawEffect(ctx, l, bw, bh, Math.max(0, Math.min(1, base.intensity)), input); stats.layersDrawn++; break;
      case "group": this.drawGroup(ctx, l, w, h, bw, bh, input, stats, live); break;
    }
    if (pass) {
      if (l.chroma?.on && this.fxSurf) {
        // Key BEFORE tint/mask so the screen colour is still the colour we are keying.
        const keyed = chromaKey(this.fxSurf.canvas as HTMLCanvasElement, l.chroma);
        if (keyed) { const s = this.fxSurf; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = "copy"; ctx.filter = "none"; ctx.globalAlpha = 1; ctx.drawImage(keyed, 0, 0); ctx.restore(); void s; }
      }
      applyFxPass(ctx, l.fx, bw, bh, maskSrc ? this.imageMask(l, maskSrc, bw, bh) : null);
    }
    ctx.restore();
  }

  /** Draws the current slide (+ a crossfade into the next image). The virtual layers reuse the image/video paths, so media limits, brightness cap and missing-file handling are identical. */
  private drawSlideshow(ctx: CanvasRenderingContext2D, l: SlideshowLayer, bw: number, bh: number, input: FrameInput, stats: DrawStats): void {
    let st: SlideClock;
    if (input.clock) {
      // Absolute position from the shared transport: identical in every window.
      const a = input.clock.anchors[l.id]; st = slideAtTime(l, a?.idx ?? 0, a?.tIn ?? 0, input.clock.pos - (a?.at ?? input.clock.on)); this.slides.set(l.id, st);
    } else {
      const prevAt = this.slideAt.get(l.id); const dtMs = input.now !== undefined && prevAt !== undefined ? input.now - prevAt : input.dt * 1000; if (input.now !== undefined) this.slideAt.set(l.id, input.now);
      st = advanceSlides(this.slides.get(l.id), l, dtMs); this.slides.set(l.id, st);
    }
    const v = slideView(st, l); if (!v) return;
    const virt = (it: SlideItem, id: string): ImageLayer | VideoLayer => ({ ...l, id, kind: it.kind, assetId: it.assetId, fit: l.fit, crop: { l: 0, t: 0, r: 0, b: 0 },
      ...(it.kind === "video" ? { loop: true, speed: 1, inPoint: 0, outPoint: null, playing: l.playing, restart: l.restart * 1000 + st.skip * 7 + v.position } : {}) } as unknown as ImageLayer | VideoLayer);
    const one = (it: SlideItem, id: string, alpha: number, k: number) => {
      const src = input.media(virt(it, id), it.kind === "video" && input.clock ? { ms: id === l.id ? st.tIn : 0, run: l.playing && input.clock.run && id === l.id } : undefined); if (!src || src.w <= 0 || src.h <= 0) { stats.mediaMissing++; return; }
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
    const src = l.assetId ? input.media(l, l.kind === "video" && input.clock ? this.videoSync(l, input.clock) : undefined) : null;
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

  /** Where a video layer should be, from the shared transport: playing layers advance with the clock, paused layers sit at their anchor. */
  private videoSync(l: VideoLayer, c: ClockView): MediaSync {
    const a = c.anchors[l.id]; const at = a?.at ?? c.on, t0 = a?.tIn ?? 0;
    return { ms: l.playing ? t0 + Math.max(0, c.pos - at) * Math.max(0.25, Math.min(2, l.speed)) : t0, run: l.playing && c.run };
  }

  /** Alpha/luminance image mask → a canvas (layer-box sized) whose alpha is the mask, built from the cached asset. */
  private imageMask(l: Layer, src: DrawableSource, bw: number, bh: number): HTMLCanvasElement | null {
    const m = l.fx.imgMask; if (!m || !this.makeSurface) return null;
    const W = Math.max(8, Math.round(bw)), H = Math.max(8, Math.round(bh));
    const key = `${m.assetId}|${m.mode}|${m.invert}|${m.opacity}|${m.x}|${m.y}|${m.scale}|${m.rotation}|${m.feather}|${m.fit}|${W}x${H}`;
    const hit = this.maskCache.get(l.id); if (hit && (hit as HTMLCanvasElement & { _k?: string })._k === key) return hit;
    const surf = this.makeSurface(W, H); const c = surf.ctx; c.clearRect(0, 0, W, H);
    // 1) the picture, placed
    const f = fitRect(m.fit, src.w, src.h, W * m.scale, H * m.scale);
    c.save(); c.translate(m.x * W, m.y * H); c.rotate((m.rotation * Math.PI) / 180); c.translate(-W * m.scale / 2, -H * m.scale / 2);
    if (m.feather > 0) c.filter = `blur(${(m.feather * Math.min(W, H)).toFixed(1)}px)`;
    c.drawImage(src.el, f.sx, f.sy, f.sW, f.sH, f.dx, f.dy, f.dw, f.dh); c.restore();
    // 2) luminance → alpha (CPU, once per change; masks are small and cached)
    if (m.mode === "luma" || m.invert) {
      try { const img = c.getImageData(0, 0, W, H), d = img.data; for (let i = 0; i < d.length; i += 4) { let a = m.mode === "luma" ? ((0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255) * (d[i + 3] / 255) : d[i + 3] / 255; if (m.invert) a = 1 - a; d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = Math.round(a * 255); } c.putImageData(img, 0, 0); } catch { return null; }
    }
    if (m.opacity < 1) { c.save(); c.globalCompositeOperation = "destination-over"; c.fillStyle = `rgba(0,0,0,${1 - m.opacity})`; c.fillRect(0, 0, W, H); c.restore(); }
    (surf.canvas as HTMLCanvasElement & { _k?: string })._k = key; this.maskCache.set(l.id, surf.canvas as HTMLCanvasElement); return surf.canvas as HTMLCanvasElement;
  }

  private drawShape(ctx: CanvasRenderingContext2D, l: ShapeLayer, bw: number, bh: number): void {
    const w = Math.max(1, l.w * bw), h = Math.max(1, l.h * bh), cx = bw / 2, cy = bh / 2, m = Math.min(bw, bh);
    tracePath(ctx, l, cx, cy, w, h, l.radius * Math.min(w, h));
    if (!isOpenShape(l) && l.fill) {
      if (l.fill2) { const a = (l.gradAngle * Math.PI) / 180, r = Math.abs(Math.cos(a)) * w / 2 + Math.abs(Math.sin(a)) * h / 2; const g = ctx.createLinearGradient(cx - Math.cos(a) * r, cy - Math.sin(a) * r, cx + Math.cos(a) * r, cy + Math.sin(a) * r); g.addColorStop(0, l.fill); g.addColorStop(1, l.fill2); ctx.fillStyle = g; } else ctx.fillStyle = l.fill;
      ctx.fill();
    }
    const sw = l.strokeW * m || (isOpenShape(l) || l.shape === "arrow" ? 0 : 0);
    if (isOpenShape(l)) { ctx.strokeStyle = l.fill ?? l.stroke; ctx.lineWidth = Math.max(2, (l.strokeW || 0.012) * m); ctx.lineCap = "round"; ctx.stroke(); }
    else if (sw > 0) { ctx.strokeStyle = l.stroke; ctx.lineWidth = sw; ctx.lineJoin = "round"; ctx.stroke(); }
  }

  private drawText(ctx: CanvasRenderingContext2D, l: TextLayer, bw: number, bh: number, h: number, input: FrameInput, reveal: number): void {
    const px = Math.max(8, l.size * h);
    ctx.font = `${l.weight === "bold" ? "700" : "400"} ${px}px ${FONT_STACKS[l.font ?? "sans"]}`;
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    const ls = l as TextLayer; const anyCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    if (ls.spacing && "letterSpacing" in anyCtx) anyCtx.letterSpacing = `${(ls.spacing * px).toFixed(2)}px`;
    const text = resolveTokens(l.text, input.meta);
    let lines = text.split("\n");
    if (l.wrap) { const out: string[] = []; for (const ln of lines) { let cur = ""; for (const wd of ln.split(" ")) { const t = cur ? `${cur} ${wd}` : wd; if (cur && ctx.measureText(t).width > bw * 0.94) { out.push(cur); cur = wd; } else cur = t; } out.push(cur); } lines = out; }
    lines = lines.slice(0, 8);
    const widths = lines.map((t) => ctx.measureText(t).width); const maxW = Math.max(1, ...widths);
    const lh = px * (l.lineH ?? 1.15), blockH = lines.length * lh;
    const ticker = l.ticker && l.ticker > 0 && lines.length === 1 ? l.ticker : 0;
    const pos = (input.clock?.pos ?? input.now ?? 0) / 1000;
    const x0 = (w: number) => ticker ? bw - ((pos * ticker * bw) % (bw + w)) : (l.align === "left" ? 0 : l.align === "right" ? bw - w : (bw - w) / 2);
    const y0 = bh / 2 - blockH / 2 + lh / 2;
    // Reveal (typewriter / word-by-word / fade): the layout is measured on the full text so nothing jumps while it types on.
    let chars = Infinity, words = Infinity, alpha = 1;
    const total = lines.reduce((n, t) => n + t.length, 0);
    if (reveal < 1) { const m = l.revealMode ?? "fade"; if (m === "chars") chars = Math.ceil(reveal * total); else if (m === "words") words = Math.ceil(reveal * lines.reduce((n, t) => n + t.split(" ").length, 0)); else alpha = reveal; }
    if (l.bg) {
      const pad = (l.pad ?? 0.3) * px, bwid = (ticker ? bw : maxW) + pad * 2, bx = ticker ? 0 : x0(maxW) - pad;
      ctx.save(); ctx.globalAlpha *= (l.bgAlpha ?? 0.6) * alpha; ctx.fillStyle = l.bg; ctx.beginPath();
      const rr = (l.bgRadius ?? 0.2) * (blockH + pad * 2) / 2;
      if (typeof ctx.roundRect === "function" && rr > 0) ctx.roundRect(bx, bh / 2 - blockH / 2 - pad, bwid, blockH + pad * 2, rr); else ctx.rect(bx, bh / 2 - blockH / 2 - pad, bwid, blockH + pad * 2);
      ctx.fill(); ctx.restore();
    }
    let fill: string | CanvasGradient = l.color;
    if (l.fill2) { const a = ((l.gradAngle ?? 90) * Math.PI) / 180; const g = ctx.createLinearGradient(bw / 2 - Math.cos(a) * maxW / 2, bh / 2 - Math.sin(a) * blockH / 2, bw / 2 + Math.cos(a) * maxW / 2, bh / 2 + Math.sin(a) * blockH / 2); g.addColorStop(0, l.color); g.addColorStop(1, l.fill2); fill = g; }
    ctx.save(); ctx.globalAlpha *= alpha;
    if (l.shadow) { ctx.shadowColor = "rgba(0,0,0,0.75)"; ctx.shadowBlur = px * 0.18; ctx.shadowOffsetY = px * 0.05; }
    let left = chars, wleft = words;
    lines.forEach((t, i) => {
      let shown = t;
      if (chars !== Infinity) { shown = t.slice(0, Math.max(0, left)); left -= t.length; }
      else if (words !== Infinity) { const ws = t.split(" "); shown = ws.slice(0, Math.max(0, wleft)).join(" "); wleft -= ws.length; }
      if (!shown) return;
      const x = x0(widths[i]), y = y0 + i * lh;
      if (l.outline) { ctx.strokeStyle = l.outline; ctx.lineWidth = Math.max(1, (l.outlineW ?? 0.06) * px); ctx.lineJoin = "round"; ctx.strokeText(shown, x, y); }
      ctx.fillStyle = fill; ctx.fillText(shown, x, y);
    });
    ctx.restore();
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

  private drawGroup(ctx: CanvasRenderingContext2D, g: GroupLayer, w: number, h: number, bw: number, bh: number, input: FrameInput, stats: DrawStats, live: Set<string>): void {
    if (!this.makeSurface || !g.children.length) { for (const k of g.children) live.add(k.id); return; }
    // A group is drawn as one unit (so its opacity/blend apply to the combined picture): children go to a scratch surface, then that is composited.
    let s = this.scratchAt[this.gDepth]; if (!s || s.canvas.width !== w || s.canvas.height !== h) s = this.scratchAt[this.gDepth] = this.makeSurface(w, h);
    const depth = this.gDepth;
    s.ctx.save(); s.ctx.setTransform(1, 0, 0, 1, 0, 0); s.ctx.globalAlpha = 1; s.ctx.globalCompositeOperation = "source-over"; s.ctx.filter = "none"; s.ctx.clearRect(0, 0, w, h); s.ctx.restore();
    // The group's own transform is applied by the caller around this call; children are laid out in the (unscaled) composition space.
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.gDepth = depth + 1; try { for (const k of g.children) this.drawLayer(s.ctx, k, w, h, input, stats, live); } finally { this.gDepth = depth; }
    ctx.restore();
    // The group is one picture: it takes the group's own position / scale / rotation (the caller already set up the transform) and opacity.
    ctx.drawImage(s.canvas as CanvasImageSource, 0, 0, bw, bh);
  }
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}
