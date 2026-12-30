/**
 * Performance Keys resource bundles (WP12–WP14). One model serves three jobs: a portable package of Performance Keys resources
 * (inside the existing `.dbdjpack` / show packages), a Performance Session export, and an installable Performance Pack.
 *
 * A resource is a small JSON document with a kind, a stable id and the other resources it needs. Audio samples are resources
 * too (16-bit WAV, base64) with a content hash, so the same sound is never stored or imported twice. Built-in (factory)
 * resources are never packaged: they exist on every install.
 */

export const BUNDLE_FORMAT = "dbdj.pk-bundle";
/** Highest bundle version this build can read. */
export const BUNDLE_VERSION = 1;
export type ResKind = "instrument" | "sampler" | "sample" | "pattern" | "macro" | "zones" | "mapping" | "showpreset" | "published" | "session" | "launchpad";
export const RES_KINDS: { id: ResKind; label: string; plural: string }[] = [
  { id: "instrument", label: "Instrument", plural: "Instruments" }, { id: "sampler", label: "Sound set", plural: "Sound sets" }, { id: "sample", label: "Sample", plural: "Samples" },
  { id: "pattern", label: "Pattern", plural: "Patterns" }, { id: "macro", label: "Macro", plural: "Macros" }, { id: "zones", label: "Keyboard profile", plural: "Keyboard profiles" },
  { id: "mapping", label: "Visual mapping", plural: "Visual mappings" }, { id: "showpreset", label: "Show preset", plural: "Show presets" }, { id: "published", label: "Published from Studio", plural: "Published from Studio" },
  { id: "session", label: "Session", plural: "Sessions" }, { id: "launchpad", label: "Launchpad layout", plural: "Launchpad layouts" },
];
export interface ResRef { kind: ResKind; id: string }
export const refKey = (r: ResRef): string => `${r.kind}:${r.id}`;
export interface PkResource { kind: ResKind; id: string; name: string; data: unknown; requires: ResRef[] }
export interface PackMeta { id: string; name: string; version: string; author: string; description: string; licence: { name: string; text?: string; url?: string } | null; provenance: string; /** Lowest app version that can use it. */ minApp?: string; /** Other packs this one needs (by pack id, with the lowest version). */ dependsOn?: { id: string; minVersion?: string }[] }
export interface PkBundle { format: typeof BUNDLE_FORMAT; version: number; appVersion: string; createdAt: number; name: string; pack?: PackMeta; resources: PkResource[]; /** Things asked for that could not be included, in plain words. */ warnings: string[] }

export const MAX_RESOURCES = 4000;
export const MAX_BUNDLE_BYTES = 256 * 1024 * 1024;

// ───────────── registry ─────────────
export interface Adapter {
  kind: ResKind;
  /** Everything of this kind. `builtin` ones are never exported. */
  list(): { id: string; name: string; builtin: boolean }[];
  get(id: string): PkResource | null;
  /** Install under this id (replacing an existing resource of that id). Returns false if it was refused. */
  put(r: PkResource): boolean;
  remove(id: string): boolean;
}
export class PkRegistry {
  private by = new Map<ResKind, Adapter>();
  constructor(adapters: Adapter[]) { for (const a of adapters) this.by.set(a.kind, a); }
  kinds(): ResKind[] { return [...this.by.keys()]; }
  list(kind?: ResKind): { kind: ResKind; id: string; name: string; builtin: boolean }[] { return (kind ? [this.by.get(kind)] : [...this.by.values()]).flatMap((a) => (a ? a.list().map((x) => ({ kind: a.kind, ...x })) : [])); }
  has(ref: ResRef): boolean { return this.by.get(ref.kind)?.list().some((x) => x.id === ref.id) ?? false; }
  isBuiltin(ref: ResRef): boolean { return this.by.get(ref.kind)?.list().find((x) => x.id === ref.id)?.builtin ?? false; }
  get(ref: ResRef): PkResource | null { return this.by.get(ref.kind)?.get(ref.id) ?? null; }
  put(r: PkResource): boolean { return this.by.get(r.kind)?.put(r) ?? false; }
  remove(ref: ResRef): boolean { return this.by.get(ref.kind)?.remove(ref.id) ?? false; }
  /** The roots plus everything they need, built-ins excluded. `missing` lists needs that no longer exist. */
  closure(roots: ResRef[]): { items: PkResource[]; missing: ResRef[] } {
    const seen = new Set<string>(), items: PkResource[] = [], missing: ResRef[] = [], queue = [...roots];
    while (queue.length) {
      const r = queue.shift()!; const k = refKey(r); if (seen.has(k)) continue; seen.add(k);
      if (this.isBuiltin(r)) continue;
      const res = this.get(r); if (!res) { missing.push(r); continue; }
      items.push(res); for (const q of res.requires) queue.push(q);
    }
    return { items, missing };
  }
}

