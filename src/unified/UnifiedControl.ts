/**
 * Unified Show Control: the coordinator between VDJ Studio (visuals) and Lighting (physical DMX).
 *
 * It owns no engine. It samples the Program picture, runs ColourSync into the existing lighting performance layer,
 * keeps region maps / shared palettes / combined scenes, and links blackout. It never arms output, never clears a
 * lighting blackout it did not set, and never weakens a guard on either side.
 */
import { Emitter } from "../core/events";
import { ColourSync, DEFAULT_SYNC, sanitiseSync, type SyncConfig, type SyncHost } from "./colourSync";
import { autoAssign, resolveTargets, MAP_PRESETS, presetMap, sanitiseMap, sanitiseRegion, type Frame, type MapPresetId, type Region, type RegionMap } from "./regions";
import { explain, rank, sanitiseAutomation, type AutomationConfig, type Candidate, type MusicContext, type Ranked } from "./automation";
import { checkReadiness, TEST_COLOURS, type Check, type ReadinessInput } from "./readiness";
import { LightingFollow, sanitiseFollow, type FollowConfig, type FollowSource } from "./lightingToVisual";
import { ActionLimiter, BeatTracker, matchRules, sanitiseGrid, sanitiseRules, MAX_RULES, type ClockLike, type EventRule, type Grid, type MusicalEvent } from "./musicalEvents";
import { fromLch, chromaOf, hexToRgb, hueOf, labToRgb, rgbToHex, rgbToLab } from "./colour";

export const UNIFIED_KEY = "dbdj.unified.v1";
export const MAX_MAPS = 16, MAX_SCENES = 200, MAX_PALETTES = 40;

export interface SharedPalette { id: string; name: string; colours: string[] }
export interface UnifiedScene {
  id: string; name: string; created: number;
  visualSceneId: string | null; lightingSceneId: string | null;
  mapId: string | null; sync: Omit<SyncConfig, "enabled">; syncOn: boolean;
  tags: string[]; favourite: boolean;
  /** A movement effect preset started on calibrated moving heads when the scene is taken (null = none). */
  movePreset: string | null;
  /** 0..1 how energetic this look is (matches the music's energy); null = not set. */
  energy: number | null;
}
export interface UnifiedDoc { v: 1; sync: SyncConfig; maps: RegionMap[]; activeMapId: string | null; scenes: UnifiedScene[]; palettes: SharedPalette[]; linkBlackout: boolean; rules: EventRule[]; grid: Grid; follow: FollowConfig; automation: AutomationConfig; stageMap: Record<string, string>; stageFollow: "off" | "prepare" | "take" }

/** Narrow views of the collaborating services (real ones satisfy these structurally; tests pass fakes). */
export interface UnifiedDeps {
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  now?: () => number;
  /** Subscribe to the final Program picture; the callback is invoked inside the frame task. */
  addFrameTap(fn: (final: CanvasImageSource | null) => void): () => void;
  makeSampler?(w: number, h: number): { draw(src: CanvasImageSource): Uint8ClampedArray | null };
  lx: SyncHost & {
    scenes(): { id: string; slot: number; name: string }[];
    launchScene(slot: number): string | null;
    activeSceneId(): string | null;
  };
  /** The authoritative visual clock (tempo grid). */
  clock?(): ClockLike;
  /** Detected musical state (energy / trend / structure / event types raised right now). Null when no analysis. */
  music?(): { energy: number; trend: "building" | "steady" | "falling"; section: string | null; confidence: number; events: string[]; stale: boolean } | null;
  /** Output latency (ms) the lighting path adds; a coordinated take launches lighting this much earlier than the picture (capped 250). */
  leadMs?(): number;
  noTimers?: boolean;
  /** What the readiness checks may read (never written). */
  readiness?(): Omit<ReadinessInput, "fixtures" | "mappedFixtureIds" | "hasMap" | "armed" | "blackout"> & { moveReason(id: string): string | null; channelCount(id: string): number };
  /** Lighting output latency (ms) per protocol: read and set (bounded 0..250 by the lighting side). */
  latency?: { get(): { artnet: number; sacn: number; usb: number }; set(p: Partial<{ artnet: number; sacn: number; usb: number }>): void };
  /** Lighting → visual: what the lights are showing, and the few visual layer operations it may use. */
  follow?: {
    sources(ids: string[]): FollowSource[];
    layers(): { id: string; name: string; kind: string; colour: boolean }[];
    getColour(id: string): string | null; setColour(id: string, hex: string): void;
    getOpacity(id: string): number | null; setOpacity(id: string, v: number): void;
  };
  /** Movement presets for calibrated heads (heads() lists only those that can move). */
  movement?: { presets(): { id: string; name: string }[]; heads(): string[]; start(presetId: string, heads: string[]): string | null };
  after?(ms: number, fn: () => void): void;
  lighting: { isBlackout(): boolean; setBlackout(on: boolean): void; isArmed(): boolean; onBlackoutChange(fn: () => void): () => void };
  visual: {
    /** Engine running and blacked out (any reason). False while the studio isn't running. */
    blackoutActive(): boolean;
    /** An explicit operator blackout is active (never true for the start-up / failsafe / recovery blackout). */
    operatorBlackout(): boolean;
    blackout(): void; restore(): { ok: boolean; reason: string | null }; onChange(fn: () => void): () => void;
    saveScene(name: string): Promise<string | null>; recall(id: string): void; prepare(id: string): void; hasScene(id: string): boolean; sceneName(id: string): string | null; programSceneId(): string | null;
  };
}

const rid = (p: string): string => `${p}${Math.random().toString(36).slice(2, 9)}`;
const str = (v: unknown, n: number, d = ""): string => (typeof v === "string" ? v.slice(0, n) : d);

