/**
 * Sampler library: factory and user setups (kits, Pitch Play, slicers), the sample list (factory + imported + captured),
 * favourites, and persistence. Settings are small JSON in local storage; audio for imported and captured samples lives in a
 * SampleStore (IndexedDB in the app), so banks survive restarts without bloating settings. Original music files are never
 * touched: capture copies PCM, import reads a file.
 */
import { Emitter } from "../../core/events";
import { FACTORY_SAMPLES, factorySample, factorySetups } from "./kits";
import { DEFAULT_PAD, DEFAULT_REMIX, MAX_LAYERS, emptySetup, type SampleLayer, type PadDef, type RemixSettings, type SampleInfo, type SampleData, type SampleMeta, type SamplerKind, type SamplerSetup } from "./types";

export interface SampleStore {
  put(s: SampleData): Promise<void>;
  get(id: string): Promise<SampleData | null>;
  delete(id: string): Promise<void>;
  list(): Promise<SampleData[]>;
}
export interface SettingsStore { get(): string | null; set(v: string): boolean; quarantine?(raw: string): void }
export const SETUP_FORMAT = "dbdj.pk-sampler-setup";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const numOr = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : d);

export function sanitisePad(p: unknown): PadDef | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  if (typeof o.sampleId !== "string" || typeof o.note !== "number") return null;
  const trim = Array.isArray(o.trim) ? [numOr(o.trim[0], 0, 1, 0), numOr(o.trim[1], 0, 1, 1)] as [number, number] : [0, 1] as [number, number];
  if (trim[1] <= trim[0]) { trim[0] = 0; trim[1] = 1; }
  return {
    note: Math.round(clamp(o.note, 0, 127)), sampleId: o.sampleId.slice(0, 80), gain: numOr(o.gain, 0, 2, 1), semis: numOr(o.semis, -36, 36, 0), attack: numOr(o.attack, 0, 5, DEFAULT_PAD.attack), release: numOr(o.release, 0, 10, DEFAULT_PAD.release),
    loop: o.loop === true, reverse: o.reverse === true, trim, choke: typeof o.choke === "number" ? Math.round(clamp(o.choke, 0, 16)) : null, hold: o.hold === true, poly: Math.round(numOr(o.poly, 1, 16, 4)), velocity: o.velocity !== false,
    ...(typeof o.label === "string" ? { label: o.label.slice(0, 40) } : {}),
  };
}
export function sanitiseRemix(r: unknown): RemixSettings | undefined {
  if (!r || typeof r !== "object") return undefined;
  const o = r as Record<string, unknown>;
  const q = o.quality === "fast" || o.quality === "high" ? o.quality : "balanced";
  const bpm = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 20 && v <= 400 ? v : null);
  return { mode: o.mode === "independent" ? "independent" : "classic", sampleBpm: bpm(o.sampleBpm), targetBpm: o.targetBpm === "deck" ? "deck" : bpm(o.targetBpm), stretch: numOr(o.stretch, 0.25, 4, DEFAULT_REMIX.stretch), fineCents: numOr(o.fineCents, -100, 100, 0), formant: o.formant === true, quality: q, ...(o.engine === "live" ? { engine: "live" as const } : {}) };
}
export function sanitiseSetup(s: unknown): SamplerSetup | null {
  if (!s || typeof s !== "object") return null;
  const o = s as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.name !== "string") return null;
  const kind = (["kit", "pitch", "slicer"] as const).find((k) => k === o.kind);
  if (!kind) return null;
  const d = emptySetup(o.id.slice(0, 60), o.name.slice(0, 60), kind as SamplerKind);
  const trim = Array.isArray(o.trim) ? [numOr(o.trim[0], 0, 1, 0), numOr(o.trim[1], 0, 1, 1)] as [number, number] : d.trim;
  const slices = Array.isArray(o.slices) ? [...new Set(o.slices.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).map((x) => clamp(x, 0, 0.999)))].sort((a, b) => a - b).slice(0, 64) : [0];
  const order = Array.isArray(o.order) ? o.order.filter((x): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 64).slice(0, 64) : undefined;
  return {
    ...d, description: typeof o.description === "string" ? o.description.slice(0, 300) : "", factory: false,
    pads: Array.isArray(o.pads) ? o.pads.slice(0, 128).map(sanitisePad).filter((p): p is PadDef => !!p) : [], fold: o.fold !== false,
    sampleId: typeof o.sampleId === "string" ? o.sampleId.slice(0, 80) : null, rootNote: Math.round(numOr(o.rootNote, 0, 127, 60)), mono: o.mono === true,
    slices: slices.length ? (slices[0]! > 0 ? [0, ...slices] : slices) : [0], ...(order && order.length ? { order } : {}), firstNote: Math.round(numOr(o.firstNote, 0, 120, 48)),
    gain: numOr(o.gain, 0, 2, 1), attack: numOr(o.attack, 0, 5, d.attack), release: numOr(o.release, 0, 10, d.release), loop: o.loop === true, reverse: o.reverse === true, hold: o.hold === true,
    poly: Math.round(numOr(o.poly, 1, 16, 8)), pitchVar: numOr(o.pitchVar, 0, 12, 0), altReverse: o.altReverse === true, trim: trim[1] > trim[0] ? trim : [0, 1],
    ...(sanitiseRemix(o.remix) ? { remix: sanitiseRemix(o.remix)! } : {}),
    ...(kind === "pitch" && sanitiseLayers(o.layers).length ? { layers: sanitiseLayers(o.layers) } : {}),
  };
}
export function sanitiseLayers(x: unknown): SampleLayer[] {
  if (!Array.isArray(x)) return [];
  const out: SampleLayer[] = [];
  for (const l of x.slice(0, MAX_LAYERS)) {
    if (!l || typeof l !== "object") continue; const o = l as Record<string, unknown>; if (typeof o.sampleId !== "string" || !o.sampleId) continue;
    const lo = Math.round(numOr(o.lo, 0, 127, 0)), hi = Math.round(numOr(o.hi, 0, 127, 127)), vl = Math.round(numOr(o.velLo, 1, 127, 1)), vh = Math.round(numOr(o.velHi, 1, 127, 127));
    out.push({ sampleId: o.sampleId.slice(0, 80), root: Math.round(numOr(o.root, 0, 127, 60)), lo: Math.min(lo, hi), hi: Math.max(lo, hi), velLo: Math.min(vl, vh), velHi: Math.max(vl, vh), gain: numOr(o.gain, 0, 2, 1) });
  }
  return out;
}

