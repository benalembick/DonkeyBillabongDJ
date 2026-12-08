/**
 * Lighting performance recordings → show tracks (Phase L4C). PURE: the recording itself is never changed, so
 * re-quantising (or changing the timing source) just rebuilds the generated tracks from the original actions.
 *
 * A recording holds SEMANTIC actions (looks the performer set, scenes, effects, FX changes, reactive mapping and
 * Director changes, markers) with musical timestamps — never DMX values, output arming, blackout or safety
 * settings. Conversion:
 *  - looks → per-fixture segments (each fixture has at most one recorded look at a time), grouped into
 *    automation clips on one track per fixture set (a look's fade becomes the clip's fade-in);
 *  - scenes → scene clips on a "Recorded scenes" track (lowest priority: looks set after a scene compose over it);
 *  - effects → effect clips from start to stop (momentary durations kept), FX fader moves → clip lanes;
 *  - reactive mapping / Director changes → reactive / Director clips (recipe: replay keeps reacting to the
 *    current music, so it can differ when the analysis differs — documented);
 *  - resolved capture (optional) → per-fixture brightness / colour lanes, already simplified.
 */
import { BEATS_PER_BAR, LIMITS, type AutomationLane, type ClipData, type Keyframe, type LightingClip, type LightingPerformanceRecording, type LightingTrack, type RecordQuantise, type RecordedAction, type ShowMarker } from "./types";
import { newAutoLane, newClip, newShowId, newTrack, splitClip, target as mkTarget } from "./model";
import { effectDef, type EffectSettings, type EffectType } from "../performance/effects";
import type { DirectorMode } from "../intelligence/types";
import type { ParamId } from "../performance/parameters";
import { isAutoParam } from "./types";

export interface ConvertOptions {
  quantise: RecordQuantise;
  /** Beats per step for "step" quantise. */
  stepBeats: number;
  /** Which time to place actions at: when they executed (default), were asked for, or their quantise boundary. */
  timing: "executed" | "requested" | "scheduled";
  /** Tracks still allowed in the show. */
  maxTracks: number;
  /** Index used for the first generated track's colour. */
  colourIndex?: number;
  /** Use resolved samples (when the recording has them) instead of recorded looks / scenes. */
  resolved?: boolean;
}

export interface ConvertResult {
  tracks: LightingTrack[];
  markers: ShowMarker[];
  /** Clips / tracks left out because a limit was reached. */
  dropped: number;
}

export interface RecordedLook {
  colour?: string;
  dimmer?: number;
  params?: Partial<Record<ParamId, number>>;
  options?: Partial<Record<ParamId, string>>;
}

const EPS = 1e-6;

/** Non-destructive quantise of one time (beats). */
export function quantiseBeat(t: number, q: RecordQuantise, stepBeats = 0.25): number {
  const unit = q === "beat" ? 1 : q === "bar" ? BEATS_PER_BAR : q === "step" ? Math.max(1 / 64, stepBeats) : 0;
  return unit > 0 ? Math.round(t / unit) * unit : t;
}

/** Where an action lands on the show timeline. */
export function actionTime(a: RecordedAction, o: Pick<ConvertOptions, "quantise" | "stepBeats" | "timing">): number {
  const t = o.timing === "requested" ? a.requested : o.timing === "scheduled" ? (a.scheduled ?? a.at) : a.at;
  return Math.max(0, quantiseBeat(t, o.quantise, o.stepBeats));
}

const lookKey = (l: RecordedLook) => JSON.stringify([l.colour ?? null, l.dimmer === undefined ? null : Math.round(l.dimmer * 1000), l.params ?? null, l.options ?? null]);

interface Seg<T> {
  start: number;
  end: number;
  value: T;
  fadeMs: number;
}

/** The recorded look as automation lanes (hold keyframes at the clip start). */
function lookLanes(l: RecordedLook): AutomationLane[] {
  const lanes: AutomationLane[] = [];
  if (l.dimmer !== undefined) lanes.push(newAutoLane("dimmer", [{ t: 0, v: l.dimmer, interp: "hold" }]));
  if (l.colour) lanes.push(newAutoLane("colour", [{ t: 0, v: l.colour, interp: "hold" }]));
  for (const [p, v] of Object.entries(l.params ?? {})) if (typeof v === "number" && isAutoParam(p)) lanes.push(newAutoLane(p, [{ t: 0, v, interp: "hold" }]));
  for (const [p, v] of Object.entries(l.options ?? {})) if (typeof v === "string" && isAutoParam(p)) lanes.push(newAutoLane(p, [{ t: 0, v, interp: "hold" }]));
  return lanes.slice(0, LIMITS.lanesPerTrack);
}

