/** Screen regions → fixtures: sampling the Program picture and spreading colours over fixtures and groups (pure). */
import { fromLch, hueOf, chromaOf, labToRgb, rgbToLab, toLinear, fromLinear, type Rgb } from "./colour";

export interface Frame { data: Uint8ClampedArray | Uint8Array; w: number; h: number }
export type SampleMode = "average" | "dominant" | "vibrant";
export interface RegionTarget { kind: "fixture" | "group"; id: string }
export interface Region { id: string; name: string; x: number; y: number; w: number; h: number; targets: RegionTarget[] }
export interface RegionMap { v: 1; id: string; name: string; regions: Region[] }

export const MAX_REGIONS = 32;
export const MAX_TARGETS = 64;
const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const rid = (): string => `r${Math.random().toString(36).slice(2, 9)}`;

export function sanitiseRegion(x: unknown): Region | null {
  if (!x || typeof x !== "object") return null; const o = x as Record<string, unknown>;
  const rx = clamp01(Number(o.x)), ry = clamp01(Number(o.y));
  const rw = Math.max(0.02, Math.min(1 - rx, clamp01(Number(o.w)))), rh = Math.max(0.02, Math.min(1 - ry, clamp01(Number(o.h))));
  const targets: RegionTarget[] = [];
  if (Array.isArray(o.targets)) for (const t of o.targets.slice(0, MAX_TARGETS)) { const tt = t as Record<string, unknown>; if ((tt?.kind === "fixture" || tt?.kind === "group") && typeof tt.id === "string" && tt.id.length <= 80) targets.push({ kind: tt.kind, id: tt.id }); }
  return { id: typeof o.id === "string" && /^[\w.-]{1,40}$/.test(o.id) ? o.id : rid(), name: typeof o.name === "string" ? o.name.slice(0, 40) : "Region", x: rx, y: ry, w: rw, h: rh, targets };
}
export function sanitiseMap(x: unknown): RegionMap | null {
  if (!x || typeof x !== "object") return null; const o = x as Record<string, unknown>;
  const regions = Array.isArray(o.regions) ? o.regions.slice(0, MAX_REGIONS).map(sanitiseRegion).filter((r): r is Region => !!r) : [];
  if (!regions.length) return null;
  return { v: 1, id: typeof o.id === "string" && /^[\w.-]{1,40}$/.test(o.id) ? o.id : rid(), name: typeof o.name === "string" ? o.name.slice(0, 60) : "Region map", regions };
}

export type MapPresetId = "whole" | "left-right" | "three-zone" | "top-bottom" | "grid-4x1" | "grid-3x2";
export const MAP_PRESETS: { id: MapPresetId; label: string; cols: number; rows: number }[] = [
  { id: "whole", label: "Whole picture", cols: 1, rows: 1 },
  { id: "left-right", label: "Left / Right", cols: 2, rows: 1 },
  { id: "three-zone", label: "Left / Centre / Right", cols: 3, rows: 1 },
  { id: "top-bottom", label: "Top / Bottom", cols: 1, rows: 2 },
  { id: "grid-4x1", label: "4 columns (bars)", cols: 4, rows: 1 },
  { id: "grid-3x2", label: "3 × 2 grid", cols: 3, rows: 2 },
];
const NAMES: Record<string, string[]> = { "2x1": ["Left", "Right"], "3x1": ["Left", "Centre", "Right"], "1x2": ["Top", "Bottom"] };

export function presetMap(id: MapPresetId): RegionMap {
  const p = MAP_PRESETS.find((x) => x.id === id) ?? MAP_PRESETS[0];
  const names = NAMES[`${p.cols}x${p.rows}`]; const regions: Region[] = [];
  for (let r = 0; r < p.rows; r++) for (let c = 0; c < p.cols; c++) regions.push({ id: rid(), name: names?.[r * p.cols + c] ?? (p.cols * p.rows === 1 ? "Whole picture" : `Region ${r * p.cols + c + 1}`), x: c / p.cols, y: r / p.rows, w: 1 / p.cols, h: 1 / p.rows, targets: [] });
  return { v: 1, id: rid(), name: p.label, regions };
}

