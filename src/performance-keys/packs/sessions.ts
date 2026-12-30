/**
 * Performance Sessions (WP13): a complete, recallable performing setup. It extends the live preset (Smart Play, beat engine,
 * instrument, what to follow) with the sound set, keyboard profile, macros, mix, show mappings and Launchpad layout, and lists what
 * it needs so a missing resource is reported before anything changes. A session stores settings only — never audio, never deck
 * state, and never anything that touches lighting outputs. Factory sessions are small patches over whatever is current.
 */
import type { LiveSetup } from "../livepresets";
import type { PkResource, ResRef } from "./bundle";

export type Activation = "now" | "beat" | "bar";
export interface SessionMix { pan: number; routing: "master" | "cue" | "both"; lowDb: number; highDb: number; volume: number }
export interface SessionLive { smart?: Partial<LiveSetup["smart"]>; rhythm?: Partial<LiveSetup["rhythm"]>; instrument?: string; follow?: LiveSetup["follow"]; manualKey?: string | null; timing?: LiveSetup["timing"] }
export interface SessionState {
  live: SessionLive;
  sampler: string | null; zones: string | null;
  /** Macros this session is built around (shown first; the wheel one is driven by the mod wheel). */
  macros: string[]; wheelMacro: string | null;
  mix: Partial<SessionMix>;
  /** Show-mapping ids switched on; every other mapping is switched off. null = leave as is. */
  mappings: string[] | null; showEnabled: boolean | null;
  launchpad: string | null;
}
export interface PerformanceSession { id: string; name: string; note: string; tags: string[]; favourite: boolean; factory: boolean; at: number; pack: string | null; state: SessionState }

export interface SessionHost {
  /** The complete current state (used to save a session). */
  capture(): SessionState;
  /** Applies a state; returns plain-words warnings for anything that could not be applied. */
  apply(s: SessionState): string[];
  has(ref: ResRef): boolean;
  /** Releases held notes, restores macros that moved parameters and stops running patterns, before a different session starts. */
  releaseTransient(): void;
  schedule(q: "beat" | "bar", fn: () => void): void;
}
export interface SessionStore { get(): string | null; set(v: string): boolean }
export const SESSION_FORMAT = "dbdj.pk-session";
export const MAX_SESSIONS = 200;

