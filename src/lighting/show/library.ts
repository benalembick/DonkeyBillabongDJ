/**
 * Lighting Show Library helpers (Phase L4D) — PURE functions over show data:
 *  - the versioned portable export format ("dbdj-lighting-show", schema 1);
 *  - import validation (schema, references, conflicts, group requirements, capabilities);
 *  - applying an import with the user's decisions (group / fixture remapping, missing-resource replacement,
 *    conflict handling) — existing user resources are never overwritten, nothing is enabled, loaded or armed;
 *  - missing-resource and capability reports used by the library, the remap dialog and the importer.
 *
 * Capabilities are only what the rig's fixture definitions document (checked by the caller through `CapabilityEnv`);
 * nothing here invents a capability, a channel or a patch address.
 */
import { SHOW_EXPORT_FORMAT, SHOW_SCHEMA, autoParamMeta, type ClipData, type LightingClip, type LightingPattern, type LightingShow, type LightingTrack, type ShowTarget } from "./types";
import { newShowId, sanitisePattern, sanitiseShow } from "./model";
import { effectDef, isEffectType } from "../performance/effects";
import type { EffectPreset, LightingScene } from "../performance/types";

/** A capability a track needs from its fixtures. */
export type Capability = "dimmer" | "colour" | "position" | `param:${string}`;
export const capabilityLabel = (c: Capability): string => (c === "dimmer" ? "brightness" : c === "colour" ? "colour" : c === "position" ? "movement (calibrated pan / tilt)" : c.slice(6));

export interface ResourceRef {
  kind: "scene" | "effectPreset" | "positionPreset" | "pattern" | "mapping" | "style" | "group" | "fixture";
  id: string;
  name: string | null;
  /** Where it's used ("Track 2 · Drop clip"). */
  where: string[];
}

export interface ShowExport {
  format: typeof SHOW_EXPORT_FORMAT;
  schema: number;
  app: string;
  exportedAt: string;
  shows: LightingShow[];
  patterns: LightingPattern[];
  /** Optional copies of referenced scenes and effect presets (fixture ids inside scenes are the source rig's). */
  resources: { scenes: LightingScene[]; effectPresets: EffectPreset[] };
  /** What the target rig needs: groups / fixtures the tracks drive (with their logical roles and capabilities). */
  requirements: {
    groups: { id: string; name: string | null; roles: string[]; capabilities: Capability[] }[];
    fixtures: { id: string; name: string | null; capabilities: Capability[] }[];
    references: ResourceRef[];
  };
}

/** What a track asks of its fixtures (from its clips, launcher slots and lanes). */
export function trackCapabilities(track: LightingTrack, slots: readonly LightingClip[] = []): Capability[] {
  const caps = new Set<Capability>();
  const fromData = (d: ClipData) => {
    switch (d.kind) {
      case "colour":
        if (d.colour || d.paletteId) caps.add("colour");
        break;
      case "brightness":
        caps.add("dimmer");
        break;
      case "movement":
        caps.add("position");
        break;
      case "parameter":
        caps.add(d.param === "dimmer" ? "dimmer" : `param:${d.param}`);
        break;
      case "effect": {
        const def = d.type && isEffectType(d.type) ? effectDef(d.type) : null;
        if (def?.drives.colour) caps.add("colour");
        if (def?.drives.dimmer) caps.add("dimmer");
        if (def?.drives.position) caps.add("position");
        break;
      }
      default:
        break;
    }
  };
  const fromLanes = (lanes: LightingClip["lanes"]) => {
    for (const l of lanes) {
      const meta = autoParamMeta(l.param);
      if (!meta || meta.cls === "reactive" || meta.cls === "director" || meta.cls === "effect") continue;
      if (l.param === "dimmer") caps.add("dimmer");
      else if (l.param === "colour" || l.param === "red" || l.param === "green" || l.param === "blue") caps.add("colour");
      else if (l.param === "pan" || l.param === "tilt" || l.param === "move.size") caps.add("position");
      else if (meta.param) caps.add(`param:${meta.param}`);
    }
  };
  for (const c of [...track.clips, ...slots]) {
    fromData(c.data);
    fromLanes(c.lanes);
  }
  fromLanes(track.lanes);
  return [...caps].sort();
}

