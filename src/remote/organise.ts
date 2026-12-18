/**
 * Remote music organisation (Phase R2.3): ONE read model over the existing authoritative stores. Nothing here
 * owns data: playlists, folders, crates, smart crates, saved searches, blend groups/journeys, AI Set Studio sets
 * and events are read from their stores on each request. Smart crates and saved searches are evaluated by the
 * shared query engine (src/library/query), exactly as the desktop does. Ids are namespaced and never file paths.
 */
import type { TrackInfo } from "../core/engine/types";
import type { Collection } from "../library/CollectionStore";
import type { Playlist } from "../library/PlaylistStore";
import type { IntelligenceState } from "../library/TrackIntelligenceStore";
import type { ResolvedTrackIntelligence } from "../library/ResolvedTrackIntelligence";
import { buildContext } from "../library/query/context";
import { danglingIssues, smartMembers } from "../library/query/smart";
import type { BlendGroup, GroupJourney } from "../setstudio/BlendGroups";
import { constraintMisses } from "../setstudio/BlendGroups";
import type { SetTrack, DJSet } from "../setstudio/types";
import type { EventDoc, Pool, Stage } from "../library/events/types";
import type { ReadinessReport } from "../library/events/readiness";
import type { QueryContext } from "../library/query/evaluate";
import { scrubText, type CollectionDetail, type CollectionExtra, type CollectionsPage, type RemoteCollection, type RemoteCollectionKind, type RemoteTrack, type TrackDetail } from "./protocol";
import type { TrackIdIndex } from "./trackIds";

export interface OrganiseSources {
  tracks(): readonly TrackInfo[];
  byRef(ref: string): TrackInfo | null;
  collections(): readonly Collection[];
  playlists(): readonly Playlist[];
  intel(): IntelligenceState;
  resolved(ref: string): ResolvedTrackIntelligence;
  blends?: { all(): BlendGroup[]; get(id: string): BlendGroup | undefined; journeys(): GroupJourney[]; members(g: BlendGroup): (SetTrack | null)[] };
  sets?: { all(): readonly DJSet[]; get(id: string): DJSet | undefined };
  events?: { all(): EventDoc[]; get(id: string): EventDoc | undefined; readiness(id: string): ReadinessReport | null; preview(pool: Pool): string[] };
}
export interface Perms { events: boolean }

const MAX_ITEMS = 2000;
const MAX_REFS = 20_000;
const PATH_RE = /^[a-z]{1,3}:[A-Za-z0-9_.-]{1,100}(:[A-Za-z0-9_.-]{1,100})?$/;
export const isCollectionId = (s: unknown): s is string => typeof s === "string" && s.length <= 220 && PATH_RE.test(s);

const LIMIT_BLEND = "Blends are shown read-only. Their tracks can be loaded or queued one at a time as ordinary tracks; prepared transitions and blend ordering are not applied by a plain queue, so a whole blend cannot be started from here.";
const LIMIT_JOURNEY = "Journeys are shown read-only. Use the desktop to run a journey; individual tracks can be loaded or queued as ordinary tracks.";
const LIMIT_SET = "Prepared sets are read-only here. Starting a prepared set needs the desktop, which re-checks the immutable execution plan; tracks can still be loaded or queued individually.";
const LIMIT_EVENT = "Events and stages are read-only here (candidate music only). Remote devices cannot start a stage, advance stages or change an execution plan.";

const trunc = (s: string, n: number) => scrubText(s ?? "", n);
const base = (o: Partial<RemoteCollection> & Pick<RemoteCollection, "id" | "kind" | "name">): RemoteCollection => ({ parent: null, count: null, color: null, icon: null, description: "", pinned: false, favorite: false, dynamic: false, readOnly: false, updated: 0, ...o });

function tagExists(src: OrganiseSources) { const ids = new Set(src.intel().tags.map((t) => t.id)); return (id: string) => ids.has(id); }

