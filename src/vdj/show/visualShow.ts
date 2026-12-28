/**
 * Visual Show Designer (WP7): a multi-track timeline of scene changes, animation triggers and markers that drives the existing
 * LayerStudio (prepare / take / triggerAnims). It never touches audio, lighting or lasers, never releases blackout, and runs from an
 * immutable, validated snapshot taken when the show starts — editing the document while a show runs cannot change what is on air.
 *
 * States: "edit" (nothing runs), "preview" (runs the timeline but only ever PREPARES scenes into Next — Program is untouched), "live"
 * (prepares then takes scenes on Program). The runner is a pure function of (snapshot, position): `eventsBetween` is what the tests pin.
 */
export const SHOW_KEY = "dbdj.visualshows.v1";
export const SHOW_VERSION = 1;
export const MAX_SHOW_MS = 4 * 60 * 60 * 1000;
export const MAX_TRACKS = 12, MAX_CLIPS = 400, MAX_MARKERS = 200, MAX_SHOWS = 100;
/** Two scene takes closer than this are refused outright (flash-rate safety); closer than WARN_GAP_MS draws a warning. */
export const MIN_TAKE_GAP_MS = 334, WARN_GAP_MS = 1500;
const ID_RE = /^[A-Za-z0-9._:~-]{1,64}$/;

export type ClipKind = "scene" | "trigger";
export type TriggerName = "cue" | "stage" | "manual" | "clip";
export const TRIGGERS: readonly TriggerName[] = ["cue", "stage", "manual", "clip"];
export interface ShowClip { id: string; kind: ClipKind; t: number; dur: number; label: string; /** scene id (kind scene) or trigger name (kind trigger) — null = unassigned */ ref: string | null }
export interface ShowTrack { id: string; name: string; clips: ShowClip[] }
export interface ShowMarker { id: string; t: number; name: string; /** the runner pauses here until the operator presses Go */ hold: boolean }
export interface VisualShow { v: 1; id: string; name: string; durMs: number; tracks: ShowTrack[]; markers: ShowMarker[]; template: string | null; updated: number }

export const newShowId = (p = "sh"): string => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const clamp = (n: unknown, lo: number, hi: number, d: number): number => (typeof n === "number" && Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d);
const str = (s: unknown, max: number, d: string): string => (typeof s === "string" ? s.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max) || d : d);
const idOr = (s: unknown, p: string): string => (typeof s === "string" && ID_RE.test(s) ? s : newShowId(p));

export function emptyShow(name = "New show"): VisualShow {
  return { v: 1, id: newShowId("sh"), name, durMs: 5 * 60_000, tracks: [{ id: newShowId("t"), name: "Scenes", clips: [] }, { id: newShowId("t"), name: "Triggers", clips: [] }], markers: [], template: null, updated: Date.now() };
}
export function sanitiseShow(x: unknown): VisualShow | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>; if (o.v !== 1) return null;
  const durMs = clamp(o.durMs, 1000, MAX_SHOW_MS, 5 * 60_000);
  const tracks: ShowTrack[] = []; let clips = 0; const seen = new Set<string>();
  for (const tr of (Array.isArray(o.tracks) ? o.tracks : []).slice(0, MAX_TRACKS)) {
    const t = tr as Record<string, unknown>; if (!t || typeof t !== "object") continue;
    const out: ShowClip[] = [];
    for (const c of (Array.isArray(t.clips) ? t.clips : [])) {
      if (clips >= MAX_CLIPS) break; const k = c as Record<string, unknown>; if (!k || typeof k !== "object") continue;
      const kind: ClipKind = k.kind === "trigger" ? "trigger" : "scene"; let id = idOr(k.id, "c"); if (seen.has(id)) id = newShowId("c"); seen.add(id);
      const ref = typeof k.ref === "string" && ID_RE.test(k.ref) ? k.ref : null;
      out.push({ id, kind, t: Math.round(clamp(k.t, 0, durMs, 0)), dur: Math.round(clamp(k.dur, 100, durMs, 5000)), label: str(k.label, 60, kind === "scene" ? "Scene" : "Trigger"), ref: kind === "trigger" ? (TRIGGERS as readonly string[]).includes(String(k.ref)) ? ref : "cue" : ref }); clips++;
    }
    out.sort((a, b) => a.t - b.t);
    tracks.push({ id: idOr(t.id, "t"), name: str(t.name, 40, "Track"), clips: out });
  }
  const markers: ShowMarker[] = [];
  for (const m of (Array.isArray(o.markers) ? o.markers : []).slice(0, MAX_MARKERS)) { const k = m as Record<string, unknown>; if (!k || typeof k !== "object") continue; markers.push({ id: idOr(k.id, "m"), t: Math.round(clamp(k.t, 0, durMs, 0)), name: str(k.name, 40, "Marker"), hold: k.hold === true }); }
  markers.sort((a, b) => a.t - b.t);
  return { v: 1, id: idOr(o.id, "sh"), name: str(o.name, 60, "Show"), durMs, tracks: tracks.length ? tracks : [{ id: newShowId("t"), name: "Scenes", clips: [] }], markers, template: typeof o.template === "string" && ID_RE.test(o.template) ? o.template : null, updated: clamp(o.updated, 0, 4e12, Date.now()) };
}

