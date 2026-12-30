/**
 * Virtual Stage "Listen" mode: the music analysis (shared with Lighting → Live Performance) drives the *virtual* fixtures'
 * colour, brightness, movement and gobo so a rig can be previewed and tuned against real music in seconds.
 * Pure and previs-only: it never writes DMX, never arms output and never touches patched fixtures
 * (those keep following the lighting engine — see the reactive-mappings switch in the panel).
 */
import type { AnalysisFrame } from "../intelligence/types";

export type ListenColour = "off" | "bands" | "energy" | "cycle";
export type ListenBrightness = "off" | "level" | "beat" | "bass";
export type ListenMovement = "off" | "sway" | "beat";
export type ListenGobo = "off" | "beat" | "bar";

export interface StageListenSettings {
  on: boolean;
  colour: ListenColour;
  brightness: ListenBrightness;
  movement: ListenMovement;
  gobo: ListenGobo;
  /** 0..1 overall depth of the reaction. */
  amount: number;
}

export const DEFAULT_LISTEN: StageListenSettings = { on: false, colour: "bands", brightness: "beat", movement: "sway", gobo: "bar", amount: 0.8 };

export const LISTEN_PRESETS: { id: string; name: string; hint: string; settings: Partial<StageListenSettings> }[] = [
  { id: "club", name: "Club pulse", hint: "Colour from bass / mid / high, flashing on the beat, heads swaying", settings: { colour: "bands", brightness: "beat", movement: "sway", gobo: "bar", amount: 0.85 } },
  { id: "rainbow", name: "Rainbow sweep", hint: "Colours roll round the rig with the music's energy", settings: { colour: "cycle", brightness: "level", movement: "sway", gobo: "off", amount: 0.8 } },
  { id: "heads", name: "Moving-head show", hint: "Heads jump to a new spot every beat, gobo changes each bar", settings: { colour: "energy", brightness: "level", movement: "beat", gobo: "bar", amount: 0.9 } },
  { id: "chill", name: "Chill", hint: "Slow, soft colour and brightness; no beat jumps", settings: { colour: "energy", brightness: "level", movement: "sway", gobo: "off", amount: 0.45 } },
];

const oneOf = <T extends string>(v: unknown, all: readonly T[], d: T): T => (typeof v === "string" && (all as readonly string[]).includes(v) ? (v as T) : d);

export function sanitiseListen(raw: unknown): StageListenSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    // Listening never starts by itself at launch.
    on: false,
    colour: oneOf(r.colour, ["off", "bands", "energy", "cycle"] as const, DEFAULT_LISTEN.colour),
    brightness: oneOf(r.brightness, ["off", "level", "beat", "bass"] as const, DEFAULT_LISTEN.brightness),
    movement: oneOf(r.movement, ["off", "sway", "beat"] as const, DEFAULT_LISTEN.movement),
    gobo: oneOf(r.gobo, ["off", "beat", "bar"] as const, DEFAULT_LISTEN.gobo),
    amount: typeof r.amount === "number" && Number.isFinite(r.amount) ? Math.max(0, Math.min(1, r.amount)) : DEFAULT_LISTEN.amount,
  };
}

export interface ListenLook {
  brightness?: number;
  colour?: string;
  pan?: number;
  tilt?: number;
  gobo?: number;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};
const hex2 = (n: number) => Math.round(clamp01(n) * 255).toString(16).padStart(2, "0");

function hsl(h: number, s: number, l: number): string {
  h = ((h % 1) + 1) % 1;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return `#${hex2(f(0))}${hex2(f(8))}${hex2(f(4))}`;
}

/** Beats counted from the frame, or null when the source has no tempo yet. */
/**
 * Beats counted from the frame. Analysis frames arrive at only 10–40 Hz, so the position is extrapolated to `now`
 * at the current tempo (up to 250 ms) — that keeps sways and sweeps smooth instead of stepping once per frame.
 */
