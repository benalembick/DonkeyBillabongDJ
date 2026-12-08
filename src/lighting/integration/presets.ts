/**
 * Lighting Phase L5B §17: reusable lighting transition presets. Conservative by design: no blackout dips (the
 * brightness envelope never drops below 0.35), no strobe, no laser, no rapid changes — discrete parameters switch
 * once, at a musically quantised point; movement is handed over (one pattern fades out, the next fades in), never
 * two patterns mixed into an uncontrolled position.
 */
import type { Interp, Keyframe } from "../show/types";
import { ease } from "../show/automation";
import type { BlendCurve, LightingTransitionPreset } from "./types";

const k = (t: number, v: number, interp: Interp = "smooth"): Keyframe => ({ t, v, interp });
const FLAT = [k(0, 1), k(1, 1)];

const P = (p: Omit<LightingTransitionPreset, "builtIn" | "fx" | "rx" | "quantiseBeats" | "endBehaviour"> & Partial<Pick<LightingTransitionPreset, "fx" | "rx" | "quantiseBeats" | "endBehaviour">>): LightingTransitionPreset => ({
  fx: FLAT,
  rx: FLAT,
  quantiseBeats: 4,
  endBehaviour: "incoming",
  builtIn: true,
  ...p,
});

export const BUILT_IN_TRANSITION_PRESETS: readonly LightingTransitionPreset[] = [
  P({ id: "smooth-colour", name: "Smooth Colour Blend", description: "Colours blend continuously with the audio; brightness steady; discrete changes at the midpoint.", curve: "equalPower", brightness: FLAT, switchAt: 0.5, movement: "handover", colour: "blend" }),
  P({ id: "brightness-crossfade", name: "Brightness Crossfade", description: "A gentle brightness dip through the middle while the looks cross over.", curve: "linear", brightness: [k(0, 1), k(0.5, 0.6), k(1, 1)], switchAt: 0.5, movement: "handover", colour: "blend" }),
  P({ id: "palette-exchange", name: "Palette Exchange", description: "The outgoing palette holds, then the incoming palette takes over on a bar.", curve: "linear", brightness: FLAT, switchAt: 0.5, movement: "handover", colour: "exchange" }),
  P({ id: "bass-exchange", name: "Bass Exchange Accent", description: "Colours exchange where the bass swaps (≈ 60 % through); a soft brightness lift marks it.", curve: "late", brightness: [k(0, 1), k(0.55, 0.85), k(0.65, 1), k(1, 1)], switchAt: 0.6, movement: "handover", colour: "exchange", fx: [k(0, 1), k(0.6, 0.6), k(0.7, 1), k(1, 1)] }),
  P({ id: "vocal-carryover", name: "Vocal Carryover", description: "The outgoing look carries on longer (late curve) so a carried vocal keeps its lighting.", curve: "late", brightness: FLAT, switchAt: 0.75, movement: "hold", colour: "blend" }),
  P({ id: "drum-exchange", name: "Drum Exchange", description: "Effects ease down while drums swap, then return with the incoming track.", curve: "sCurve", brightness: FLAT, switchAt: 0.5, movement: "handover", colour: "blend", fx: [k(0, 1), k(0.5, 0.5), k(1, 1)] }),
  P({ id: "build-release", name: "Build and Release", description: "Brightness and effect intensity rise gradually through the mix, releasing into the incoming look.", curve: "late", brightness: [k(0, 0.8), k(0.85, 1), k(1, 1)], switchAt: 0.85, movement: "handover", colour: "exchange", fx: [k(0, 0.7), k(0.85, 1), k(1, 1)] }),
  P({ id: "breakdown", name: "Breakdown Transition", description: "Softer and calmer through the mix (lower effects and reactive depth), back to full with the incoming track.", curve: "sCurve", brightness: [k(0, 1), k(0.4, 0.7), k(1, 1)], switchAt: 0.5, movement: "hold", colour: "blend", fx: [k(0, 1), k(0.4, 0.4), k(1, 1)], rx: [k(0, 1), k(0.4, 0.5), k(1, 1)] }),
  P({ id: "ambient-handover", name: "Ambient Handover", description: "Long, slow colour blend at a reduced level; ideal for ambient / downtempo changes.", curve: "linear", brightness: [k(0, 1), k(0.5, 0.75), k(1, 1)], switchAt: 0.5, movement: "hold", colour: "blend", fx: [k(0, 1), k(0.5, 0.6), k(1, 1)], quantiseBeats: 8 }),
  P({ id: "coordinated-drop", name: "Coordinated Drop", description: "Holds the outgoing look, then everything changes together on the incoming drop (switch on the bar).", curve: "late", brightness: [k(0, 1), k(0.9, 0.8, "linear"), k(0.92, 1), k(1, 1)], switchAt: 0.92, movement: "handover", colour: "exchange", quantiseBeats: 4 }),
  P({ id: "movement-handover", name: "Movement Handover", description: "Moving heads: the outgoing pattern fades out, then the incoming one fades in (calibrated envelopes only).", curve: "equalPower", brightness: FLAT, switchAt: 0.5, movement: "handover", colour: "blend" }),
  P({ id: "hold-current", name: "Hold Current Look", description: "Keep the outgoing look through the transition; switch to the incoming track's lighting only at the end.", curve: "linear", brightness: FLAT, switchAt: 1, movement: "hold", colour: "hold", endBehaviour: "incoming" }),
  P({ id: "custom", name: "Custom Transition", description: "Uses the lanes drawn in the transition's lighting section (Transition Lab); smooth colour blend otherwise.", curve: "linear", brightness: FLAT, switchAt: 0.5, movement: "handover", colour: "blend" }),
];