function fromStored(c: Collection, kids: Map<string | null, number>, warn: string | undefined): RemoteCollection {
  const smart = !!c.smart;
  const search = c.smart?.placement === "search";
  const kind: RemoteCollectionKind = c.kind === "folder" ? "folder" : search ? "search" : smart ? "smart" : "crate";
  return base({
    id: `c:${c.id}`, kind, name: trunc(c.name, 80), parent: c.parentId ? `c:${c.parentId}` : null,
    count: smart || kind === "folder" ? null : c.refs.length, color: c.color, icon: c.icon ? trunc(c.icon, 8) : null, description: trunc(c.description, 240),
    pinned: c.pinned, favorite: c.favorite, dynamic: smart, children: kind === "folder" ? kids.get(c.id) ?? 0 : undefined, warn, updated: c.updatedAt,
  });
}

export function listCollections(src: OrganiseSources, perms: Perms, rev: number): CollectionsPage {
  const items: RemoteCollection[] = [];
  const notes: string[] = ["Recently played is not recorded by the app yet, so it cannot be used as a filter.", "Remote devices browse collections; they cannot create, rename, delete or reorder them."];
  const cols = src.collections();
  const kids = new Map<string | null, number>();
  for (const c of cols) if (!(c.smart?.placement === "search")) kids.set(c.parentId, (kids.get(c.parentId) ?? 0) + 1);
  const exists = tagExists(src), colIds = new Set(cols.map((c) => c.id));
  for (const c of cols) {
    let warn: string | undefined;
    if (c.smartIssues?.length) warn = "This rule could not be read, so it matches nothing.";
    else if (c.smart) { const d = danglingIssues(c.smart, exists, (id) => colIds.has(id)); if (d.length) warn = d[0].message + "; that condition matches nothing."; }
    items.push(fromStored(c, kids, warn));
  }
  for (const p of src.playlists()) items.push(base({ id: `pl:${p.id}`, kind: "playlist", name: trunc(p.name, 80), count: p.refs.length, updated: p.updatedAt }));
  if (src.blends) {
    for (const g of src.blends.all()) items.push(base({ id: `bg:${g.id}`, kind: "blend", name: trunc(g.name, 80), count: g.tracks.length, color: g.colour, description: trunc(g.description, 240), readOnly: true, updated: g.updatedAt }));
    for (const j of src.blends.journeys()) items.push(base({ id: `bj:${j.id}`, kind: "journey", name: trunc(j.name, 80), count: j.groupIds.length, readOnly: true, updated: j.updatedAt }));
  }
  if (perms.events) {
    if (src.sets) for (const s of src.sets.all()) items.push(base({ id: `set:${s.id}`, kind: "set", name: trunc(s.name, 80), count: s.slots.filter((x) => x.track).length, readOnly: true, updated: s.updatedAt }));
    if (src.events) for (const e of src.events.all()) {
      items.push(base({ id: `ev:${e.id}`, kind: "event", name: trunc(e.name, 80), count: null, favorite: e.favorite, readOnly: true, children: e.stages.length, updated: e.updatedAt }));
      for (const st of e.stages) items.push(base({ id: `st:${e.id}:${st.id}`, kind: "stage", name: trunc(st.name, 80), parent: `ev:${e.id}`, count: st.selected.length + st.locked.length, color: st.color, readOnly: true, updated: e.updatedAt }));
    }
  } else notes.push("Prepared sets and events are hidden: this device has no event permission.");
  const truncated = items.length > MAX_ITEMS;
  const tags = src.intel().tags.slice(0, 400).map((t) => ({ id: t.id, name: trunc(t.name, 40), category: String(t.category) }));
  return { rev, items: truncated ? items.slice(0, MAX_ITEMS) : items, truncated, notes, tags };
}

export interface RefResult { found: boolean; refs: string[]; /** false = a rule decides the order (smart) or a stored order exists (true) */ ordered: boolean; dynamic: boolean; truncated: boolean }
const NONE: RefResult = { found: false, refs: [], ordered: true, dynamic: false, truncated: false };

