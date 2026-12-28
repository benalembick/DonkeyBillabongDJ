/**
 * Creative Studio WP6: reusable animation presets and effect presets. Built-ins are generated from the target layer (so "slide from left" ends at the
 * layer's own position); applying a preset copies plain keyframes into the layer, which stay fully editable. User presets live in localStorage.
 */
import { emptyAnim, sanitiseAnim, propsFor, type LayerAnim, type Keyframe, type TrackProp } from "./animation";
import { sanitiseFx, NO_FX, type LayerFx } from "./fx";
import { NO_FILTER, type FilterId, type LayerFilter } from "./filters";
import { FILTERS } from "./filters";
import { NO_CHROMA, sanitiseChroma, type ChromaKey, type Layer, type LayerKind } from "./types";

export const ANIM_PRESETS_KEY = "dbdj.cs.animpresets.v1", FX_PRESETS_KEY = "dbdj.cs.fxpresets.v1";
export interface AnimPreset { id: string; name: string; category: string; tags: string[]; favourite: boolean; builtin: boolean; anim: LayerAnim | null; build?: (l: Layer) => LayerAnim }
export interface FxPreset { id: string; name: string; category: string; favourite: boolean; builtin: boolean; fx: LayerFx; filter: LayerFilter; chroma?: ChromaKey; opacity?: number; kinds?: LayerKind[] }

const K = (t: number, v: number, ease: Keyframe["ease"] = "linear"): Keyframe => ({ t, v, ease });
const tr = (prop: TrackProp, keys: Keyframe[]) => ({ id: `t-${prop}`, prop, keys });

export const BUILTIN_ANIMS: AnimPreset[] = [
  { id: "b-fade-in", name: "Fade entrance", category: "Entrances", tags: ["fade"], favourite: false, builtin: true, anim: null, build: () => emptyAnim({ dur: 900, tracks: [tr("opacity", [K(0, 0, "out-cubic"), K(900, 1)])] }) },
  { id: "b-fade-out", name: "Fade exit", category: "Exits", tags: ["fade"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 900, tracks: [tr("opacity", [K(0, l.opacity, "in-cubic"), K(900, 0)])] }) },
  { id: "b-slide-left", name: "Slide from left", category: "Entrances", tags: ["slide"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 800, tracks: [tr("x", [K(0, Math.max(-0.5, l.transform.x - 0.5), "out-expo"), K(800, l.transform.x)]), tr("opacity", [K(0, 0), K(500, l.opacity)])] }) },
  { id: "b-slide-right", name: "Slide from right", category: "Entrances", tags: ["slide"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 800, tracks: [tr("x", [K(0, Math.min(1.5, l.transform.x + 0.5), "out-expo"), K(800, l.transform.x)]), tr("opacity", [K(0, 0), K(500, l.opacity)])] }) },
  { id: "b-logo-reveal", name: "Logo reveal", category: "Entrances", tags: ["logo", "reveal"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 1400, tracks: [tr("scale", [K(0, l.transform.scale * 0.6, "out-back"), K(1100, l.transform.scale)]), tr("opacity", [K(0, 0, "out-sine"), K(700, l.opacity)])] }) },
  { id: "b-pulse", name: "Gentle pulse", category: "Loops", tags: ["loop", "pulse"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 2000, loop: "pingpong", tracks: [tr("scale", [K(0, l.transform.scale, "inout-sine"), K(2000, l.transform.scale * 1.06)])] }) },
  { id: "b-float", name: "Floating logo", category: "Loops", tags: ["loop", "float", "logo"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 3200, loop: "pingpong", tracks: [tr("y", [K(0, l.transform.y - 0.012, "inout-sine"), K(3200, l.transform.y + 0.012)])] }) },
  { id: "b-rotate", name: "Slow rotation", category: "Loops", tags: ["loop", "rotate"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 24000, loop: "loop", tracks: [tr("rotation", [K(0, l.transform.rotation), K(24000, l.transform.rotation + 360)])] }) },
  { id: "b-ken-burns", name: "Ken Burns pan & zoom", category: "Photos", tags: ["photo", "zoom"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 14000, tracks: [tr("scale", [K(0, l.transform.scale, "inout-sine"), K(14000, l.transform.scale * 1.18)]), tr("x", [K(0, l.transform.x, "inout-sine"), K(14000, l.transform.x - 0.025)])] }) },
  { id: "b-lower-third", name: "Lower-third entrance", category: "Titles", tags: ["title", "lower third"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 4200, hold: "final", tracks: [tr("x", [K(0, l.transform.x - 0.45, "out-expo"), K(700, l.transform.x), K(3500, l.transform.x, "in-cubic"), K(4200, l.transform.x - 0.45)]), tr("opacity", [K(0, 0), K(400, l.opacity), K(3800, l.opacity), K(4200, 0)])] }) },
  { id: "b-title-reveal", name: "Title reveal (typewriter)", category: "Titles", tags: ["title", "text"], favourite: false, builtin: true, anim: null, build: () => emptyAnim({ dur: 1800, tracks: [tr("reveal", [K(0, 0), K(1800, 1)])] }) },
  { id: "b-shape-move", name: "Shape movement", category: "Loops", tags: ["shape", "move"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 4000, loop: "pingpong", tracks: [tr("x", [K(0, Math.max(0.1, l.transform.x - 0.2), "inout-cubic"), K(4000, Math.min(0.9, l.transform.x + 0.2))]), tr("rotation", [K(0, -8, "inout-sine"), K(4000, 8)])] }) },
  { id: "b-beat-scale", name: "Beat-responsive scale", category: "Beat", tags: ["beat", "music"], favourite: false, builtin: true, anim: null, build: (l) => emptyAnim({ dur: 1, units: "beats", loop: "loop", trigger: "beat", quant: "beat", tracks: [tr("scale", [K(0, l.transform.scale * 1.12, "out-quad"), K(1, l.transform.scale)])] }) },
];
export function compatibleAnim(a: LayerAnim, kind: LayerKind): LayerAnim { const ok = new Set<string>(propsFor(kind)); return { ...a, tracks: a.tracks.filter((t) => ok.has(t.prop)) }; }

