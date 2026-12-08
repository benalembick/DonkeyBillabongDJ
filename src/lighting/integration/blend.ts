/**
 * Lighting Phase L5B §15–16: cross-deck lighting blending — PURE functions (no timers, no services).
 *
 *  - Deck weights come from what is genuinely audible (channel fader × crossfader × gain × mute, from the mixer's
 *    own routing maths), the crossfader position, or the Auto DJ / saved-transition progress.
 *  - Continuous fields (brightness, RGB colour, continuous fixture parameters, effect strength) blend linearly by
 *    the weight; discrete fields (wheel slots, gobos, prisms, effect selection, scenes, Director style) SWITCH once,
 *    at the preset's switch point — never interpolated through undocumented DMX ranges.
 *  - Movement is HANDED OVER: the outgoing pattern fades out over the first half, the incoming one fades in over
 *    the second. Two movement patterns are never mixed into an uncontrolled position, and the output path still
 *    applies each head's calibrated envelope and speed limits.
 */
import type { ParamId } from "../performance/parameters";
import { over, overColour, overOption, type FixtureShowLook, type ShowFx, type Weighted } from "../show/evaluator";
import type { BlendSource, DeckFocus } from "./types";

export const MOVEMENT_PARAMS: ReadonlySet<ParamId> = new Set<ParamId>(["pan", "tilt", "movementSpeed"]);

export interface DeckAudio {
  playing: boolean;
  /** Linear output gain after fader, crossfader, trim and mute (DJEngine.channelRouting(deck).outputGain). */
  outputGain: number;
  /** Which side of the crossfader the channel is assigned to. */
  assign?: "A" | "B" | "thru" | string;
}

/** Below this the deck is not genuinely on air (matches the analysis' ON_AIR idea). */
export const AUDIBLE_FLOOR = 0.02;

/** Raw per-deck weights 0..1 from the chosen source (not normalised). */
export function deckWeights(decks: readonly DeckAudio[], source: BlendSource, crossfader: number, transition: { outDeck: number; inDeck: number; progress: number } | null): number[] {
  if (source === "autodj" && transition) {
    return decks.map((_, i) => (i === transition.outDeck ? 1 - transition.progress : i === transition.inDeck ? transition.progress : 0));
  }
  if (source === "crossfader") {
    const x = Math.max(0, Math.min(1, crossfader));
    return decks.map((d, i) => {
      if (!d.playing) return 0;
      const side = d.assign ?? (i % 2 === 0 ? "A" : "B");
      return side === "A" ? 1 - x : side === "B" ? x : 1;
    });
  }
  return decks.map((d) => (d.playing && d.outputGain > AUDIBLE_FLOOR ? Math.min(1, d.outputGain) : 0));
}

/** Which decks contribute lighting, and how much (normalised to sum 1; empty = nothing audible). */
export function focusWeights(raw: readonly number[], focus: DeckFocus, master: number | null, pair: readonly [number, number]): Map<number, number> {
  const out = new Map<number, number>();
  const audible = raw.map((w, i) => ({ w, i })).filter((x) => x.w > AUDIBLE_FLOOR);
  if (!audible.length) return out;
  if (focus === "master") {
    if (master !== null && raw[master] > AUDIBLE_FLOOR) out.set(master, 1);
    else out.set(audible.sort((a, b) => b.w - a.w)[0].i, 1);
    return out;
  }
  if (focus === "dominant") {
    out.set(audible.sort((a, b) => b.w - a.w || a.i - b.i)[0].i, 1);
    return out;
  }
  const pool = focus === "pair" ? audible.filter((x) => x.i === pair[0] || x.i === pair[1]) : audible;
  const sum = pool.reduce((a, x) => a + x.w, 0);
  if (sum <= 0) return out;
  for (const x of pool) out.set(x.i, x.w / sum);
  return out;
}

export interface BlendOptions {
  /** Incoming weight 0..1 (after the curve). */
  w: number;
  /** Where discrete parameters switch (0..1 of w). */
  switchAt: number;
  colour: "blend" | "exchange" | "hold";
  movement: "handover" | "hold";
  /** Movement allowed to change at all (else the outgoing movement holds). */
  allowMovement: boolean;
  /** Brightness multiplier (preset envelope). */
  brightness: number;
  /** Effect strength multiplier (preset envelope). */
  fx: number;
}

const mixW = <T>(a: Weighted<T> | undefined, b: Weighted<T> | undefined, w: number, mix: (x: T, y: T, k: number) => T): Weighted<T> | undefined => {
  if (!a && !b) return undefined;
  if (!a) return { v: b!.v, w: b!.w * w };
  if (!b) return { v: a.v, w: a.w * (1 - w) };
  return { v: mix(a.v, b.v, w), w: a.w * (1 - w) + b.w * w };
};
const lerp = (x: number, y: number, k: number) => x + (y - x) * k;
const hexMix = (a: string, b: string, k: number): string => {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) + (((pb >> s) & 255) - ((pa >> s) & 255)) * k);
  return "#" + [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("");
};
/** Discrete: the outgoing value until the switch point, then the incoming one (full weight on whichever side holds). */
const pickW = <T>(a: Weighted<T> | undefined, b: Weighted<T> | undefined, incoming: boolean): Weighted<T> | undefined => (incoming ? (b ?? a) : (a ?? b));