/** Every resource a show refers to (by stable id), with where it's used. */
export function showReferences(show: LightingShow, patterns: readonly LightingPattern[] = []): ResourceRef[] {
  const map = new Map<string, ResourceRef>();
  const add = (kind: ResourceRef["kind"], id: string | null | undefined, where: string) => {
    if (!id) return;
    const k = `${kind}:${id}`;
    const r = map.get(k) ?? { kind, id, name: null, where: [] };
    if (r.where.length < 8 && !r.where.includes(where)) r.where.push(where);
    map.set(k, r);
  };
  const clip = (c: LightingClip, where: string) => {
    const d = c.data;
    if (d.kind === "scene") add("scene", d.sceneId, where);
    if (d.kind === "pattern") add("pattern", d.patternId, where);
    if (d.kind === "effect") add("effectPreset", d.presetId, where);
    if (d.kind === "movement") add("positionPreset", d.positionPresetId, where);
    if (d.kind === "reactive") add("mapping", d.mappingId, where);
    if (d.kind === "director") add("style", d.style, where);
    for (const l of c.lanes) add("mapping", l.mappingId, where);
  };
  for (const t of show.tracks) {
    for (const g of t.target.groups) add("group", g, t.name);
    for (const f of t.target.fixtures) add("fixture", f, t.name);
    for (const c of t.clips) clip(c, `${t.name} · ${c.name}`);
    for (const l of t.lanes) add("mapping", l.mappingId, t.name);
  }
  for (const s of show.slots) {
    const t = show.tracks.find((x) => x.id === s.trackId);
    clip(s.clip, `${t?.name ?? "Track"} · launcher row ${s.row + 1}`);
  }
  // Patterns the show uses: their lanes' targets and step scenes are needed too.
  const used = new Set([...map.values()].filter((r) => r.kind === "pattern").map((r) => r.id));
  for (const p of patterns) {
    if (!used.has(p.id)) continue;
    for (const l of p.lanes) {
      for (const g of l.target.groups) add("group", g, `Pattern ${p.name} · ${l.name}`);
      for (const f of l.target.fixtures) add("fixture", f, `Pattern ${p.name} · ${l.name}`);
      for (const st of l.steps) if (st.scene) add("scene", st.scene, `Pattern ${p.name} · ${l.name}`);
    }
  }
  return [...map.values()];
}

/** What exists on this rig (ids → names), for missing-resource checks. */
export interface ResourceEnv {
  scenes: ReadonlyMap<string, string>;
  effectPresets: ReadonlyMap<string, string>;
  positionPresets: ReadonlyMap<string, string>;
  patterns: ReadonlyMap<string, string>;
  mappings: ReadonlyMap<string, string>;
  styles: ReadonlyMap<string, string>;
  groups: ReadonlyMap<string, string>;
  fixtures: ReadonlyMap<string, string>;
}

const envMap = (env: ResourceEnv, kind: ResourceRef["kind"]): ReadonlyMap<string, string> =>
  kind === "scene" ? env.scenes : kind === "effectPreset" ? env.effectPresets : kind === "positionPreset" ? env.positionPresets : kind === "pattern" ? env.patterns : kind === "mapping" ? env.mappings : kind === "style" ? env.styles : kind === "group" ? env.groups : env.fixtures;

/** References that don't exist here (clips stay; they're flagged, never silently removed). */
export function missingResources(show: LightingShow, env: ResourceEnv, patterns: readonly LightingPattern[] = []): ResourceRef[] {
  return showReferences(show, patterns).filter((r) => !envMap(env, r.kind).has(r.id));
}