function sanitiseStageMap(x: unknown): Record<string, string> {
  const out: Record<string, string> = {}; if (!x || typeof x !== "object" || Array.isArray(x)) return out;
  for (const [k, v] of Object.entries(x as Record<string, unknown>).slice(0, 200)) if (/^[\w.:-]{1,90}$/.test(k) && typeof v === "string" && v.length <= 40) out[k] = v;
  return out;
}
export function sanitiseDoc(x: unknown): UnifiedDoc {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const maps = (Array.isArray(o.maps) ? o.maps : []).slice(0, MAX_MAPS).map(sanitiseMap).filter((m): m is RegionMap => !!m);
  const palettes: SharedPalette[] = [];
  for (const p of (Array.isArray(o.palettes) ? o.palettes : []).slice(0, MAX_PALETTES)) { const q = p as Record<string, unknown>; const colours = Array.isArray(q?.colours) ? q.colours.filter((h): h is string => typeof h === "string" && !!hexToRgb(h)).slice(0, 16) : []; if (colours.length) palettes.push({ id: /^[\w.-]{1,40}$/.test(String(q.id)) ? String(q.id) : rid("p"), name: str(q.name, 40, "Palette"), colours }); }
  const scenes: UnifiedScene[] = [];
  for (const s of (Array.isArray(o.scenes) ? o.scenes : []).slice(0, MAX_SCENES)) {
    const q = s as Record<string, unknown>; if (!q || typeof q !== "object") continue;
    const { enabled: _e, ...sync } = sanitiseSync(q.sync); void _e;
    scenes.push({ id: /^[\w.-]{1,40}$/.test(String(q.id)) ? String(q.id) : rid("u"), name: str(q.name, 60, "Scene"), created: Number.isFinite(q.created) ? Number(q.created) : 0, visualSceneId: typeof q.visualSceneId === "string" ? q.visualSceneId.slice(0, 80) : null, lightingSceneId: typeof q.lightingSceneId === "string" ? q.lightingSceneId.slice(0, 80) : null, mapId: typeof q.mapId === "string" ? q.mapId.slice(0, 40) : null, sync, syncOn: q.syncOn === true, tags: Array.isArray(q.tags) ? q.tags.filter((t): t is string => typeof t === "string").slice(0, 10).map((t) => t.slice(0, 24)) : [], favourite: q.favourite === true, movePreset: typeof q.movePreset === "string" && /^[\w.-]{1,40}$/.test(q.movePreset) ? q.movePreset : null, energy: typeof q.energy === "number" && Number.isFinite(q.energy) ? Math.max(0, Math.min(1, q.energy)) : null });
  }
  const activeMapId = typeof o.activeMapId === "string" && maps.some((m) => m.id === o.activeMapId) ? o.activeMapId : maps[0]?.id ?? null;
  return { v: 1, sync: sanitiseSync(o.sync), maps, activeMapId, scenes, palettes, linkBlackout: o.linkBlackout !== false, rules: sanitiseRules(o.rules), grid: sanitiseGrid(o.grid), follow: sanitiseFollow(o.follow), automation: sanitiseAutomation(o.automation), stageMap: sanitiseStageMap(o.stageMap), stageFollow: o.stageFollow === "prepare" || o.stageFollow === "take" ? o.stageFollow : "off" };
}

export interface UnifiedState {
  rev: number; doc: UnifiedDoc; message: string | null;
  status: ReturnType<ColourSync["status"]>;
  regionColours: { regionId: string; hex: string }[]; fixtureColours: Record<string, string>;
  armed: boolean; lightingBlackout: boolean; visualBlackout: boolean;
  activeMap: RegionMap | null;
}

export class UnifiedControl extends Emitter<{ change: void }> {
  readonly sync: ColourSync;
  readonly follow: LightingFollow;
  doc: UnifiedDoc;
  message: string | null = null;
  lastFrame: Frame | null = null;
  private watchers = 0;
  private rev = 0;
  private cache: UnifiedState | null = null;
  private weSetLightingBlackout = false;
  private lastVisualAny = false; private lastVisualOp = false; private lastLightingBO = false;
  private offs: (() => void)[] = []; private wd: ReturnType<typeof setInterval> | null = null;
  private lastSample = 0;
  readonly beats: BeatTracker; private limiter = new ActionLimiter(); ruleStatus = "Rules off";
  /** Runtime only: never persisted as on, so a restart never auto-fires scenes. */
  rulesOn = false; lastFired: string | null = null;
  private sampler: { draw(src: CanvasImageSource): Uint8ClampedArray | null } | null = null;
  private now: () => number;

  constructor(private d: UnifiedDeps) {
    super();
    this.now = d.now ?? (() => performance.now());
    this.doc = this.load();
    this.beats = new BeatTracker(this.doc.grid);
    this.sync = new ColourSync(d.lx, this.now);
    this.sync.config = { ...this.doc.sync, enabled: false };
    this.sync.setMap(this.activeMap());
    this.sync.on("change", () => this.touch());
    this.follow = new LightingFollow({
      sources: (ids) => (this.d.follow?.sources(ids) ?? []).filter((s) => !this.sync.drivenIds().includes(s.id)),
      getColour: (id) => this.d.follow?.getColour(id) ?? null, setColour: (id, h) => this.d.follow?.setColour(id, h),
      getOpacity: (id) => this.d.follow?.getOpacity(id) ?? null, setOpacity: (id, v) => this.d.follow?.setOpacity(id, v),
      isBlackout: () => this.d.lighting.isBlackout() || this.d.visual.blackoutActive(),
    }, this.now);
    this.follow.config = { ...this.doc.follow, enabled: false };
    this.follow.on("change", () => this.touch());
  }

  // ───────────── lifecycle ─────────────
  start(): void {
    if (this.offs.length) return;
    this.lastVisualAny = this.d.visual.blackoutActive(); this.lastVisualOp = this.d.visual.operatorBlackout(); this.lastLightingBO = this.d.lighting.isBlackout();
    this.offs.push(this.d.addFrameTap((f) => this.onFrame(f)));
    if (!this.d.noTimers) this.wd = setInterval(() => this.sync.watchdog(), 500);
    this.offs.push(this.d.visual.onChange(() => this.onVisualChange()));
    this.offs.push(this.d.lighting.onBlackoutChange(() => this.onLightingChange()));
  }
  stop(): void { if (this.srcTimer) { clearInterval(this.srcTimer); this.srcTimer = null; } this.sync.setTestSource(null); this.follow.setConfig({ enabled: false }); if (this.wd) { clearInterval(this.wd); this.wd = null; } for (const o of this.offs.splice(0)) o(); this.sync.setConfig({ enabled: false }); }
  /** The UI asks for live frames while a preview is open (they are otherwise only sampled while sync is on). */
  watch(on: boolean): () => void { this.watchers += on ? 1 : 0; let done = !on; return () => { if (!done) { done = true; this.watchers = Math.max(0, this.watchers - 1); } }; }