/** Blend one fixture's outgoing and incoming show contributions. Either may be missing. */
export function blendLook(a: FixtureShowLook | undefined, b: FixtureShowLook | undefined, o: BlendOptions, tag: string): FixtureShowLook {
  const w = Math.max(0, Math.min(1, o.w));
  const switched = w >= o.switchAt;
  const out: FixtureShowLook = { fx: [], tracks: [tag] };
  const dim = mixW(a?.dimmer, b?.dimmer, w, lerp);
  if (dim) out.dimmer = dim;
  if (o.brightness < 1) out.scale = Math.max(0, o.brightness);
  out.colour = o.colour === "blend" ? mixW(a?.colour, b?.colour, w, hexMix) : o.colour === "exchange" ? pickW(a?.colour, b?.colour, switched) : pickW(a?.colour, b?.colour, w >= 1);
  if (!out.colour) delete out.colour;
  if (a?.rgb || b?.rgb) {
    const rgb: NonNullable<FixtureShowLook["rgb"]> = {};
    for (const c of ["r", "g", "b"] as const) {
      const x = o.colour === "blend" ? mixW(a?.rgb?.[c], b?.rgb?.[c], w, lerp) : pickW(a?.rgb?.[c], b?.rgb?.[c], o.colour === "exchange" ? switched : w >= 1);
      if (x) rgb[c] = x;
    }
    out.rgb = rgb;
  }
  const params = new Set<ParamId>([...(Object.keys(a?.params ?? {}) as ParamId[]), ...(Object.keys(b?.params ?? {}) as ParamId[])]);
  if (params.size) {
    out.params = {};
    for (const id of params) {
      const pa = a?.params?.[id];
      const pb = b?.params?.[id];
      let x: Weighted<number> | undefined;
      if (MOVEMENT_PARAMS.has(id)) {
        if (!o.allowMovement || o.movement === "hold") x = pa ?? (w >= 1 ? pb : undefined);
        // Handover: never both patterns at once. Outgoing 1 → 0 over the first half; incoming 0 → 1 over the second.
        else if (w < 0.5) x = pa ? { v: pa.v, w: pa.w * (1 - 2 * w) } : undefined;
        else x = pb ? { v: pb.v, w: pb.w * (2 * w - 1) } : undefined;
      } else x = mixW(pa, pb, w, lerp);
      if (x && x.w > 0) out.params[id] = x;
    }
  }
  const options = new Set<ParamId>([...(Object.keys(a?.options ?? {}) as ParamId[]), ...(Object.keys(b?.options ?? {}) as ParamId[])]);
  if (options.size) {
    out.options = {};
    for (const id of options) {
      const x = pickW(a?.options?.[id], b?.options?.[id], switched);
      // Discrete options apply at w ≥ ½ downstream: keep the holder at full strength so the slot never flickers.
      if (x) out.options[id] = { v: x.v, w: Math.max(0.5, x.w) };
    }
  }
  const scaleFx = (list: readonly ShowFx[] | undefined, k: number) => (list ?? []).map((f) => ({ ...f, w: f.w * k * o.fx })).filter((f) => f.w > 0.001);
  out.fx = [...scaleFx(a?.fx, 1 - w), ...scaleFx(b?.fx, w)];
  return out;
}

/** Compose an integration contribution OVER what the frame already holds for that fixture (higher precedence). */
export function composeOver(base: FixtureShowLook | undefined, top: FixtureShowLook): FixtureShowLook {
  if (!base) return top;
  const out: FixtureShowLook = { ...base, fx: [...base.fx], tracks: [...base.tracks, ...top.tracks.filter((t) => !base.tracks.includes(t))] };
  if (top.dimmer) out.dimmer = over(base.dimmer, top.dimmer.v, top.dimmer.w);
  if (top.colour) out.colour = overColour(base.colour, top.colour.v, top.colour.w);
  if (top.rgb) {
    out.rgb = { ...base.rgb };
    for (const c of ["r", "g", "b"] as const) if (top.rgb[c]) out.rgb[c] = over(base.rgb?.[c], top.rgb[c]!.v, top.rgb[c]!.w);
  }
  if (top.params) {
    out.params = { ...base.params };
    for (const [id, x] of Object.entries(top.params) as [ParamId, Weighted<number>][]) out.params[id] = over(base.params?.[id], x.v, x.w);
  }
  if (top.options) {
    out.options = { ...base.options };
    for (const [id, x] of Object.entries(top.options) as [ParamId, Weighted<string>][]) out.options[id] = overOption(base.options?.[id], x.v, x.w);
  }
  if (top.fx.length) out.fx.push(...top.fx);
  if (top.scale !== undefined) out.scale = (base.scale ?? 1) * top.scale;
  return out;
}

/** Scale a look's strength (an accent fading in / out). */
export function scaleLook(l: FixtureShowLook, k: number): FixtureShowLook {
  const s = <T>(x: Weighted<T> | undefined) => (x ? { v: x.v, w: x.w * k } : undefined);
  const out: FixtureShowLook = { fx: l.fx.map((f) => ({ ...f, w: f.w * k })), tracks: l.tracks };
  if (l.dimmer) out.dimmer = s(l.dimmer);
  if (l.scale !== undefined) out.scale = 1 - (1 - l.scale) * k;
  if (l.colour) out.colour = s(l.colour);
  if (l.rgb) out.rgb = { r: s(l.rgb.r), g: s(l.rgb.g), b: s(l.rgb.b) };
  if (l.params) out.params = Object.fromEntries(Object.entries(l.params).map(([id, x]) => [id, s(x)]));
  // Discrete options stay put until the accent is (almost) gone, then let go in one step.
  if (l.options && k >= 0.5) out.options = l.options;
  return out;
}