// ── validation + immutable snapshot ───────────────────────────────────────────────────────────────────────────────────
export interface ShowIssue { level: "error" | "warning"; message: string; clipId?: string }
export interface ValidationCtx { hasScene(id: string): boolean; /** live requires every scene clip to be assigned */ live: boolean }
export type ShowEvent = { t: number; kind: "scene"; clipId: string; sceneId: string; label: string } | { t: number; kind: "trigger"; clipId: string; trigger: TriggerName; label: string } | { t: number; kind: "marker"; markerId: string; name: string; hold: boolean };
export interface ShowSnapshot { readonly showId: string; readonly name: string; readonly durMs: number; readonly events: readonly ShowEvent[]; readonly takeTimes: readonly number[] }

export function validateShow(show: VisualShow, ctx: ValidationCtx): ShowIssue[] {
  const out: ShowIssue[] = [];
  const takes: { t: number; id: string }[] = [];
  for (const tr of show.tracks) {
    let lastEnd = -1;
    for (const c of tr.clips) {
      if (c.kind === "scene") {
        if (!c.ref) out.push({ level: ctx.live ? "error" : "warning", message: `“${c.label}” has no scene assigned.`, clipId: c.id });
        else if (!ctx.hasScene(c.ref)) out.push({ level: "error", message: `“${c.label}” uses a scene that no longer exists.`, clipId: c.id });
        if (c.ref) takes.push({ t: c.t, id: c.id });
        if (c.t < lastEnd) out.push({ level: "warning", message: `“${c.label}” overlaps the previous scene clip on “${tr.name}”.`, clipId: c.id });
        lastEnd = Math.max(lastEnd, c.t + c.dur);
      }
      if (c.t + 1 > show.durMs) out.push({ level: "error", message: `“${c.label}” starts after the end of the show.`, clipId: c.id });
    }
  }
  takes.sort((a, b) => a.t - b.t);
  for (let i = 1; i < takes.length; i++) {
    const gap = takes[i].t - takes[i - 1].t;
    if (gap < MIN_TAKE_GAP_MS) out.push({ level: "error", message: `Two scene changes are only ${gap} ms apart — refused (flash-rate safety). Minimum ${MIN_TAKE_GAP_MS} ms.`, clipId: takes[i].id });
    else if (gap < WARN_GAP_MS) out.push({ level: "warning", message: `Scene changes ${gap} ms apart are very fast; the safety guard may dim them.`, clipId: takes[i].id });
  }
  if (!takes.length && !show.tracks.some((t) => t.clips.length) && !show.markers.length) out.push({ level: "warning", message: "The show is empty." });
  return out;
}
/** Freeze a validated show into the ordered event list the runner follows. Returns null (with the blocking issues) if it has errors. */
export function prepareShow(show: VisualShow, ctx: ValidationCtx): { ok: true; snapshot: ShowSnapshot; issues: ShowIssue[] } | { ok: false; issues: ShowIssue[] } {
  const issues = validateShow(show, ctx);
  if (issues.some((i) => i.level === "error")) return { ok: false, issues };
  const events: ShowEvent[] = [];
  for (const tr of show.tracks) for (const c of tr.clips) {
    if (c.kind === "scene" && c.ref) events.push({ t: c.t, kind: "scene", clipId: c.id, sceneId: c.ref, label: c.label });
    else if (c.kind === "trigger") events.push({ t: c.t, kind: "trigger", clipId: c.id, trigger: (c.ref as TriggerName) ?? "cue", label: c.label });
  }
  for (const m of show.markers) events.push({ t: m.t, kind: "marker", markerId: m.id, name: m.name, hold: m.hold });
  events.sort((a, b) => a.t - b.t);
  const snapshot: ShowSnapshot = Object.freeze({ showId: show.id, name: show.name, durMs: show.durMs, events: Object.freeze(events.map((e) => Object.freeze({ ...e }))), takeTimes: Object.freeze(events.filter((e) => e.kind === "scene").map((e) => e.t)) });
  return { ok: true, snapshot, issues };
}
/** Events with a < t <= b (half-open, so a position is never fired twice). */
export function eventsBetween(s: ShowSnapshot, a: number, b: number): ShowEvent[] { return b <= a ? [] : s.events.filter((e) => e.t > a && e.t <= b); }
/** The scene that should be on air at `pos` (for a seek "chase"). */
export function sceneAt(s: ShowSnapshot, pos: number): Extract<ShowEvent, { kind: "scene" }> | null { let r: Extract<ShowEvent, { kind: "scene" }> | null = null; for (const e of s.events) { if (e.t > pos) break; if (e.kind === "scene") r = e; } return r; }