interface Saved { setups: SamplerSetup[]; active: string | null; favourites: string[]; meta: Record<string, { name: string; source: "imported" | "captured"; origin?: string; bpm?: number | null }> }

export class SamplerLibrary extends Emitter<{ change: null }> {
  private user: SamplerSetup[] = [];
  private active_: string | null = null;
  private favs = new Set<string>();
  private meta = new Map<string, Saved["meta"][string]>();
  private cache = new Map<string, SampleData>();
  private factory = factorySetups();
  loadIssues: string[] = [];

  constructor(private readonly settings: SettingsStore, private readonly samples: SampleStore | null = null) {
    super();
    const raw = settings.get();
    if (raw) {
      try {
        const j = JSON.parse(raw) as Partial<Saved>;
        this.user = (Array.isArray(j.setups) ? j.setups : []).map(sanitiseSetup).filter((x): x is SamplerSetup => !!x).slice(0, 100);
        this.active_ = typeof j.active === "string" ? j.active : null;
        this.favs = new Set(Array.isArray(j.favourites) ? j.favourites.filter((x): x is string => typeof x === "string").slice(0, 500) : []);
        for (const [k, v] of Object.entries(j.meta ?? {})) if (v && typeof v.name === "string") this.meta.set(k, { name: v.name.slice(0, 80), source: v.source === "captured" ? "captured" : "imported", origin: typeof v.origin === "string" ? v.origin.slice(0, 120) : undefined, bpm: typeof v.bpm === "number" ? v.bpm : null });
      } catch { this.loadIssues.push("Saved sampler settings were damaged and have been set aside."); try { settings.quarantine?.(raw); } catch { /* ok */ } }
    }
    if (this.active_ && !this.setup(this.active_)) this.active_ = null;
  }