function cap(refs: string[]): RefResult["truncated"] { return refs.length > MAX_REFS; }

/** The member refs of any collection, in its own order. Smart members come from the shared query engine. */
export function collectionRefs(src: OrganiseSources, id: string, perms: Perms, ctx?: QueryContext): RefResult {
  const m = /^([a-z]{1,3}):([^:]+)(?::(.+))?$/.exec(id);
  if (!m) { const p = src.playlists().find((x) => x.id === id); return p ? { found: true, refs: [...p.refs], ordered: true, dynamic: false, truncated: false } : NONE; }
  const [, ns, a, b] = m;
  const context = () => ctx ?? buildContext({ tracks: src.tracks(), collections: src.collections(), playlists: src.playlists(), intel: src.intel(), resolved: src.resolved });
  switch (ns) {
    case "pl": { const p = src.playlists().find((x) => x.id === a); return p ? { found: true, refs: [...p.refs], ordered: true, dynamic: false, truncated: false } : NONE; }
    case "c": {
      const cols = src.collections(), c = cols.find((x) => x.id === a);
      if (!c) return NONE;
      const expand = (x: Collection, c2: QueryContext): string[] => (x.smart ? smartMembers(x.smart, src.tracks(), c2).tracks.map((t) => t.ref) : x.refs);
      if (c.kind === "folder") {
        const out: string[] = [], seen = new Set<string>(), cx = context();
        const walk = (pid: string) => { for (const k of cols.filter((x) => x.parentId === pid && x.smart?.placement !== "search").sort((p, q) => p.position - q.position)) { if (k.kind === "folder") walk(k.id); else for (const r of expand(k, cx)) if (!seen.has(r)) { seen.add(r); out.push(r); } } };
        walk(c.id);
        return { found: true, refs: out.slice(0, MAX_REFS), ordered: true, dynamic: cols.some((x) => x.smart), truncated: cap(out) };
      }
      const refs = expand(c, context());
      return { found: true, refs: refs.slice(0, MAX_REFS), ordered: !c.smart || !!c.smart.query.sort?.length, dynamic: !!c.smart, truncated: cap(refs) };
    }
    case "bg": { const g = src.blends?.get(a); return g ? { found: true, refs: [...g.tracks].sort((p, q) => p.position - q.position).map((t) => t.ref.ref), ordered: g.orderingMode !== "flexible", dynamic: false, truncated: false } : NONE; }
    case "bj": {
      const j = src.blends?.journeys().find((x) => x.id === a); if (!j || !src.blends) return NONE;
      const out: string[] = [], seen = new Set<string>();
      for (const gid of j.groupIds) { const g = src.blends.get(gid); if (g) for (const t of [...g.tracks].sort((p, q) => p.position - q.position)) if (!seen.has(t.ref.ref)) { seen.add(t.ref.ref); out.push(t.ref.ref); } }
      return { found: true, refs: out, ordered: true, dynamic: false, truncated: false };
    }
    case "set": {
      if (!perms.events) return NONE;
      const s = src.sets?.get(a); if (!s) return NONE;
      return { found: true, refs: [...s.slots].sort((p, q) => p.position - q.position).flatMap((x) => (x.track ? [x.track.ref] : [])), ordered: true, dynamic: false, truncated: false };
    }
    case "ev": {
      if (!perms.events) return NONE;
      const e = src.events?.get(a); if (!e) return NONE;
      const seen = new Set<string>(), out: string[] = [];
      for (const st of e.stages) for (const r of stageRefs(src, e, st)) if (!seen.has(r)) { seen.add(r); out.push(r); }
      return { found: true, refs: out.slice(0, MAX_REFS), ordered: false, dynamic: true, truncated: cap(out) };
    }
    case "st": {
      if (!perms.events || !b) return NONE;
      const e = src.events?.get(a), st = e?.stages.find((x) => x.id === b); if (!e || !st) return NONE;
      return { found: true, refs: stageRefs(src, e, st).slice(0, MAX_REFS), ordered: false, dynamic: true, truncated: false };
    }
    default: return NONE;
  }
}