// ───────────── export ─────────────
export function buildBundle(reg: PkRegistry, roots: ResRef[], info: { name: string; appVersion: string; pack?: PackMeta; now?: number }): PkBundle {
  const { items, missing } = reg.closure(roots);
  const warnings = missing.map((m) => `${labelOf(m.kind)} “${m.id}” is needed but no longer exists, so it is not included.`);
  return { format: BUNDLE_FORMAT, version: BUNDLE_VERSION, appVersion: info.appVersion, createdAt: info.now ?? Date.now(), name: info.name.slice(0, 80) || "Performance Keys", ...(info.pack ? { pack: info.pack } : {}), resources: items.slice(0, MAX_RESOURCES), warnings };
}
export const labelOf = (k: ResKind): string => RES_KINDS.find((x) => x.id === k)?.label ?? k;

// ───────────── validation ─────────────
export function parseBundle(text: string): { ok: true; bundle: PkBundle } | { ok: false; error: string } {
  if (text.length > MAX_BUNDLE_BYTES) return { ok: false, error: "That bundle is too large." };
  let o: Record<string, unknown>; try { o = JSON.parse(text) as Record<string, unknown>; } catch { return { ok: false, error: "That is not a readable Performance Keys bundle." }; }
  return validateBundle(o);
}
export function validateBundle(o: unknown): { ok: true; bundle: PkBundle } | { ok: false; error: string } {
  if (!o || typeof o !== "object") return { ok: false, error: "That is not a Performance Keys bundle." };
  const b = o as Record<string, unknown>;
  if (b.format !== BUNDLE_FORMAT) return { ok: false, error: "That is not a Performance Keys bundle." };
  if (typeof b.version !== "number" || b.version > BUNDLE_VERSION) return { ok: false, error: `This bundle was made by a newer version (format ${String(b.version)}). Update the app to use it.` };
  if (!Array.isArray(b.resources)) return { ok: false, error: "The bundle has no resources." };
  const kinds = new Set<string>(RES_KINDS.map((k) => k.id)); const seen = new Set<string>(); const resources: PkResource[] = [];
  for (const r of b.resources.slice(0, MAX_RESOURCES)) {
    if (!r || typeof r !== "object") continue; const x = r as Record<string, unknown>;
    if (typeof x.kind !== "string" || !kinds.has(x.kind) || typeof x.id !== "string" || !x.id || x.id.length > 100 || seen.has(`${x.kind}:${x.id}`)) continue;
    seen.add(`${x.kind}:${x.id}`);
    const requires = (Array.isArray(x.requires) ? x.requires : []).flatMap((q): ResRef[] => (q && typeof q === "object" && typeof (q as ResRef).id === "string" && kinds.has((q as ResRef).kind) ? [{ kind: (q as ResRef).kind, id: (q as ResRef).id.slice(0, 100) }] : [])).slice(0, 200);
    resources.push({ kind: x.kind as ResKind, id: x.id, name: typeof x.name === "string" ? x.name.slice(0, 80) : x.id, data: x.data, requires });
  }
  const p = b.pack as Record<string, unknown> | undefined;
  const pack: PackMeta | undefined = p && typeof p === "object" && typeof p.id === "string" ? { id: p.id.slice(0, 80), name: String(p.name ?? p.id).slice(0, 80), version: String(p.version ?? "1.0.0").slice(0, 20), author: String(p.author ?? "").slice(0, 80), description: String(p.description ?? "").slice(0, 400), licence: p.licence && typeof p.licence === "object" ? { name: String((p.licence as Record<string, unknown>).name ?? "").slice(0, 80), ...(typeof (p.licence as Record<string, unknown>).text === "string" ? { text: ((p.licence as Record<string, unknown>).text as string).slice(0, 4000) } : {}), ...(typeof (p.licence as Record<string, unknown>).url === "string" ? { url: ((p.licence as Record<string, unknown>).url as string).slice(0, 300) } : {}) } : null, provenance: String(p.provenance ?? "").slice(0, 200), ...(typeof p.minApp === "string" ? { minApp: p.minApp.slice(0, 20) } : {}), ...(Array.isArray(p.dependsOn) ? { dependsOn: p.dependsOn.flatMap((d): { id: string; minVersion?: string }[] => (d && typeof d === "object" && typeof (d as { id?: unknown }).id === "string" ? [{ id: (d as { id: string }).id.slice(0, 80), ...(typeof (d as { minVersion?: unknown }).minVersion === "string" ? { minVersion: (d as { minVersion: string }).minVersion.slice(0, 20) } : {}) }] : [])).slice(0, 20) } : {}) } : undefined;
  return { ok: true, bundle: { format: BUNDLE_FORMAT, version: b.version, appVersion: String(b.appVersion ?? ""), createdAt: typeof b.createdAt === "number" ? b.createdAt : 0, name: typeof b.name === "string" ? b.name.slice(0, 80) : "Bundle", ...(pack ? { pack } : {}), resources, warnings: Array.isArray(b.warnings) ? b.warnings.filter((w): w is string => typeof w === "string").slice(0, 50) : [] } };
}