/** Spread fixtures over regions in rig order (universe, address), left → right: n fixtures over k regions, contiguous blocks. */
export function autoAssign(map: RegionMap, fixtures: readonly { id: string; universe: number; address: number }[]): RegionMap {
  const sorted = [...fixtures].sort((a, b) => a.universe - b.universe || a.address - b.address);
  const order = map.regions.map((r, i) => ({ r, i })).sort((a, b) => a.r.y - b.r.y || a.r.x - b.r.x);
  const k = order.length; const regions = map.regions.map((r) => ({ ...r, targets: [] as RegionTarget[] }));
  sorted.forEach((f, i) => { const slot = Math.min(k - 1, Math.floor((i * k) / Math.max(1, sorted.length))); regions[order[slot].i].targets.push({ kind: "fixture", id: f.id }); });
  return { ...map, regions };
}

/** Resolve a region's targets to fixture ids (groups expand to their members; duplicates removed). */
export function resolveTargets(region: Region, groups: readonly { id: string; fixtureIds: readonly string[] }[], known: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const t of region.targets) {
    if (t.kind === "fixture") { if (known.has(t.id)) out.add(t.id); }
    else for (const id of groups.find((g) => g.id === t.id)?.fixtureIds ?? []) if (known.has(id)) out.add(id);
  }
  return [...out];
}

/** Sample one region of a frame. Averages in linear light; "dominant" = the strongest hue bin; "vibrant" = mean of the most colourful quarter. */
export function sampleRegion(f: Frame, r: { x: number; y: number; w: number; h: number }, mode: SampleMode = "average"): Rgb {
  const x0 = Math.max(0, Math.min(f.w - 1, Math.floor(r.x * f.w))), y0 = Math.max(0, Math.min(f.h - 1, Math.floor(r.y * f.h)));
  const x1 = Math.max(x0 + 1, Math.min(f.w, Math.ceil((r.x + r.w) * f.w))), y1 = Math.max(y0 + 1, Math.min(f.h, Math.ceil((r.y + r.h) * f.h)));
  const px: { r: number; g: number; b: number; c: number; h: number }[] = [];
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * f.w + x) * 4; if (i + 2 >= f.data.length) continue;
    const lr = toLinear(f.data[i] / 255), lg = toLinear(f.data[i + 1] / 255), lb = toLinear(f.data[i + 2] / 255);
    sr += lr; sg += lg; sb += lb; n++;
    if (mode !== "average") { const lab = rgbToLab({ r: f.data[i] / 255, g: f.data[i + 1] / 255, b: f.data[i + 2] / 255 }); px.push({ r: lr, g: lg, b: lb, c: chromaOf(lab), h: hueOf(lab) }); }
  }
  if (!n) return { r: 0, g: 0, b: 0 };
  const back = (r: number, g: number, b: number, k: number): Rgb => ({ r: fromLinear(r / k), g: fromLinear(g / k), b: fromLinear(b / k) });
  if (mode === "average" || !px.length) return back(sr, sg, sb, n);
  if (mode === "vibrant") {
    const top = [...px].sort((a, b) => b.c - a.c).slice(0, Math.max(1, Math.ceil(px.length / 4)));
    let a = 0, g = 0, b = 0; for (const p of top) { a += p.r; g += p.g; b += p.b; } return back(a, g, b, top.length);
  }
  const bins = new Float64Array(12); for (const p of px) bins[Math.floor(p.h / 30) % 12] += p.c * (0.2 + (p.r + p.g + p.b) / 3);
  let best = 0; for (let i = 1; i < 12; i++) if (bins[i] > bins[best]) best = i;
  let a = 0, g = 0, b = 0, k = 0; for (const p of px) if (Math.floor(p.h / 30) % 12 === best && p.c > 0.02) { a += p.r; g += p.g; b += p.b; k++; }
  return k ? back(a, g, b, k) : back(sr, sg, sb, n);
}

void fromLch; void labToRgb;
