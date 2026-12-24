/**
 * Laser pattern catalogue (Phase LS1B). Two clearly separated collections:
 *
 *  - FIXTURE patterns: the fixture's built-in pattern slots. For the PES laser the manual documents 25 slots and
 *    nothing else, so they are "Pattern 01…25" with UNKNOWN geometry and NO DMX range. Nothing here guesses a shape
 *    or a boundary. An operator can record what a slot looked like during separately authorised verification.
 *  - VIRTUAL patterns: software-generated illustrative graphics for creative experiments. They are never fixture
 *    patterns and are never presented as such.
 *
 * User-friendly names and notes live in metadata (DocStore kind "laserpattern") and never replace the stable id.
 */
import type { LaserFixtureProfile } from "./profile";
import type { EvidenceRef } from "./verification";

export const PATTERN_SCHEMA = 1;

export type PatternSource = "fixture" | "virtual";
/** unknown: nothing recorded · illustrative: a software graphic · observed: an operator described it · verified: recorded under the verification workflow */
export type GeometryStatus = "unknown" | "illustrative" | "observed" | "verified";

export interface PatternEntry {
  /** Stable id — fixture slots: `<profileId>#<slot>`; virtual: `virtual/<name>`. Never changes. */
  id: string;
  source: PatternSource;
  profileId: string | null;
  slot: number | null;
  defaultName: string;
  category: string;
  description: string;
}

export interface ObservedPattern {
  identity: string;
  characteristics: string;
  supportedTransforms: string;
  limitations: string;
  verifiedOn: string | null;
  status: "observed" | "verified";
  /** LS1C verified-catalogue fields (all operator-entered; never inferred). */
  verifiedId?: string;
  geometryCategory?: string;
  variants?: string;
  mappingEvidence?: string;
  referencePhoto?: string;
  verificationNotes?: string;
  /** A virtual pattern id (e.g. "virtual/star") used ONLY as an approximate on-screen stand-in; never an exact representation. */
  virtualApproximation?: string | null;
}

/** One captured laser setup (Shape Lab): the exact DMX values sent, what the operator saw, and an optional small photo. */
export interface ShapeCapture {
  id: string;
  label: string;
  /** The first, unmodified look of the slot; later captures are shown as differences from it. */
  baseline: boolean;
  /** DMX values for channels 1..N exactly as sent. */
  dmx: number[];
  note: string;
  /** Small JPEG/PNG data URL (≤ 24 KB) of what the operator photographed. */
  image: string | null;
  /** A line shape traced from the photo (approximate, in [-1, 1] space), or null. */
  paths: LaserPath[] | null;
  at: number;
}

export const SHAPE_CAPTURE_LIMIT = 24;

export interface PatternMeta {
  id: string;
  name: string;
  description: string;
  category: string;
  tags: string[];
  favourite: boolean;
  notes: string;
  /** Visual characteristics, free tags such as "closed", "symmetric", "dots". */
  visual: string[];
  evidence: EvidenceRef[];
  /** Fixture profile ids this pattern is associated with. */
  associations: string[];
  observed: ObservedPattern | null;
  /** A small image (SVG/PNG data URL ≤ 24 KB), e.g. a captured virtual thumbnail or an approved reference image. */
  thumbnail: string | null;
  /** Shape Lab captures: the initial shape and how it changed with other channel values. */
  shapes: ShapeCapture[];
  /** Built-in shapes (e.g. "virtual/star") this laser slot stands in for when an effect uses them on the real laser. */
  standIn: string[];
  updatedAt: number;
  lastViewedAt: number;
}

/** One document per catalogue (profile id, or "virtual"). */
export interface PatternCatalogueDoc {
  id: string;
  schema: typeof PATTERN_SCHEMA;
  updatedAt: number;
  meta: Record<string, PatternMeta>;
  /** Most-recent-first pattern ids. */
  recent: string[];
}

export const VIRTUAL_CATALOGUE_ID = "virtual";
export const emptyCatalogue = (id: string, now = Date.now()): PatternCatalogueDoc => ({ id, schema: PATTERN_SCHEMA, updatedAt: now, meta: {}, recent: [] });
export const emptyMeta = (id: string): PatternMeta => ({ id, name: "", description: "", category: "", tags: [], favourite: false, notes: "", visual: [], evidence: [], associations: [], observed: null, thumbnail: null, shapes: [], standIn: [], updatedAt: 0, lastViewedAt: 0 });

const pad2 = (n: number) => String(n).padStart(2, "0");