const drivesOverlap = (a: EffectType, b: EffectType) => {
  const da = effectDef(a)?.drives ?? {};
  const db = effectDef(b)?.drives ?? {};
  return (Object.keys(da) as (keyof typeof da)[]).some((k) => da[k] && db[k]);
};

/** FX settings that map onto clip lanes (the rest split the clip). */
function fxLaneValues(base: EffectSettings, s: EffectSettings): Map<"fx.intensity" | "fx.spread" | "fx.phase" | "fx.speed" | "move.size", number> | null {
  const m = new Map<"fx.intensity" | "fx.spread" | "fx.phase" | "fx.speed" | "move.size", number>();
  // Only intensity / spread / phase / speed / size can be lanes; any other difference needs a new clip.
  const same = (k: keyof EffectSettings) => JSON.stringify(base[k]) === JSON.stringify(s[k]);
  for (const k of Object.keys(s) as (keyof EffectSettings)[]) {
    if (k === "intensity" || k === "spread" || k === "phase" || k === "speed" || k === "movement") continue;
    if (!same(k)) return null;
  }
  if (s.speed.unit !== base.speed.unit) return null;
  const { ampPan, ampTilt, ...restMove } = s.movement;
  const { ampPan: bp, ampTilt: bt, ...restBase } = base.movement;
  if (JSON.stringify(restMove) !== JSON.stringify(restBase)) return null;
  if (Math.abs(ampPan - ampTilt) > 1e-6 && (Math.abs(ampPan - bp) > 1e-6 || Math.abs(ampTilt - bt) > 1e-6)) return null;
  m.set("fx.intensity", s.intensity);
  m.set("fx.spread", s.spread);
  m.set("fx.phase", s.phase);
  // Lane speed v → factor 2^((v − ½)·4): the clip's speed divided by it (¼× … 4×).
  const factor = base.speed.value / Math.max(1e-6, s.speed.value);
  const v = 0.5 + Math.log2(factor) / 4;
  if (v < -1e-6 || v > 1 + 1e-6) return null;
  m.set("fx.speed", Math.max(0, Math.min(1, v)));
  if (Math.abs(ampPan - bp) > 1e-6) m.set("move.size", ampPan);
  return m;
}