/** Build the portable export (patterns the shows use, optional scene / effect-preset copies, rig requirements). */
export function buildExport(shows: readonly LightingShow[], allPatterns: readonly LightingPattern[], env: ResourceEnv & { sceneData?: readonly LightingScene[]; presetData?: readonly EffectPreset[] }, o: { includeResources?: boolean; app?: string } = {}): ShowExport {
  const refs = new Map<string, ResourceRef>();
  for (const s of shows) for (const r of showReferences(s, allPatterns)) {
    const k = `${r.kind}:${r.id}`;
    const prev = refs.get(k);
    refs.set(k, prev ? { ...prev, where: [...prev.where, ...r.where].slice(0, 8) } : { ...r, name: envMap(env, r.kind).get(r.id) ?? null });
  }
  const patternIds = new Set([...refs.values()].filter((r) => r.kind === "pattern").map((r) => r.id));
  const patterns = allPatterns.filter((p) => patternIds.has(p.id)).map((p) => structuredClone(p));
  const groups = new Map<string, { id: string; name: string | null; roles: Set<string>; capabilities: Set<Capability> }>();
  const fixtures = new Map<string, { id: string; name: string | null; capabilities: Set<Capability> }>();
  for (const s of shows) {
    for (const t of s.tracks) {
      const caps = trackCapabilities(t, s.slots.filter((x) => x.trackId === t.id).map((x) => x.clip));
      for (const g of t.target.groups) {
        const e = groups.get(g) ?? { id: g, name: env.groups.get(g) ?? null, roles: new Set<string>(), capabilities: new Set<Capability>() };
        if (t.role) e.roles.add(t.role);
        caps.forEach((c) => e.capabilities.add(c));
        groups.set(g, e);
      }
      for (const f of t.target.fixtures) {
        const e = fixtures.get(f) ?? { id: f, name: env.fixtures.get(f) ?? null, capabilities: new Set<Capability>() };
        caps.forEach((c) => e.capabilities.add(c));
        fixtures.set(f, e);
      }
    }
  }
  for (const p of patterns) for (const l of p.lanes) for (const g of l.target.groups) if (!groups.has(g)) groups.set(g, { id: g, name: env.groups.get(g) ?? null, roles: new Set(), capabilities: new Set<Capability>(["dimmer"]) });
  const sceneIds = new Set([...refs.values()].filter((r) => r.kind === "scene").map((r) => r.id));
  const presetIds = new Set([...refs.values()].filter((r) => r.kind === "effectPreset").map((r) => r.id));
  return {
    format: SHOW_EXPORT_FORMAT,
    schema: SHOW_SCHEMA,
    app: o.app ?? "DonkeyBillabongDJ",
    exportedAt: new Date().toISOString(),
    // Runtime-only state never travels: record-arm off.
    shows: shows.map((s) => ({ ...structuredClone(s), tracks: s.tracks.map((t) => ({ ...structuredClone(t), armed: false })) })),
    patterns,
    resources: {
      scenes: o.includeResources ? (env.sceneData ?? []).filter((x) => sceneIds.has(x.id)).map((x) => structuredClone(x)) : [],
      effectPresets: o.includeResources ? (env.presetData ?? []).filter((x) => presetIds.has(x.id)).map((x) => structuredClone(x)) : [],
    },
    requirements: {
      groups: [...groups.values()].map((g) => ({ id: g.id, name: g.name, roles: [...g.roles], capabilities: [...g.capabilities].sort() })),
      fixtures: [...fixtures.values()].map((f) => ({ id: f.id, name: f.name, capabilities: [...f.capabilities].sort() })),
      references: [...refs.values()].filter((r) => r.kind !== "group" && r.kind !== "fixture"),
    },
  };
}

export interface ImportAnalysis {
  /** Schema problems (nothing can be imported when non-empty). */
  errors: string[];
  /** Notes that don't block (unknown fields dropped, values clamped…). */
  warnings: string[];
  pkg: ShowExport | null;
  shows: { id: string; name: string; conflict: "none" | "id" | "name" }[];
  patterns: { id: string; name: string; conflict: "none" | "id" }[];
  /** Groups the shows drive, with a suggested group here (same id, then same name, then a group named like a role). */
  groups: { id: string; name: string | null; roles: string[]; capabilities: Capability[]; suggestion: string | null }[];
  fixtures: { id: string; name: string | null; capabilities: Capability[]; present: boolean }[];
  /** References missing here (included copies count as present). */
  missing: (ResourceRef & { included: boolean })[];
}

