/** Adapters that let the resource registry read and write the existing Performance Keys libraries. No data is copied: each adapter is a thin view. */
import type { Adapter, PkResource, ResRef, SamplePayload } from "./bundle";
import { floatToWavB64, hashContent, wavB64ToFloat } from "./bundle";
import { sessionResource, type PerformanceSession, type SessionLibrary } from "./sessions";
import type { InstrumentPreset } from "../audio/types";
import type { SamplerSetup, SampleData, SampleMeta } from "../sampler/types";
import type { SplitProfile } from "../fx/zones";
import type { Macro } from "../fx/macros";
import type { Pattern } from "../rhythm/patterns";
import type { AvMapping, ShowPreset } from "../show/bridge";
import type { PublishedResource } from "../record/production";

const isUser = (id: string) => !/^(factory\.|split\.|macro\.|session\.|show\.f|map\.f|style\.)/.test(id);
const res = (kind: PkResource["kind"], id: string, name: string, data: unknown, requires: ResRef[] = []): PkResource => ({ kind, id, name, data, requires });
const uniq = (r: ResRef[]): ResRef[] => { const s = new Set<string>(); return r.filter((x) => { const k = `${x.kind}:${x.id}`; if (s.has(k)) return false; s.add(k); return true; }); };

export interface PkLibraries {
  presets: { all(): InstrumentPreset[]; put(raw: unknown): boolean; delete(id: string): boolean };
  sampler: { allSetups(): SamplerSetup[]; put(s: unknown): boolean; delete(id: string): void; listSamples(): SampleMeta[]; getSample(id: string, rate?: number): SampleData | null; addSample(s: SampleData): Promise<SampleData>; deleteSample(id: string): Promise<void> };
  rhythm: { allPatterns(): Pattern[]; putPattern(p: unknown): boolean; deletePattern(id: string): void };
  macros: { list(): Macro[]; save(m: Macro): Macro | null; remove(id: string): void };
  zones: { all(): SplitProfile[]; put(p: unknown): boolean; remove(id: string): void };
  show: { presets(): ShowPreset[]; savePreset(p: ShowPreset): ShowPreset | null; removePreset(id: string): void; maps(): AvMapping[]; putMapping(m: unknown): boolean; removeMapping(id: string): void };
  published: { list(): PublishedResource[]; get(id: string): PublishedResource | undefined; put(r: PublishedResource): boolean; remove(id: string): void };
  sessions: SessionLibrary;
  /** Extra adapters (for example the Launchpad layout). */
  extra?: Adapter[];
}

export function sampleToPayload(s: SampleData): SamplePayload {
  const wav = floatToWavB64(s.channels, s.rate);
  return { name: s.name, rate: s.rate, bpm: s.bpm ?? null, ...(s.origin ? { origin: s.origin } : {}), ...(s.info ? { info: s.info } : {}), sha: hashContent(wav), wav };
}