/** Build tracks from a recording (pure; nothing in the recording changes). */
export function recordingToTracks(rec: LightingPerformanceRecording, o: ConvertOptions): ConvertResult {
  const actions = rec.actions.map((a, i) => ({ a, t: actionTime(a, o), i })).sort((x, y) => x.t - y.t || x.i - y.i);
  const end = Math.max(rec.to, ...actions.map((x) => x.t + 1 / 16));
  const useResolved = !!o.resolved && !!rec.resolved && Object.keys(rec.resolved).length > 0;

  // ── per-fixture looks ──
  const lookSegs: { fid: string; seg: Seg<RecordedLook> }[] = [];
  const curLook = new Map<string, { since: number; look: RecordedLook; fadeMs: number }>();
  const closeLook = (fid: string, t: number) => {
    const c = curLook.get(fid);
    if (!c) return;
    if (t - c.since > EPS) lookSegs.push({ fid, seg: { start: c.since, end: t, value: c.look, fadeMs: c.fadeMs } });
    curLook.delete(fid);
  };
  // ── scenes ──
  const sceneSegs: Seg<string>[] = [];
  let curScene: { since: number; id: string; fadeMs: number } | null = null;
  const closeScene = (t: number) => {
    if (curScene && t - curScene.since > EPS) sceneSegs.push({ start: curScene.since, end: t, value: curScene.id, fadeMs: curScene.fadeMs });
    curScene = null;
  };
  // ── effects ──
  interface FxRun {
    since: number;
    type: EffectType;
    fixtures: string[];
    settings: EffectSettings;
    base: EffectSettings;
    mode: string;
    presetId: string | null;
    keys: { t: number; values: Map<string, number> }[];
  }
  const fxSegs: Seg<FxRun>[] = [];
  const curFx = new Map<string, FxRun>();
  const closeFx = (id: string, t: number) => {
    const r = curFx.get(id);
    if (!r) return;
    if (t - r.since > EPS) fxSegs.push({ start: r.since, end: t, value: r, fadeMs: r.base.fadeInMs });
    curFx.delete(id);
  };
  // ── reactive / Director ──
  const rxSegs = new Map<string, Seg<{ enabled: boolean; depth: number }>[]>();
  const curRx = new Map<string, { since: number; enabled: boolean; depth: number }>();
  const closeRx = (id: string, t: number) => {
    const c = curRx.get(id);
    if (!c) return;
    if (t - c.since > EPS) {
      const list = rxSegs.get(id) ?? [];
      list.push({ start: c.since, end: t, value: { enabled: c.enabled, depth: c.depth }, fadeMs: 0 });
      rxSegs.set(id, list);
    }
    curRx.delete(id);
  };
  const dirSegs: Seg<{ style: string | null; mode: DirectorMode | null; energyBias: number | null }>[] = [];
  type DirState = { since: number; style: string | null; mode: DirectorMode | null; energyBias: number | null };
  let curDir: DirState | null = null;
  const markers: ShowMarker[] = [];

  for (const { a, t } of actions) {
    const d = a.data;
    switch (a.kind) {
      case "look": {
        if (useResolved) break;
        const looks = (d.looks ?? {}) as Record<string, RecordedLook>;
        const fadeMs = typeof d.fadeMs === "number" ? d.fadeMs : 0;
        for (const [fid, look] of Object.entries(looks)) {
          closeLook(fid, t);
          curLook.set(fid, { since: t, look, fadeMs });
        }
        break;
      }
      case "scene": {
        if (useResolved) break;
        if (typeof d.sceneId !== "string") break;
        closeScene(t);
        // The scene replaces the looks recorded on its fixtures before it.
        for (const fid of a.fixtures) closeLook(fid, t);
        curScene = { since: t, id: d.sceneId, fadeMs: typeof d.fadeMs === "number" ? d.fadeMs : 0 };
        break;
      }
      case "override": {
        // Release: the fixtures go back to what's underneath (all = everything the recording drives).
        const ids = a.fixtures.length ? a.fixtures : [...curLook.keys()];
        for (const fid of ids) closeLook(fid, t);
        if (!a.fixtures.length) {
          closeScene(t);
          for (const id of [...curFx.keys()]) closeFx(id, t);
        } else {
          const gone = new Set(a.fixtures);
          for (const [id, r] of [...curFx]) if (r.fixtures.every((f) => gone.has(f))) closeFx(id, t);
        }
        break;
      }
      case "effectStart": {
        const id = typeof d.effectId === "string" ? d.effectId : newShowId("fx");
        const type = d.type as EffectType;
        if (!effectDef(type)) break;
        const settings = d.settings as EffectSettings;
        if (d.mode !== "momentary") {
          // A latched effect replaces older latched effects driving the same thing on the same fixtures.
          const mine = new Set(a.fixtures);
          for (const [oid, r] of [...curFx]) if (r.mode !== "momentary" && drivesOverlap(r.type, type) && r.fixtures.every((f) => mine.has(f))) closeFx(oid, t);
        }
        curFx.set(id, { since: t, type, fixtures: a.fixtures, settings, base: settings, mode: String(d.mode ?? "latched"), presetId: typeof d.presetId === "string" ? d.presetId : null, keys: [] });
        break;
      }
      case "effectStop": {
        for (const id of (d.effectIds as string[] | undefined) ?? []) closeFx(id, t);
        break;
      }
      case "fx": {
        const id = d.effectId as string;
        const r = curFx.get(id);
        if (!r) break;
        const s = d.settings as EffectSettings;
        const lanes = fxLaneValues(r.base, s);
        if (lanes) r.keys.push({ t: t - r.since, values: lanes });
        else {
          // A change lanes can't carry: a new clip continues the effect with the new settings.
          closeFx(id, t);
          curFx.set(id, { ...r, since: t, settings: s, base: s, keys: [] });
        }
        r.settings = s;
        break;
      }
      case "reactive": {
        const id = d.mappingId;
        if (typeof id !== "string") break;
        closeRx(id, t);
        curRx.set(id, { since: t, enabled: d.enabled !== false, depth: typeof d.depth === "number" ? d.depth : 1 });
        break;
      }
      case "director": {
        const prev = curDir as DirState | null;
        if (prev && t - prev.since > EPS) dirSegs.push({ start: prev.since, end: t, value: { style: prev.style, mode: prev.mode, energyBias: prev.energyBias }, fadeMs: 0 });
        curDir = {
          since: t,
          style: typeof d.style === "string" ? d.style : (prev?.style ?? null),
          mode: typeof d.mode === "string" ? (d.mode as DirectorMode) : (prev?.mode ?? null),
          energyBias: typeof d.energyBias === "number" ? d.energyBias : (prev?.energyBias ?? null),
        };
        break;
      }
      case "marker": {
        if (markers.length < LIMITS.markers) markers.push({ id: newShowId("mk"), t, label: typeof d.label === "string" ? d.label : "Marker", section: null, source: "show" });
        break;
      }
    }
  }
  for (const fid of [...curLook.keys()]) closeLook(fid, end);
  closeScene(end);
  for (const id of [...curFx.keys()]) closeFx(id, end);
  for (const id of [...curRx.keys()]) closeRx(id, end);
  const lastDir = curDir as DirState | null;
  if (lastDir && end - lastDir.since > EPS) dirSegs.push({ start: lastDir.since, end, value: { style: lastDir.style, mode: lastDir.mode, energyBias: lastDir.energyBias }, fadeMs: 0 });

  // ── tracks ──
  const tracks: LightingTrack[] = [];
  let dropped = 0;
  let colour = o.colourIndex ?? 0;
  // Over the track allowance: the caller counts the clips it couldn't place.
  const addTrack = (over: Partial<LightingTrack>): LightingTrack | null => {
    if (tracks.length >= o.maxTracks) return null;
    const tr = newTrack(colour++, { ...over });
    tracks.push(tr);
    return tr;
  };
  const push = (tr: LightingTrack, c: LightingClip) => {
    if (tr.clips.length >= LIMITS.clipsPerTrack) {
      dropped++;
      return;
    }
    tr.clips.push(c);
  };
  const tag = { fromRecording: rec.id };

  // Scenes first (lowest priority), then looks, effects, reactive, Director.
  if (sceneSegs.length) {
    const tr = addTrack({ name: "Recorded scenes", kind: "scene", target: mkTarget(["all"]) });
    if (tr) for (const s of sceneSegs) push(tr, newClip("scene", s.start, s.end - s.start, { ...tag, name: "Scene", data: { kind: "scene", sceneId: s.value }, end: "release", fadeInMs: s.fadeMs }));
    else dropped += sceneSegs.length;
  }

  if (useResolved) {
    for (const [key, lanes] of Object.entries(rec.resolved!)) {
      const fid = key.startsWith("fixture:") ? key.slice(8) : key;
      const tr = addTrack({ name: `Resolved ${fid}`, kind: "fixture", target: mkTarget([], [fid]) });
      if (!tr) {
        dropped++;
        continue;
      }
      // One automation clip spans the recording; its lanes (clip time) carry the samples, so nothing outlives it.
      const clipLanes = lanes.map((l) => ({ ...l, id: newShowId("lane"), keyframes: l.keyframes.map((k) => ({ ...k, t: Math.max(0, k.t - rec.from) })) }));
      push(tr, newClip("automation", rec.from, Math.max(1 / 16, end - rec.from), { ...tag, name: "Resolved", data: { kind: "automation" }, lanes: clipLanes, end: "release" }));
    }
  } else {
    // Group simultaneous identical looks into one clip per fixture set.
    const groups = new Map<string, { start: number; end: number; look: RecordedLook; fadeMs: number; fids: string[] }>();
    for (const { fid, seg } of lookSegs) {
      const k = `${seg.start}|${seg.end}|${lookKey(seg.value)}|${seg.fadeMs}`;
      const g = groups.get(k);
      if (g) g.fids.push(fid);
      else groups.set(k, { start: seg.start, end: seg.end, look: seg.value, fadeMs: seg.fadeMs, fids: [fid] });
    }
    const bySet = new Map<string, LightingTrack | null>();
    for (const g of [...groups.values()].sort((a, b) => a.start - b.start)) {
      const setKey = [...g.fids].sort().join(",");
      let tr = bySet.get(setKey);
      if (tr === undefined) {
        tr = addTrack({ name: g.fids.length === 1 ? `Recorded look (${g.fids[0]})` : `Recorded looks (${g.fids.length} fixtures)`, kind: g.fids.length === 1 ? "fixture" : "group", target: mkTarget([], [...g.fids].sort()) });
        bySet.set(setKey, tr);
      }
      if (!tr) {
        dropped++;
        continue;
      }
      push(tr, newClip("automation", g.start, g.end - g.start, { ...tag, name: "Look", colour: g.look.colour ?? "#c0c0c0", data: { kind: "automation" }, lanes: lookLanes(g.look), end: "release", fadeInMs: g.fadeMs }));
    }
  }

  // Effects: one track per fixture set; overlapping effects on the same set get their own tracks.
  const fxTracks = new Map<string, LightingTrack[]>();
  for (const s of fxSegs.sort((a, b) => a.start - b.start)) {
    const r = s.value;
    const setKey = [...r.fixtures].sort().join(",");
    const list = fxTracks.get(setKey) ?? [];
    let tr = list.find((x) => {
      const last = x.clips[x.clips.length - 1];
      return !last || last.start + last.length <= s.start + EPS;
    });
    if (!tr) {
      const made = addTrack({ name: `Recorded effect (${r.fixtures.length} fixture${r.fixtures.length === 1 ? "" : "s"})`, kind: "effect", target: mkTarget([], [...r.fixtures].sort()) });
      if (!made) {
        dropped++;
        continue;
      }
      tr = made;
      list.push(tr);
      fxTracks.set(setKey, list);
    }
    const lanes: AutomationLane[] = [];
    if (r.keys.length) {
      const byParam = new Map<string, Keyframe[]>();
      for (const k of r.keys) for (const [p, v] of k.values) (byParam.get(p) ?? byParam.set(p, []).get(p)!).push({ t: k.t, v, interp: "hold" });
      for (const [p, ks] of byParam) {
        if (!isAutoParam(p)) continue;
        const start = p === "fx.speed" ? 0.5 : p === "fx.intensity" ? r.base.intensity : p === "fx.spread" ? r.base.spread : p === "fx.phase" ? r.base.phase : r.base.movement.ampPan;
        lanes.push(newAutoLane(p, [{ t: 0, v: start, interp: "hold" }, ...ks]));
      }
    }
    const data: ClipData = { kind: "effect", type: r.type, presetId: r.presetId, settings: r.base };
    const fadeOut = r.base.fadeOutMs > 0;
    push(tr, newClip("effect", s.start, s.end - s.start, { ...tag, name: effectDef(r.type)?.label ?? "Effect", data, lanes, end: fadeOut ? "fadeOut" : "release", fadeInMs: r.base.fadeInMs, fadeOutMs: r.base.fadeOutMs }));
  }

  for (const [mappingId, segs] of rxSegs) {
    const tr = addTrack({ name: "Recorded reactive mapping", kind: "reactive", target: mkTarget() });
    if (!tr) {
      dropped += segs.length;
      continue;
    }
    for (const s of segs) push(tr, newClip("reactive", s.start, s.end - s.start, { ...tag, name: s.value.enabled ? "Reactive on" : "Reactive off", data: { kind: "reactive", mappingId, enable: s.value.enabled, depth: s.value.depth }, end: "release" }));
  }

  if (dirSegs.length) {
    const tr = addTrack({ name: "Recorded Director", kind: "director", target: mkTarget() });
    if (!tr) dropped += dirSegs.length;
    else for (const s of dirSegs) push(tr, newClip("director", s.start, s.end - s.start, { ...tag, name: "Director", data: { kind: "director", style: s.value.style, mode: s.value.mode, energyBias: s.value.energyBias }, end: "release" }));
  }

  // Later tracks win where they overlap: priorities follow creation order.
  tracks.forEach((t, i) => (t.priority = i));
  return { tracks, markers, dropped };
}

/** Trim (or remove) clips overlapping [from, to) on a track — the explicit region a Replace recording overwrites. */
export function clearRegion(track: LightingTrack, from: number, to: number): LightingTrack {
  if (to <= from) return track;
  const clips: LightingClip[] = [];
  let changed = false;
  for (const c of track.clips) {
    const e = c.start + c.length;
    if (e <= from + EPS || c.start >= to - EPS) {
      clips.push(c);
      continue;
    }
    changed = true;
    // Keep the parts outside the region (split keeps clip automation in shape).
    let rest: LightingClip | null = c;
    if (c.start < from - EPS) {
      const parts = splitClip(c, from);
      if (parts) {
        clips.push(parts[0]);
        rest = parts[1];
      }
    }
    if (rest && rest.start + rest.length > to + EPS) {
      const parts = rest.start < to - EPS ? splitClip(rest, to) : null;
      if (parts) clips.push(parts[1]);
    }
  }
  if (!changed) return track;
  return { ...track, clips };
}