/** Parse and validate an export (schema, references, conflicts). Never changes anything. */
export function analyseImport(text: string, env: ResourceEnv, existing: { shows: readonly LightingShow[]; patterns: readonly LightingPattern[] }): ImportAnalysis {
  const out: ImportAnalysis = { errors: [], warnings: [], pkg: null, shows: [], patterns: [], groups: [], fixtures: [], missing: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    out.errors.push("This file isn't valid JSON");
    return out;
  }
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o || o.format !== SHOW_EXPORT_FORMAT) {
    out.errors.push("This isn't a DonkeyBillabongDJ lighting show export");
    return out;
  }
  if (typeof o.schema !== "number" || o.schema < 1) out.errors.push("The export has no schema version");
  else if (o.schema > SHOW_SCHEMA) out.errors.push(`This export is from a newer version (schema ${o.schema}; this app reads up to ${SHOW_SCHEMA}) — update the app to import it`);
  if (!Array.isArray(o.shows) || !o.shows.length) out.errors.push("The export contains no shows");
  if (out.errors.length) return out;
  const shows = (o.shows as unknown[]).map((s) => sanitiseShow(s)).filter((s): s is LightingShow => !!s);
  if (shows.length < (o.shows as unknown[]).length) out.warnings.push(`${(o.shows as unknown[]).length - shows.length} show(s) in the file were unreadable and are skipped`);
  if (!shows.length) {
    out.errors.push("None of the shows in the file could be read");
    return out;
  }
  const patterns = (Array.isArray(o.patterns) ? o.patterns : []).map((p) => sanitisePattern(p)).filter((p): p is LightingPattern => !!p);
  const res = o.resources && typeof o.resources === "object" ? (o.resources as Record<string, unknown>) : {};
  const scenes = (Array.isArray(res.scenes) ? res.scenes : []).filter((x): x is LightingScene => !!x && typeof x === "object" && typeof (x as LightingScene).id === "string" && typeof (x as LightingScene).name === "string" && !!(x as LightingScene).looks);
  const effectPresets = (Array.isArray(res.effectPresets) ? res.effectPresets : []).filter((x): x is EffectPreset => !!x && typeof x === "object" && typeof (x as EffectPreset).id === "string" && typeof (x as EffectPreset).name === "string" && isEffectType((x as EffectPreset).type));
  const req = o.requirements && typeof o.requirements === "object" ? (o.requirements as ShowExport["requirements"]) : null;
  const pkg: ShowExport = { format: SHOW_EXPORT_FORMAT, schema: o.schema as number, app: String(o.app ?? ""), exportedAt: String(o.exportedAt ?? ""), shows, patterns, resources: { scenes, effectPresets }, requirements: { groups: [], fixtures: [], references: [] } };
  out.pkg = pkg;
  const showIds = new Set(existing.shows.map((s) => s.id));
  const showNames = new Set(existing.shows.map((s) => s.name.toLowerCase()));
  out.shows = shows.map((s) => ({ id: s.id, name: s.name, conflict: showIds.has(s.id) ? "id" : showNames.has(s.name.toLowerCase()) ? "name" : "none" }));
  const patIds = new Set(existing.patterns.map((p) => p.id));
  out.patterns = patterns.map((p) => ({ id: p.id, name: p.name, conflict: patIds.has(p.id) ? "id" : "none" }));
  // Groups / fixtures: recomputed from the shows themselves (the file's requirement list is only a hint).
  const roles = new Map<string, Set<string>>();
  const gcaps = new Map<string, Set<Capability>>();
  const fcaps = new Map<string, Set<Capability>>();
  for (const s of shows)
    for (const t of s.tracks) {
      const caps = trackCapabilities(t, s.slots.filter((x) => x.trackId === t.id).map((x) => x.clip));
      for (const g of t.target.groups) {
        if (!roles.has(g)) roles.set(g, new Set());
        if (t.role) roles.get(g)!.add(t.role);
        const c = gcaps.get(g) ?? new Set<Capability>();
        caps.forEach((x) => c.add(x));
        gcaps.set(g, c);
      }
      for (const f of t.target.fixtures) {
        const c = fcaps.get(f) ?? new Set<Capability>();
        caps.forEach((x) => c.add(x));
        fcaps.set(f, c);
      }
    }
  for (const p of patterns) for (const l of p.lanes) for (const g of l.target.groups) if (!roles.has(g)) (roles.set(g, new Set()), gcaps.set(g, new Set<Capability>(["dimmer"])));
  const hintName = (id: string) => req?.groups?.find?.((g) => g.id === id)?.name ?? null;
  const byName = new Map([...env.groups].map(([id, name]) => [name.toLowerCase(), id] as const));
  out.groups = [...roles].map(([id, rs]) => {
    const name = hintName(id);
    const suggestion = env.groups.has(id) ? id : (name && byName.get(name.toLowerCase())) || [...rs].map((r) => byName.get(r.toLowerCase())).find(Boolean) || null;
    return { id, name, roles: [...rs], capabilities: [...(gcaps.get(id) ?? [])].sort(), suggestion };
  });
  out.fixtures = [...fcaps].map(([id, c]) => ({ id, name: req?.fixtures?.find?.((f) => f.id === id)?.name ?? null, capabilities: [...c].sort(), present: env.fixtures.has(id) }));
  const included = { scene: new Set(scenes.map((s) => s.id)), effectPreset: new Set(effectPresets.map((p) => p.id)), pattern: new Set(patterns.map((p) => p.id)) };
  const seen = new Set<string>();
  for (const s of shows)
    for (const r of showReferences(s, patterns)) {
      if (r.kind === "group" || r.kind === "fixture") continue;
      const k = `${r.kind}:${r.id}`;
      if (seen.has(k) || envMap(env, r.kind).has(r.id)) continue;
      seen.add(k);
      const inc = (r.kind === "scene" && included.scene.has(r.id)) || (r.kind === "effectPreset" && included.effectPreset.has(r.id)) || (r.kind === "pattern" && included.pattern.has(r.id));
      out.missing.push({ ...r, name: req?.references?.find?.((x) => x.kind === r.kind && x.id === r.id)?.name ?? null, included: inc });
    }
  return out;
}