export function makeAdapters(l: PkLibraries): Adapter[] {
  const setupNeeds = (s: SamplerSetup): ResRef[] => uniq([...(s.sampleId ? [s.sampleId] : []), ...s.pads.map((p) => p.sampleId), ...(s.layers ?? []).map((l) => l.sampleId)].filter((id) => id.startsWith("u.")).map((id) => ({ kind: "sample" as const, id })));
  const macroNeeds = (m: Macro): ResRef[] => m.stages.flatMap((st) => (st.action.startsWith("fill:") && isUser(st.action.slice(5)) && st.action.slice(5).startsWith("user.") ? [{ kind: "pattern" as const, id: st.action.slice(5) }] : []));
  const adapters: Adapter[] = [
    { kind: "instrument", list: () => l.presets.all().map((p) => ({ id: p.id, name: p.name, builtin: p.factory })), get: (id) => { const p = l.presets.all().find((x) => x.id === id); return p ? res("instrument", p.id, p.name, { ...p, factory: false, favourite: false }) : null; }, put: (r) => l.presets.put(r.data), remove: (id) => l.presets.delete(id) },
    { kind: "sampler", list: () => l.sampler.allSetups().map((s) => ({ id: s.id, name: s.name, builtin: s.factory })), get: (id) => { const s = l.sampler.allSetups().find((x) => x.id === id); return s ? res("sampler", s.id, s.name, { ...s, factory: false }, setupNeeds(s)) : null; }, put: (r) => l.sampler.put(r.data), remove: (id) => { l.sampler.delete(id); return true; } },
    {
      kind: "sample", list: () => l.sampler.listSamples().map((s) => ({ id: s.id, name: s.name, builtin: s.source === "factory" })),
      get: (id) => { const s = l.sampler.getSample(id); return s ? res("sample", id, s.name, sampleToPayload(s)) : null; },
      put: (r) => { const p = r.data as Partial<SamplePayload> | null; const w = p && typeof p.wav === "string" ? wavB64ToFloat(p.wav) : null; if (!p || !w) return false; void l.sampler.addSample({ id: r.id, name: r.name, rate: w.rate, channels: w.channels, source: "imported", ...(p.origin ? { origin: p.origin } : {}), bpm: p.bpm ?? null, ...(p.info ? { info: p.info as SampleData["info"] } : {}) }); return true; },
      remove: (id) => { void l.sampler.deleteSample(id); return true; },
    },
    { kind: "pattern", list: () => l.rhythm.allPatterns().map((p) => ({ id: p.id, name: p.name, builtin: p.factory === true })), get: (id) => { const p = l.rhythm.allPatterns().find((x) => x.id === id); return p ? res("pattern", p.id, p.name, { ...p, factory: false }) : null; }, put: (r) => l.rhythm.putPattern(r.data), remove: (id) => { l.rhythm.deletePattern(id); return true; } },
    { kind: "macro", list: () => l.macros.list().map((m) => ({ id: m.id, name: m.name, builtin: m.factory })), get: (id) => { const m = l.macros.list().find((x) => x.id === id); return m ? res("macro", m.id, m.name, { ...m, factory: false }, macroNeeds(m)) : null; }, put: (r) => !!l.macros.save({ ...(r.data as Macro), id: r.id, factory: false }), remove: (id) => { l.macros.remove(id); return true; } },
    { kind: "zones", list: () => l.zones.all().map((z) => ({ id: z.id, name: z.name, builtin: z.factory })), get: (id) => { const z = l.zones.all().find((x) => x.id === id); return z ? res("zones", z.id, z.name, { ...z, factory: false }) : null; }, put: (r) => l.zones.put({ ...(r.data as object), id: r.id }), remove: (id) => { l.zones.remove(id); return true; } },
    { kind: "mapping", list: () => l.show.maps().map((m) => ({ id: m.id, name: m.name, builtin: m.id.startsWith("map.f") })), get: (id) => { const m = l.show.maps().find((x) => x.id === id); return m ? res("mapping", m.id, m.name, { ...m, enabled: false }) : null; }, put: (r) => l.show.putMapping({ ...(r.data as object), id: r.id, enabled: false }), remove: (id) => { l.show.removeMapping(id); return true; } },
    { kind: "showpreset", list: () => l.show.presets().map((p) => ({ id: p.id, name: p.name, builtin: p.factory })), get: (id) => { const p = l.show.presets().find((x) => x.id === id); return p ? res("showpreset", p.id, p.name, { ...p, factory: false }) : null; }, put: (r) => !!l.show.savePreset({ ...(r.data as ShowPreset), id: r.id, factory: false }), remove: (id) => { l.show.removePreset(id); return true; } },
    { kind: "published", list: () => l.published.list().map((p) => ({ id: p.id, name: p.name, builtin: false })), get: (id) => { const p = l.published.get(id); return p ? res("published", p.id, p.name, p, p.deps.filter((d) => d.startsWith("u.")).map((d) => ({ kind: "sample" as const, id: d }))) : null; }, put: (r) => l.published.put({ ...(r.data as PublishedResource), id: r.id }), remove: (id) => { l.published.remove(id); return true; } },
    { kind: "session", list: () => l.sessions.list().map((s) => ({ id: s.id, name: s.name, builtin: s.factory })), get: (id) => { const s = l.sessions.get(id); return s ? sessionResource(s as PerformanceSession, l.sessions.needs(id).filter((r) => r.kind === "pattern").map((r) => r.id)) : null; }, put: (r) => l.sessions.put({ ...(r.data as object), id: r.id }), remove: (id) => { l.sessions.remove(id); return true; } },
    ...(l.extra ?? []),
  ];
  return adapters;
}