  /** Drive the musical event bus from the visual clock and (optionally) detected structure. Nothing runs unless rules or automation are on. */
  private tickEvents(): void {
    const autoOn = this.doc.automation.mode !== "off";
    if (!(this.rulesOn && this.doc.rules.length) && !autoOn) return;
    const t = this.now();
    this.pollMusic(t);
    const c = this.d.clock?.(); if (!c) { this.ruleStatus = "No visual clock"; return; }
    if (!c.run || !(c.bpm > 0)) { this.ruleStatus = !c.run ? "Clock stopped: rules idle" : "No tempo: rules idle (set a manual tempo or load a track)"; this.beats.update(c, t); return; }
    this.ruleStatus = "Following the music grid";
    this.fireEvents(this.beats.update(c, t), c.bpm);
  }
  /** Detected musical structure (Intelligent Lighting) at ~4 Hz. Each detected event type is raised once. */
  private lastMusicPoll = 0; private musicSeen = new Set<string>(); private sectionN = 0;
  private pollMusic(t: number): void {
    if (!this.d.music || t - this.lastMusicPoll < 250) return; this.lastMusicPoll = t;
    const m = this.d.music(); if (!m) return;
    const now = new Set(m.events); for (const e of now) if (!this.musicSeen.has(e)) this.onSection(e, ++this.sectionN);
    this.musicSeen = now;
  }
  /** Section events come from detected structure (Intelligent Lighting), not from counting. */
  onSection(label: string, index: number): void { if (this.rulesOn || this.doc.automation.mode !== "off") this.fireEvents([{ type: "section", index, at: this.now(), label }], this.d.clock?.().bpm ?? 0); }
  private fireEvents(ev: MusicalEvent[], bpm: number): void {
    if (!ev.length) return;
    const hit = this.rulesOn ? matchRules(this.doc.rules, ev) : [];
    const wantAuto = this.doc.automation.mode !== "off" && ev.some((e) => e.type === this.doc.automation.boundary);
    if (!hit.length && !wantAuto) return;
    if (this.d.visual.blackoutActive() || this.d.lighting.isBlackout()) { this.ruleStatus = "Blackout: rules and automation held"; return; }
    if (!this.limiter.allow(this.now(), bpm)) { this.ruleStatus = "Too many scene changes: skipped"; return; }
    this.autoDepth++;
    try {
      for (const r of hit) {
        if (!this.doc.scenes.some((s) => s.id === r.sceneId)) continue;
        this.lastFired = r.id; if (r.mode === "take") this.takeCoordinated(r.sceneId); else this.recallScene(r.sceneId, "prepare");
      }
      if (wantAuto) this.automate();
    } finally { this.autoDepth--; }
  }

  // ───────────── intelligent automation ─────────────
  private autoDepth = 0; autoPausedUntil = 0; autoDecision: string | null = null; private recent: string[] = [];
  private candidates(): Candidate[] {
    return this.doc.scenes.map((s) => ({ id: s.id, name: s.name, energy: s.energy, tags: s.tags, favourite: s.favourite,
      usable: s.visualSceneId && !this.d.visual.hasScene(s.visualSceneId) ? "its visual scene was deleted" : !s.visualSceneId && !s.lightingSceneId ? "it has neither a visual nor a lighting scene" : null }));
  }
  musicContext(): MusicContext | null {
    const m = this.d.music?.(); if (!m || m.stale) return null;
    return { energy: m.energy, trend: m.trend, section: m.section, confidence: m.confidence };
  }
  /** What automation would choose now and why (also used by the UI in "suggest" mode). */
  ranking(): { ctx: MusicContext; ranked: Ranked[]; text: string } | null {
    const ctx = this.musicContext(); if (!ctx) return null;
    const ranked = rank(this.candidates(), ctx, this.recent, this.doc.automation); return { ctx, ranked, text: explain(ranked.find((r) => !r.excluded), ctx) };
  }
  automationPaused(): boolean { return this.now() < this.autoPausedUntil; }
  private automate(): void {
    const cfg = this.doc.automation;
    if (this.automationPaused()) { this.autoDecision = "Automation paused by a manual action."; return; }
    const r = this.ranking(); if (!r) { this.autoDecision = "No fresh music analysis: automation is idle and nothing changed."; return; }
    const top = r.ranked.find((x) => !x.excluded);
    if (!top || top.score < cfg.minScore) { this.autoDecision = `Held the current look: no scene scores above ${Math.round(cfg.minScore * 100)}%. ${r.text}`; return; }
    this.autoDecision = r.text;
    if (cfg.mode === "suggest") return;
    this.recent.push(top.id); this.recent = this.recent.slice(-30);
    if (cfg.mode === "assisted") this.recallScene(top.id, "prepare"); else this.takeCoordinated(top.id);
  }
  setAutomation(p: Partial<AutomationConfig>): void { this.doc.automation = sanitiseAutomation({ ...this.doc.automation, ...p }); if (p.mode !== undefined) { this.limiter.reset(); this.autoPausedUntil = 0; this.autoDecision = null; this.beats.reset(); } this.save(); this.touch(); }
  /** Any operator action pauses automation for overrideS seconds (0 = until resumed). */
  private noteManual(): void {
    if (this.autoDepth > 0 || this.doc.automation.mode === "off") return;
    const s = this.doc.automation.overrideS; this.autoPausedUntil = s > 0 ? this.now() + s * 1000 : Number.POSITIVE_INFINITY;
    this.autoDecision = s > 0 ? `Manual action: automation paused for ${s} s, then it returns.` : "Manual action: automation paused until you resume it.";
  }
  holdAutomation(): void { this.autoPausedUntil = Number.POSITIVE_INFINITY; this.autoDecision = "Automation held by the operator."; this.touch(); }
  resumeAutomation(): void { this.autoPausedUntil = 0; this.autoDecision = "Automation resumed."; this.limiter.reset(); this.touch(); }