export interface ImportDecisions {
  /** Source group id → groups here (empty = leave the track without that group). */
  groupMap: Record<string, string[]>;
  /** Source fixture id → fixture here (null = drop it from targets). Unlisted fixtures that exist here are kept. */
  fixtureMap?: Record<string, string | null>;
  /** "kind:id" → replacement id here (missing scenes, presets, mappings, styles…). */
  replacements?: Record<string, string>;
  /** Shows / patterns whose id already exists: import as a copy (default) or skip. Existing data is never overwritten. */
  onConflict?: "copy" | "skip";
}

/**
 * Apply an analysed import: new ids where needed, targets remapped, references replaced. Returns new shows and
 * patterns only — the caller adds them (and any included resources) without touching existing data. Imported shows
 * are never loaded, played, preferred for a track, record-armed, or given output.
 */
export function applyImport(pkg: ShowExport, a: ImportAnalysis, d: ImportDecisions): { shows: LightingShow[]; patterns: LightingPattern[]; skipped: string[] } {
  const skipped: string[] = [];
  const patternIds = new Map<string, string>();
  const patterns: LightingPattern[] = [];
  const remapTarget = (t: ShowTarget): ShowTarget => {
    const groups = [...new Set(t.groups.flatMap((g) => d.groupMap[g] ?? []))];
    const fixtures = [...new Set(t.fixtures.map((f) => (d.fixtureMap && f in d.fixtureMap ? d.fixtureMap[f] : f)).filter((f): f is string => !!f))];
    return { groups, fixtures };
  };
  const rep = (kind: string, id: string | null): string | null => (id ? (d.replacements?.[`${kind}:${id}`] ?? id) : id);
  for (const p of pkg.patterns) {
    const info = a.patterns.find((x) => x.id === p.id);
    if (info?.conflict === "id" && d.onConflict === "skip") {
      patternIds.set(p.id, p.id); // keep pointing at the existing pattern
      skipped.push(`Pattern "${p.name}" (already here)`);
      continue;
    }
    const id = info?.conflict === "id" ? newShowId("pat") : p.id;
    patternIds.set(p.id, id);
    patterns.push({ ...structuredClone(p), id, slot: null, lanes: p.lanes.map((l) => ({ ...structuredClone(l), target: remapTarget(l.target), steps: l.steps.map((s) => ({ ...s, scene: rep("scene", s.scene) })) })) });
  }
  const data = (c: ClipData): ClipData => {
    switch (c.kind) {
      case "scene":
        return { ...c, sceneId: rep("scene", c.sceneId) ?? c.sceneId };
      case "pattern":
        return { ...c, patternId: patternIds.get(c.patternId) ?? rep("pattern", c.patternId) ?? c.patternId };
      case "effect":
        return { ...c, presetId: rep("effectPreset", c.presetId) };
      case "movement":
        return { ...c, positionPresetId: rep("positionPreset", c.positionPresetId) };
      case "reactive":
        return { ...c, mappingId: rep("mapping", c.mappingId) };
      case "director":
        return { ...c, style: rep("style", c.style) };
      default:
        return c;
    }
  };
  const clip = (c: LightingClip): LightingClip => ({ ...structuredClone(c), data: data(c.data), lanes: c.lanes.map((l) => ({ ...structuredClone(l), mappingId: rep("mapping", l.mappingId ?? null) })) });
  const shows: LightingShow[] = [];
  for (const s of pkg.shows) {
    const info = a.shows.find((x) => x.id === s.id);
    if (info?.conflict === "id" && d.onConflict === "skip") {
      skipped.push(`Show "${s.name}" (already here)`);
      continue;
    }
    const trackIds = new Map(s.tracks.map((t) => [t.id, info?.conflict === "id" ? newShowId("trk") : t.id] as const));
    const now = Date.now();
    shows.push({
      ...structuredClone(s),
      id: info?.conflict === "id" ? newShowId("show") : s.id,
      name: info?.conflict && info.conflict !== "none" ? `${s.name} (imported)`.slice(0, 80) : s.name,
      tracks: s.tracks.map((t) => ({ ...structuredClone(t), id: trackIds.get(t.id)!, armed: false, target: remapTarget(t.target), clips: t.clips.map(clip), lanes: t.lanes.map((l) => ({ ...structuredClone(l), mappingId: rep("mapping", l.mappingId ?? null) })) })),
      slots: s.slots.filter((x) => trackIds.has(x.trackId)).map((x) => ({ ...structuredClone(x), trackId: trackIds.get(x.trackId)!, clip: clip(x.clip) })),
      createdAt: now,
      updatedAt: now,
    });
  }
  return { shows, patterns, skipped };
}

