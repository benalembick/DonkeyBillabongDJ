/** Preset library: factory presets (read-only) + the user's presets, favourites, search, validation, import/export, persistence. */
import { sanitiseMod } from "./mod";
import { defaultStrips, sanitiseStrips, type StripPrefsMap } from "./sources";
import { PRESET_FORMAT, PRESET_SCHEMA, type InstrumentCategory, type InstrumentPreset, type LayerDef } from "./types";
import { DEFAULT_PRESET_ID, factoryPresets, layer } from "./presets";

const num = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const WAVES = ["sine", "square", "sawtooth", "triangle", "noise"];
const FILTERS = ["lowpass", "highpass", "bandpass"];
const CATS: InstrumentCategory[] = ["piano", "keys", "organ", "lead", "pluck", "bass", "pad", "strings", "brass", "percussion", "fx", "toolkit"];

function cleanLayer(raw: unknown, i: number): LayerDef | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, any>;
  const base = layer({ name: String(o.name ?? `Layer ${i + 1}`).slice(0, 40) });
  const e = (o.env ?? {}) as Record<string, unknown>; const f = (o.filter ?? {}) as Record<string, unknown>;
  return {
    ...base, id: typeof o.id === "string" && o.id ? o.id.slice(0, 40) : `l${i + 1}`, enabled: o.enabled !== false,
    wave: WAVES.includes(o.wave) ? o.wave : "sawtooth", wave2: o.wave2 === "none" || WAVES.includes(o.wave2) ? o.wave2 : "none",
    ratio2: num(o.ratio2, 1, 0.25, 8), detune2: num(o.detune2, 0, -100, 100), mix2: num(o.mix2, 0, 0, 1), sub: num(o.sub, 0, 0, 1),
    octave: Math.round(num(o.octave, 0, -3, 3)), transpose: Math.round(num(o.transpose, 0, -12, 12)), gain: num(o.gain, 0.7, 0, 1), pan: num(o.pan, 0, -1, 1),
    velMin: Math.round(num(o.velMin, 1, 1, 127)), velMax: Math.round(num(o.velMax, 127, 1, 127)), keyLow: Math.round(num(o.keyLow, 0, 0, 127)), keyHigh: Math.round(num(o.keyHigh, 127, 0, 127)),
    env: { a: num(e.a, 0.01, 0.001, 8), d: num(e.d, 0.2, 0.001, 8), s: num(e.s, 0.7, 0, 1), r: num(e.r, 0.3, 0.005, 8) },
    filter: { type: FILTERS.includes(f.type as string) ? (f.type as BiquadFilterType) : "lowpass", cutoff: num(f.cutoff, 6000, 30, 18000), q: num(f.q, 0.8, 0.1, 18), envOct: num(f.envOct, 0, -6, 6), keyTrack: num(f.keyTrack, 0.3, 0, 1), velToCutoff: num(f.velToCutoff, 0.3, 0, 1) },
    ...(typeof o.fixedHz === "number" ? { fixedHz: num(o.fixedHz, 100, 20, 8000) } : {}),
    ...(o.drop && typeof o.drop === "object" ? { drop: { semitones: num(o.drop.semitones, 12, 0, 48), time: num(o.drop.time, 0.05, 0.005, 1) } } : {}),
  };
}

export type PresetResult = { ok: true; preset: InstrumentPreset } | { ok: false; error: string };
export function validatePreset(raw: unknown): PresetResult {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Not a preset" };
  const o = raw as Record<string, any>;
  if (typeof o.schema === "number" && o.schema > PRESET_SCHEMA) return { ok: false, error: `Preset schema ${o.schema} is newer than this app understands` };
  if (typeof o.id !== "string" || !o.id) return { ok: false, error: "Preset has no id" };
  if (!Array.isArray(o.layers) || !o.layers.length) return { ok: false, error: "Preset has no layers" };
  const layers = o.layers.slice(0, 8).map(cleanLayer).filter((l: LayerDef | null): l is LayerDef => !!l);
  if (!layers.length) return { ok: false, error: "Preset has no usable layers" };
  const fx = (o.fx ?? {}) as Record<string, unknown>;
  return { ok: true, preset: {
    format: PRESET_FORMAT, schema: PRESET_SCHEMA, id: o.id.slice(0, 80), name: String(o.name ?? "Untitled").slice(0, 60), category: CATS.includes(o.category) ? o.category : "keys",
    description: String(o.description ?? "").slice(0, 200), factory: false, favourite: o.favourite === true, layers, maxVoices: Math.round(num(o.maxVoices, 12, 1, 32)), gain: num(o.gain, 0.8, 0, 1),
    velocityCurve: o.velocityCurve === "soft" || o.velocityCurve === "hard" ? o.velocityCurve : "linear", mono: o.mono === true, glide: num(o.glide, 0, 0, 1),
    fx: { reverb: num(fx.reverb, 0.15, 0, 1), delay: num(fx.delay, 0, 0, 1), chorus: num(fx.chorus, 0, 0, 1) },
    ...(sanitiseMod(o.mod) ? { mod: sanitiseMod(o.mod) } : {}),
  } };
}

export interface SoundPrefs { active: string; pan: number; routing: "master" | "cue" | "both"; lowDb: number; highDb: number; muted: boolean; strips: StripPrefsMap }
export const DEFAULT_SOUND_PREFS: SoundPrefs = { active: DEFAULT_PRESET_ID, pan: 0, routing: "master", lowDb: 0, highDb: 0, muted: false, strips: defaultStrips() };

export class PresetLibrary {
  private factory = factoryPresets();
  private user: InstrumentPreset[] = [];
  private favourites = new Set<string>();
  prefs: SoundPrefs = { ...DEFAULT_SOUND_PREFS };
  readonly loadIssues: string[] = [];
  private listeners = new Set<() => void>();