  // ───────────── Event Set stage clock ─────────────
  private followedStage: string | null = null;
  setStageScene(eventId: string, stageId: string, sceneId: string | null): void {
    const k = `${eventId}:${stageId}`; if (!/^[\w.:-]{1,90}$/.test(k)) return; const m = { ...this.doc.stageMap }; if (sceneId && this.doc.scenes.some((s) => s.id === sceneId)) m[k] = sceneId; else delete m[k];
    this.doc.stageMap = Object.fromEntries(Object.entries(m).slice(0, 200)); this.save(); this.touch();
  }
  setStageFollow(f: "off" | "prepare" | "take"): void { this.doc.stageFollow = f; this.followedStage = null; this.save(); this.touch(); }
  /** Called when the live session's stage changes. Prepare by default; takes only when the operator chose "take", never under blackout or manual override. */
  onStage(eventId: string | null, stageId: string | null): boolean {
    const f = this.doc.stageFollow; if (f === "off" || !eventId || !stageId) return false;
    const k = `${eventId}:${stageId}`; if (k === this.followedStage) return false; this.followedStage = k;
    const id = this.doc.stageMap[k]; if (!id || !this.doc.scenes.some((s) => s.id === id)) return false;
    if (this.automationPaused()) { this.message = "Stage changed, but manual override is on: nothing was changed."; this.touch(); return false; }
    const bo = this.d.visual.blackoutActive() || this.d.lighting.isBlackout();
    this.autoDepth++; try { if (f === "take" && !bo) this.takeCoordinated(id); else this.recallScene(id, "prepare"); } finally { this.autoDepth--; }
    if (f === "take" && bo) { this.message = "Stage changed under blackout: the scene was prepared, not taken."; this.touch(); }
    return true;
  }
  setGrid(g: Partial<Grid>): void { this.doc.grid = sanitiseGrid({ ...this.doc.grid, ...g }); this.beats.grid = this.doc.grid; this.beats.reset(); this.save(); this.touch(); }
  setRulesOn(on: boolean): void { this.rulesOn = on; this.beats.reset(); this.limiter.reset(); this.ruleStatus = on ? "Waiting for the music grid" : "Rules off"; this.message = on ? "Musical rules ON: scenes fire on the bar/phrase grid." : "Musical rules off."; this.touch(); }
  addRule(r: Partial<EventRule> & { sceneId: string }): void { if (this.doc.rules.length >= MAX_RULES) return; this.doc.rules = sanitiseRules([...this.doc.rules, r]); this.save(); this.touch(); }
  updateRule(id: string, p: Partial<EventRule>): void { this.doc.rules = sanitiseRules(this.doc.rules.map((r) => (r.id === id ? { ...r, ...p, id } : r))); this.save(); this.touch(); }
  removeRule(id: string): void { this.doc.rules = this.doc.rules.filter((r) => r.id !== id); this.save(); this.touch(); }

  /** Take a combined scene with the lighting launched leadMs before the picture so both land together. Blackout is never released. */
  takeCoordinated(id: string): string[] {
    this.noteManual();
    const s = this.doc.scenes.find((x) => x.id === id); if (!s) return ["That combined scene no longer exists."];
    const lead = Math.max(0, Math.min(250, Math.round(this.d.leadMs?.() ?? 0)));
    if (!lead || !this.d.after || !s.visualSceneId || !this.d.visual.hasScene(s.visualSceneId)) return this.recallScene(id, "take");
    this.launchLighting(s);
    if (s.mapId && this.doc.maps.some((m) => m.id === s.mapId)) this.selectMap(s.mapId);
    this.setSync({ ...s.sync, enabled: s.syncOn });
    const vid = s.visualSceneId; this.d.after(lead, () => { if (this.d.visual.hasScene(vid)) this.d.visual.recall(vid); });
    this.message = `Lighting launched ${lead} ms ahead of the picture.`; this.touch(); return [this.message];
  }

  private srcTimer: ReturnType<typeof setInterval> | null = null; private testPrevEnabled: boolean | null = null;
  /**
   * Deterministic colour test source: exact #rrggbb per region (cycled), replacing the sampled picture. Everything after sampling (region mapping,
   * smoothing, flash budget, fixture writes) is the normal pipeline. Turns colour sync on while it runs and restores the previous state on stop.
   * Never arms and obeys blackout like normal sync.
   */
  setTestSource(cols: string[] | null): void {
    if (cols && cols.length) {
      if (this.testPrevEnabled === null) this.testPrevEnabled = this.sync.config.enabled;
      this.sync.setTestSource(cols); this.setSync({ enabled: true });
      if (!this.d.noTimers && !this.srcTimer) this.srcTimer = setInterval(() => { if (this.sync.testSource && this.sync.config.enabled) this.sync.feed({ data: new Uint8ClampedArray(4), w: 1, h: 1 }, this.now()); }, 40);
    } else {
      this.sync.setTestSource(null); if (this.srcTimer) { clearInterval(this.srcTimer); this.srcTimer = null; }
      if (this.testPrevEnabled === false) this.setSync({ enabled: false });
      this.testPrevEnabled = null;
    }
    this.touch();
  }
  testSource(): string[] | null { return this.sync.testSource ? [...this.sync.testSource] : null; }

