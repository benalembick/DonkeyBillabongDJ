/** Creative Studio WP5: maps animation properties to layer fields (for auto-keyframe recording and "add key at current value"). Pure. */
import type { AnimProp, ColorProp, TrackProp } from "./animation";
import { isColorProp } from "./animation";
import type { Layer } from "./types";

export function readProp(l: Layer, p: TrackProp): number | string | undefined {
  if (isColorProp(p)) { const c = p as ColorProp; if (c === "color") return l.kind === "solid" || l.kind === "text" || l.kind === "effect" ? l.color : l.kind === "shape" ? l.fill ?? undefined : undefined; return l.kind === "gradient" ? l.to : l.kind === "shape" ? l.fill2 ?? undefined : undefined; }
  const t = l.transform, f = l.fx;
  switch (p as AnimProp) {
    case "x": return t.x; case "y": return t.y; case "scale": return t.scale; case "sx": return t.sx ?? 1; case "sy": return t.sy ?? 1; case "rotation": return t.rotation; case "opacity": return l.opacity;
    case "brightness": return f.brightness; case "contrast": return f.contrast; case "saturation": return f.saturation; case "blur": return f.blur; case "tintAmount": return f.tintAmount; case "vignette": return f.vignette;
    case "maskFeather": return f.mask.feather; case "maskRadius": return f.mask.radius; case "hue": return 0;
    case "intensity": return l.kind === "effect" ? l.intensity : undefined;
    case "size": return l.kind === "text" ? l.size : undefined; case "letterSpacing": return l.kind === "text" ? l.spacing ?? 0 : undefined; case "reveal": return l.kind === "text" ? 1 : undefined;
    case "shapeW": return l.kind === "shape" ? l.w : undefined; case "shapeH": return l.kind === "shape" ? l.h : undefined; case "strokeW": return l.kind === "shape" ? l.strokeW : undefined; case "cornerRadius": return l.kind === "shape" ? l.radius : undefined;
    case "chromaTolerance": return l.chroma?.tolerance;
  }
}
export function writeProp(l: Layer, p: TrackProp, v: number | string): Layer {
  if (isColorProp(p)) { if (typeof v !== "string") return l; if (p === "color") return (l.kind === "shape" ? { ...l, fill: v } : { ...l, color: v }) as Layer; return (l.kind === "shape" ? { ...l, fill2: v } : { ...l, to: v }) as Layer; }
  if (typeof v !== "number") return l;
  const t = { ...l.transform }, f = { ...l.fx, mask: { ...l.fx.mask } };
  switch (p as AnimProp) {
    case "x": t.x = v; break; case "y": t.y = v; break; case "scale": t.scale = v; break; case "sx": t.sx = v; break; case "sy": t.sy = v; break; case "rotation": t.rotation = v; break;
    case "opacity": return { ...l, opacity: v } as Layer;
    case "brightness": f.brightness = v; break; case "contrast": f.contrast = v; break; case "saturation": f.saturation = v; break; case "blur": f.blur = v; break; case "tintAmount": f.tintAmount = v; break; case "vignette": f.vignette = v; break;
    case "maskFeather": f.mask.feather = v; break; case "maskRadius": f.mask.radius = v; break;
    case "intensity": return { ...l, intensity: v } as Layer; case "size": return { ...l, size: v } as Layer; case "letterSpacing": return { ...l, spacing: v } as Layer;
    case "shapeW": return { ...l, w: v } as Layer; case "shapeH": return { ...l, h: v } as Layer; case "strokeW": return { ...l, strokeW: v } as Layer; case "cornerRadius": return { ...l, radius: v } as Layer;
    case "chromaTolerance": return l.chroma ? ({ ...l, chroma: { ...l.chroma, tolerance: v } } as Layer) : l;
    default: return l;
  }
  return { ...l, transform: t, fx: f } as Layer;
}
/** The properties that differ between two versions of a layer (candidates for auto-keying). */
export function changedProps(a: Layer, b: Layer, props: readonly TrackProp[]): { prop: TrackProp; value: number | string }[] {
  const out: { prop: TrackProp; value: number | string }[] = [];
  for (const p of props) { const x = readProp(a, p), y = readProp(b, p); if (y !== undefined && x !== y && (typeof y !== "number" || typeof x !== "number" || Math.abs(x - y) > 1e-9)) out.push({ prop: p, value: y }); }
  return out;
}