const fx = (p: Partial<LayerFx> & { mask?: Partial<LayerFx["mask"]> }): LayerFx => sanitiseFx({ ...NO_FX, ...p, mask: { ...NO_FX.mask, ...(p.mask ?? {}) } });
const flt = (id: FilterId, amount = 1): LayerFilter => ({ id, amount });
export const BUILTIN_FX: FxPreset[] = [
  { id: "f-vignette", name: "Soft vignette", category: "Look", favourite: false, builtin: true, fx: fx({ vignette: 0.5 }), filter: { ...NO_FILTER } },
  { id: "f-mono", name: "Monochrome", category: "Look", favourite: false, builtin: true, fx: fx({ saturation: 0 }), filter: { ...NO_FILTER } },
  { id: "f-warm", name: "Warm colour grade", category: "Look", favourite: false, builtin: true, fx: fx({}), filter: flt("warm", 0.8) },
  { id: "f-cool", name: "Cool colour grade", category: "Look", favourite: false, builtin: true, fx: fx({}), filter: flt("cool", 0.8) },
  { id: "f-neon", name: "Neon tint", category: "Look", favourite: false, builtin: true, fx: fx({ tint: "#ff2bd6", tintAmount: 0.35, contrast: 1.15 }), filter: { ...NO_FILTER } },
  { id: "f-blur", name: "Soft background blur", category: "Background", favourite: false, builtin: true, fx: fx({ blur: 0.02, brightness: 0.85 }), filter: { ...NO_FILTER } },
  { id: "f-green", name: "Green-screen removal", category: "Keying", favourite: false, builtin: true, fx: fx({}), filter: { ...NO_FILTER }, chroma: { ...NO_CHROMA, on: true }, kinds: ["image", "video", "slideshow"] },
  { id: "f-rounded", name: "Rounded image mask", category: "Mask", favourite: false, builtin: true, fx: fx({ mask: { shape: "rect", radius: 0.15, feather: 0.005 } }), filter: { ...NO_FILTER } },
  { id: "f-cinema", name: "Cinematic colour treatment", category: "Look", favourite: false, builtin: true, fx: fx({ contrast: 1.12, saturation: 0.9, vignette: 0.35 }), filter: flt("vintage", 0.5) },
];
void FILTERS;