  private onFrame(final: CanvasImageSource | null): void {
    this.tickEvents();
    this.follow.feed();
    if (this.sync.testSource) return;
    if (!final) return;
    const wantSync = this.sync.config.enabled, wantUi = this.watchers > 0;
    if (!wantSync && !wantUi) return;
    const t = this.now(); const gap = wantSync ? 1000 / this.sync.config.responseHz : 100;
    if (t - this.lastSample < gap - 1) return;
    this.lastSample = t;
    const s = (this.sampler ??= this.d.makeSampler?.(64, 36) ?? defaultSampler(64, 36));
    let data: Uint8ClampedArray | null = null; try { data = s.draw(final); } catch { data = null; }
    if (!data) return;
    this.lastFrame = { data, w: 64, h: 36 };
    if (wantSync) this.sync.feed(this.lastFrame, t);
    else if (wantUi) this.touch();
  }

  // ───────────── blackout linking ─────────────
  blackoutAll(): void {
    this.noteManual();
    if (!this.d.visual.blackoutActive()) this.d.visual.blackout();
    if (!this.d.lighting.isBlackout()) { this.weSetLightingBlackout = true; this.lastLightingBO = true; this.d.lighting.setBlackout(true); }
    this.touch();
  }
  /** Operator restore: visuals (subject to the visual safety rules); lighting only if THIS link blacked it out. */
  restoreAll(): { ok: boolean; reason: string | null } {
    const r = this.d.visual.blackoutActive() ? this.d.visual.restore() : { ok: true, reason: null };
    if (r.ok && this.weSetLightingBlackout && this.d.lighting.isBlackout()) { this.d.lighting.setBlackout(false); this.lastLightingBO = false; }
    if (r.ok) this.weSetLightingBlackout = false;
    this.touch(); return r;
  }
  /** Only an explicit OPERATOR blackout is mirrored to lighting: a start-up, failsafe or "studio not running" blackout never touches the lights. */
  private onVisualChange(): void {
    const any = this.d.visual.blackoutActive(), op = this.d.visual.operatorBlackout();
    if (op && !this.lastVisualOp && this.doc.linkBlackout && !this.d.lighting.isBlackout()) { this.weSetLightingBlackout = true; this.lastLightingBO = true; this.d.lighting.setBlackout(true); }
    if (!any && this.lastVisualAny && this.weSetLightingBlackout && this.d.lighting.isBlackout()) { this.d.lighting.setBlackout(false); this.lastLightingBO = false; this.weSetLightingBlackout = false; }
    if (any !== this.lastVisualAny || op !== this.lastVisualOp) { this.lastVisualAny = any; this.lastVisualOp = op; this.touch(); }
  }
  private onLightingChange(): void {
    const bo = this.d.lighting.isBlackout();
    if (bo && !this.lastLightingBO && this.doc.linkBlackout && !this.d.visual.blackoutActive()) this.d.visual.blackout();   // no-op while the studio isn't running
    if (!bo) this.weSetLightingBlackout = false;
    if (bo !== this.lastLightingBO) { this.lastLightingBO = bo; this.touch(); }
  }
  setLinkBlackout(on: boolean): void { this.doc.linkBlackout = on; this.save(); }

  // ───────────── sync / maps ─────────────
  activeMap(): RegionMap | null { return this.doc.maps.find((m) => m.id === this.doc.activeMapId) ?? null; }
  setSync(patch: Partial<SyncConfig>): void {
    if (patch.enabled && this.follow.config.enabled) { this.follow.setConfig({ enabled: false }); this.message = "Lighting → visual matching was switched off: only one direction can run at a time."; }
    if (patch.enabled && !this.activeMap()) this.quickStart();
    this.sync.setConfig(patch); this.doc.sync = { ...this.sync.config, enabled: false }; this.save();
  }
  /** Lighting → visual matching (exclusive with visual → lighting colour sync). */
  setFollow(patch: Partial<FollowConfig>): void {
    if (patch.enabled && this.sync.config.enabled) { this.sync.setConfig({ enabled: false }); this.doc.sync = { ...this.sync.config, enabled: false }; this.message = "Colour sync (visual → lighting) was switched off: only one direction can run at a time."; }
    this.follow.setConfig(patch); this.doc.follow = { ...this.follow.config, enabled: false }; this.save(); this.touch();
  }
  direction(): "off" | "visual-to-lighting" | "lighting-to-visual" { return this.sync.config.enabled ? "visual-to-lighting" : this.follow.config.enabled ? "lighting-to-visual" : "off"; }
  /** Share one palette across both worlds: colour sync uses it and the linked visual layers take its colours in order. */
  applyPaletteToBoth(id: string): void {
    const p = this.doc.palettes.find((x) => x.id === id); if (!p || !p.colours.length) return;
    this.setSync({ mode: "palette", palette: p.colours });
    p.colours.forEach((hex, i) => { const layer = this.doc.follow.layers[i % Math.max(1, this.doc.follow.layers.length)]; if (layer && !this.follow.config.enabled) this.d.follow?.setColour(layer, hex); });
    this.message = `Palette “${p.name}” applied to the lights and to ${this.doc.follow.layers.length} linked visual layer(s).`; this.touch();
  }
  /** One click: Left / Centre / Right with every colour-capable fixture spread across it. */
  quickStart(preset: MapPresetId = "three-zone"): RegionMap {
    const m = autoAssign(presetMap(preset), this.d.lx.fixtures().filter((f) => f.canColour && f.type !== "laser"));
    this.addMap(m); this.message = "Regions created and fixtures assigned in rig order. Adjust them below."; return m;
  }
  addMap(m: RegionMap, activate = true): void {
    if (this.doc.maps.length >= MAX_MAPS) { this.message = `At most ${MAX_MAPS} region maps.`; this.touch(); return; }
    this.doc.maps.push(m); if (activate) this.selectMap(m.id); else this.save();
  }
  /** True when choosing this preset would reset the active map's areas in place (same layout) instead of creating a new map. */
  presetResetsActive(id: MapPresetId): boolean { const m = presetMap(id), a = this.activeMap(); return !!a && a.name === m.name && a.regions.length === m.regions.length; }
  addPreset(id: MapPresetId, assign: boolean): void {
    const m = presetMap(id); const a = this.activeMap();
    // The same layout as the active map: put the AREAS back to the preset positions and keep the lights you assigned (and the region names / ids).
    if (a && this.presetResetsActive(id)) {
      a.regions = a.regions.map((r, i) => ({ ...r, x: m.regions[i].x, y: m.regions[i].y, w: m.regions[i].w, h: m.regions[i].h }));
      this.sync.setMap(this.activeMap()); this.message = `Areas reset to ${m.name}. Your lights stay assigned (use Auto-assign to spread them again).`; this.save(); this.touch(); return;
    } this.addMap(assign ? autoAssign(m, this.d.lx.fixtures().filter((f) => f.canColour && f.type !== "laser")) : m); }
  selectMap(id: string | null): void { this.doc.activeMapId = this.doc.maps.some((m) => m.id === id) ? id : null; this.sync.setMap(this.activeMap()); this.save(); }
  deleteMap(id: string): void { this.doc.maps = this.doc.maps.filter((m) => m.id !== id); if (this.doc.activeMapId === id) this.selectMap(this.doc.maps[0]?.id ?? null); else this.save(); }
  renameMap(id: string, name: string): void { const m = this.doc.maps.find((x) => x.id === id); if (m) { m.name = name.slice(0, 60) || m.name; this.save(); } }
  reassignMap(id: string): void { const m = this.doc.maps.find((x) => x.id === id); if (!m) return; const a = autoAssign(m, this.d.lx.fixtures().filter((f) => f.canColour && f.type !== "laser")); m.regions = a.regions; this.sync.setMap(this.activeMap()); this.save(); }
  updateRegion(mapId: string, regionId: string, patch: Partial<Pick<Region, "x" | "y" | "w" | "h" | "name" | "targets">>): void {
    const m = this.doc.maps.find((x) => x.id === mapId); const i = m?.regions.findIndex((r) => r.id === regionId) ?? -1; if (!m || i < 0) return;
    const next = sanitiseRegion({ ...m.regions[i], ...patch }); if (!next) return; m.regions[i] = { ...next, id: regionId };
    this.sync.setMap(this.activeMap()); this.save();
  }
  addRegion(mapId: string): void {
    const m = this.doc.maps.find((x) => x.id === mapId); if (!m || m.regions.length >= 32) return;
    m.regions.push({ id: rid("r"), name: `Region ${m.regions.length + 1}`, x: 0.25, y: 0.25, w: 0.5, h: 0.5, targets: [] }); this.sync.setMap(this.activeMap()); this.save();
  }
  removeRegion(mapId: string, regionId: string): void { const m = this.doc.maps.find((x) => x.id === mapId); if (!m || m.regions.length <= 1) return; m.regions = m.regions.filter((r) => r.id !== regionId); this.sync.setMap(this.activeMap()); this.save(); }