/** The documented built-in pattern slots of a profile, with unknown geometry and no DMX mapping. */
export function fixturePatternEntries(profile: Pick<LaserFixtureProfile, "id" | "patternSlots">): PatternEntry[] {
  return Array.from({ length: profile.patternSlots }, (_, i) => ({
    id: `${profile.id}#${i + 1}`,
    source: "fixture" as const,
    profileId: profile.id,
    slot: i + 1,
    defaultName: `Pattern ${pad2(i + 1)}`,
    category: "Uncategorised",
    description: "Built-in fixture pattern. Geometry and DMX range unknown until verified.",
  }));
}

export interface VirtualDef {
  id: string;
  name: string;
  category: string;
  description: string;
  visual: string[];
}
export const VIRTUAL_DEFS: VirtualDef[] = [
  { id: "circle", name: "Circle", category: "Basic", description: "A closed ring.", visual: ["closed", "symmetric"] },
  { id: "square", name: "Square", category: "Basic", description: "A closed square.", visual: ["closed", "symmetric", "corners"] },
  { id: "triangle", name: "Triangle", category: "Basic", description: "A closed triangle.", visual: ["closed", "corners"] },
  { id: "star", name: "Star", category: "Shapes", description: "A five-point star outline.", visual: ["closed", "symmetric", "corners"] },
  { id: "diamond", name: "Diamond", category: "Basic", description: "A closed diamond.", visual: ["closed", "symmetric", "corners"] },
  { id: "wave", name: "Wave", category: "Lines", description: "A flowing sine line.", visual: ["open", "flowing"] },
  { id: "spiral", name: "Spiral", category: "Curves", description: "An outward spiral.", visual: ["open", "flowing"] },
  { id: "tunnel", name: "Tunnel", category: "Layered", description: "Nested squares receding.", visual: ["closed", "layered", "symmetric"] },
  { id: "grid", name: "Grid", category: "Lines", description: "A 3 × 3 line grid.", visual: ["open", "lines"] },
  { id: "flower", name: "Flower", category: "Curves", description: "A five-petal rose curve.", visual: ["closed", "flowing", "symmetric"] },
  { id: "infinity", name: "Infinity", category: "Curves", description: "A lemniscate loop.", visual: ["closed", "flowing"] },
  { id: "fan", name: "Fan", category: "Lines", description: "Seven rays from a point.", visual: ["open", "lines", "symmetric"] },
  { id: "polygon", name: "Polygon", category: "Basic", description: "A closed hexagon.", visual: ["closed", "symmetric", "corners"] },
  { id: "abstract", name: "Abstract", category: "Curves", description: "A Lissajous figure.", visual: ["closed", "flowing"] },
];

export const virtualPatternEntries = (): PatternEntry[] => VIRTUAL_DEFS.map((d) => ({ id: `virtual/${d.id}`, source: "virtual" as const, profileId: null, slot: null, defaultName: d.name, category: d.category, description: d.description }));

// ───────────── virtual geometry (pure, deterministic; coordinates in [-1, 1]) ─────────────

export type Pt = [number, number];
export interface LaserPath {
  pts: Pt[];
  closed: boolean;
}
const poly = (pts: Pt[], closed = true): LaserPath => ({ pts, closed });
const ring = (n: number, f: (t: number) => Pt, closed = true): LaserPath => poly(Array.from({ length: n }, (_, i) => f((i / (closed ? n : n - 1)) * Math.PI * 2)), closed);
const R = (v: number) => Math.round(v * 10000) / 10000;