/** A stage's candidate music: chosen + locked tracks and what its pools resolve to, minus excluded. Same sources the desktop uses. */
function stageRefs(src: OrganiseSources, e: EventDoc, st: Stage): string[] {
  const out = new Set<string>([...st.selected, ...st.locked]);
  try { for (const p of [...st.pools, ...e.pools]) for (const r of src.events!.preview(p)) out.add(r); } catch { /* an unresolved pool contributes nothing */ }
  for (const r of st.excluded) out.delete(r);
  return [...out];
}

function pathOf(src: OrganiseSources, id: string): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  if (id.startsWith("c:")) { const cols = src.collections(); let c = cols.find((x) => x.id === id.slice(2)); const guard = new Set<string>(); while (c?.parentId && !guard.has(c.parentId)) { guard.add(c.parentId); c = cols.find((x) => x.id === c!.parentId); if (c) out.unshift({ id: `c:${c.id}`, name: trunc(c.name, 80) }); } }
  if (id.startsWith("st:")) { const e = src.events?.get(id.split(":")[1]); if (e) out.push({ id: `ev:${e.id}`, name: trunc(e.name, 80) }); }
  return out;
}

export function collectionDetail(src: OrganiseSources, id: string, perms: Perms, rev: number, ids: TrackIdIndex): CollectionDetail | null {
  const page = listCollections(src, perms, rev);
  const c = page.items.find((x) => x.id === id) ?? (() => { const p = src.playlists().find((x) => x.id === id); return p ? page.items.find((x) => x.id === `pl:${p.id}`) : undefined; })();
  if (!c) return null;
  const notes: string[] = [];
  const r = collectionRefs(src, c.id, perms);
  const total = c.kind === "folder" || c.kind === "event" || c.kind === "journey" ? (c.kind === "journey" ? r.refs.length : r.refs.length) : r.refs.length;
  if (c.dynamic) notes.push("Dynamic: the members are worked out from rules each time you open it. Nothing is copied.");
  if (r.truncated) notes.push(`Showing the first ${MAX_REFS.toLocaleString()} tracks.`);
  if (c.warn) notes.push(c.warn);
  let extra: CollectionExtra | undefined;
  if (c.kind === "blend") {
    const g = src.blends!.get(c.id.slice(3))!;
    const members = src.blends!.members(g);
    const warnings: string[] = [];
    if (g.locked) warnings.push("This blend is locked on the desktop.");
    const infos = new Map<string, TrackInfo | null>();
    const rows = [...g.tracks].sort((p, q) => p.position - q.position).map((t, i) => {
      const st = members[i] ?? null, info = src.byRef(t.ref.ref); infos.set(t.ref.ref, info);
      const misses = st ? constraintMisses(g, st) : ["track not in the library"];
      return { ref: t.ref.ref, anchor: t.isAnchor, note: trunc(t.notes, 120), misses: misses.map((x) => trunc(x, 80)) };
    });
    const missing = rows.filter((x) => !infos.get(x.ref)).length, off = rows.filter((x) => x.misses.length).length;
    if (missing) warnings.push(`${missing} member${missing === 1 ? " is" : "s are"} not in the library.`);
    if (off) warnings.push(`${off} member${off === 1 ? "" : "s"} do not meet the blend's own constraints (see each track).`);
    extra = { kind: "blend", energy: [g.energyMin, g.energyMax], bpm: [g.bpmMin, g.bpmMax], ordering: g.orderingMode, locked: g.locked, members: rows.slice(0, 500).map((x) => ({ id: ids.idFor(x.ref), anchor: x.anchor, note: x.note, misses: x.misses })), warnings, limitation: LIMIT_BLEND };
  } else if (c.kind === "journey") {
    const j = src.blends!.journeys().find((x) => x.id === c.id.slice(3))!;
    extra = { kind: "journey", groups: j.groupIds.map((gid) => { const g = src.blends!.get(gid); return { id: `bg:${gid}`, name: g ? trunc(g.name, 80) : "(deleted blend)", count: g ? g.tracks.length : null }; }), limitation: LIMIT_JOURNEY };
  } else if (c.kind === "set") {
    const s = src.sets!.get(c.id.slice(4))!;
    const filled = s.slots.filter((x) => x.track).length, warnings: string[] = [];
    if (filled < s.slots.length) warnings.push(`${s.slots.length - filled} slot${s.slots.length - filled === 1 ? " is" : "s are"} empty or left flexible.`);
    extra = { kind: "set", slots: s.slots.length, minutes: Math.round(s.durationTargetSec / 60), mode: String(s.mode), prepared: s.transitions.filter((t) => t.transitionConfiguration).length, warnings, limitation: LIMIT_SET };
  } else if (c.kind === "event") {
    const e = src.events!.get(c.id.slice(3))!, rep = src.events!.readiness(e.id);
    extra = { kind: "event", status: String(e.status), readiness: rep?.status ?? null, stages: e.stages.map((st) => ({ id: `st:${e.id}:${st.id}`, name: trunc(st.name, 80), stageKind: String(st.kind), minutes: st.minutes, candidates: null })), warnings: (rep?.items ?? []).filter((i) => i.level === "blocked" || i.level === "incomplete").slice(0, 6).map((i) => trunc(`${i.label}: ${i.detail}`, 160)), limitation: LIMIT_EVENT };
  } else if (c.kind === "stage") {
    const [, eid, sid] = c.id.split(":"); const e = src.events!.get(eid)!, st = e.stages.find((x) => x.id === sid)!;
    const warnings: string[] = []; if (st.planningLocked || st.sequenceLocked) warnings.push("Locked on the desktop (planning or sequence).");
    extra = { kind: "stage", event: trunc(e.name, 80), minutes: st.minutes, energy: [st.energy.min, st.energy.target, st.energy.max], pools: st.pools.length, selected: st.selected.length, locked: st.locked.length, excluded: st.excluded.length, warnings, limitation: LIMIT_EVENT };
  }
  const children = c.kind === "folder" ? page.items.filter((x) => x.parent === c.id).sort((a, b) => a.name.localeCompare(b.name)) : undefined;
  return { collection: { ...c, count: c.dynamic || c.kind === "folder" || c.kind === "event" ? total : c.count }, path: pathOf(src, c.id), total, notes, extra, children };
}