  /** Load the audio of imported and captured samples (call once at start; failures are reported, never thrown). */
  async init(): Promise<void> {
    if (!this.samples) return;
    try {
      for (const s of await this.samples.list()) { this.cache.set(s.id, s); if (!this.meta.has(s.id)) this.meta.set(s.id, { name: s.name, source: s.source === "captured" ? "captured" : "imported", origin: s.origin, bpm: s.bpm ?? null }); }
      this.emit("change", null);
    } catch (e) { this.loadIssues.push(`Could not read saved samples: ${String(e)}`); }
  }

  // ───────────── samples ─────────────
  /** Synchronous lookup used by the playback engine. */
  sample = (id: string, rate: number): SampleData | null => this.cache.get(id) ?? factorySample(id, rate);
  listSamples(query = ""): SampleMeta[] {
    const q = query.trim().toLowerCase();
    const fs: SampleMeta[] = FACTORY_SAMPLES.map((f) => ({ id: f.id, name: f.name, source: "factory", origin: "Built-in (synthesised)", rate: 48000, frames: 0, seconds: 0, favourite: this.favs.has(f.id) }));
    const us: SampleMeta[] = [...this.cache.values()].map((s) => ({ id: s.id, name: this.meta.get(s.id)?.name ?? s.name, source: s.source, origin: s.origin, bpm: s.bpm ?? null, ...(s.info ? { info: s.info } : {}), rate: s.rate, frames: s.channels[0]?.length ?? 0, seconds: (s.channels[0]?.length ?? 0) / s.rate, favourite: this.favs.has(s.id) }));
    return [...us, ...fs].filter((m) => !q || m.name.toLowerCase().includes(q)).sort((a, b) => Number(b.favourite) - Number(a.favourite));
  }
  getSample(id: string, rate = 48000): SampleData | null { return this.sample(id, rate); }
  async addSample(s: SampleData): Promise<SampleData> {
    const d: SampleData = { ...s, id: s.id.startsWith("u.") ? s.id : `u.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: s.name.slice(0, 80) };
    this.cache.set(d.id, d); this.meta.set(d.id, { name: d.name, source: d.source === "captured" ? "captured" : "imported", origin: d.origin, bpm: d.bpm ?? null });
    try { await this.samples?.put(d); } catch (e) { this.loadIssues.push(`Could not save “${d.name}” for next time: ${String(e)}`); }
    this.save(); return d;
  }
  async deleteSample(id: string): Promise<void> { this.cache.delete(id); this.meta.delete(id); this.favs.delete(id); try { await this.samples?.delete(id); } catch { /* ok */ } this.save(); }
  /** Set or clear the root note of a sample (manual override of the detector). */
  setSampleInfo(id: string, patch: Partial<SampleInfo>): boolean {
    const s = this.cache.get(id); if (!s) return false;
    s.info = { captureKind: "file", ...s.info, ...patch }; void this.samples?.put(s).catch(() => undefined); this.emit("change", null); return true;
  }
  renameSample(id: string, name: string): void { const m = this.meta.get(id), s = this.cache.get(id); if (m && s) { m.name = name.slice(0, 80) || m.name; s.name = m.name; void this.samples?.put(s).catch(() => undefined); this.save(); } }
  setFavourite(id: string, on: boolean): void { if (on) this.favs.add(id); else this.favs.delete(id); this.save(); }
  isFavourite(id: string): boolean { return this.favs.has(id); }

  // ───────────── setups ─────────────
  allSetups(): SamplerSetup[] { return [...this.factory, ...this.user]; }
  setup(id: string | null): SamplerSetup | null { return id ? this.allSetups().find((s) => s.id === id) ?? null : null; }
  active(): SamplerSetup | null { return this.setup(this.active_); }
  activeId(): string | null { return this.active_; }
  /** null = the synth instruments. */
  select(id: string | null): boolean { if (id !== null && !this.setup(id)) return false; this.active_ = id; this.save(); return true; }
  create(kind: SamplerKind, name: string, sampleId: string | null): SamplerSetup {
    const s = emptySetup(`user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name.slice(0, 60) || "My sampler", kind);
    s.sampleId = sampleId; s.firstNote = 48; s.rootNote = 60;
    if (kind === "kit" && sampleId) s.pads = [{ ...DEFAULT_PAD, note: 48, sampleId }];
    this.user.push(s); this.save(); return s;
  }
  /** Edit a setup; editing a factory setup edits a copy and returns it. */
  edit(id: string, fn: (s: SamplerSetup) => void): SamplerSetup | null {
    let s = this.user.find((x) => x.id === id);
    if (!s) { const f = this.factory.find((x) => x.id === id); if (!f) return null; s = { ...JSON.parse(JSON.stringify(f)) as SamplerSetup, id: `user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: `${f.name} (mine)`, factory: false }; this.user.push(s); if (this.active_ === id) this.active_ = s.id; }
    fn(s);
    const clean = sanitiseSetup(s); if (clean) Object.assign(s, clean, { factory: false });
    this.save(); return s;
  }
  duplicate(id: string): SamplerSetup | null { const src = this.setup(id); if (!src) return null; const c = { ...JSON.parse(JSON.stringify(src)) as SamplerSetup, id: `user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: `${src.name} (copy)`, factory: false }; this.user.push(c); this.save(); return c; }
  /** Install a sound set under its own id (package import). Factory ids are never overwritten. */
  put(s: unknown): boolean { const c = sanitiseSetup(s); if (!c || this.factory.some((f) => f.id === c.id)) return false; const i = this.user.findIndex((x) => x.id === c.id); if (i >= 0) this.user[i] = c; else this.user.push(c); this.save(); return true; }
  delete(id: string): void { this.user = this.user.filter((s) => s.id !== id); if (this.active_ === id) this.active_ = null; this.save(); }
  export(id: string): string | null { const s = this.setup(id); return s ? JSON.stringify({ format: SETUP_FORMAT, version: 1, note: "Samples are referenced by id and are not included in this file.", setup: s }, null, 2) : null; }
  import(text: string): { ok: true; setup: SamplerSetup } | { ok: false; error: string } {
    try {
      const j = JSON.parse(text) as { format?: string; setup?: unknown };
      if (j.format !== SETUP_FORMAT) return { ok: false, error: "Not a Performance Keys sampler file" };
      const s = sanitiseSetup(j.setup); if (!s) return { ok: false, error: "The setup is damaged" };
      s.id = `user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`; this.user.push(s); this.save();
      return { ok: true, setup: s };
    } catch { return { ok: false, error: "That is not valid JSON" }; }
  }

  private save(): void {
    const meta: Saved["meta"] = {}; for (const [k, v] of this.meta) meta[k] = v;
    try { this.settings.set(JSON.stringify({ version: 1, setups: this.user, active: this.active_, favourites: [...this.favs], meta } satisfies Saved & { version: number })); } catch { /* optional */ }
    this.emit("change", null);
  }
}

/** IndexedDB-backed sample store for the app. Everything is best-effort: failures surface as library messages, never as crashes. */
export function indexedDbSampleStore(name = "dbdj-pk-samples"): SampleStore | null {
  if (typeof indexedDB === "undefined") return null;
  const open = () => new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore("samples", { keyPath: "id" }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => { const db = await open(); try { return await new Promise<T>((res, rej) => { const t = db.transaction("samples", mode); const q = fn(t.objectStore("samples")); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); } finally { db.close(); } };
  return {
    put: async (s) => { await run("readwrite", (st) => st.put(s)); },
    get: async (id) => ((await run("readonly", (st) => st.get(id))) as SampleData | undefined) ?? null,
    delete: async (id) => { await run("readwrite", (st) => st.delete(id)); },
    list: async () => ((await run("readonly", (st) => st.getAll())) as SampleData[]) ?? [],
  };
}
