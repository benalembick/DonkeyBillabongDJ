/**
 * Virtual Stage screens that show the live VDJ Program output (pure layout maths + sanitising).
 * Position, size and rotation are the stage object's own; this adds source, aspect, fit and crop.
 */
export type ScreenFit = "contain" | "cover" | "stretch";
export interface StageScreen {
  source: "off" | "program";
  fit: ScreenFit;
  /** Source aspect override (width / height). null = the picture's own aspect. */
  aspect: number | null;
  /** Crop window of the source picture, fractions 0..1. */
  crop: { x: number; y: number; w: number; h: number };
  brightness: number;
}
export const DEFAULT_SCREEN: StageScreen = { source: "off", fit: "contain", aspect: null, crop: { x: 0, y: 0, w: 1, h: 1 }, brightness: 1 };
const num = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
export function sanitiseScreen(x: unknown): StageScreen {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>; const c = (o.crop && typeof o.crop === "object" ? o.crop : {}) as Record<string, unknown>;
  const cx = num(c.x, 0, 0, 0.95), cy = num(c.y, 0, 0, 0.95);
  return {
    source: o.source === "program" ? "program" : "off", fit: o.fit === "cover" || o.fit === "stretch" ? o.fit : "contain",
    aspect: o.aspect === null || o.aspect === undefined ? null : num(o.aspect, 16 / 9, 0.25, 8),
    crop: { x: cx, y: cy, w: num(c.w, 1 - cx, 0.05, 1 - cx), h: num(c.h, 1 - cy, 0.05, 1 - cy) },
    brightness: num(o.brightness, 1, 0, 2),
  };
}
export interface ScreenLayout {
  /** Visible picture size on the panel (metres). */
  planeW: number; planeH: number;
  /** Source window in UV space (v up): u0, v0, du, dv. */
  uv: { u0: number; v0: number; du: number; dv: number };
}
/** How a source picture of aspect srcAspect is laid onto a panel of panelW x panelH under this screen's settings. */
export function screenLayout(panelW: number, panelH: number, srcAspect: number, s: StageScreen): ScreenLayout {
  const crop = s.crop; const base = s.aspect ?? srcAspect;                         // the picture's shape before cropping
  const winAspect = base * (crop.w / crop.h);                                      // shape of the cropped window
  let uw = crop.w, uh = crop.h; let u0 = crop.x, v0 = 1 - crop.y - crop.h; let w = panelW, h = panelH;
  const panelAspect = panelW / panelH;
  if (s.fit === "contain") { if (winAspect > panelAspect) h = panelW / winAspect; else w = panelH * winAspect; }
  else if (s.fit === "cover") {
    if (winAspect > panelAspect) { const keep = panelAspect / winAspect; u0 += (uw * (1 - keep)) / 2; uw *= keep; } else { const keep = winAspect / panelAspect; v0 += (uh * (1 - keep)) / 2; uh *= keep; }
  }
  return { planeW: w, planeH: h, uv: { u0, v0, du: uw, dv: uh } };
}