  constructor(private readonly store: { get(): string | null; set(v: string): boolean; quarantine?(raw: string): void }) { this.load(); }

  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private fire(): void { for (const l of this.listeners) { try { l(); } catch { /* ui */ } } }

  all(): InstrumentPreset[] { return [...this.factory, ...this.user].map((p) => ({ ...p, favourite: this.favourites.has(p.id) || (!p.factory && p.favourite) })); }
  get(id: string): InstrumentPreset | null { return this.all().find((p) => p.id === id) ?? null; }
  active(): InstrumentPreset { return this.get(this.prefs.active) ?? this.get(DEFAULT_PRESET_ID)!; }
  search(query: string, category?: InstrumentCategory | "favourites"): InstrumentPreset[] {
    const q = query.trim().toLowerCase();
    return this.all().filter((p) => (category === "favourites" ? p.favourite : !category || p.category === category) && (!q || `${p.name} ${p.category} ${p.description}`.toLowerCase().includes(q)));
  }

  select(id: string): boolean { if (!this.get(id)) return false; this.prefs.active = id; this.save(); return true; }
  next(): InstrumentPreset { const all = this.all(); const i = all.findIndex((p) => p.id === this.prefs.active); const n = all[(i + 1) % all.length]!; this.prefs.active = n.id; this.save(); return n; }
  setFavourite(id: string, on: boolean): void { if (on) this.favourites.add(id); else this.favourites.delete(id); this.save(); }
  setPrefs(p: Partial<SoundPrefs>): void { this.prefs = { ...this.prefs, ...p }; this.save(); }

  duplicate(id: string, name?: string): InstrumentPreset | null {
    const src = this.get(id); if (!src) return null;
    const copy: InstrumentPreset = JSON.parse(JSON.stringify(src)); copy.id = `user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    copy.name = (name ?? `${src.name} (copy)`).slice(0, 60); copy.factory = false; copy.favourite = false;
    this.user.push(copy); this.save(); return copy;
  }

  /** Edit a preset. A factory preset is copied first (so the shipped sounds never change); returns the edited preset. */
  edit(id: string, fn: (p: InstrumentPreset) => void): InstrumentPreset | null {
    let p = this.user.find((x) => x.id === id);
    if (!p) { const c = this.duplicate(id, `${this.get(id)?.name ?? "Preset"} (custom)`); if (!c) return null; p = this.user.find((x) => x.id === c.id)!; }
    fn(p);
    const v = validatePreset(p);
    if (!v.ok) return null;
    Object.assign(p, v.preset, { factory: false });
    this.prefs.active = p.id; this.save();
    return p;
  }

  /** Install a preset under its own id (package import). Factory presets are never overwritten. */
  put(raw: unknown): boolean {
    const v = validatePreset(raw); if (!v.ok || this.factory.some((f) => f.id === v.preset.id)) return false;
    const p = { ...v.preset, factory: false }; const i = this.user.findIndex((x) => x.id === p.id); if (i >= 0) this.user[i] = p; else this.user.push(p); this.save(); return true;
  }

  delete(id: string): boolean {
    const i = this.user.findIndex((p) => p.id === id); if (i < 0) return false;
    this.user.splice(i, 1); this.favourites.delete(id); if (this.prefs.active === id) this.prefs.active = DEFAULT_PRESET_ID; this.save(); return true;
  }

  exportPreset(id: string): string | null { const p = this.get(id); return p ? JSON.stringify({ ...p, factory: false }, null, 2) : null; }
  importPreset(text: string): PresetResult {
    let raw: unknown; try { raw = JSON.parse(text); } catch { return { ok: false, error: "That isn't valid JSON" }; }
    const v = validatePreset(raw); if (!v.ok) return v;
    const p = { ...v.preset }; if (this.get(p.id)) p.id = `user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.user.push(p); this.save(); return { ok: true, preset: p };
  }

  private save(): void {
    try { this.store.set(JSON.stringify({ format: "dbdj.pk-sound", schema: 1, presets: this.user, favourites: [...this.favourites], prefs: this.prefs })); } catch { /* best effort */ }
    this.fire();
  }

  private load(): void {
    let raw: string | null = null; try { raw = this.store.get(); } catch { /* none */ }
    if (!raw) return;
    let o: any; try { o = JSON.parse(raw); if (!o || typeof o !== "object") throw new Error("x"); } catch {
      try { this.store.quarantine?.(raw); } catch { /* ok */ }
      this.loadIssues.push("Saved instrument settings were unreadable; factory presets are in use (the damaged copy was kept)."); return;
    }
    const ids = new Set(this.factory.map((p) => p.id));
    for (const rp of Array.isArray(o.presets) ? o.presets : []) {
      const v = validatePreset(rp);
      if (!v.ok) { this.loadIssues.push(`A saved preset was dropped: ${v.error}`); continue; }
      if (ids.has(v.preset.id)) { this.loadIssues.push(`A saved preset reused a factory id and was dropped (${v.preset.id})`); continue; }
      ids.add(v.preset.id); this.user.push(v.preset);
    }
    if (Array.isArray(o.favourites)) for (const f of o.favourites) if (typeof f === "string") this.favourites.add(f);
    const p = o.prefs ?? {};
    this.prefs = { active: typeof p.active === "string" ? p.active : DEFAULT_PRESET_ID, pan: num(p.pan, 0, -1, 1), routing: p.routing === "cue" || p.routing === "both" ? p.routing : "master", lowDb: num(p.lowDb, 0, -12, 12), highDb: num(p.highDb, 0, -12, 12), muted: p.muted === true, strips: sanitiseStrips(p.strips) };
  }
}