// ───────────── content hashing (dedupe) ─────────────
/** FNV-1a over a stable JSON of the data: equal content ⇒ equal hash, so identical resources and assets are recognised. */
export function hashContent(v: unknown): string {
  const s = typeof v === "string" ? v : stable(v); let h1 = 0x811c9dc5, h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0; h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0; }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}
const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

// ───────────── import ─────────────
export type ImportStatus = "new" | "same" | "conflict" | "incompatible";
export type Resolution = "keep-both" | "replace" | "skip";
export interface PreviewItem { kind: ResKind; id: string; name: string; status: ImportStatus; /** Plain-words reason (conflict / incompatible / missing need). */ note: string; /** Needs that neither this bundle nor this install provides. */ missing: ResRef[] }
export interface ImportPreview { items: PreviewItem[]; counts: Record<ImportStatus, number>; missing: ResRef[]; tooNew: boolean; summary: string }

/** What would happen if this bundle were imported, without changing anything. */
export function previewImport(b: PkBundle, reg: PkRegistry, appVersion: string): ImportPreview {
  const inBundle = new Set(b.resources.map((r) => refKey(r)));
  const items: PreviewItem[] = []; const allMissing = new Map<string, ResRef>();
  const tooNew = !!b.pack?.minApp && cmpVersion(b.pack.minApp, appVersion) > 0;
  for (const r of b.resources) {
    const local = reg.get({ kind: r.kind, id: r.id });
    const need = r.requires.filter((q) => !inBundle.has(refKey(q)) && !reg.has(q)); for (const q of need) allMissing.set(refKey(q), q);
    let status: ImportStatus = "new", note = "";
    if (tooNew) { status = "incompatible"; note = `Needs app version ${b.pack!.minApp} or newer.`; }
    else if (local) { if (hashContent(local.data) === hashContent(r.data)) { status = "same"; note = "You already have this."; } else { status = "conflict"; note = `You already have a different “${local.name}” with the same id.`; } }
    items.push({ kind: r.kind, id: r.id, name: r.name, status, note: need.length ? `${note} Needs ${need.map((q) => `${labelOf(q.kind).toLowerCase()} “${q.id}”`).join(", ")}, which is not available.`.trim() : note, missing: need });
  }
  const counts: Record<ImportStatus, number> = { new: 0, same: 0, conflict: 0, incompatible: 0 }; for (const i of items) counts[i.status]++;
  const parts = [`${counts.new} new`]; if (counts.same) parts.push(`${counts.same} already here`); if (counts.conflict) parts.push(`${counts.conflict} in conflict`); if (counts.incompatible) parts.push(`${counts.incompatible} incompatible`);
  return { items, counts, missing: [...allMissing.values()], tooNew, summary: `${items.length} resources: ${parts.join(", ")}${allMissing.size ? `; ${allMissing.size} needed resources are missing` : ""}.` };
}

