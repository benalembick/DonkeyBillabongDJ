/** Scenes: content arrangements over the same calibrated geometry, and how one gives way to another (pure). */
import { MAX_SCENES, newId, type MappingProject, type Quantise, type Scene, type SceneLook, type Surface } from "./model";
import type { Clock } from "./music";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export const lookOf = (s: Surface): SceneLook => clone({ source: s.source, opacity: s.opacity, blend: s.blend, visible: s.visible, mask: s.mask, colour: s.colour, react: s.react });

/** `only` limits the scene to those surfaces; without it the scene covers the whole installation. */
export function captureScene(p: MappingProject, name: string, only?: string[]): Scene {
  const ids = only?.length ? new Set(only) : null;
  return { id: newId("sc"), name: name.slice(0, 80), looks: Object.fromEntries(p.surfaces.filter((s) => !ids || ids.has(s.id)).map((s) => [s.id, lookOf(s)])), thumb: null };
}
/** Geometry, names, groups and locks are untouched; surfaces the scene does not mention keep what they show. */
export function applyScene(p: MappingProject, scene: Scene): MappingProject {
  return { ...p, surfaces: p.surfaces.map((s) => (scene.looks[s.id] ? { ...s, ...clone(scene.looks[s.id]!) } : s)) };
}
export function addScene(p: MappingProject, scene: Scene): MappingProject { return p.scenes.length >= MAX_SCENES ? p : { ...p, scenes: [...p.scenes, scene] }; }
export function duplicateScene(p: MappingProject, id: string): MappingProject {
  const i = p.scenes.findIndex((s) => s.id === id); if (i < 0 || p.scenes.length >= MAX_SCENES) return p;
  const copy = { ...clone(p.scenes[i]!), id: newId("sc"), name: `${p.scenes[i]!.name} copy`.slice(0, 80) };
  const scenes = p.scenes.slice(); scenes.splice(i + 1, 0, copy); return { ...p, scenes };
}
export const scopeOf = (p: MappingProject, scene: Scene): "whole" | number => { const n = p.surfaces.filter((s) => scene.looks[s.id]).length; return n >= p.surfaces.length ? "whole" : n; };

/** True once the clock has crossed the next boundary after `armedBeat`. Without a grid, everything is immediate. */
export function due(quantise: Quantise, armedBeat: number, clock: Clock): boolean {
  if (quantise === "off" || !clock.synced) return true;
  const unit = quantise === "beat" ? 1 : quantise === "bar" ? 4 : 16;
  // A jump backwards (seek or new track) fires at once rather than waiting for a boundary that may never come.
  return clock.beat < armedBeat - 1 || Math.floor(clock.beat / unit) > Math.floor(armedBeat / unit);
}
export function beatsUntil(quantise: Quantise, clock: Clock): number {
  if (quantise === "off" || !clock.synced) return 0;
  const unit = quantise === "beat" ? 1 : quantise === "bar" ? 4 : 16;
  return (Math.floor(clock.beat / unit) + 1) * unit - clock.beat;
}
/** Opacity of the incoming picture (`next`), outgoing picture (`prev`) and any black dip at progress k (0..1). */
export function mix(kind: "cut" | "fade" | "dip" | "wipe", k: number): { prev: number; next: number; wipe: number } {
  const t = Math.max(0, Math.min(1, k));
  if (kind === "cut") return { prev: 0, next: 1, wipe: 1 };
  if (kind === "dip") return t < 0.5 ? { prev: 1 - t * 2, next: 0, wipe: 1 } : { prev: 0, next: t * 2 - 1, wipe: 1 };
  if (kind === "wipe") return { prev: 1, next: 1, wipe: t };
  return { prev: 1, next: t, wipe: 1 };
}