  // ───────────── shared palettes ─────────────
  /** Dominant colours of the current Program picture (up to n, hue-separated). */
  paletteFromPicture(n = 5): string[] {
    const f = this.lastFrame; if (!f) return [];
    const bins = new Map<number, { w: number; r: number; g: number; b: number }>();
    for (let i = 0; i + 3 < f.data.length; i += 4) {
      const c = { r: f.data[i] / 255, g: f.data[i + 1] / 255, b: f.data[i + 2] / 255 }; const lab = rgbToLab(c); const ch = chromaOf(lab);
      if (ch < 0.04 || lab.L < 0.12) continue; const k = Math.floor(hueOf(lab) / 30); const e = bins.get(k) ?? { w: 0, r: 0, g: 0, b: 0 }; const w = ch; e.w += w; e.r += c.r * w; e.g += c.g * w; e.b += c.b * w; bins.set(k, e);
    }
    return [...bins.values()].sort((a, b) => b.w - a.w).slice(0, n).map((e) => rgbToHex({ r: e.r / e.w, g: e.g / e.w, b: e.b / e.w }));
  }
  savePalette(name: string, colours: string[]): SharedPalette | null {
    const cs = colours.filter((h) => !!hexToRgb(h)).slice(0, 16); if (!cs.length || this.doc.palettes.length >= MAX_PALETTES) { this.message = cs.length ? `At most ${MAX_PALETTES} palettes.` : "Nothing to save."; this.touch(); return null; }
    const p = { id: rid("p"), name: name.trim().slice(0, 40) || "Palette", colours: cs }; this.doc.palettes.push(p); this.save(); return p;
  }
  deletePalette(id: string): void { this.doc.palettes = this.doc.palettes.filter((p) => p.id !== id); this.save(); }
  // ───────────── physical-output readiness, test pattern, latency ─────────────
  readinessChecks(): Check[] {
    const r = this.d.readiness?.(); if (!r) return [];
    const fixtures = this.d.lx.fixtures().map((f) => ({ id: f.id, name: f.name, type: f.type, universe: f.universe, address: f.address, channelCount: r.channelCount(f.id), canColour: f.canColour, moveReason: r.moveReason(f.id) }));
    const mapped = new Set<string>(); const groups = this.d.lx.groups(); for (const m of this.doc.maps.filter((x) => x.id === this.doc.activeMapId)) for (const g of m.regions) for (const id of resolveTargets(g, groups, new Set(fixtures.map((f) => f.id)))) mapped.add(id);
    return checkReadiness({ ...r, fixtures, mappedFixtureIds: [...mapped], hasMap: !!this.activeMap(), armed: this.d.lighting.isArmed(), blackout: this.d.lighting.isBlackout() });
  }
  /** Measured pipeline pieces (ms): how long colour sync takes from picture to the lighting engine, and how far the lights are led on takes. */
  latencyReport(): { sampleMs: number; smoothingMs: number; engineMs: number; outputMs: number; leadMs: number; totalMs: number; capMs: number } {
    const c = this.sync.config; const sampleMs = Math.round(1000 / c.responseHz), smoothingMs = Math.round(Math.max(c.gentle ? 120 : 20, c.attackMs)), engineMs = 25;
    const lat = this.d.latency?.get(); const outputMs = lat ? Math.max(lat.artnet, lat.sacn, lat.usb) : 0; const leadMs = Math.max(0, Math.min(250, Math.round(this.d.leadMs?.() ?? 0)));
    return { sampleMs, smoothingMs, engineMs, outputMs, leadMs, totalMs: sampleMs + smoothingMs + engineMs + outputMs, capMs: 250 };
  }
  d_latency(): { artnet: number; sacn: number; usb: number } | null { return this.d.latency?.get() ?? null; }
  setOutputLatency(p: Partial<{ artnet: number; sacn: number; usb: number }>): void { const q: Partial<{ artnet: number; sacn: number; usb: number }> = {}; for (const k of ["artnet", "sacn", "usb"] as const) if (typeof p[k] === "number" && Number.isFinite(p[k])) q[k] = Math.max(0, Math.min(250, Math.round(p[k]!))); this.d.latency?.set(q); this.touch(); }
  private testTimer: ReturnType<typeof setTimeout> | null = null; testActive = false;
  /** Colour each region's fixtures with a different colour for a few seconds so the assignment can be seen (Virtual Stage always; real lights only if YOU armed output). Never arms. */
  testPattern(ms = 8000): string {
    const m = this.activeMap(); if (!m) return "Create a region map first."; if (this.d.lighting.isBlackout() || this.d.visual.blackoutActive()) return "Blackout is on: the test pattern was not run.";
    if (this.sync.config.enabled) this.setSync({ enabled: false });
    const groups = this.d.lx.groups(); const known = new Set(this.d.lx.fixtures().filter((f) => f.type !== "laser").map((f) => f.id)); const colours: Record<string, string> = {};
    m.regions.forEach((r, i) => { for (const id of resolveTargets(r, groups, known)) if (!this.d.lx.ownedBy(id)) colours[id] = TEST_COLOURS[i % TEST_COLOURS.length]; });
    if (!Object.keys(colours).length) return "No usable lights are assigned to regions.";
    const err = this.d.lx.automate({ fixtureIds: Object.keys(colours), colours, dimmer: 1, fadeMs: 0 }); if (err) return err;
    this.testActive = true; this.testIds = Object.keys(colours); if (this.testTimer) clearTimeout(this.testTimer); this.testTimer = setTimeout(() => this.endTestPattern(), Math.max(1000, Math.min(30000, ms))); this.touch();
    return this.d.lighting.isArmed() ? `Test pattern is on for ${Math.round(ms / 1000)} s. OUTPUT IS ARMED: the real lights show it.` : `Test pattern is on for ${Math.round(ms / 1000)} s (output disarmed: Virtual Stage only).`;
  }
  private testIds: string[] = [];
  endTestPattern(): void { if (this.testTimer) { clearTimeout(this.testTimer); this.testTimer = null; } if (this.testActive) { this.d.lx.releaseFixtures(this.testIds, 0); this.testActive = false; this.testIds = []; this.touch(); } }
  /** Movement presets the rig can run (for the UI). */
  d_movePresets(): { id: string; name: string }[] { return this.d.movement?.presets() ?? []; }
  hasScene(id: string): boolean { return this.doc.scenes.some((x) => x.id === id); }
  hasPalette(id: string): boolean { return this.doc.palettes.some((x) => x.id === id); }
  usePalette(id: string): void { const p = this.doc.palettes.find((x) => x.id === id); if (p) this.setSync({ mode: "palette", palette: p.colours }); }