export function virtualPaths(id: string): LaserPath[] {
  const key = id.replace(/^virtual\//, "");
  const rr = (p: LaserPath): LaserPath => ({ ...p, pts: p.pts.map(([x, y]) => [R(x), R(y)] as Pt) });
  let out: LaserPath[];
  switch (key) {
    case "circle": out = [ring(64, (t) => [0.8 * Math.cos(t), 0.8 * Math.sin(t)])]; break;
    case "square": out = [poly([[-0.7, -0.7], [0.7, -0.7], [0.7, 0.7], [-0.7, 0.7]])]; break;
    case "triangle": out = [poly([[0, 0.8], [-0.75, -0.55], [0.75, -0.55]])]; break;
    case "star": out = [poly(Array.from({ length: 10 }, (_, i) => { const a = Math.PI / 2 + (i * Math.PI) / 5; const r = i % 2 === 0 ? 0.85 : 0.35; return [r * Math.cos(a), r * Math.sin(a)] as Pt; }))]; break;
    case "diamond": out = [poly([[0, 0.85], [0.6, 0], [0, -0.85], [-0.6, 0]])]; break;
    case "wave": out = [poly(Array.from({ length: 60 }, (_, i) => { const x = -0.9 + (1.8 * i) / 59; return [x, 0.35 * Math.sin(x * Math.PI * 3)] as Pt; }), false)]; break;
    case "spiral": out = [poly(Array.from({ length: 120 }, (_, i) => { const t = (i / 119) * Math.PI * 6; const r = 0.05 + (0.8 * i) / 119; return [r * Math.cos(t), r * Math.sin(t)] as Pt; }), false)]; break;
    case "tunnel": out = [0.8, 0.6, 0.4, 0.2].map((s) => poly([[-s, -s], [s, -s], [s, s], [-s, s]])); break;
    case "grid": out = [-0.6, 0, 0.6].flatMap((v) => [poly([[v, -0.8], [v, 0.8]], false), poly([[-0.8, v], [0.8, v]], false)]); break;
    case "flower": out = [poly(Array.from({ length: 160 }, (_, i) => { const t = (i / 160) * Math.PI; const r = 0.8 * Math.cos(5 * t); return [r * Math.cos(t), r * Math.sin(t)] as Pt; }))]; break;
    case "infinity": out = [ring(96, (t) => { const d = 1 + Math.sin(t) ** 2; return [(0.85 * Math.cos(t)) / d, (0.85 * Math.sin(t) * Math.cos(t)) / d]; })]; break;
    case "fan": out = Array.from({ length: 7 }, (_, i) => { const a = Math.PI / 2 + ((i - 3) * Math.PI) / 9; return poly([[0, -0.8], [0.9 * Math.cos(a), -0.8 + 1.6 * Math.sin(a)]], false); }); break;
    case "polygon": out = [ring(6, (t) => [0.8 * Math.cos(t), 0.8 * Math.sin(t)])]; break;
    case "abstract": out = [ring(128, (t) => [0.8 * Math.sin(3 * t + Math.PI / 2), 0.8 * Math.sin(2 * t)])]; break;
    default: out = [];
  }
  return out.map(rr);
}

// ───────────── persistence helpers ─────────────

const s = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const strs = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, max)).slice(0, n) : []);

function migratePaths(raw: unknown): LaserPath[] | null {
  if (!Array.isArray(raw)) return null;
  const out = raw.slice(0, 24).map((p: Record<string, unknown>) => ({
    closed: p?.closed === true,
    pts: Array.isArray(p?.pts) ? (p.pts as unknown[]).slice(0, 220).filter((q): q is [number, number] => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1])).map(([x, y]) => [Math.max(-1.5, Math.min(1.5, x)), Math.max(-1.5, Math.min(1.5, y))] as [number, number]) : [],
  })).filter((p) => p.pts.length >= 2);
  return out.length ? out : null;
}

function migrateShapes(raw: unknown): ShapeCapture[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, SHAPE_CAPTURE_LIMIT).filter((c) => c && typeof c === "object").map((c: Record<string, unknown>) => ({
    id: s(c.id, 64) || `cap-${Math.random().toString(36).slice(2, 10)}`,
    label: s(c.label, 80),
    baseline: c.baseline === true,
    dmx: Array.isArray(c.dmx) ? c.dmx.slice(0, 16).map((v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)))) : [],
    note: s(c.note, 1000),
    image: typeof c.image === "string" && c.image.length <= 90_000 && /^data:image\/(png|jpeg|webp)/.test(c.image) ? c.image : null,
    paths: migratePaths(c.paths),
    at: Number(c.at) || 0,
  }));
}

export function migrateMeta(raw: unknown, id: string): PatternMeta {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const o = r.observed && typeof r.observed === "object" ? (r.observed as Record<string, unknown>) : null;
  return {
    id,
    name: s(r.name, 80),
    description: s(r.description, 1000),
    category: s(r.category, 40),
    tags: strs(r.tags, 20, 30),
    favourite: r.favourite === true,
    notes: s(r.notes, 4000),
    visual: strs(r.visual, 20, 30),
    evidence: Array.isArray(r.evidence) ? (r.evidence as EvidenceRef[]).filter((e) => e && typeof e.id === "string").slice(0, 30).map((e) => ({ id: s(e.id, 64), kind: e.kind ?? "note", label: s(e.label, 200), ref: s(e.ref, 400).replace(/^.*[\\/]/, ""), addedAt: Number(e.addedAt) || 0 })) : [],
    associations: strs(r.associations, 20, 120),
    observed: o ? { identity: s(o.identity, 200), characteristics: s(o.characteristics, 1000), supportedTransforms: s(o.supportedTransforms, 500), limitations: s(o.limitations, 1000), verifiedOn: typeof o.verifiedOn === "string" ? o.verifiedOn.slice(0, 40) : null, status: o.status === "verified" ? "verified" : "observed", verifiedId: s(o.verifiedId, 80), geometryCategory: s(o.geometryCategory, 60), variants: s(o.variants, 200), mappingEvidence: s(o.mappingEvidence, 1000), referencePhoto: s(o.referencePhoto, 200).replace(/^.*[\\/]/, ""), verificationNotes: s(o.verificationNotes, 1000), virtualApproximation: typeof o.virtualApproximation === "string" && /^virtual\/[a-z0-9-]{1,40}$/.test(o.virtualApproximation) ? o.virtualApproximation : null } : null,
    thumbnail: typeof r.thumbnail === "string" && r.thumbnail.length <= 24_000 && /^data:image\/(svg\+xml|png|jpeg|webp)/.test(r.thumbnail) ? r.thumbnail : null,
    shapes: migrateShapes(r.shapes),
    standIn: strs(r.standIn, 40, 60).filter((x) => /^virtual\/[a-z0-9-]{1,40}$/.test(x)),
    updatedAt: Number(r.updatedAt) || 0,
    lastViewedAt: Number(r.lastViewedAt) || 0,
  };
}