export const PRESET_IDS = BUILT_IN_TRANSITION_PRESETS.map((p) => p.id);

/** Apply a blend curve to a progress 0..1. Monotonic, 0 → 0 and 1 → 1. */
export function applyCurve(curve: BlendCurve, x: number): number {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x;
  switch (curve) {
    case "linear":
      return t;
    case "equalPower":
      // Equal-power crossfade, as power fractions (sin² + cos² = 1): the two looks' weights always sum to 1.
      return Math.sin((t * Math.PI) / 2) ** 2;
    case "sCurve":
      return ease("easeInOut", t);
    case "early":
      return ease("easeOut", t);
    case "late":
      return ease("easeIn", t);
  }
}

/** Sample a 0..1-time envelope (keyframes sorted by t). Holds the ends. */
export function envelope(keys: readonly Keyframe[], x: number): number {
  if (!keys.length) return 1;
  if (x <= keys[0].t) return Number(keys[0].v);
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (x < b.t) {
      const span = b.t - a.t;
      return span <= 0 ? Number(b.v) : Number(a.v) + (Number(b.v) - Number(a.v)) * ease(a.interp, (x - a.t) / span);
    }
  }
  return Number(keys[keys.length - 1].v);
}

/** Safety floor for a preset's brightness envelope (no blackout dips during an automatic transition). */
export const MIN_TRANSITION_BRIGHTNESS = 0.35;

/** A user preset sanitised to the same conservative limits as the built-ins. */
export function sanitisePreset(raw: unknown): LightingTransitionPreset | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<LightingTransitionPreset>;
  if (typeof r.id !== "string" || !r.id) return null;
  const keys = (x: unknown, floor: number): Keyframe[] =>
    Array.isArray(x)
      ? x
          .filter((q): q is Keyframe => !!q && typeof q === "object" && Number.isFinite((q as Keyframe).t) && Number.isFinite(Number((q as Keyframe).v)))
          .map((q) => ({ t: Math.max(0, Math.min(1, q.t)), v: Math.max(floor, Math.min(1, Number(q.v))), interp: (["hold", "linear", "smooth", "easeIn", "easeOut", "easeInOut"] as const).includes(q.interp) ? q.interp : "smooth" }))
          .sort((a, b) => a.t - b.t)
      : FLAT;
  const base = BUILT_IN_TRANSITION_PRESETS[0];
  return {
    id: r.id,
    name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 60) : "Custom transition",
    description: typeof r.description === "string" ? r.description.slice(0, 200) : "",
    curve: (["linear", "equalPower", "sCurve", "early", "late"] as const).includes(r.curve as BlendCurve) ? (r.curve as BlendCurve) : base.curve,
    brightness: keys(r.brightness, MIN_TRANSITION_BRIGHTNESS),
    switchAt: Number.isFinite(r.switchAt) ? Math.max(0, Math.min(1, r.switchAt!)) : 0.5,
    fx: keys(r.fx, 0),
    rx: keys(r.rx, 0),
    movement: r.movement === "hold" ? "hold" : "handover",
    colour: r.colour === "exchange" || r.colour === "hold" ? r.colour : "blend",
    quantiseBeats: [0, 1, 2, 4, 8, 16].includes(Number(r.quantiseBeats)) ? Number(r.quantiseBeats) : 4,
    endBehaviour: r.endBehaviour === "hold" || r.endBehaviour === "release" ? r.endBehaviour : "incoming",
    builtIn: false,
  };
}