  // ───────────── combined scenes ─────────────
  /** Capture the current look: the visual program (saved as a scene unless one is chosen), the chosen lighting scene, the region map and sync settings. */
  async captureScene(name: string, o: { visualSceneId?: string | null; lightingSceneId?: string | null; saveVisual?: boolean } = {}): Promise<UnifiedScene | null> {
    if (this.doc.scenes.length >= MAX_SCENES) { this.message = `At most ${MAX_SCENES} combined scenes.`; this.touch(); return null; }
    const nm = name.trim().slice(0, 60) || `Combined ${this.doc.scenes.length + 1}`;
    let visualSceneId = o.visualSceneId === undefined ? this.d.visual.programSceneId() : o.visualSceneId;
    if ((o.saveVisual ?? !visualSceneId) && o.visualSceneId === undefined) visualSceneId = await this.d.visual.saveScene(nm);
    const lightingSceneId = o.lightingSceneId === undefined ? this.d.lx.activeSceneId() : o.lightingSceneId;
    const { enabled: _e, ...sync } = this.sync.config; void _e;
    const s: UnifiedScene = { id: rid("u"), name: nm, created: Date.now(), visualSceneId: visualSceneId ?? null, lightingSceneId: lightingSceneId ?? null, mapId: this.doc.activeMapId, sync: { ...sync }, syncOn: this.sync.config.enabled, tags: [], favourite: false, energy: null, movePreset: null };
    this.doc.scenes.push(s); this.message = `Saved “${nm}”: visual ${s.visualSceneId ? "scene" : "none"}, lighting ${s.lightingSceneId ? "scene" : "none"}, colour sync ${s.syncOn ? "on" : "off"}.`; this.save(); return s;
  }
  /** The lighting half of a take: the lighting scene, then the movement preset on calibrated heads only. */
  private launchLighting(s: UnifiedScene): string[] {
    const notes: string[] = [];
    if (s.lightingSceneId) { const ls = this.d.lx.scenes().find((x) => x.id === s.lightingSceneId); if (ls) { const e = this.d.lx.launchScene(ls.slot); if (e) notes.push(e); } else notes.push("Its lighting scene was deleted: lighting unchanged."); }
    if (s.movePreset && this.d.movement) {
      const heads = this.d.movement.heads();
      if (!this.d.movement.presets().some((p) => p.id === s.movePreset)) notes.push("Its movement preset no longer exists: nothing moved.");
      else if (!heads.length) notes.push("No calibrated moving heads: movement skipped (nothing was moved).");
      else { const e = this.d.movement.start(s.movePreset, heads); notes.push(e ?? `Movement started on ${heads.length} head(s).`); }
    }
    return notes;
  }
  /** mode "take": the visual scene goes to the program now; "prepare": it only goes to Next (nothing reaches the audience). Lighting/sync only change on take. */
  recallScene(id: string, mode: "take" | "prepare" = "take"): string[] {
    this.noteManual();
    const s = this.doc.scenes.find((x) => x.id === id); const notes: string[] = []; if (!s) return ["That combined scene no longer exists."];
    if (s.visualSceneId) { if (this.d.visual.hasScene(s.visualSceneId)) (mode === "take" ? this.d.visual.recall : this.d.visual.prepare)(s.visualSceneId); else notes.push("Its visual scene was deleted — visuals unchanged."); }
    if (mode === "take") {
      notes.push(...this.launchLighting(s));
      const map = s.mapId && this.doc.maps.some((m) => m.id === s.mapId) ? s.mapId : null; if (s.mapId && !map) notes.push("Its region map was deleted — using the current map.");
      if (map) this.selectMap(map);
      this.setSync({ ...s.sync, enabled: s.syncOn });
    } else notes.push("Prepared in Next only — lighting and colour sync change when you take it.");
    this.message = notes.length ? notes.join(" ") : `Recalled “${s.name}”.`; this.touch(); return notes;
  }
  setSceneMeta(id: string, p: { energy?: number | null; tags?: string[]; movePreset?: string | null }): void { const s = this.doc.scenes.find((x) => x.id === id); if (!s) return; if (p.movePreset !== undefined) s.movePreset = p.movePreset; if (p.energy !== undefined) s.energy = p.energy === null ? null : Math.max(0, Math.min(1, p.energy)); if (p.tags) s.tags = p.tags.slice(0, 10).map((t) => t.slice(0, 24)); this.save(); this.touch(); }
  renameScene(id: string, name: string): void { const s = this.doc.scenes.find((x) => x.id === id); if (s) { s.name = name.trim().slice(0, 60) || s.name; this.save(); } }
  deleteScene(id: string): void { this.doc.scenes = this.doc.scenes.filter((s) => s.id !== id); this.save(); }
  duplicateScene(id: string): void { const s = this.doc.scenes.find((x) => x.id === id); if (s && this.doc.scenes.length < MAX_SCENES) { this.doc.scenes.push({ ...structuredClone(s), id: rid("u"), name: `${s.name} copy`.slice(0, 60), created: Date.now() }); this.save(); } }
  favouriteScene(id: string): void { const s = this.doc.scenes.find((x) => x.id === id); if (s) { s.favourite = !s.favourite; this.save(); } }