function beatClock(f: AnalysisFrame, now: number): { beat: number; phase: number } | null {
  const t = f.timing;
  const bpm = t.bpm && t.bpm > 40 && t.bpm < 240 ? t.bpm : 120;
  const ahead = Math.max(0, Math.min(250, now - f.at)) / 1000 * (bpm / 60);
  if (t.beat !== null && Number.isFinite(t.beat)) {
    const pos = Math.floor(t.beat) + t.phase + ahead;
    return { beat: Math.floor(pos), phase: pos - Math.floor(pos) };
  }
  // No beat grid on this source: keep time at the detected tempo (or 120 BPM) so beat-based moves still step.
  if (!f.signal) return null;
  const beats = (now / 1000) * (bpm / 60);
  return { beat: Math.floor(beats), phase: beats - Math.floor(beats) };
}

/**
 * What one virtual fixture should look like right now. `base` is the fixture's own resting brightness (the stage's
 * mode level × the grand master). `moves` is true for heads (pan/tilt/gobo only apply to those).
 */
export function listenLook(s: StageListenSettings, f: AnalysisFrame | null, id: string, index: number, count: number, moves: boolean, base: number, now: number = f?.at ?? 0): ListenLook | null {
  if (!s.on || !f) return null;
  const a = s.amount;
  const out: ListenLook = {};
  const clock = beatClock(f, now);
  const offset = hash(id);
  const bass = f.bands.bass.level;
  const mid = (f.bands.mid.level + f.bands.lowMid.level) / 2;
  const high = (f.bands.high.level + f.bands.presence.level) / 2;
  const energy = f.energy.smoothed;
  // A beat pulse that decays over the beat; without a tempo the bass level stands in for it.
  const pulse = clock ? Math.pow(1 - clock.phase, 2.2) : bass;

  if (s.brightness !== "off") {
    const signal = s.brightness === "beat" ? pulse : s.brightness === "bass" ? bass : f.level;
    const floor = 0.08;
    const rest = Math.min(0.5, base) * (1 - a);
    // No signal: sit dim. Otherwise rest level + the music's share of the remaining headroom.
    out.brightness = f.signal ? clamp01(floor + rest + (1 - floor - rest) * signal * a) : floor + rest * 0.5;
  }

  if (s.colour !== "off") {
    if (s.colour === "bands") {
      const total = Math.max(0.001, bass + mid + high);
      const gain = 1 / Math.max(bass, mid, high, 0.2);
      const r = (bass / total) * 3 * gain * 0.55;
      const g = (mid / total) * 3 * gain * 0.55;
      const b = (high / total) * 3 * gain * 0.55;
      out.colour = `#${hex2(r)}${hex2(g)}${hex2(b)}`;
      if (r + g + b < 0.06) out.colour = hsl(0.62, 0.7, 0.4);
    } else if (s.colour === "energy") {
      // Calm = blue, driving = red.
      out.colour = hsl(0.62 - 0.62 * energy, 0.9, 0.5);
    } else {
      const t = clock ? (clock.beat + clock.phase) / 16 : now / 12000;
      out.colour = hsl(t + (index / Math.max(1, count)) * 0.6 * a, 0.95, 0.5);
    }
  }

  if (moves && s.movement !== "off") {
    const t = clock ? (clock.beat + clock.phase) / 8 : now / 4000;
    const reach = 0.1 + 0.3 * a * (0.4 + 0.6 * energy);
    if (s.movement === "sway") {
      out.pan = 0.5 + reach * Math.sin(2 * Math.PI * (t + offset));
      out.tilt = 0.5 + reach * 0.7 * Math.sin(4 * Math.PI * (t + offset) + 1);
    } else if (clock) {
      // Beat jumps: a new stable pseudo-random spot every beat.
      out.pan = 0.5 + (hash(`${id}:p:${clock.beat}`) - 0.5) * 2 * reach * 1.6;
      out.tilt = 0.5 + (hash(`${id}:t:${clock.beat}`) - 0.5) * 2 * reach * 1.2;
    }
  }

  if (moves && s.gobo !== "off" && clock) {
    const step = s.gobo === "bar" ? Math.floor(clock.beat / 4) : clock.beat;
    out.gobo = (Math.floor(hash(`${id}:g:${step}`) * 7) + 1) / 8;
  }
  return out;
}