export function migrateCatalogue(raw: unknown): PatternCatalogueDoc {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) throw new Error("pattern catalogue without id");
  const meta: Record<string, PatternMeta> = {};
  if (r.meta && typeof r.meta === "object") for (const [k, v] of Object.entries(r.meta as Record<string, unknown>).slice(0, 2000)) meta[k.slice(0, 160)] = migrateMeta(v, k.slice(0, 160));
  return { id: r.id.slice(0, 120), schema: PATTERN_SCHEMA, updatedAt: Number(r.updatedAt) || Date.now(), meta, recent: strs(r.recent, 24, 160) };
}

// ───────────── views, search, filter, sort ─────────────

export interface PatternView {
  entry: PatternEntry;
  meta: PatternMeta;
  displayName: string;
  geometry: GeometryStatus;
}

export function viewOf(entry: PatternEntry, meta: PatternMeta | undefined): PatternView {
  const m = meta ?? emptyMeta(entry.id);
  const geometry: GeometryStatus = entry.source === "virtual" ? "illustrative" : m.observed ? (m.observed.status === "verified" ? "verified" : "observed") : "unknown";
  return { entry, meta: m, displayName: m.name.trim() || entry.defaultName, geometry };
}

export interface PatternQuery {
  text: string;
  source: PatternSource | "all";
  category: string;
  tag: string;
  favouritesOnly: boolean;
  geometry: GeometryStatus | "all";
}
export const EMPTY_QUERY: PatternQuery = { text: "", source: "all", category: "", tag: "", favouritesOnly: false, geometry: "all" };
export type PatternSort = "id" | "name" | "recent" | "favourite" | "category";

export function filterPatterns(views: readonly PatternView[], q: PatternQuery, sort: PatternSort = "id", recent: readonly string[] = []): PatternView[] {
  const text = q.text.trim().toLowerCase();
  const out = views.filter((v) => {
    if (q.source !== "all" && v.entry.source !== q.source) return false;
    if (q.favouritesOnly && !v.meta.favourite) return false;
    if (q.geometry !== "all" && v.geometry !== q.geometry) return false;
    const cat = v.meta.category.trim() || v.entry.category;
    if (q.category && cat !== q.category) return false;
    if (q.tag && !v.meta.tags.includes(q.tag)) return false;
    if (text) {
      const hay = `${v.displayName} ${v.entry.defaultName} ${v.entry.id} ${cat} ${v.meta.description} ${v.meta.notes} ${v.meta.tags.join(" ")} ${v.meta.visual.join(" ")}`.toLowerCase();
      if (!text.split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  });
  const idx = new Map(views.map((v, i) => [v.entry.id, i]));
  const cmp: Record<PatternSort, (a: PatternView, b: PatternView) => number> = {
    id: (a, b) => (idx.get(a.entry.id) ?? 0) - (idx.get(b.entry.id) ?? 0),
    name: (a, b) => a.displayName.localeCompare(b.displayName, undefined, { numeric: true }),
    recent: (a, b) => { const ra = recent.indexOf(a.entry.id); const rb = recent.indexOf(b.entry.id); return (ra < 0 ? 1e9 : ra) - (rb < 0 ? 1e9 : rb); },
    favourite: (a, b) => Number(b.meta.favourite) - Number(a.meta.favourite) || (idx.get(a.entry.id) ?? 0) - (idx.get(b.entry.id) ?? 0),
    category: (a, b) => (a.meta.category || a.entry.category).localeCompare(b.meta.category || b.entry.category) || (idx.get(a.entry.id) ?? 0) - (idx.get(b.entry.id) ?? 0),
  };
  return out.sort(cmp[sort]);
}

export const categoriesOf = (views: readonly PatternView[]): string[] => [...new Set(views.map((v) => v.meta.category.trim() || v.entry.category))].sort();
export const tagsOf = (views: readonly PatternView[]): string[] => [...new Set(views.flatMap((v) => v.meta.tags))].sort();