// ── runner ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type ShowMode = "edit" | "preview" | "live";
export interface ShowHost { prepareScene(id: string): void; takePrepared(): void; trigger(t: TriggerName): void; blackoutActive(): boolean; say(msg: string): void }
export interface ShowRunState { mode: ShowMode; running: boolean; pos: number; durMs: number; heldAt: string | null; log: string[]; nextEvent: ShowEvent | null; ended: boolean }
export class ShowRunner {
  private snap: ShowSnapshot | null = null; private mode: ShowMode = "edit"; private run = false; private pos = 0; private lastNow = 0; private held: string | null = null; private logs: string[] = []; private ended = false; private fresh = true;
  private ls = new Set<() => void>();
  constructor(private host: ShowHost, private nowFn: () => number = () => performance.now()) {}
  subscribe = (f: () => void): (() => void) => { this.ls.add(f); return () => { this.ls.delete(f); }; };
  private emit(): void { for (const f of this.ls) f(); }
  private log(m: string): void { this.logs.push(m); if (this.logs.length > 40) this.logs.shift(); }
  /** Start from a validated snapshot. The snapshot is frozen, so later edits to the show never reach a running show. */
  load(snap: ShowSnapshot, mode: "preview" | "live", from = 0): void { this.snap = snap; this.mode = mode; this.pos = Math.max(0, Math.min(snap.durMs, from)); this.held = null; this.ended = false; this.run = false; this.fresh = this.pos === 0; this.logs = []; this.log(`${mode === "live" ? "Live" : "Preview"}: “${snap.name}” ready.`); this.emit(); }
  play(): void { if (!this.snap || this.run) return; if (this.ended) { this.pos = 0; this.ended = false; this.fresh = true; } this.run = true; this.lastNow = this.nowFn(); this.emit(); }
  pause(): void { if (!this.run) return; this.tick(); this.run = false; this.emit(); }
  /** Release a held marker (the operator pressed Go). */
  go(): void { if (this.held) { this.log(`Go at “${this.held}”.`); this.held = null; this.lastNow = this.nowFn(); this.emit(); } }
  stop(): void { this.run = false; this.snap = null; this.mode = "edit"; this.pos = 0; this.held = null; this.ended = false; this.emit(); }
  seek(ms: number, chase = true): void {
    if (!this.snap) return; this.pos = Math.max(0, Math.min(this.snap.durMs, ms)); this.held = null; this.ended = false; this.lastNow = this.nowFn();
    const sc = chase ? sceneAt(this.snap, this.pos) : null; if (sc) this.fire(sc);
    this.emit();
  }
  private fire(e: ShowEvent): void {
    try {
      if (e.kind === "scene") {
        this.host.prepareScene(e.sceneId);
        if (this.mode === "live") { if (this.host.blackoutActive()) this.log(`Held “${e.label}” — blackout is on (blackout is never released by a show).`); else { this.host.takePrepared(); this.log(`On air: “${e.label}”.`); } }
        else this.log(`Prepared “${e.label}” (preview — Program not touched).`);
      } else if (e.kind === "trigger") { this.host.trigger(e.trigger); this.log(`Trigger “${e.label}” (${e.trigger}).`); }
      else this.log(`Marker “${e.name}”.`);
    } catch (err) { this.log(`Event failed: ${(err as Error)?.message ?? err}`); }
  }
  /** Advance the show to now. Call from a timer (≈ 20–50 ms). Never fires an event twice; stops advancing at a held marker. */
  tick(): void {
    const s = this.snap; if (!s || !this.run || this.held) return;
    const now = this.nowFn(); const dt = Math.max(0, Math.min(250, now - this.lastNow)); this.lastNow = now; /* a stalled tab cannot make the show jump */
    const a = this.fresh ? -1 : this.pos; this.fresh = false; let b = Math.min(s.durMs, this.pos + dt);   /* the very first tick also fires events at t = 0 */
    const evs = eventsBetween(s, a, b);
    for (const e of evs) { if (e.kind === "marker" && e.hold) { b = e.t; this.fire(e); this.held = e.name; this.log(`Holding at “${e.name}” — press Go.`); break; } this.fire(e); }
    this.pos = b; if (b >= s.durMs && !this.held) { this.run = false; this.ended = true; this.log("Show finished."); }
    this.emit();
  }
  state(): ShowRunState { const s = this.snap; return { mode: this.mode, running: this.run, pos: this.pos, durMs: s?.durMs ?? 0, heldAt: this.held, log: [...this.logs], nextEvent: s ? s.events.find((e) => e.t > this.pos) ?? null : null, ended: this.ended }; }
}