export interface ImportOptions { resolution: Resolution; /** Per-resource override, keyed by refKey. */ overrides?: Record<string, Resolution>; /** Install only these (default: all that are new or in conflict). */ only?: Set<string>; newId?: (kind: ResKind) => string }
export interface ImportResult { installed: { kind: ResKind; id: string; name: string; from: string }[]; skipped: { kind: ResKind; id: string; why: string }[]; remapped: { from: string; to: string }[]; warnings: string[] }
const defaultNewId = (k: ResKind) => `${k === "sample" ? "u" : "user"}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Deep-replaces ids in resource data. Only exact string matches are replaced, so names and notes are never touched. */
function remapIds<T>(v: T, map: ReadonlyMap<string, string>): T {
  if (typeof v === "string") return (map.get(v) ?? v) as unknown as T;
  if (Array.isArray(v)) return v.map((x) => remapIds(x, map)) as unknown as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, remapIds(x, map)])) as unknown as T;
  return v;
}
const ORDER: ResKind[] = ["sample", "instrument", "sampler", "pattern", "macro", "zones", "mapping", "showpreset", "launchpad", "published", "session"];

/** Installs the bundle. Conflicts keep both by default (the new one gets a fresh id and everything that pointed at it is repointed). */
export function applyImport(b: PkBundle, reg: PkRegistry, opts: ImportOptions): ImportResult {
  const result: ImportResult = { installed: [], skipped: [], remapped: [], warnings: [] };
  const newId = opts.newId ?? defaultNewId; const idMap = new Map<string, string>();
  const decide = (r: PkResource): Resolution | "same" => {
    const local = reg.get({ kind: r.kind, id: r.id }); if (!local) return "keep-both"; // new: install as is
    if (hashContent(local.data) === hashContent(r.data)) return "same";
    return opts.overrides?.[refKey(r)] ?? opts.resolution;
  };
  const chosen = b.resources.filter((r) => !opts.only || opts.only.has(refKey(r)));
  // First decide ids, so references between imported resources can be repointed whatever order they install in.
  const plan = new Map<string, { r: PkResource; id: string; mode: "install" | "replace" }>();
  for (const r of chosen) {
    const d = decide(r);
    if (d === "same") { result.skipped.push({ kind: r.kind, id: r.id, why: "already installed" }); continue; }
    if (d === "skip") { result.skipped.push({ kind: r.kind, id: r.id, why: "skipped (kept yours)" }); continue; }
    const exists = !!reg.get({ kind: r.kind, id: r.id });
    if (d === "replace") { plan.set(refKey(r), { r, id: r.id, mode: "replace" }); continue; }
    if (exists) { const to = newId(r.kind); idMap.set(r.id, to); result.remapped.push({ from: r.id, to }); plan.set(refKey(r), { r, id: to, mode: "install" }); } else plan.set(refKey(r), { r, id: r.id, mode: "install" });
  }
  const ordered = [...plan.values()].sort((a, b2) => ORDER.indexOf(a.r.kind) - ORDER.indexOf(b2.r.kind));
  for (const p of ordered) {
    const data = idMap.size ? remapIds(p.r.data, idMap) : p.r.data;
    const requires = p.r.requires.map((q) => ({ kind: q.kind, id: idMap.get(q.id) ?? q.id }));
    const ok = reg.put({ kind: p.r.kind, id: p.id, name: p.r.name, data, requires });
    if (ok) result.installed.push({ kind: p.r.kind, id: p.id, name: p.r.name, from: p.r.id }); else result.skipped.push({ kind: p.r.kind, id: p.r.id, why: "could not be installed" });
  }
  for (const r of b.resources) for (const q of r.requires) if (!reg.has({ kind: q.kind, id: idMap.get(q.id) ?? q.id }) && !b.resources.some((x) => x.kind === q.kind && x.id === q.id)) result.warnings.push(`“${r.name}” needs ${labelOf(q.kind).toLowerCase()} “${q.id}”, which is not installed.`);
  return result;
}

export function cmpVersion(a: string, b: string): number {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0), pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] ?? 0) - (pb[i] ?? 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}

// ───────────── sample payloads ─────────────
export interface SamplePayload { name: string; rate: number; bpm: number | null; origin?: string; info?: unknown; sha: string; wav: string }
export function floatToWavB64(channels: Float32Array[], rate: number): string {
  const n = channels[0]?.length ?? 0, nc = Math.min(2, channels.length) || 1, bytes = new Uint8Array(44 + n * nc * 2), dv = new DataView(bytes.buffer);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); dv.setUint32(4, 36 + n * nc * 2, true); w(8, "WAVEfmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, nc, true); dv.setUint32(24, rate, true); dv.setUint32(28, rate * nc * 2, true); dv.setUint16(32, nc * 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, n * nc * 2, true);
  let o = 44; for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) { const v = Math.max(-1, Math.min(1, channels[c]![i] ?? 0)); dv.setInt16(o, Math.round(v < 0 ? v * 32768 : v * 32767), true); o += 2; }
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function wavB64ToFloat(b64: string): { rate: number; channels: Float32Array[] } | null {
  try {
    const bin = atob(b64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dv = new DataView(bytes.buffer); if (bin.slice(0, 4) !== "RIFF" || bin.slice(8, 12) !== "WAVE") return null;
    const nc = dv.getUint16(22, true), rate = dv.getUint32(24, true), bits = dv.getUint16(34, true); if (bits !== 16 || nc < 1 || nc > 2) return null;
    const n = Math.floor((dv.getUint32(40, true)) / (nc * 2)); const ch = Array.from({ length: nc }, () => new Float32Array(n));
    let o = 44; for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) { { const q = dv.getInt16(o, true); ch[c]![i] = q < 0 ? q / 32768 : q / 32767; } o += 2; }
    return { rate, channels: ch };
  } catch { return null; }
}