/** Fixture support for a capability: what the rig's fixture definitions document (never guessed). */
export interface CapabilityEnv {
  supports(fixtureId: string, cap: Capability): boolean;
}

export interface Compatibility {
  cap: Capability;
  supported: number;
  total: number;
  status: "ok" | "partial" | "none";
}

/** How well fixtures fit a track's needs: all / some (partial — named) / none (incompatible, e.g. movement on PARs). */
export function compatibility(fixtureIds: readonly string[], caps: readonly Capability[], env: CapabilityEnv): Compatibility[] {
  return caps.map((cap) => {
    const supported = fixtureIds.filter((id) => env.supports(id, cap)).length;
    return { cap, supported, total: fixtureIds.length, status: fixtureIds.length === 0 || supported === 0 ? "none" : supported < fixtureIds.length ? "partial" : "ok" };
  });
}

/** Re-target a show's tracks (and launcher clips) — groups by id or by the tracks' logical roles. Pure. */
export function remapShow(show: LightingShow, map: { groups?: Record<string, string[]>; roles?: Record<string, string[]> }): LightingShow {
  const tracks = show.tracks.map((t) => {
    const byRole = t.role ? map.roles?.[t.role] : undefined;
    if (byRole) return { ...t, target: { groups: [...byRole], fixtures: [] } };
    if (!map.groups || !t.target.groups.some((g) => g in map.groups!)) return t;
    const groups = [...new Set(t.target.groups.flatMap((g) => (g in map.groups! ? map.groups![g] : [g])))];
    return { ...t, target: { ...t.target, groups } };
  });
  return tracks.every((t, i) => t === show.tracks[i]) ? show : { ...show, tracks };
}
