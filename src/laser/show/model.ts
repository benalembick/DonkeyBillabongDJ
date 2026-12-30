/**
 * Song show model (LS3A). A show = a track association + lanes + effect CLIPS on a timeline + markers + blackout regions.
 * Clips keep an immutable SNAPSHOT of the effect they were made from, so editing a reusable effect never silently changes a prepared show
 * (the show reports "newer version available" and the operator updates a clip on purpose).
 * Hardware-independent and versioned; evaluation (evaluator.ts) is pure; nothing here can produce output.
 */
import { migrateEffect, type EffectDoc, type LoopMode, type ParamId, PARAM_IDS, coerceValue } from "../effects/model";
import type { ProfileRef } from "../profile";

export const SHOW_SCHEMA = 1;
export const SHOW_LIMITS = { lanes: 16, clips: 2000, markers: 500, blackouts: 200, name: 80, groups: 16, groupMembers: 32 };

export type GridSourceName = "library" | "library-manual" | "tracer" | "tracer-manual" | "manual-bpm" | "none";
export interface TrackAssociation {
  ref: string;
  /** Content hash of the audio (the library's track id) — the identity. Titles never identify audio. */
  trackId: string | null;
  title: string;
  artist: string;
  durationSec: number;
  bpm: number | null;
  firstBeat: number;
  gridSource: GridSourceName;
  analysisVersion: string;
}
export type ClipUnit = "time" | "beats";
export interface Clip {
  id: string;
  laneId: string;
  effectId: string;
  /** The library revision the snapshot was taken from. */
  effectRevision: number;
  snapshot: EffectDoc;
  /** In `unit`: seconds, or beats from the show's first beat. */
  unit: ClipUnit;
  start: number;
  duration: number;
  /** Supported per-clip overrides: replace the effect's static (base) values. */
  overrides: Partial<Record<ParamId, number | string | boolean>>;
  loop: LoopMode | null;
  muted: boolean;
  label: string;
}
/**
 * Lane target (LS3B): "all" (every laser), `group:<groupId>` or `fixture:<patched fixture id>`. A more specific target wins over a
 * less specific one for the same fixture (fixture > group > all); equal specificity → the later lane wins. Effects are never merged.
 */
export interface Lane { id: string; name: string; target: string; muted: boolean }
/**
 * A named set of patched laser fixtures. "same": every member shows the same thing; "chase": member i is delayed by i × stepBeats
 * (reversed order when `reverse`); `mirrorAlternate` flips horizontal position and rotation on every second member.
 */
export interface FixtureGroup { id: string; name: string; fixtureIds: string[]; mode: "same" | "chase"; stepBeats: number; reverse: boolean; mirrorAlternate: boolean }
export interface ShowMarker { id: string; name: string; type: string; start: number; end: number | null }
export interface BlackoutRegion { id: string; start: number; end: number }
export type SnapMode = "off" | "beat" | "bar" | "time";
export interface ShowDoc {
  id: string;
  schema: typeof SHOW_SCHEMA;
  revision: number;
  name: string;
  description: string;
  category: string;
  tags: string[];
  favourite: boolean;
  track: TrackAssociation | null;
  /** Tempo used for beat-unit clips: copied from the track grid, or set by hand (constant tempo, 4/4). */
  tempo: { bpm: number; firstBeat: number; source: GridSourceName };
  lanes: Lane[];
  /** Fixture groups (LS3B). */
  groups: FixtureGroup[];
  clips: Clip[];
  markers: ShowMarker[];
  blackouts: BlackoutRegion[];
  loop: { enabled: boolean; start: number; end: number };
  snap: { mode: SnapMode; timeStep: number };
  profileRef: ProfileRef | null;
  source: { kind: "user" | "template" | "import"; templateId?: string };
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
}

const n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const s = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const GRID: GridSourceName[] = ["library", "library-manual", "tracer", "tracer-manual", "manual-bpm", "none"];

