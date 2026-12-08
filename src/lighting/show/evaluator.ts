/**
 * Show evaluation (Phase L4). A PURE function of (show, position, tempo, live clips): what every fixture's show
 * contribution is at that instant. No timers, no history — seeking anywhere gives the same frame as playing up to
 * it, with nothing intermediate sent (state reconstruction without replay).
 *
 * Cost: per track a binary search for the clip at t (clips are kept sorted, non-overlapping per track), per lane a
 * binary search for the keyframe; targets are resolved through a cache the runtime invalidates when groups change.
 *
 * Composition per fixture (lowest priority first, the higher track composes OVER it with its weight):
 *   field = { v, w }: the ShowLayer finally mixes the underlying look towards v by w. Discrete options switch at w ≥ ½.
 * Live (launcher) clips replace the arrangement clip on their track. Track and show intensity scale brightness.
 * Reactive / Director clips and lanes don't produce looks here: they are reported as `side` for the runtime, which
 * applies them through the intelligent-lighting layer (within its own permissions).
 */
import { effectSettings, isEffectType, modulationHz, type EffectSettings, type EffectType } from "../performance/effects";
import { SAFE_MODULATION_HZ } from "../performance/LightingPerformance";
import { PARAMS, type ParamId } from "../performance/parameters";
import type { EffectPreset, LightingScene, PositionPreset } from "../performance/types";
import { ease, sampleLane } from "./automation";
import { evaluatePattern, type LaneOutput } from "./patterns";
import { autoParamMeta, type AutoParam, type AutomationLane, type LightingClip, type LightingPattern, type LightingShow, type LightingTrack, type ShowTarget } from "./types";

export interface Weighted<T> {
  v: T;
  w: number;
}

export interface ShowFx {
  type: EffectType;
  settings: EffectSettings;
  /** Fixture index / count inside the effect's target (phase spread). */
  i: number;
  n: number;
  cycles: number;
  elapsed: number;
  /** 0..1 strength (fades × intensity). */
  w: number;
}

export interface FixtureShowLook {
  dimmer?: Weighted<number>;
  colour?: Weighted<string>;
  /** red / green / blue component lanes (0..1). */
  rgb?: Partial<Record<"r" | "g" | "b", Weighted<number>>>;
  params?: Partial<Record<ParamId, Weighted<number>>>;
  options?: Partial<Record<ParamId, Weighted<string>>>;
  fx: ShowFx[];
  /** Tracks contributing (UI ownership badges). */
  tracks: string[];
  /** L5B: brightness multiplier on the resulting look (transition envelopes; 1 / absent = unchanged). */
  scale?: number;
}

export interface SideEffect {
  trackId: string;
  /** The reactive / Director clip playing (null: only lanes). */
  clip: LightingClip | null;
  /** Lane values: rx.depth / rx.sensitivity (with the mapping they tune) and director.intensity. */
  values: { param: AutoParam; v: number; mappingId: string | null }[];
}

export interface ShowFrame {
  looks: Map<string, FixtureShowLook>;
  side: SideEffect[];
  /** Clip playing per track (null = none). */
  active: Map<string, string | null>;
}

export interface ShowEnv {
  resolve(target: ShowTarget): readonly string[];
  scene(id: string): LightingScene | undefined;
  effectPreset(id: string): EffectPreset | undefined;
  positionPreset(id: string): PositionPreset | undefined;
  pattern(id: string): LightingPattern | undefined;
  flashingDisabled(): boolean;
}

/** A clip playing from the launcher (or a live pattern), `local` beats into its content. */
export interface LiveClip {
  clip: LightingClip;
  local: number;
  /** Ms since launch (fade-in). */
  ageMs: number;
}

const CONT_PARAMS = new Set<ParamId>(PARAMS.filter((p) => p.kind === "continuous").map((p) => p.id));