// ── templates (structure only: scenes are assigned by the user, so a template never points at a missing scene) ──────────────
export interface ShowTemplate { id: string; name: string; blurb: string; build(): VisualShow }
const mk = (name: string, durMin: number, template: string, scenes: [string, number, number][], triggers: [string, number][], markers: [string, number, boolean][]): VisualShow => {
  const s = emptyShow(name); s.template = template; s.durMs = durMin * 60_000;
  s.tracks[0].clips = scenes.map(([label, t, dur]) => ({ id: newShowId("c"), kind: "scene" as const, t: t * 1000, dur: dur * 1000, label, ref: null }));
  s.tracks[1].clips = triggers.map(([label, t]) => ({ id: newShowId("c"), kind: "trigger" as const, t: t * 1000, dur: 2000, label, ref: "cue" }));
  s.markers = markers.map(([n, t, hold]) => ({ id: newShowId("m"), t: t * 1000, name: n, hold }));
  return s;
};
export const SHOW_TEMPLATES: ShowTemplate[] = [
  { id: "scouts", name: "Scouts Disco", blurb: "Welcome, warm-up, party, games break, finale.", build: () => mk("Scouts Disco", 90, "scouts", [["Welcome", 0, 300], ["Warm-up", 300, 900], ["Party", 1200, 1800], ["Games break", 3000, 600], ["Party 2", 3600, 1500], ["Finale", 5100, 300]], [["Title in", 2]], [["Games", 3000, true], ["Finale", 5100, false]]) },
  { id: "christmas", name: "Christmas Party", blurb: "Arrival, dinner background, dancing, countdown.", build: () => mk("Christmas Party", 180, "christmas", [["Arrival", 0, 1200], ["Dinner", 1200, 3600], ["Dancing", 4800, 4800], ["Countdown", 9600, 600], ["Goodnight", 10200, 600]], [["Welcome title", 3]], [["Dinner served", 1200, true], ["Dancing", 4800, true]]) },
  { id: "birthday", name: "Birthday", blurb: "Intro, slideshow, cake moment, party.", build: () => mk("Birthday", 120, "birthday", [["Intro", 0, 300], ["Photo slideshow", 300, 900], ["Cake moment", 1200, 300], ["Party", 1500, 5400]], [["Happy birthday", 1202]], [["Cake", 1200, true]]) },
  { id: "wedding", name: "Wedding", blurb: "Arrival, first dance, dinner, party.", build: () => mk("Wedding", 240, "wedding", [["Arrival", 0, 1800], ["First dance", 1800, 300], ["Dinner", 2100, 5400], ["Party", 7500, 6900]], [["Names title", 2]], [["First dance", 1800, true], ["Party starts", 7500, true]]) },
  { id: "corporate", name: "Corporate Event", blurb: "Logo welcome, sponsors, keynote background, networking.", build: () => mk("Corporate Event", 150, "corporate", [["Logo welcome", 0, 600], ["Sponsors", 600, 300], ["Keynote", 900, 3600], ["Networking", 4500, 4500]], [["Sponsor loop", 602]], [["Keynote", 900, true]]) },
  { id: "club", name: "DJ Club Night", blurb: "Opening, peak, closing; mostly audio-reactive scenes.", build: () => mk("DJ Club Night", 300, "club", [["Opening", 0, 3600], ["Build", 3600, 3600], ["Peak", 7200, 7200], ["Closing", 14400, 3600]], [], [["Peak hour", 7200, false]]) },
  { id: "slideshow", name: "Photo Slideshow", blurb: "Intro, photo slideshow, credits.", build: () => mk("Photo Slideshow", 20, "slideshow", [["Intro", 0, 20], ["Slideshow", 20, 1100], ["Credits", 1120, 80]], [["Title in", 1]], []) },
  { id: "community", name: "Community Event", blurb: "Welcome, speeches, entertainment, thank-you.", build: () => mk("Community Event", 120, "community", [["Welcome", 0, 600], ["Speeches", 600, 1800], ["Entertainment", 2400, 3600], ["Thank you", 6000, 600]], [["Welcome title", 2]], [["Speeches", 600, true], ["Entertainment", 2400, true]]) },
];