export function trackDetail(src: OrganiseSources, ref: string, toRemote: (t: TrackInfo) => RemoteTrack, perms: Perms): TrackDetail | null {
  const t = src.byRef(ref); if (!t) return null;
  const memberOf: TrackDetail["memberOf"] = [];
  for (const p of src.playlists()) if (p.refs.includes(ref)) memberOf.push({ id: `pl:${p.id}`, name: trunc(p.name, 60), kind: "playlist" });
  for (const c of src.collections()) if (c.kind === "crate" && !c.smart && c.refs.includes(ref)) memberOf.push({ id: `c:${c.id}`, name: trunc(c.name, 60), kind: "crate" });
  for (const g of src.blends?.all() ?? []) if (g.tracks.some((x) => x.ref.ref === ref)) memberOf.push({ id: `bg:${g.id}`, name: trunc(g.name, 60), kind: "blend" });
  const r = src.resolved(ref);
  const notes: string[] = ["Smart crates are not listed here: their members are worked out when you open them."];
  if (!perms.events) notes.push("Event membership is hidden for this device.");
  if (!t.bpm || !t.key) notes.push("This track has not been fully analysed (BPM or key missing).");
  if (r.energy.effective.conflict) notes.push("Energy: your rating and an older Set Studio value disagree; your rating wins.");
  return { track: toRemote(t), memberOf: memberOf.slice(0, 40), notes, genre: r.genre.value, subgenres: r.subgenres.value ?? [], moods: r.moods.value ?? [], vocal: r.vocalPresence01.value, audioDance: r.audioDanceability01.value };
}