export function migrateClip(raw: unknown, i: number): Clip | null {
  const c = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  let snapshot: EffectDoc;
  try { snapshot = migrateEffect(c.snapshot); } catch { return null; }
  const overrides: Clip["overrides"] = {};
  if (c.overrides && typeof c.overrides === "object") for (const p of PARAM_IDS) { const raw2 = (c.overrides as Record<string, unknown>)[p]; if (raw2 !== undefined) { const v = coerceValue(p, raw2); if (v !== null) overrides[p] = v; } }
  return {
    id: s(c.id, 40) || `c${i}`, laneId: s(c.laneId, 40), effectId: s(c.effectId, 80) || snapshot.id, effectRevision: Math.max(1, Math.round(n(c.effectRevision, 1, 1e9, snapshot.revision))), snapshot,
    unit: c.unit === "time" ? "time" : "beats", start: n(c.start, 0, 1e6, 0), duration: n(c.duration, 0.01, 1e6, 4), overrides,
    loop: c.loop === "loop" || c.loop === "once" || c.loop === "pingpong" ? c.loop : null, muted: c.muted === true, label: s(c.label, 60),
  };
}

export function migrateGroups(raw: unknown): FixtureGroup[] {
  const seen = new Set<string>();
  const out: FixtureGroup[] = [];
  for (const g of (Array.isArray(raw) ? raw : []).slice(0, SHOW_LIMITS.groups)) {
    const x = (g && typeof g === "object" ? g : {}) as Record<string, unknown>;
    const id = s(x.id, 40) || `g${out.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id, name: s(x.name, 40) || `Group ${out.length + 1}`,
      fixtureIds: [...new Set((Array.isArray(x.fixtureIds) ? x.fixtureIds : []).filter((f): f is string => typeof f === "string").map((f) => f.slice(0, 80)))].slice(0, SHOW_LIMITS.groupMembers),
      mode: x.mode === "chase" ? "chase" : "same", stepBeats: n(x.stepBeats, 0, 16, 0.5), reverse: x.reverse === true, mirrorAlternate: x.mirrorAlternate === true,
    });
  }
  return out;
}

export function migrateShow(raw: unknown): ShowDoc {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) throw new Error("show without id");
  const t = r.track && typeof r.track === "object" ? (r.track as Record<string, unknown>) : null;
  const tempo = (r.tempo && typeof r.tempo === "object" ? r.tempo : {}) as Record<string, unknown>;
  const lanes: Lane[] = (Array.isArray(r.lanes) ? r.lanes : []).slice(0, SHOW_LIMITS.lanes).map((l, i) => { const x = (l && typeof l === "object" ? l : {}) as Record<string, unknown>; return { id: s(x.id, 40) || `lane${i}`, name: s(x.name, 40) || `Lane ${i + 1}`, target: s(x.target, 60) || "all", muted: x.muted === true }; });
  if (!lanes.length) lanes.push({ id: "lane1", name: "Lane 1", target: "all", muted: false });
  const ids = new Set(lanes.map((l) => l.id));
  const lp = (r.loop && typeof r.loop === "object" ? r.loop : {}) as Record<string, unknown>;
  const sn = (r.snap && typeof r.snap === "object" ? r.snap : {}) as Record<string, unknown>;
  const pr = r.profileRef as Partial<ProfileRef> | null | undefined;
  const src = (r.source && typeof r.source === "object" ? r.source : {}) as Record<string, unknown>;
  return {
    id: r.id.slice(0, 80), schema: SHOW_SCHEMA, revision: Math.max(1, Math.round(n(r.revision, 1, 1e9, 1))), name: s(r.name, SHOW_LIMITS.name) || "Untitled show", description: s(r.description, 1000), category: s(r.category, 40),
    tags: (Array.isArray(r.tags) ? r.tags : []).filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 30)).slice(0, 20), favourite: r.favourite === true,
    track: t && typeof t.ref === "string" ? { ref: t.ref.slice(0, 600), trackId: typeof t.trackId === "string" ? t.trackId.slice(0, 120) : null, title: s(t.title, 200), artist: s(t.artist, 200), durationSec: n(t.durationSec, 0, 1e5, 0), bpm: typeof t.bpm === "number" && t.bpm > 0 ? n(t.bpm, 20, 400, 120) : null, firstBeat: n(t.firstBeat, -3600, 3600, 0), gridSource: GRID.includes(t.gridSource as GridSourceName) ? (t.gridSource as GridSourceName) : "none", analysisVersion: s(t.analysisVersion, 60) } : null,
    tempo: { bpm: n(tempo.bpm, 40, 240, 120), firstBeat: n(tempo.firstBeat, -3600, 3600, 0), source: GRID.includes(tempo.source as GridSourceName) ? (tempo.source as GridSourceName) : "manual-bpm" },
    lanes, groups: migrateGroups(r.groups),
    clips: (Array.isArray(r.clips) ? r.clips : []).slice(0, SHOW_LIMITS.clips).map(migrateClip).filter((c): c is Clip => !!c).map((c) => (ids.has(c.laneId) ? c : { ...c, laneId: lanes[0].id })),
    markers: (Array.isArray(r.markers) ? r.markers : []).slice(0, SHOW_LIMITS.markers).map((m, i): ShowMarker => { const x = (m && typeof m === "object" ? m : {}) as Record<string, unknown>; return { id: s(x.id, 40) || `m${i}`, name: s(x.name, 60), type: s(x.type, 30) || "custom", start: n(x.start, 0, 1e5, 0), end: typeof x.end === "number" ? n(x.end, 0, 1e5, 0) : null }; }),
    blackouts: (Array.isArray(r.blackouts) ? r.blackouts : []).slice(0, SHOW_LIMITS.blackouts).map((b, i): BlackoutRegion => { const x = (b && typeof b === "object" ? b : {}) as Record<string, unknown>; const a = n(x.start, 0, 1e5, 0); return { id: s(x.id, 40) || `b${i}`, start: a, end: Math.max(a + 0.01, n(x.end, 0, 1e5, a + 1)) }; }),
    loop: { enabled: lp.enabled === true, start: n(lp.start, 0, 1e5, 0), end: n(lp.end, 0, 1e5, 0) },
    snap: { mode: sn.mode === "off" || sn.mode === "bar" || sn.mode === "time" ? sn.mode : "beat", timeStep: n(sn.timeStep, 0.01, 60, 0.5) },
    profileRef: pr && typeof pr.id === "string" && Number.isInteger(pr.baseRevision) && Number.isInteger(pr.stateRevision) ? { id: pr.id, baseRevision: pr.baseRevision as number, stateRevision: pr.stateRevision as number } : null,
    source: { kind: src.kind === "template" || src.kind === "import" ? src.kind : "user", ...(typeof src.templateId === "string" ? { templateId: src.templateId.slice(0, 60) } : {}) },
    createdAt: Number(r.createdAt) || 0, updatedAt: Number(r.updatedAt) || 0, lastOpenedAt: Number(r.lastOpenedAt) || 0,
  };
}

export function newShow(id: string, now: number, name = "New show"): ShowDoc {
  return { id, schema: SHOW_SCHEMA, revision: 1, name, description: "", category: "", tags: [], favourite: false, track: null, tempo: { bpm: 120, firstBeat: 0, source: "manual-bpm" }, lanes: [{ id: "lane1", name: "Lane 1", target: "all", muted: false }], groups: [], clips: [], markers: [], blackouts: [], loop: { enabled: false, start: 0, end: 0 }, snap: { mode: "beat", timeStep: 0.5 }, profileRef: null, source: { kind: "user" }, createdAt: now, updatedAt: now, lastOpenedAt: 0 };
}