const id = () => `user.s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const str = (v: unknown, n: number, d = "") => (typeof v === "string" ? v.slice(0, n) : d);
const oneOf = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
const num = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : undefined);

export function sanitiseState(x: unknown): SessionState {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>; const m = (o.mix && typeof o.mix === "object" ? o.mix : {}) as Record<string, unknown>;
  const live = (o.live && typeof o.live === "object" ? JSON.parse(JSON.stringify(o.live)) : {}) as SessionLive;
  const mix: Partial<SessionMix> = {}; const pan = num(m.pan, -1, 1), lo = num(m.lowDb, -24, 12), hi = num(m.highDb, -24, 12), vol = num(m.volume, 0, 1);
  if (pan !== undefined) mix.pan = pan; if (lo !== undefined) mix.lowDb = lo; if (hi !== undefined) mix.highDb = hi; if (vol !== undefined) mix.volume = vol;
  if (m.routing !== undefined) mix.routing = oneOf(m.routing, ["master", "cue", "both"] as const, "master");
  return {
    live, sampler: typeof o.sampler === "string" ? o.sampler.slice(0, 100) : null, zones: typeof o.zones === "string" ? o.zones.slice(0, 100) : null,
    macros: Array.isArray(o.macros) ? o.macros.filter((v): v is string => typeof v === "string").slice(0, 40) : [], wheelMacro: typeof o.wheelMacro === "string" ? o.wheelMacro.slice(0, 100) : null,
    mix, mappings: Array.isArray(o.mappings) ? o.mappings.filter((v): v is string => typeof v === "string").slice(0, 100) : null, showEnabled: typeof o.showEnabled === "boolean" ? o.showEnabled : null,
    launchpad: typeof o.launchpad === "string" ? o.launchpad.slice(0, 100) : null,
  };
}
export function sanitiseSession(x: unknown): PerformanceSession | null {
  if (!x || typeof x !== "object") return null; const o = x as Record<string, unknown>; if (typeof o.id !== "string" || !o.id) return null;
  return { id: o.id.slice(0, 100), name: str(o.name, 60, "Session").trim() || "Session", note: str(o.note, 300), tags: Array.isArray(o.tags) ? o.tags.filter((t): t is string => typeof t === "string").map((t) => t.slice(0, 24)).slice(0, 8) : [], favourite: o.favourite === true, factory: false, at: typeof o.at === "number" ? o.at : 0, pack: typeof o.pack === "string" ? o.pack.slice(0, 80) : null, state: sanitiseState(o.state) };
}

/** What a session needs from this install. Built-in resources (ids starting "factory." or "split." / "macro.") are checked like any other. */
export function requiresOf(s: SessionState, patternIds: string[] = []): ResRef[] {
  const r: ResRef[] = [];
  if (s.live.instrument) r.push({ kind: "instrument", id: s.live.instrument });
  if (s.sampler) r.push({ kind: "sampler", id: s.sampler });
  if (s.zones) r.push({ kind: "zones", id: s.zones });
  for (const m of s.macros) r.push({ kind: "macro", id: m });
  if (s.wheelMacro && !s.macros.includes(s.wheelMacro)) r.push({ kind: "macro", id: s.wheelMacro });
  for (const m of s.mappings ?? []) r.push({ kind: "mapping", id: m });
  if (s.launchpad) r.push({ kind: "launchpad", id: s.launchpad });
  for (const p of patternIds) r.push({ kind: "pattern", id: p });
  const seen = new Set<string>(); return r.filter((x) => { const k = `${x.kind}:${x.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

export const FACTORY_SESSIONS: PerformanceSession[] = [
  fs("festival-keys", "Festival Keys", "Big supersaw chords on the beat; Scale Lock keeps every key in tune with the track.", ["festival", "chords"], { live: { smart: { mode: "scale-lock" }, rhythm: { mode: "off" }, instrument: "factory.festival-synth" }, macros: ["macro.buildup", "macro.drop"], wheelMacro: "macro.buildup", zones: "split.play-fx" }),
  fs("vocal-remix", "Vocal Remix", "Play sliced and pitched samples over the track; keys outside the sample range are off.", ["samples", "remix"], { live: { smart: { mode: "traditional" }, rhythm: { mode: "off" } }, macros: ["macro.transition"], zones: "split.whole" }),
  fs("disco-keys", "Disco Keys", "Easy Play on strings with a disco accompaniment.", ["disco", "accompaniment"], { live: { smart: { mode: "easy-play" }, rhythm: { mode: "accompaniment", styleId: "disco" }, instrument: "factory.disco-strings" }, wheelMacro: "macro.transition" }),
  fs("ambient-breakdown", "Ambient Breakdown", "Pad, one-finger chords and a slow ambient accompaniment for a breakdown.", ["ambient", "breakdown"], { live: { smart: { mode: "one-finger" }, rhythm: { mode: "accompaniment", styleId: "ambient" }, instrument: "factory.warm-ambient-pad" }, macros: ["macro.breakdown"], wheelMacro: "macro.breakdown" }),
  fs("drum-performance", "Drum Performance", "The keyboard is a drum pad set; the beat engine is off so you play every hit.", ["drums"], { live: { smart: { mode: "traditional" }, rhythm: { mode: "off" }, instrument: "factory.drum-performance" }, zones: "split.whole" }),
  fs("beginner-easy-play", "Beginner Easy Play", "Every key fits the track: Easy Play on a friendly melody sound.", ["beginner"], { live: { smart: { mode: "easy-play" }, rhythm: { mode: "off" }, instrument: "factory.beginner-melody" }, zones: "split.whole" }),
];
function fs(slug: string, name: string, note: string, tags: string[], p: Partial<SessionState> & { live: SessionLive }): PerformanceSession {
  return { id: `session.${slug}`, name, note, tags, favourite: false, factory: true, at: 0, pack: null, state: { sampler: null, zones: null, macros: [], wheelMacro: null, mix: {}, mappings: null, showEnabled: null, launchpad: null, ...p } };
}

export interface ActivateResult { ok: boolean; missing: ResRef[]; warnings: string[]; scheduled: boolean }

export class SessionLibrary {
  private user: PerformanceSession[] = []; private favs = new Set<string>(); private active_: string | null = null;
  private listeners = new Set<() => void>(); private pending = 0; issues: string[] = [];
  constructor(private readonly host: SessionHost, private readonly store: SessionStore | null = null, private readonly patternsOf: (s: SessionState) => string[] = () => []) {
    try { const raw = store?.get(); if (raw) { const j = JSON.parse(raw) as { user?: unknown[]; favs?: unknown[]; active?: unknown }; this.user = (j.user ?? []).map(sanitiseSession).filter((s): s is PerformanceSession => !!s).slice(0, MAX_SESSIONS); this.favs = new Set((j.favs ?? []).filter((v): v is string => typeof v === "string")); this.active_ = typeof j.active === "string" ? j.active : null; } } catch { this.issues.push("Saved sessions could not be read; starting with the built-in ones."); }
  }
  on(l: () => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  list(): PerformanceSession[] { return [...FACTORY_SESSIONS, ...this.user].map((s) => ({ ...s, favourite: this.favs.has(s.id) || (!s.factory && s.favourite) })); }
  get(id_: string): PerformanceSession | null { return this.list().find((s) => s.id === id_) ?? null; }
  activeId(): string | null { return this.active_; }
  search(q: string, o: { favourites?: boolean; tag?: string } = {}): PerformanceSession[] {
    const t = q.trim().toLowerCase();
    return this.list().filter((s) => (!o.favourites || s.favourite) && (!o.tag || s.tags.includes(o.tag)) && (!t || `${s.name} ${s.note} ${s.tags.join(" ")}`.toLowerCase().includes(t))).sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.name.localeCompare(b.name));
  }
  tags(): string[] { return [...new Set(this.list().flatMap((s) => s.tags))].sort(); }
  save(name: string, note = ""): PerformanceSession | null {
    if (this.user.length >= MAX_SESSIONS) return null;
    const s: PerformanceSession = { id: id(), name: name.trim().slice(0, 60) || "My session", note: note.slice(0, 300), tags: [], favourite: false, factory: false, at: Date.now(), pack: null, state: sanitiseState(this.host.capture()) };
    this.user.unshift(s); this.persist(); return s;
  }
  /** Replace a user session's settings with the current ones. */
  overwrite(id_: string): boolean { const s = this.user.find((x) => x.id === id_); if (!s) return false; s.state = sanitiseState(this.host.capture()); s.at = Date.now(); this.persist(); return true; }
  duplicate(id_: string): PerformanceSession | null { const s = this.get(id_); if (!s || this.user.length >= MAX_SESSIONS) return null; const c: PerformanceSession = { ...JSON.parse(JSON.stringify(s)) as PerformanceSession, id: id(), name: `${s.name} (copy)`.slice(0, 60), factory: false, favourite: false, at: Date.now(), pack: null }; this.user.unshift(c); this.persist(); return c; }
  rename(id_: string, name: string): void { const s = this.user.find((x) => x.id === id_); if (s) { s.name = name.trim().slice(0, 60) || s.name; this.persist(); } }
  setNote(id_: string, note: string, tags?: string[]): void { const s = this.user.find((x) => x.id === id_); if (s) { s.note = note.slice(0, 300); if (tags) s.tags = tags.map((t) => t.trim().slice(0, 24)).filter(Boolean).slice(0, 8); this.persist(); } }
  setFavourite(id_: string, on: boolean): void { if (on) this.favs.add(id_); else this.favs.delete(id_); const s = this.user.find((x) => x.id === id_); if (s) s.favourite = on; this.persist(); }
  remove(id_: string): void { this.user = this.user.filter((s) => s.id !== id_); this.favs.delete(id_); if (this.active_ === id_) this.active_ = null; this.persist(); }
  /** Install a session under its own id (package import). */
  put(x: unknown): boolean { const s = sanitiseSession(x); if (!s || FACTORY_SESSIONS.some((f) => f.id === s.id)) return false; const i = this.user.findIndex((u) => u.id === s.id); if (i >= 0) this.user[i] = s; else this.user.unshift(s); this.persist(); return true; }
  needs(id_: string): ResRef[] { const s = this.get(id_); return s ? requiresOf(s.state, this.patternsOf(s.state)) : []; }
  validate(id_: string): { ok: boolean; missing: ResRef[] } { const missing = this.needs(id_).filter((r) => !this.host.has(r)); return { ok: !!this.get(id_) && missing.length === 0, missing }; }
  /** Switch to a session. A session with missing resources is applied for the parts that exist and reports the rest; nothing is faked. */
  activate(id_: string, when: Activation = "now"): ActivateResult {
    const s = this.get(id_); if (!s) return { ok: false, missing: [], warnings: ["That session no longer exists."], scheduled: false };
    const v = this.validate(id_); const stamp = ++this.pending;
    const run = (): ActivateResult => {
      if (stamp !== this.pending) return { ok: false, missing: v.missing, warnings: ["A newer session was chosen first."], scheduled: false };
      this.host.releaseTransient();
      const state = this.withoutMissing(s.state, v.missing); const warnings = this.host.apply(state);
      for (const m of v.missing) warnings.push(`${m.kind} “${m.id}” is not installed, so that part was left as it was.`);
      this.active_ = s.id; this.persist(); return { ok: true, missing: v.missing, warnings, scheduled: false };
    };
    if (when === "now") return run();
    this.host.schedule(when, () => { run(); });
    return { ok: true, missing: v.missing, warnings: [], scheduled: true };
  }
  private withoutMissing(s: SessionState, missing: ResRef[]): SessionState {
    const gone = (kind: string, id_: string | null) => !!id_ && missing.some((m) => m.kind === kind && m.id === id_);
    const c = JSON.parse(JSON.stringify(s)) as SessionState;
    if (gone("instrument", c.live.instrument ?? null)) delete c.live.instrument;
    if (gone("sampler", c.sampler)) c.sampler = null; if (gone("zones", c.zones)) c.zones = null; if (gone("launchpad", c.launchpad)) c.launchpad = null;
    c.macros = c.macros.filter((m) => !gone("macro", m)); if (gone("macro", c.wheelMacro)) c.wheelMacro = null;
    if (c.mappings) c.mappings = c.mappings.filter((m) => !gone("mapping", m));
    return c;
  }
  /** Export one session as a standalone file (use a bundle to include the resources it needs). */
  export(id_: string): string | null { const s = this.get(id_); return s ? JSON.stringify({ format: SESSION_FORMAT, version: 1, session: { ...s, factory: undefined } }, null, 2) : null; }
  import(text: string): { ok: true; session: PerformanceSession } | { ok: false; error: string } {
    let j: { format?: string; version?: number; session?: unknown }; try { j = JSON.parse(text) as typeof j; } catch { return { ok: false, error: "That is not a readable session file." }; }
    if (j.format !== SESSION_FORMAT) return { ok: false, error: "That is not a Performance Keys session." };
    if (typeof j.version === "number" && j.version > 1) return { ok: false, error: "That session was made by a newer version." };
    const s = sanitiseSession(j.session); if (!s) return { ok: false, error: "The session file is damaged." };
    const copy = { ...s, id: id(), at: Date.now() }; this.user.unshift(copy); this.persist(); return { ok: true, session: copy };
  }
  private persist(): void { try { this.store?.set(JSON.stringify({ user: this.user, favs: [...this.favs], active: this.active_ })); } catch { this.issues.push("Could not save sessions."); } for (const l of this.listeners) l(); }
}

export const sessionResource = (s: PerformanceSession, patternIds: string[] = []): PkResource => ({ kind: "session", id: s.id, name: s.name, data: { ...s, factory: false }, requires: requiresOf(s.state, patternIds).filter((r) => !/^(factory\.|split\.|macro\.|session\.)/.test(r.id)) });

/** Merges a stored (possibly partial) live setup over the current one. */
export function mergeLive(cur: LiveSetup, p: SessionLive): LiveSetup {
  return { ...cur, ...(p.instrument ? { instrument: p.instrument } : {}), ...(p.follow ? { follow: p.follow } : {}), ...(p.manualKey !== undefined ? { manualKey: p.manualKey } : {}), ...(p.timing ? { timing: p.timing } : {}), smart: { ...cur.smart, ...p.smart }, rhythm: { ...cur.rhythm, ...p.rhythm } };
}