/** Last clip starting at or before t (clips sorted by start). */
export function clipIndexAt(clips: readonly LightingClip[], t: number): number {
  let lo = 0;
  let hi = clips.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (clips[mid].start <= t + 1e-9) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

interface Hit {
  clip: LightingClip;
  /** Content time (beats from the clip's content start, after offset / loop). */
  local: number;
  /** Raw beats since the clip start (automation lanes use this). */
  since: number;
  w: number;
}

const msToBeats = (ms: number, bpm: number) => (ms / 60000) * bpm;

/** The arrangement clip of a track at t with its end behaviour applied, or null. */
export function clipAt(track: LightingTrack, t: number, bpm: number): Hit | null {
  const idx = clipIndexAt(track.clips, t);
  if (idx < 0) return null;
  const c = track.clips[idx];
  if (c.muted) return null;
  const end = c.start + c.length;
  let since = t - c.start;
  let w = 1;
  if (t >= end) {
    // Past the end: only hold / continue / a running fade-out keep it alive (until the track's next clip).
    if (c.end === "hold") since = c.length - 1e-6;
    else if (c.end === "continue") {
      /* keeps running */
    } else if (c.end === "fadeOut" && c.fadeOutMs > 0) {
      const out = msToBeats(c.fadeOutMs, bpm);
      if (t - end >= out) return null;
      w = 1 - (t - end) / out;
      since = c.length - 1e-6;
    } else return null;
  }
  if (c.fadeInMs > 0) w *= Math.min(1, since / Math.max(1e-6, msToBeats(c.fadeInMs, bpm)));
  return { clip: c, local: contentTime(c, since), since, w };
}

export function contentTime(c: LightingClip, since: number): number {
  const x = since + c.offset;
  return c.loop && c.loop > 0 ? ((x % c.loop) + c.loop) % c.loop : x;
}

/** Effect phase at `beats` into the effect (position-derived; never faster than the safe rate when limited). */
export function effectPhaseAt(type: EffectType, s: EffectSettings, beats: number, bpm: number, flashingDisabled: boolean): { cycles: number; elapsed: number } {
  let elapsed = s.speed.unit === "seconds" ? (beats * 60) / Math.max(1, bpm) / s.speed.value : beats / s.speed.value;
  if (flashingDisabled) {
    const hz = modulationHz(type, s, bpm);
    if (hz > SAFE_MODULATION_HZ) elapsed *= SAFE_MODULATION_HZ / hz;
  }
  return { cycles: elapsed * s.direction, elapsed };
}

export class ShowEvaluator {
  private laneOut: LaneOutput[] = [];

  constructor(private env: ShowEnv) {}

  /** `keep`: compose over what `frame` already holds (live patterns over the arranged show). */
  evaluate(show: LightingShow, t: number, bpm: number, live: ReadonlyMap<string, LiveClip> = new Map(), frame?: ShowFrame, keep = false): ShowFrame {
    const out = frame ?? { looks: new Map(), side: [], active: new Map() };
    if (!keep) {
      out.looks.clear();
      out.side.length = 0;
      out.active.clear();
    }
    const solo = show.tracks.some((x) => x.solo && x.enabled);
    // Lowest priority first; ties keep the track order (a later track composes over an earlier one).
    const order = show.tracks.map((tr, i) => ({ tr, i })).sort((a, b) => a.tr.priority - b.tr.priority || a.i - b.i);
    for (const { tr } of order) {
      if (!tr.enabled || tr.mute || (solo && !tr.solo)) {
        out.active.set(tr.id, null);
        continue;
      }
      const lv = live.get(tr.id);
      let hit: Hit | null;
      if (lv) {
        const fade = lv.clip.fadeInMs > 0 ? Math.min(1, lv.ageMs / lv.clip.fadeInMs) : 1;
        hit = { clip: lv.clip, local: contentTime(lv.clip, lv.local), since: lv.local, w: fade };
      } else hit = clipAt(tr, t, bpm);
      out.active.set(tr.id, hit?.clip.id ?? null);
      const scale = tr.intensity * show.intensity;
      const lanes = this.laneValues(tr.lanes, t, hit);
      this.track(out, tr, hit, lanes, scale, bpm, t);
    }
    return out;
  }

  /** Track lanes at show time, then clip lanes at clip time (a clip lane wins for the same parameter). */
  private laneValues(trackLanes: readonly AutomationLane[], t: number, hit: Hit | null): Map<AutoParam, number | string> {
    const m = new Map<AutoParam, number | string>();
    for (const l of trackLanes) {
      const v = sampleLane(l, t);
      if (v !== null) m.set(l.param, v);
    }
    if (hit) {
      for (const l of hit.clip.lanes) {
        const v = sampleLane(l, hit.since);
        if (v !== null) m.set(l.param, v);
      }
    }
    return m;
  }

  private look(out: ShowFrame, id: string, trackId: string): FixtureShowLook {
    let l = out.looks.get(id);
    if (!l) out.looks.set(id, (l = { fx: [], tracks: [] }));
    if (l.tracks[l.tracks.length - 1] !== trackId) l.tracks.push(trackId);
    return l;
  }

  private track(out: ShowFrame, tr: LightingTrack, hit: Hit | null, lanes: Map<AutoParam, number | string>, scale: number, bpm: number, t: number): void {
    const ids = this.env.resolve(tr.target);
    const flash = this.env.flashingDisabled();
    // Side-effect automation (reactive / Director) is reported, never applied here.
    const d = hit?.clip.data;
    const values: SideEffect["values"] = [];
    const side = (l: AutomationLane, t: number, fallbackMapping: string | null) => {
      const meta = autoParamMeta(l.param);
      if (meta?.cls !== "reactive" && meta?.cls !== "director") return;
      const v = sampleLane(l, t);
      if (typeof v === "number") values.push({ param: l.param, v, mappingId: l.mappingId ?? fallbackMapping });
    };
    const clipMapping = d?.kind === "reactive" ? d.mappingId : null;
    for (const l of tr.lanes) side(l, t, clipMapping);
    if (hit) for (const l of hit.clip.lanes) side(l, hit.since, clipMapping);
    if ((d && (d.kind === "reactive" || d.kind === "director")) || values.length) out.side.push({ trackId: tr.id, clip: d && (d.kind === "reactive" || d.kind === "director") ? hit!.clip : null, values });

    const fxMod = {
      intensity: typeof lanes.get("fx.intensity") === "number" ? (lanes.get("fx.intensity") as number) : null,
      speed: typeof lanes.get("fx.speed") === "number" ? 2 ** (((lanes.get("fx.speed") as number) - 0.5) * 4) : 1,
      spread: typeof lanes.get("fx.spread") === "number" ? (lanes.get("fx.spread") as number) : null,
      phase: typeof lanes.get("fx.phase") === "number" ? (lanes.get("fx.phase") as number) : null,
      size: typeof lanes.get("move.size") === "number" ? (lanes.get("move.size") as number) : null,
    };
    const mod = (s: EffectSettings): EffectSettings => {
      const o: EffectSettings = { ...s };
      if (fxMod.intensity !== null) o.intensity = fxMod.intensity;
      if (fxMod.spread !== null) o.spread = fxMod.spread;
      if (fxMod.phase !== null) o.phase = fxMod.phase;
      if (fxMod.speed !== 1) o.speed = { ...s.speed, value: s.speed.value / fxMod.speed };
      if (fxMod.size !== null) o.movement = { ...s.movement, ampPan: fxMod.size, ampTilt: fxMod.size };
      return o;
    };
    const addFx = (fids: readonly string[], type: EffectType, s: EffectSettings, beats: number, w: number) => {
      const ms = mod(s);
      const ph = effectPhaseAt(type, ms, beats, bpm, flash);
      fids.forEach((id, i) => this.look(out, id, tr.id).fx.push({ type, settings: ms, i, n: fids.length, cycles: ph.cycles, elapsed: ph.elapsed, w: w * Math.min(1, scale) }));
    };

    if (hit && d) {
      const w = hit.w;
      switch (d.kind) {
        case "scene": {
          const sc = this.env.scene(d.sceneId);
          if (!sc) break;
          const allow = ids.length ? new Set(ids) : null;
          for (const [fid, sl] of Object.entries(sc.looks)) {
            if (allow && !allow.has(fid)) continue;
            const l = this.look(out, fid, tr.id);
            if (sl.dimmer !== undefined) l.dimmer = over(l.dimmer, sl.dimmer * scale, w);
            if (sl.colour) l.colour = overColour(l.colour, sl.colour, w);
            if (sl.params) for (const [p, v] of Object.entries(sl.params)) if (typeof v === "number") (l.params ??= {})[p as ParamId] = over(l.params?.[p as ParamId], v, w);
            if (sl.options) for (const [p, v] of Object.entries(sl.options)) if (typeof v === "string") (l.options ??= {})[p as ParamId] = overOption(l.options?.[p as ParamId], v, w);
          }
          for (const fx of sc.fx ?? []) {
            const tg = (fx.targets ?? []).filter((x) => !allow || allow.has(x));
            if (tg.length) addFx(tg, fx.type, fx.settings, hit.local, w);
          }
          break;
        }
        case "effect": {
          const pre = d.presetId ? this.env.effectPreset(d.presetId) : undefined;
          const type = pre?.type ?? d.type;
          if (!type || !isEffectType(type) || !ids.length) break;
          addFx(ids, type, { ...effectSettings(type, pre?.settings), ...d.settings, speed: d.settings.speed ?? pre?.settings.speed ?? effectSettings(type).speed } as EffectSettings, hit.local, w);
          break;
        }
        case "pattern": {
          const p = this.env.pattern(d.patternId);
          if (!p) break;
          const lanesOut = evaluatePattern(p, hit.local, bpm, d.speed, this.laneOut);
          for (let li = 0; li < lanesOut.length; li++) {
            const lo = lanesOut[li];
            const lane = p.lanes[li];
            // A lane drives only its own groups / fixtures; a lane with none drives nothing.
            const lt = this.env.resolve(lane.target);
            if (!lt.length) continue;
            if (!lo.on) {
              // Dark rest: brightness 0, the lane's own colour kept (a manual brightness override still shows it).
              if (lo.rest === "dark") {
                for (const id of lt) {
                  const l = this.look(out, id, tr.id);
                  l.dimmer = over(l.dimmer, 0, w);
                  if (lane.lightColour) l.colour = overColour(l.colour, lane.lightColour, w);
                }
              }
              continue;
            }
            const level = lo.level * d.intensity * scale;
            for (const id of lt) {
              const l = this.look(out, id, tr.id);
              l.dimmer = over(l.dimmer, level, w);
              if (lo.colour) l.colour = overColour(l.colour, lo.colour, w);
              if (lo.param) {
                if (typeof lo.param.value === "number" && CONT_PARAMS.has(lo.param.id)) (l.params ??= {})[lo.param.id] = over(l.params?.[lo.param.id], lo.param.value, w);
                else if (typeof lo.param.value === "string") (l.options ??= {})[lo.param.id] = overOption(l.options?.[lo.param.id], lo.param.value, w);
              }
            }
            if (lo.scene) {
              const sc = this.env.scene(lo.scene);
              if (sc) {
                const allow = new Set(lt);
                for (const [fid, sl] of Object.entries(sc.looks)) {
                  if (!allow.has(fid)) continue;
                  const l = this.look(out, fid, tr.id);
                  if (sl.colour) l.colour = overColour(l.colour, sl.colour, w);
                  if (sl.params) for (const [pp, v] of Object.entries(sl.params)) if (typeof v === "number") (l.params ??= {})[pp as ParamId] = over(l.params?.[pp as ParamId], v, w);
                  if (sl.options) for (const [pp, v] of Object.entries(sl.options)) if (typeof v === "string") (l.options ??= {})[pp as ParamId] = overOption(l.options?.[pp as ParamId], v, w);
                }
              }
            }
            if (lo.effect) addFx(lt, lo.effect, effectSettings(lo.effect), hit.local, w * lo.level);
          }
          break;
        }
        case "colour": {
          if (!d.colour) break;
          for (const id of ids) {
            const l = this.look(out, id, tr.id);
            l.colour = overColour(l.colour, d.colour, w);
          }
          break;
        }
        case "brightness": {
          const x = hit.clip.length > 0 ? Math.min(1, Math.max(0, hit.since / hit.clip.length)) : 1;
          const v = (d.from + (d.to - d.from) * (d.curve === "hold" ? 0 : ease(d.curve, x))) * scale;
          for (const id of ids) {
            const l = this.look(out, id, tr.id);
            l.dimmer = over(l.dimmer, v, w);
          }
          break;
        }
        case "movement": {
          const pp = d.positionPresetId ? this.env.positionPreset(d.positionPresetId) : undefined;
          if (pp) {
            for (const id of ids) {
              const pos = pp.positions[id];
              if (!pos) continue;
              const l = this.look(out, id, tr.id);
              (l.params ??= {}).pan = over(l.params.pan, pos.u, w);
              l.params.tilt = over(l.params.tilt, pos.v, w);
            }
          }
          if (d.effect && ids.length) {
            const base = effectSettings(d.effect);
            const centre = pp && ids.length ? avgPos(pp, ids) : null;
            addFx(ids, d.effect, { ...base, movement: { ...base.movement, ampPan: d.size, ampTilt: d.size, ...(centre ? { centrePan: centre.u, centreTilt: centre.v } : {}) } }, hit.local, w);
          }
          break;
        }
        case "parameter": {
          for (const id of ids) {
            const l = this.look(out, id, tr.id);
            if (d.param === "dimmer" && typeof d.value === "number") l.dimmer = over(l.dimmer, d.value * scale, w);
            else if (typeof d.value === "number" && CONT_PARAMS.has(d.param)) (l.params ??= {})[d.param] = over(l.params?.[d.param], d.value, w);
            else if (typeof d.value === "string") (l.options ??= {})[d.param] = overOption(l.options?.[d.param], d.value, w);
          }
          break;
        }
        default:
          break;
      }
    }

    // Lanes (look parameters) on the track's target.
    if (!ids.length) return;
    for (const [p, v] of lanes) {
      const meta = autoParamMeta(p);
      if (!meta || meta.cls === "reactive" || meta.cls === "director" || meta.cls === "effect" || p === "move.size") continue;
      const w = hit?.clip.lanes.some((l) => l.param === p) ? hit.w : 1;
      for (const id of ids) {
        const l = this.look(out, id, tr.id);
        if (p === "dimmer" && typeof v === "number") l.dimmer = over(l.dimmer, v * scale, w);
        else if (p === "colour" && typeof v === "string") l.colour = overColour(l.colour, v, w);
        else if ((p === "red" || p === "green" || p === "blue") && typeof v === "number") {
          const k = p === "red" ? "r" : p === "green" ? "g" : "b";
          (l.rgb ??= {})[k] = over(l.rgb?.[k], v, w);
        } else if (meta.kind === "option" && typeof v === "string" && meta.param) (l.options ??= {})[meta.param] = overOption(l.options?.[meta.param], v, w);
        else if (typeof v === "number" && meta.param) (l.params ??= {})[meta.param] = over(l.params?.[meta.param], v, w);
      }
    }
  }
}

function avgPos(pp: PositionPreset, ids: readonly string[]): { u: number; v: number } | null {
  let u = 0;
  let v = 0;
  let n = 0;
  for (const id of ids) {
    const p = pp.positions[id];
    if (p) {
      u += p.u;
      v += p.v;
      n++;
    }
  }
  return n ? { u: u / n, v: v / n } : null;
}

/** Compose a value over what lower tracks contributed (porter-duff "over" on a scalar). */
export function over(prev: Weighted<number> | undefined, v: number, w: number): Weighted<number> {
  const k = Math.max(0, Math.min(1, w));
  if (!prev) return { v, w: k };
  return { v: prev.v + (v - prev.v) * k, w: prev.w + (1 - prev.w) * k };
}

const hexMix = (a: string, b: string, k: number): string => {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) + (((pb >> s) & 255) - ((pa >> s) & 255)) * k);
  return "#" + [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("");
};

export function overColour(prev: Weighted<string> | undefined, v: string, w: number): Weighted<string> {
  const k = Math.max(0, Math.min(1, w));
  if (!prev) return { v, w: k };
  return { v: k >= 1 ? v : hexMix(prev.v, v, k), w: prev.w + (1 - prev.w) * k };
}

export function overOption(prev: Weighted<string> | undefined, v: string, w: number): Weighted<string> {
  // Discrete: switch, never blend — the stronger contribution (≥ ½) takes the slot.
  if (w >= 0.5 || !prev) return { v, w: Math.max(prev?.w ?? 0, w) };
  return prev;
}
