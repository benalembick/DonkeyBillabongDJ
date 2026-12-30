/**
 * Modulation matrix and LFOs for Performance Keys instruments (WP17C). Optional on a preset (`mod`); a preset without it sounds exactly as before.
 *
 * Sources: two free-running LFOs (one shared oscillator each, so every held note moves together), note velocity, the mod wheel (live) and
 * the key's pitch relative to middle C. Destinations: filter cutoff, filter resonance, pitch, loudness (tremolo / velocity sensitivity) and pan.
 * Each route has an amount from -1 to +1 scaled by the destination's range below. LFOs and the mod wheel are real audio-rate Web Audio signals
 * connected to each voice's AudioParams; velocity and key are applied once when the note starts.
 */
export const LFO_COUNT = 2;
export const MAX_ROUTES = 8;
export const LFO_WAVES = ["sine", "triangle", "square", "sawtooth"] as const;
export type LfoWave = (typeof LFO_WAVES)[number];
export const MOD_SOURCES = ["lfo1", "lfo2", "velocity", "modwheel", "key"] as const;
export type ModSource = (typeof MOD_SOURCES)[number];
export const MOD_DESTS = ["cutoff", "resonance", "pitch", "amp", "pan"] as const;
export type ModDest = (typeof MOD_DESTS)[number];
/** One LFO cycle lasts this many beats when the LFO is tempo-synced (4/1 and 2/1 are four and two bars). */
export const LFO_BEATS = { "4/1": 16, "2/1": 8, "1/1": 4, "1/2": 2, "1/4": 1, "1/8": 0.5, "1/16": 0.25, "1/32": 0.125, "1/4T": 2 / 3, "1/8T": 1 / 3, "1/16T": 1 / 6 } as const;
export type LfoDivision = keyof typeof LFO_BEATS;
export const LFO_DIVISIONS = Object.keys(LFO_BEATS) as LfoDivision[];
export interface LfoDef { wave: LfoWave; /** Hz, 0.05–20 (used when `sync` is not set). */ rate: number; /** Tempo-synced: one cycle per this many beats; follows the beat engine's tempo. */ sync?: LfoDivision }
/** The LFO's frequency now: its free rate, or the synced division at `bpm` (clamped to the oscillator's useful range). */
export function lfoRateHz(l: LfoDef, bpm: number | null): number {
  if (!l.sync) return l.rate; const b = bpm && bpm >= 20 && bpm <= 400 ? bpm : 120;
  return Math.max(0.01, Math.min(40, b / 60 / LFO_BEATS[l.sync]));
}
export interface ModRoute { id: string; src: ModSource; dst: ModDest; /** -1..1, times the destination's full range. */ amount: number }
export interface ModMatrix { lfos: LfoDef[]; routes: ModRoute[] }

/** Full-scale range of each destination (amount 1 = this much): cents for cutoff and pitch, Q units, linear gain, pan units. */
export const DEST_SCALE: Record<ModDest, number> = { cutoff: 2400, resonance: 10, pitch: 200, amp: 0.5, pan: 1 };
export const DEST_LABEL: Record<ModDest, string> = { cutoff: "Filter cutoff (±2 octaves)", resonance: "Filter resonance", pitch: "Pitch (±2 semitones)", amp: "Loudness", pan: "Pan" };
export const SRC_LABEL: Record<ModSource, string> = { lfo1: "LFO 1", lfo2: "LFO 2", velocity: "Velocity", modwheel: "Mod wheel", key: "Key (pitch)" };

export const defaultMod = (): ModMatrix => ({ lfos: [{ wave: "sine", rate: 4 }, { wave: "triangle", rate: 0.5 }], routes: [] });
const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

export function sanitiseMod(raw: unknown): ModMatrix | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>; const d = defaultMod();
  const lfos: LfoDef[] = [];
  for (let i = 0; i < LFO_COUNT; i++) { const l = Array.isArray(o.lfos) ? (o.lfos[i] as Record<string, unknown> | undefined) : undefined; lfos.push({ wave: LFO_WAVES.includes(l?.wave as LfoWave) ? (l!.wave as LfoWave) : d.lfos[i]!.wave, rate: clamp(l?.rate, 0.05, 20, d.lfos[i]!.rate), ...(typeof l?.sync === "string" && l.sync in LFO_BEATS ? { sync: l.sync as LfoDivision } : {}) }); }
  const routes: ModRoute[] = [];
  for (const r of Array.isArray(o.routes) ? o.routes : []) {
    if (routes.length >= MAX_ROUTES || !r || typeof r !== "object") continue; const x = r as Record<string, unknown>;
    if (!MOD_SOURCES.includes(x.src as ModSource) || !MOD_DESTS.includes(x.dst as ModDest)) continue;
    routes.push({ id: typeof x.id === "string" && x.id ? x.id.slice(0, 20) : `r${routes.length + 1}`, src: x.src as ModSource, dst: x.dst as ModDest, amount: clamp(x.amount, -1, 1, 0) });
  }
  return { lfos, routes };
}

/** The one-off offset a static source (velocity 0..1, key in semitones from C4) contributes to a destination, in that destination's own units. */
export function staticOffset(r: ModRoute, vel: number, pitch: number): number {
  const v = r.src === "velocity" ? vel * 2 - 1 : r.src === "key" ? Math.max(-1, Math.min(1, (pitch - 60) / 24)) : 0;
  return v * r.amount * DEST_SCALE[r.dst];
}
export const isLive = (s: ModSource) => s === "lfo1" || s === "lfo2" || s === "modwheel";
