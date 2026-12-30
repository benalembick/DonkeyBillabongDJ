/** Per-layer adjustments and masks (WP2). `adjust` maps to the canvas filter list; tint, vignette and masks need one scratch surface per drawn layer. */
export const MASK_SHAPES = ["none", "rect", "ellipse"] as const;
export type MaskShape = (typeof MASK_SHAPES)[number];
/** Imported image used as a mask (WP3). The asset is a scene dependency; if it is missing the layer is NOT drawn (fail closed). */
export interface ImgMask { assetId: string | null; mode: "alpha" | "luma"; invert: boolean; opacity: number; x: number; y: number; scale: number; rotation: number; feather: number; fit: "fit" | "fill" }
export const NO_IMGMASK: ImgMask = { assetId: null, mode: "luma", invert: false, opacity: 1, x: 0.5, y: 0.5, scale: 1, rotation: 0, feather: 0, fit: "fit" };
export interface LayerFx {
  /** Optional image mask. */
  imgMask?: ImgMask;
  brightness: number;   // 0.4..1.2 (never brightens beyond 1.2; the composite guard still applies)
  contrast: number;     // 0.5..1.6
  saturation: number;   // 0..2
  blur: number;         // 0..0.05 of the layer's shorter side
  tint: string;         // #rrggbb
  tintAmount: number;   // 0..1
  vignette: number;     // 0..1
  mask: { shape: MaskShape; radius: number; feather: number };   // radius/feather: fraction of the shorter side (0..0.5 / 0..0.3)
}
export const NO_FX: LayerFx = { brightness: 1, contrast: 1, saturation: 1, blur: 0, tint: "#ff00aa", tintAmount: 0, vignette: 0, mask: { shape: "none", radius: 0, feather: 0 } };
const clamp = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
export function sanitiseFx(x: unknown): LayerFx {
  const o = x && typeof x === "object" ? (x as Record<string, unknown>) : {}; const m = o.mask && typeof o.mask === "object" ? (o.mask as Record<string, unknown>) : {};
  return {
    brightness: clamp(o.brightness, 1, 0.4, 1.2), contrast: clamp(o.contrast, 1, 0.5, 1.6), saturation: clamp(o.saturation, 1, 0, 2), blur: clamp(o.blur, 0, 0, 0.05),
    tint: typeof o.tint === "string" && /^#[0-9a-fA-F]{6}$/.test(o.tint) ? o.tint.toLowerCase() : NO_FX.tint, tintAmount: clamp(o.tintAmount, 0, 0, 1), vignette: clamp(o.vignette, 0, 0, 1),
    ...(imgMask(o.imgMask) ? { imgMask: imgMask(o.imgMask)! } : {}),
    mask: { shape: (MASK_SHAPES as readonly unknown[]).includes(m.shape) ? (m.shape as MaskShape) : "none", radius: clamp(m.radius, 0, 0, 0.5), feather: clamp(m.feather, 0, 0, 0.3) },
  };
}
function imgMask(x: unknown): ImgMask | null {
  if (!x || typeof x !== "object") return null; const o = x as Record<string, unknown>;
  if (typeof o.assetId !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(o.assetId)) return null;
  return { assetId: o.assetId, mode: o.mode === "alpha" ? "alpha" : "luma", invert: o.invert === true, opacity: clamp(o.opacity, 1, 0, 1), x: clamp(o.x, 0.5, -0.5, 1.5), y: clamp(o.y, 0.5, -0.5, 1.5), scale: clamp(o.scale, 1, 0.1, 4), rotation: clamp(o.rotation, 0, -360, 360), feather: clamp(o.feather, 0, 0, 0.2), fit: o.fit === "fill" ? "fill" : "fit" };
}
export const isDefaultFx = (f: LayerFx): boolean => f.brightness === 1 && f.contrast === 1 && f.saturation === 1 && f.blur === 0 && f.tintAmount === 0 && f.vignette === 0 && f.mask.shape === "none" && !f.imgMask;
/** Needs the scratch-surface pass (tint / vignette / mask). The rest is plain filter text. */
export const needsFxPass = (f: LayerFx): boolean => f.tintAmount > 0 || f.vignette > 0 || f.mask.shape !== "none" || !!f.imgMask;
export function adjustCss(f: LayerFx, shorter: number): string {
  const p: string[] = [];
  if (f.brightness !== 1) p.push(`brightness(${f.brightness.toFixed(3)})`);
  if (f.contrast !== 1) p.push(`contrast(${f.contrast.toFixed(3)})`);
  if (f.saturation !== 1) p.push(`saturate(${f.saturation.toFixed(3)})`);
  if (f.blur > 0) p.push(`blur(${(f.blur * shorter).toFixed(2)}px)`);
  return p.join(" ");
}
export function applyFxPass(ctx: CanvasRenderingContext2D, f: LayerFx, bw: number, bh: number, imgMask: CanvasImageSource | null = null): void {
  const s = Math.min(bw, bh);
  ctx.save(); ctx.filter = "none"; ctx.globalAlpha = 1;
  if (f.tintAmount > 0) { const n = parseInt(f.tint.slice(1), 16); ctx.globalCompositeOperation = "source-atop"; ctx.fillStyle = `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${f.tintAmount})`; ctx.fillRect(0, 0, bw, bh); }
  if (f.vignette > 0) { const g = ctx.createRadialGradient(bw / 2, bh / 2, s * 0.25, bw / 2, bh / 2, Math.hypot(bw, bh) / 2); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, `rgba(0,0,0,${f.vignette})`); ctx.globalCompositeOperation = "source-atop"; ctx.fillStyle = g; ctx.fillRect(0, 0, bw, bh); }
  if (f.mask.shape !== "none") {
    ctx.globalCompositeOperation = "destination-in"; ctx.fillStyle = "#000";
    if (f.mask.feather > 0) ctx.filter = `blur(${(f.mask.feather * s).toFixed(2)}px)`;
    ctx.beginPath();
    if (f.mask.shape === "ellipse") ctx.ellipse(bw / 2, bh / 2, bw / 2, bh / 2, 0, 0, Math.PI * 2);
    else { const r = f.mask.radius * s; if (r > 0 && typeof ctx.roundRect === "function") ctx.roundRect(0, 0, bw, bh, r); else ctx.rect(0, 0, bw, bh); }
    ctx.fill();
  }
  if (imgMask) { ctx.globalCompositeOperation = "destination-in"; ctx.filter = "none"; ctx.drawImage(imgMask, 0, 0, bw, bh); }
  ctx.restore();
}