/** Apply a preset's settings to a layer (only fields the layer supports). */
export function applyFxPreset(l: Layer, p: FxPreset): { layer: Layer; ok: boolean; reason?: string } {
  if (p.kinds && !p.kinds.includes(l.kind)) return { layer: l, ok: false, reason: `“${p.name}” works on ${p.kinds.join(", ")} layers.` };
  const out = { ...l, fx: { ...p.fx, mask: { ...p.fx.mask }, ...(l.fx.imgMask ? { imgMask: l.fx.imgMask } : {}) }, filter: { ...p.filter }, ...(p.opacity !== undefined ? { opacity: p.opacity } : {}) } as Layer;
  if (p.chroma) (out as { chroma?: ChromaKey }).chroma = { ...p.chroma }; else delete (out as { chroma?: ChromaKey }).chroma;
  return { layer: out, ok: true };
}

// ── user libraries ──────────────────────────────────────────────────────────────────────────────────────────────────

type Store = Pick<Storage, "getItem" | "setItem">;
const pid = () => `p-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const cleanStr = (x: unknown, d: string, n = 40) => (typeof x === "string" ? x.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n) || d : d);

export class PresetLibrary {
  anim: AnimPreset[] = []; fx: FxPreset[] = [];
  private ls = new Set<() => void>();
  constructor(private store: Store | null = (() => { try { return localStorage; } catch { return null; } })()) { this.load(); }
  subscribe = (l: () => void) => { this.ls.add(l); return () => { this.ls.delete(l); }; };
  private emit() { this.ver++; this.ls.forEach((l) => l()); } ver = 0;
  getVersion = () => this.ver;
  private load() {
    try { const a = JSON.parse(this.store?.getItem(ANIM_PRESETS_KEY) ?? "[]"); this.anim = Array.isArray(a) ? a.slice(0, 200).flatMap((x): AnimPreset[] => { const an = sanitiseAnim(x?.anim); return an ? [{ id: cleanStr(x.id, pid(), 40), name: cleanStr(x.name, "Preset"), category: cleanStr(x.category, "My presets"), tags: Array.isArray(x.tags) ? x.tags.slice(0, 8).map((t: unknown) => cleanStr(t, "", 20)).filter(Boolean) : [], favourite: x.favourite === true, builtin: false, anim: an }] : []; }) : []; } catch { this.anim = []; }
    try { const a = JSON.parse(this.store?.getItem(FX_PRESETS_KEY) ?? "[]"); this.fx = Array.isArray(a) ? a.slice(0, 200).flatMap((x): FxPreset[] => x && typeof x === "object" ? [{ id: cleanStr(x.id, pid(), 40), name: cleanStr(x.name, "Effect"), category: cleanStr(x.category, "My presets"), favourite: x.favourite === true, builtin: false, fx: sanitiseFx(x.fx), filter: { id: (FILTERS as readonly string[]).includes(x.filter?.id) ? x.filter.id : "none", amount: typeof x.filter?.amount === "number" ? Math.max(0, Math.min(1, x.filter.amount)) : 1 }, ...(sanitiseChroma(x.chroma) ? { chroma: sanitiseChroma(x.chroma)! } : {}), ...(typeof x.opacity === "number" ? { opacity: Math.max(0, Math.min(1, x.opacity)) } : {}) }] : []) : []; } catch { this.fx = []; }
  }
  private save() { try { this.store?.setItem(ANIM_PRESETS_KEY, JSON.stringify(this.anim)); this.store?.setItem(FX_PRESETS_KEY, JSON.stringify(this.fx)); } catch { /* full */ } this.emit(); }
  allAnim(): AnimPreset[] { return [...BUILTIN_ANIMS, ...this.anim]; }
  allFx(): FxPreset[] { return [...BUILTIN_FX, ...this.fx]; }
  /** Resolve a preset to concrete keyframes for a layer (built-ins adapt to the layer; user presets are copied verbatim). Incompatible tracks are dropped. */
  resolveAnim(id: string, l: Layer): { anim: LayerAnim; dropped: number } | null {
    const p = this.allAnim().find((x) => x.id === id); if (!p) return null; const a = p.build ? p.build(l) : p.anim; if (!a) return null;
    const c = compatibleAnim(JSON.parse(JSON.stringify(a)) as LayerAnim, l.kind); return { anim: c, dropped: a.tracks.length - c.tracks.length };
  }
  saveAnim(name: string, a: LayerAnim, category = "My presets", tags: string[] = []): string { const id = pid(); this.anim.push({ id, name: cleanStr(name, "My animation"), category: cleanStr(category, "My presets"), tags, favourite: false, builtin: false, anim: JSON.parse(JSON.stringify(a)) }); this.save(); return id; }
  saveFx(name: string, l: Layer, category = "My presets"): string { const id = pid(); this.fx.push({ id, name: cleanStr(name, "My effect"), category: cleanStr(category, "My presets"), favourite: false, builtin: false, fx: JSON.parse(JSON.stringify(l.fx)), filter: { ...l.filter }, ...(l.chroma ? { chroma: { ...l.chroma } } : {}), opacity: l.opacity }); this.save(); return id; }
  rename(kind: "anim" | "fx", id: string, name: string) { const p = (kind === "anim" ? this.anim : this.fx).find((x) => x.id === id); if (p) { p.name = cleanStr(name, p.name); this.save(); } }
  duplicate(kind: "anim" | "fx", id: string) { const src = (kind === "anim" ? this.allAnim() : this.allFx()).find((x) => x.id === id); if (!src) return; if (kind === "anim") { const s = src as AnimPreset; const a = s.anim ?? null; if (a) this.anim.push({ ...s, id: pid(), name: `${s.name} copy`.slice(0, 40), builtin: false, anim: JSON.parse(JSON.stringify(a)), build: undefined }); } else { const s = src as FxPreset; this.fx.push({ ...JSON.parse(JSON.stringify(s)), id: pid(), name: `${s.name} copy`.slice(0, 40), builtin: false }); } this.save(); }
  remove(kind: "anim" | "fx", id: string) { if (kind === "anim") this.anim = this.anim.filter((x) => x.id !== id); else this.fx = this.fx.filter((x) => x.id !== id); this.save(); }
  toggleFavourite(kind: "anim" | "fx", id: string) { const p = (kind === "anim" ? this.anim : this.fx).find((x) => x.id === id); if (p) { p.favourite = !p.favourite; this.save(); } }
  exportJson(): string { return JSON.stringify({ format: "dbdj-presets", v: 1, anim: this.anim.map(({ build, ...r }) => (void build, r)), fx: this.fx }, null, 1); }
  importJson(text: string): { anim: number; fx: number } | null {
    if (text.length > 512 * 1024) return null; let o: unknown; try { o = JSON.parse(text); } catch { return null; }
    if (!o || typeof o !== "object" || (o as { format?: unknown }).format !== "dbdj-presets") return null;
    const tmp = new PresetLibrary({ getItem: (k) => JSON.stringify((o as Record<string, unknown>)[k === ANIM_PRESETS_KEY ? "anim" : "fx"] ?? []), setItem: () => { /* */ } });
    for (const p of tmp.anim) this.anim.push({ ...p, id: pid() }); for (const p of tmp.fx) this.fx.push({ ...p, id: pid() }); this.save(); return { anim: tmp.anim.length, fx: tmp.fx.length };
  }
}
