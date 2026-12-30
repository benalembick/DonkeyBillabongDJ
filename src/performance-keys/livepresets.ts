/**
 * Live performance presets: a named snapshot of the whole performing setup (what to follow, Smart Play, the beat engine and
 * the instrument) so one click brings back "House set, A minor, arpeggio on sixteenths". It stores settings only — never
 * audio, never deck state — and applying one never starts a sound by itself.
 */
import type { SmartConfig } from "./music/smartplay";
import type { RhythmConfig } from "./rhythm/engine";
import type { ChangeTiming, FollowMode } from "./music/context";

export interface LiveSetup {
  smart: SmartConfig;
  rhythm: Omit<RhythmConfig, "custom">;
  instrument: string;
  follow: FollowMode;
  manualKey: string | null;
  timing: ChangeTiming;
}
export interface LivePreset { id: string; name: string; at: number; setup: LiveSetup }
export interface LiveStore { get(): string | null; set(v: string): boolean }
export interface LiveDeps { capture(): LiveSetup; apply(s: LiveSetup): void }

export const LIVE_FORMAT = "dbdj.pk-liveset";
const MAX = 60;

export class LivePresets {
  private list_: LivePreset[] = [];
  private listeners = new Set<() => void>();
  constructor(private readonly deps: LiveDeps, private readonly store?: LiveStore) {
    try {
      const raw = store?.get();
      if (raw) { const j = JSON.parse(raw) as { presets?: unknown }; if (Array.isArray(j.presets)) this.list_ = j.presets.filter(valid).slice(0, MAX); }
    } catch { this.list_ = []; }
  }
  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  list(): LivePreset[] { return [...this.list_]; }
  save(name: string): LivePreset {
    const p: LivePreset = { id: `live.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: name.trim().slice(0, 60) || "My setup", at: Date.now(), setup: JSON.parse(JSON.stringify(this.deps.capture())) as LiveSetup };
    this.list_ = [...this.list_, p].slice(-MAX); this.persist(); return p;
  }
  /** Update an existing preset with the current setup (keeps its name). */
  overwrite(id: string): boolean { const p = this.list_.find((x) => x.id === id); if (!p) return false; p.setup = JSON.parse(JSON.stringify(this.deps.capture())) as LiveSetup; p.at = Date.now(); this.persist(); return true; }
  rename(id: string, name: string): void { const p = this.list_.find((x) => x.id === id); if (p) { p.name = name.trim().slice(0, 60) || p.name; this.persist(); } }
  delete(id: string): void { this.list_ = this.list_.filter((x) => x.id !== id); this.persist(); }
  apply(id: string): boolean { const p = this.list_.find((x) => x.id === id); if (!p) return false; try { this.deps.apply(p.setup); return true; } catch { return false; } }
  export(id: string): string | null { const p = this.list_.find((x) => x.id === id); return p ? JSON.stringify({ format: LIVE_FORMAT, version: 1, preset: p }, null, 2) : null; }
  import(text: string): { ok: true; preset: LivePreset } | { ok: false; error: string } {
    try {
      const j = JSON.parse(text) as { format?: string; preset?: unknown };
      if (j.format !== LIVE_FORMAT) return { ok: false, error: "Not a Performance Keys setup file" };
      if (!valid(j.preset)) return { ok: false, error: "The setup file is damaged" };
      const p = j.preset as LivePreset; const copy: LivePreset = { ...p, id: `live.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: p.name.slice(0, 60) };
      this.list_ = [...this.list_, copy].slice(-MAX); this.persist(); return { ok: true, preset: copy };
    } catch { return { ok: false, error: "That is not valid JSON" }; }
  }
  private persist(): void { try { this.store?.set(JSON.stringify({ version: 1, presets: this.list_ })); } catch { /* optional */ } for (const l of this.listeners) l(); }
}

function valid(p: unknown): p is LivePreset {
  if (!p || typeof p !== "object") return false;
  const o = p as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.name !== "string" || !o.setup || typeof o.setup !== "object") return false;
  const s = o.setup as Record<string, unknown>;
  return typeof s.instrument === "string" && !!s.smart && typeof s.smart === "object" && !!s.rhythm && typeof s.rhythm === "object" && !!s.follow && typeof s.follow === "object";
}