// ── persistence ──────────────────────────────────────────────────────────────────────────────────────────────────────
export class ShowStore {
  private shows: VisualShow[] = [];
  constructor(private storage: Pick<Storage, "getItem" | "setItem"> | null = (() => { try { return localStorage; } catch { return null; } })()) {
    try { const a = JSON.parse(this.storage?.getItem(SHOW_KEY) ?? "[]"); this.shows = (Array.isArray(a) ? a : []).slice(0, MAX_SHOWS).map(sanitiseShow).filter((x): x is VisualShow => !!x); } catch { this.shows = []; }
  }
  list(): VisualShow[] { return this.shows; }
  get(id: string): VisualShow | undefined { return this.shows.find((s) => s.id === id); }
  save(show: VisualShow): VisualShow | null { const s = sanitiseShow({ ...show, updated: Date.now() }); if (!s) return null; const i = this.shows.findIndex((x) => x.id === s.id); if (i >= 0) this.shows[i] = s; else if (this.shows.length < MAX_SHOWS) this.shows.push(s); else return null; this.persist(); return s; }
  remove(id: string): void { this.shows = this.shows.filter((s) => s.id !== id); this.persist(); }
  duplicate(id: string): VisualShow | null { const s = this.get(id); if (!s) return null; const d = sanitiseShow({ ...JSON.parse(JSON.stringify(s)), id: newShowId("sh"), name: `${s.name} copy`.slice(0, 60), tracks: s.tracks.map((t) => ({ ...t, id: newShowId("t"), clips: t.clips.map((c) => ({ ...c, id: newShowId("c") })) })), markers: s.markers.map((m) => ({ ...m, id: newShowId("m") })) }); return d ? this.save(d) : null; }
  private persist(): void { try { this.storage?.setItem(SHOW_KEY, JSON.stringify(this.shows)); } catch { /* quota: keep in memory */ } }
}
