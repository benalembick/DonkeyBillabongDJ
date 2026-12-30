/**
 * Automatic visual mode (pure). On a bar boundary it may propose new content: effects matched to the track's energy, or the
 * project's own scenes. It never changes more often than every four bars or eight seconds, avoids repeats, stays quiet when
 * there is no sound, and stands back for a while whenever the operator does anything.
 */
import { EFFECTS, type EffectDef, type Mood } from "./effects";
import type { MappingProject, ShowSettings, Surface } from "./model";
import type { Clock, MusicInput } from "./music";

export interface Theme { id: string; name: string; palettes: string[]; categories: EffectDef["category"][] | null }
export const THEMES: readonly Theme[] = [
  { id: "club", name: "Club neon", palettes: ["neon", "purple-pink", "donkeybillabong"], categories: ["Geometric", "Tunnels", "Outlines", "Spectrum", "Plasma & flow"] },
  { id: "chill", name: "Chill", palettes: ["ocean", "cool-blue", "pastel"], categories: ["Gradients & waves", "Plasma & flow", "Particles", "Outlines"] },
  { id: "warm", name: "Warm", palettes: ["sunset", "fire"], categories: ["Gradients & waves", "Architectural", "Particles", "Plasma & flow", "Outlines"] },
  { id: "architecture", name: "Architecture", palettes: ["cool-blue", "monochrome", "donkeybillabong"], categories: ["Architectural", "Outlines", "Geometric"] },
  { id: "everything", name: "Everything", palettes: ["neon", "sunset", "ocean", "rainbow"], categories: null },
];
export const themeById = (id: string): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0]!;
export const MIN_SECONDS = 8;

export function moodFor(energy: number): Mood { return energy < 0.35 ? "calm" : energy < 0.65 ? "mid" : "high"; }

export interface Proposal { kind: "scene"; sceneId: string; label: string }
export interface EffectProposal { kind: "effects"; changes: { ids: string[]; effect: string; palette: string }[]; label: string }

/** Surfaces automatic mode may repaint: generated content only. Media, the VDJ Program, cut-outs and calibration stay. */
export const autoSurfaces = (surfaces: Surface[]): Surface[] => surfaces.filter((s) => s.visible && !["media", "vdj", "cutout", "grid", "checker", "bars", "number"].includes(s.source.type));

export class Director {
  private recent: string[] = [];
  private lastBar: number | null = null;
  private changedAt = -Infinity;
  private heldUntil = -Infinity;
  private energy = 0.4;
  private turn = 0;
  constructor(private random: () => number = Math.random) {}
  /** The operator did something: stand back for `holdBars` bars. */
  hold(nowBar: number, holdBars: number): void { this.heldUntil = nowBar + holdBars; }
  resume(): void { this.heldUntil = -Infinity; }
  heldFor(nowBar: number): number { return Math.max(0, this.heldUntil - nowBar); }
  get smoothedEnergy(): number { return this.energy; }
  reset(): void { this.recent = []; this.lastBar = null; this.changedAt = -Infinity; this.heldUntil = -Infinity; this.turn = 0; }

  update(p: MappingProject, show: ShowSettings, music: MusicInput, clock: Clock, seconds: number, dt: number): Proposal | EffectProposal | null {
    const live = Math.max(music.level, music.bass);
    const target = music.energy === null ? live : music.energy * 0.6 + live * 0.4;
    this.energy += (target - this.energy) * (1 - Math.exp(-dt / 4)); // a few seconds, so one hit does not change the mood
    if (music.silent) return null;
    if (clock.bar === this.lastBar) return null;
    this.lastBar = clock.bar;
    // A seek to an earlier part of the track must not leave a hold stuck in the future.
    if (this.heldUntil - clock.bar > 256) this.heldUntil = clock.bar;
    if (clock.bar < this.heldUntil) return null;
    const every = Math.max(4, show.auto.bars);
    const boundary = ((clock.bar % every) + every) % every === 0 || this.changedAt === -Infinity;
    if (!boundary || seconds - this.changedAt < MIN_SECONDS) return null;
    const out = show.auto.content === "scenes" && p.scenes.length > 1 ? this.scene(p) : this.effects(p, show);
    if (out) { this.changedAt = seconds; this.turn++; }
    return out;
  }
  private pick<T>(list: readonly T[]): T { return list[Math.min(list.length - 1, Math.floor(this.random() * list.length))]!; }
  private remember(id: string, keep: number): void { this.recent.push(id); while (this.recent.length > keep) this.recent.shift(); }
  private scene(p: MappingProject): Proposal | null {
    const fresh = p.scenes.filter((s) => !this.recent.includes(s.id));
    const s = this.pick(fresh.length ? fresh : p.scenes.filter((x) => x.id !== this.recent.at(-1)));
    this.remember(s.id, Math.max(1, Math.floor(p.scenes.length / 2)));
    return { kind: "scene", sceneId: s.id, label: s.name };
  }
  private effects(p: MappingProject, show: ShowSettings): EffectProposal | null {
    const surfaces = autoSurfaces(p.surfaces);
    if (!surfaces.length) return null;
    const theme = themeById(show.auto.theme), mood = moodFor(this.energy * (0.5 + show.auto.intensity * 0.8));
    const pool = EFFECTS.filter((e) => !theme.categories || theme.categories.includes(e.category));
    const units = new Map<string, Surface[]>();
    for (const s of surfaces) units.set(s.group ?? s.id, [...(units.get(s.group ?? s.id) ?? []), s]);
    // One or two effects at a time keeps the installation coherent; outlines only go on surfaces that already had one.
    const choose = (): EffectDef => {
      const ofMood = pool.filter((e) => e.mood === mood && e.kind !== "outline");
      const list = (ofMood.length > 1 ? ofMood : pool.filter((e) => e.kind !== "outline"));
      const fresh = list.filter((e) => !this.recent.includes(e.id));
      const e = this.pick(fresh.length ? fresh : list); this.remember(e.id, 6); return e;
    };
    const main = choose(), second = units.size > 2 ? choose() : main;
    const palette = theme.palettes[this.turn % theme.palettes.length]!;
    const changes = [...units.values()].map((m, i) => ({ ids: m.map((s) => s.id), effect: (i % 3 === 2 ? second : main).id, palette }));
    return { kind: "effects", changes, label: `${main.name}${second !== main ? ` + ${second.name}` : ""}` };
  }
}