  // ───────────── state / persistence ─────────────
  getState = (): UnifiedState => {
    if (this.cache && this.cache.rev === this.rev) return this.cache;
    this.cache = { rev: this.rev, doc: this.doc, message: this.message, status: this.sync.status(), regionColours: this.sync.regionColours, fixtureColours: Object.fromEntries(this.sync.fixtureColours), armed: this.d.lighting.isArmed(), lightingBlackout: this.d.lighting.isBlackout(), visualBlackout: this.d.visual.blackoutActive(), activeMap: this.activeMap() };
    return this.cache;
  };
  subscribe = (l: () => void): (() => void) => this.on("change", l);
  private touch(): void { this.rev++; this.cache = null; this.emit("change", undefined); }
  private load(): UnifiedDoc { try { const raw = this.d.storage?.getItem(UNIFIED_KEY); if (raw) { const d = sanitiseDoc(JSON.parse(raw)); if (d.automation.mode === "automatic" || d.automation.mode === "assisted") d.automation.mode = "off"; return d; } } catch { /* fall through */ } return sanitiseDoc({}); }
  /** Portable-package export view: the document with nothing that could arm, transmit or auto-run (see neutraliseUnified). */
  exportDoc(): UnifiedDoc { return JSON.parse(JSON.stringify({ ...this.doc, sync: { ...this.doc.sync, enabled: false } })); }
  /** Adds imported items (already given fresh ids). Never replaces anything and never switches anything on. */
  mergeImported(parts: { scenes: UnifiedScene[]; palettes: SharedPalette[]; maps: RegionMap[]; rules?: EventRule[] }): { scenes: number; palettes: number; maps: number; rules: number } {
    const sc = parts.scenes.slice(0, Math.max(0, MAX_SCENES - this.doc.scenes.length)), pa = parts.palettes.slice(0, Math.max(0, MAX_PALETTES - this.doc.palettes.length)), ma = parts.maps.slice(0, Math.max(0, MAX_MAPS - this.doc.maps.length));
    this.doc.scenes.push(...sc); this.doc.palettes.push(...pa); this.doc.maps.push(...ma);
    const keep = new Set(sc.map((s) => s.id)); const ru = sanitiseRules((parts.rules ?? []).filter((r) => keep.has(r.sceneId)).map((r) => ({ ...r, enabled: false }))).slice(0, Math.max(0, MAX_RULES - this.doc.rules.length)); this.doc.rules.push(...ru);
    this.message = `Imported ${sc.length} combined scene(s), ${pa.length} palette(s), ${ma.length} region map(s). Nothing was switched on.`; this.save();
    return { scenes: sc.length, palettes: pa.length, maps: ma.length, rules: ru.length };
  }
  private save(): void { try { this.d.storage?.setItem(UNIFIED_KEY, JSON.stringify({ ...this.doc, sync: { ...this.doc.sync, enabled: false } })); } catch { /* storage full: the document is still live */ } this.touch(); }
  presets = MAP_PRESETS;
}

function defaultSampler(w: number, h: number): { draw(src: CanvasImageSource): Uint8ClampedArray | null } {
  let cv: HTMLCanvasElement | null = null; let ctx: CanvasRenderingContext2D | null = null;
  return { draw(src) { if (!cv) { cv = document.createElement("canvas"); cv.width = w; cv.height = h; ctx = cv.getContext("2d", { willReadFrequently: true }); } if (!ctx) return null; ctx.drawImage(src, 0, 0, w, h); return ctx.getImageData(0, 0, w, h).data; } };
}
void DEFAULT_SYNC; void fromLch; void labToRgb;
