/**
 * Launchpad Performance Profile Engine + LED Feedback Engine.
 *
 * Device-independent: the physical Launchpad (Mk2Session) and the on-screen Virtual Launchpad both call
 * `input(button, pressed, source)` and both display `getFrame()`. There is exactly one mapping engine.
 *
 *   physical pads ─┐                                   ┌─ PerformanceHost.dispatch → CommandBus → DJ engine / Sampler
 *   virtual pads ──┼→ input() → profile/bank/modifier ─┤
 *                  │                                   └─ navigation (profiles, banks, selector, diagnostics)
 *   app state ─────┴→ host.subscribe → throttled frame → "frame" → Mk2Session (diffed MIDI) + Virtual Launchpad
 *
 * LEDs come only from application state (each action's `feedback`), never from "a pad was pressed".
 * Frames are throttled (≤ 30/s) and diffed; nothing here runs on the audio thread.
 */
import { Emitter } from "../../core/events";
import type { EventLog } from "../../core/log";
import { ALL_BUTTONS, GRID_SIZE, buttonLabel, parseButtonId, type ButtonId } from "./surface";
import { LED_OFF, PROFILE_SCHEMA, type ActionBinding, type InputSource, type LaunchpadProfile, type LedFrame, type LedState, type PadAssignment, type PerformanceHost } from "./types";
import { DEFAULT_COLOURS, PadActionRegistry, SEMANTIC, type ActionContext, type LaunchpadColours, type PadActionDef, type ParamEnv, type PerformanceNav } from "./registry";
import { registerDjActions, commandChoices } from "./djActions";
import { registerSamplerActions } from "./samplerActions";
import { registerPerformanceActions } from "./performanceActions";
import { registerLiveFxActions } from "./liveFxActions";
import { registerStemActions } from "./stemActions";
import { registerMixerActions } from "./mixerActions";
import { registerLightingActions } from "./lightingActions";
import { registerReactiveActions } from "./reactiveActions";
import { registerShowActions } from "./showActions";
import { registerLaserActions } from "./laserActions";
import { registerVisualActions } from "./visualActions";
import { registerUnifiedActions } from "./unifiedActions";
import { registerKeysActions } from "./keysActions";
import { registerIntegrationActions } from "./integrationActions";
import { DEFAULT_MODIFIER_BUTTON, FACTORY_VERSIONS, PROFILE_IDS, defaultNavigation, exportProfileJson, factoryProfile, factoryProfileList, importProfileJson, isValidButtonId, migrateProfile, slugify, uniqueId, validateAssignment, validateProfile, type ImportResult } from "./profiles";
import { liveFxFor, type LiveFx } from "./liveFx";
import { DiagnosticsSession, EXIT_HOLD_MS, SIDE_TEST, type DiagnosticTest } from "./diagnostics";
import { scaleHex } from "./palette";

export type BeatLighting = "off" | "clock" | "software";
export type Studio = "dj" | "production" | "lighting";

export interface LaunchpadPrefs {
  version: 1;
  /** Profile selected when the app starts. */
  defaultProfileId: string;
  /** Current bank per profile. */
  banks: Record<string, number>;
  /** Locked: no profile changes from the hardware, the Virtual Launchpad or studio following. */
  locked: boolean;
  /** Opt-in: switch profile when the active studio changes (DJ decks ↔ Production Studio). */
  followStudio: boolean;
  studioProfiles: Record<Studio, string>;
  /** Send RGB feedback to the hardware. */
  feedback: boolean;
  /** LED brightness 0.1–1 (software scaling of RGB values: the MK2 has no brightness command). */
  brightness: number;
  /** off: hardware flash/pulse at its default 120 BPM · clock: send MIDI clock at the master tempo · software: the app blinks the LEDs on the master beat. */
  beatLighting: BeatLighting;
  /** Button held as the modifier (a quick tap still runs its own action). null = no modifier button. */
  modifierButton: ButtonId | null;
  /** Top-row actions (Up, Down, Left, Right, Session, User 1, User 2, Mixer), global across profiles. */
  navigation: (PadAssignment | null)[];
  longPressMs: number;
  /** Custom profiles and edited factory profiles. */
  profiles: LaunchpadProfile[];
  /** Device selection: the MIDI port that drives the performance engine when several Launchpads are connected. */
  preferredPort: string | null;
  /** Use a "Launchpad MK2" port even if it doesn't answer the identity request (e.g. SysEx blocked). */
  assumeMk2: boolean;
  /** Meter pads refresh rate (frames per second; only while a meter is on the grid). */
  meterFps: MeterFps;
  /** Meter scale bottom (dBFS) and release speed (dB/s) — see core/mixer/meters.ts. */
  meterFloorDb: -60 | -48 | -36;
  meterDecay: number;
  /** L6 profile discovery. These are stable profile ids; missing/deleted ids are ignored. */
  favouriteProfileIds: string[];
  pinnedProfileIds: string[];
  recentProfileIds: string[];
  shortcutProfileIds: string[];
  lastProfileId: string | null;
}

export type MeterFps = 10 | 15 | 20 | 30;
export const METER_FPS_OPTIONS: readonly MeterFps[] = [10, 15, 20, 30];

export const DEFAULT_PREFS: LaunchpadPrefs = {
  version: 1,
  defaultProfileId: PROFILE_IDS.dj,
  banks: {},
  locked: false,
  followStudio: false,
  studioProfiles: { dj: PROFILE_IDS.dj, production: PROFILE_IDS.sampler, lighting: PROFILE_IDS.lightingPerformance },
  feedback: true,
  brightness: 1,
  beatLighting: "off",
  modifierButton: DEFAULT_MODIFIER_BUTTON,
  navigation: defaultNavigation(),
  longPressMs: 600,
  profiles: [],
  preferredPort: null,
  assumeMk2: false,
  meterFps: 20,
  meterFloorDb: -48,
  meterDecay: 24,
  favouriteProfileIds: [],
  pinnedProfileIds: [],
  recentProfileIds: [],
  shortcutProfileIds: [],
  lastProfileId: null,
};

export interface PrefsStorage {
  load(): unknown;
  save(prefs: LaunchpadPrefs): void;
}

export const PREFS_KEY = "dbdj.launchpad.v1";
export const localPrefsStorage: PrefsStorage = {
  load: () => {
    try {
      return JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null");
    } catch {
      return null;
    }
  },
  save: (p) => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    } catch {
      /* storage unavailable */
    }
  },
};

export type IdentityStatus = "checking" | "confirmed" | "assumed" | "unconfirmed" | "not-mk2";

/** A connected (or recently connected) Launchpad, as the device adapter reports it. */
export interface LaunchpadDeviceInfo {
  portName: string;
  model: string;
  connected: boolean;
  hasInput: boolean;
  hasOutput: boolean;
  sysex: boolean;
  identity: IdentityStatus;
  firmware: number | null;
  deviceId: number | null;
  /** This device drives the performance engine (others stay dark). */
  active: boolean;
  /** Last measured MIDI round trip (identity request → reply), ms. */
  latencyMs: number | null;
  /** LEDs are being driven right now. */
  feedback: boolean;
}

export interface InputEvent {
  id: number;
  time: number;
  button: ButtonId;
  label: string;
  pressed: boolean;
  source: InputSource;
  /** Raw MIDI as received (hardware only), e.g. "90 51 7F". */
  raw?: string;
  result: "action" | "unavailable" | "unassigned" | "navigation" | "modifier" | "diagnostic" | "ignored" | "release";
  detail: string;
}

export interface LaunchpadSnapshot {
  prefs: LaunchpadPrefs;
  profiles: LaunchpadProfile[];
  profile: LaunchpadProfile;
  bank: number;
  selectorOpen: boolean;
  /** Profile selector page (8 profiles per page; ▲ ▼ page while it is open). */
  selectorPage: number;
  modifierActive: boolean;
  modifierLatched: boolean;
  devices: LaunchpadDeviceInfo[];
  diagnostics: { active: boolean; previousProfileId: string | null; test: DiagnosticTest | null; tested: number; total: number };
  studio: Studio;
}

/** Description of one button for tooltips, the mapping editor and the virtual Launchpad. */
export interface ButtonInfo {
  id: ButtonId;
  name: string;
  assignment: PadAssignment | null;
  def: PadActionDef | null;
  label: string;
  /** null = available. */
  unavailable: string | null;
  led: LedState;
  /** Description shown as a tooltip. */
  tooltip: string;
  /** Where the assignment lives: the profile's bank, or the global top row. */
  scope: "bank" | "navigation";
  isModifierButton: boolean;
}

interface Held {
  def: PadActionDef;
  ctx: ActionContext;
  binding: ActionBinding;
  longTimer: ReturnType<typeof setTimeout> | null;
}

export interface Timers {
  now(): number;
  setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(t: ReturnType<typeof setTimeout>): void;
}
const realTimers: Timers = { now: () => performance.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t) };

const FRAME_MS = 33;
const TAP_MS = 400;
const MAX_EVENTS = 200;

function migratePrefs(raw: unknown): LaunchpadPrefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<LaunchpadPrefs>;
  const nav = Array.isArray(r.navigation) && r.navigation.length === GRID_SIZE ? r.navigation : DEFAULT_PREFS.navigation;
  return {
    ...DEFAULT_PREFS,
    ...r,
    version: 1,
    banks: r.banks && typeof r.banks === "object" ? { ...r.banks } : {},
    studioProfiles: { ...DEFAULT_PREFS.studioProfiles, ...(r.studioProfiles ?? {}) },
    brightness: typeof r.brightness === "number" ? Math.max(0.1, Math.min(1, r.brightness)) : 1,
    beatLighting: r.beatLighting === "clock" || r.beatLighting === "software" ? r.beatLighting : "off",
    modifierButton: r.modifierButton === null ? null : isValidButtonId(r.modifierButton) ? r.modifierButton : DEFAULT_MODIFIER_BUTTON,
    navigation: nav,
    longPressMs: typeof r.longPressMs === "number" ? Math.max(250, Math.min(2000, r.longPressMs)) : DEFAULT_PREFS.longPressMs,
    meterFps: METER_FPS_OPTIONS.includes(r.meterFps as MeterFps) ? (r.meterFps as MeterFps) : DEFAULT_PREFS.meterFps,
    meterFloorDb: r.meterFloorDb === -60 || r.meterFloorDb === -36 ? r.meterFloorDb : -48,
    meterDecay: typeof r.meterDecay === "number" && r.meterDecay >= 6 && r.meterDecay <= 60 ? r.meterDecay : DEFAULT_PREFS.meterDecay,
    favouriteProfileIds: Array.isArray(r.favouriteProfileIds) ? r.favouriteProfileIds.filter((x): x is string => typeof x === "string").slice(0, 128) : [],
    pinnedProfileIds: Array.isArray(r.pinnedProfileIds) ? r.pinnedProfileIds.filter((x): x is string => typeof x === "string").slice(0, 32) : [],
    recentProfileIds: Array.isArray(r.recentProfileIds) ? r.recentProfileIds.filter((x): x is string => typeof x === "string").slice(0, 16) : [],
    shortcutProfileIds: Array.isArray(r.shortcutProfileIds) ? r.shortcutProfileIds.filter((x): x is string => typeof x === "string").slice(0, 8) : [],
    lastProfileId: typeof r.lastProfileId === "string" ? r.lastProfileId : null,
    // Saved edits of factory profiles move to the current factory defaults (pads the user changed are kept).
    profiles: Array.isArray(r.profiles) ? r.profiles.filter((p) => p && p.schema === PROFILE_SCHEMA).map(migrateProfile) : [],
  };
}

export class LaunchpadPerformance extends Emitter<{ change: void; frame: LedFrame; input: InputEvent; devicePrefs: void }> {
  /** L6 decorative surface; it deliberately reuses this mapping engine and its one MIDI connection. */
  private pixelDisplay: { colours: string[]; mode: "dedicated" | "hybrid"; cells: Set<number> } | null = null;
  readonly registry: PadActionRegistry;
  private readonly host: PerformanceHost;
  private readonly log: EventLog | null;
  private readonly storage: PrefsStorage;
  private readonly timers: Timers;
  private prefs: LaunchpadPrefs;
  private profileId: string;
  private selectorOpen = false;
  private selectorPage = 0;
  private colours: LaunchpadColours = DEFAULT_COLOURS;
  private studio: Studio = "dj";
  private devices: LaunchpadDeviceInfo[] = [];

  /** Buttons currently down, per source ("hardware|pad:0:1"). */
  private down = new Map<string, number>();
  private held = new Map<string, Held>();
  private modifierHolders = new Set<InputSource>();
  private modifierUsed = false;
  private modifierLatched = false;
  private exitTimers = new Map<string, ReturnType<typeof setTimeout>>();

  private diag = new DiagnosticsSession();
  private previousProfileId: string | null = null;
  /** Set by the device adapter: measures a MIDI round trip. */
  latencyProbe: (() => Promise<number | null>) | null = null;

  private frame: LedFrame;
  private frameTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFrameAt = -Infinity;
  private snap: LaunchpadSnapshot | null = null;
  private events: InputEvent[] = [];
  private eventId = 1;
  private unsubscribeHost: () => void;

  constructor(opts: { host: PerformanceHost; log?: EventLog; storage?: PrefsStorage; timers?: Timers; registry?: PadActionRegistry }) {
    super();
    this.host = opts.host;
    this.log = opts.log ?? null;
    this.storage = opts.storage ?? localPrefsStorage;
    this.timers = opts.timers ?? realTimers;
    if (opts.registry) this.registry = opts.registry;
    else {
      this.registry = new PadActionRegistry();
      registerDjActions(this.registry);
      registerSamplerActions(this.registry);
      registerPerformanceActions(this.registry);
      registerLiveFxActions(this.registry);
      registerStemActions(this.registry);
      registerMixerActions(this.registry);
      registerLightingActions(this.registry);
      registerReactiveActions(this.registry);
      registerShowActions(this.registry);
      registerIntegrationActions(this.registry);
      registerLaserActions(this.registry);
      registerVisualActions(this.registry);
      registerUnifiedActions(this.registry);
      registerKeysActions(this.registry);
    }
    const stored = this.storage.load();
    this.prefs = migratePrefs(stored);
    // Persist a factory-profile migration straight away (so it happens once).
    const before = (stored as Partial<LaunchpadPrefs> | null)?.profiles;
    if (Array.isArray(before) && before.some((p, i) => p !== undefined && JSON.stringify(p) !== JSON.stringify(this.prefs.profiles[i]))) this.persist();
    const restore = this.prefs.lastProfileId ?? this.prefs.defaultProfileId;
    this.profileId = this.getProfiles().some((p) => p.id === restore && p.kind === "performance") ? restore : this.getProfiles().some((p) => p.id === this.prefs.defaultProfileId && p.kind === "performance") ? this.prefs.defaultProfileId : PROFILE_IDS.dj;
    this.applyMeterPrefs();
    this.frame = this.computeFrame();
    const offHost = this.host.subscribe(() => this.scheduleFrame());
    // Live Performance FX target / mode / active pads change what the LEDs show without any engine state changing.
    const offLive = liveFxFor(this.host).subscribe(() => this.scheduleFrame());
    this.unsubscribeHost = () => { offHost(); offLive(); };
  }

  /** The Live Performance FX service (target, mode, combinations) behind the profile of that name. */
  liveFx(): LiveFx {
    return liveFxFor(this.host);
  }

  dispose(): void {
    this.unsubscribeHost();
    if (this.frameTimer) this.timers.clearTimeout(this.frameTimer);
    for (const h of this.held.values()) if (h.longTimer) this.timers.clearTimeout(h.longTimer);
  }

  // ───────────────────────────── state for the UI ─────────────────────────────

  getSnapshot(): LaunchpadSnapshot {
    if (!this.snap) {
      const profile = this.activeProfile();
      this.snap = {
        prefs: this.prefs,
        profiles: this.getProfiles(),
        profile,
        bank: this.bankOf(profile),
        selectorOpen: this.selectorOpen,
        selectorPage: this.selectorPage,
        modifierActive: this.modifierActive(),
        modifierLatched: this.modifierLatched,
        devices: this.devices,
        diagnostics: { active: profile.kind === "diagnostics", previousProfileId: this.previousProfileId, test: this.diag.test?.kind ?? null, ...this.diag.coverage() },
        studio: this.studio,
      };
    }
    return this.snap;
  }

  getFrame(): LedFrame {
    return this.frame;
  }

  /** Explicitly enter/leave pixel display. Passing null restores normal controller feedback immediately. */
  setPixelDisplay(colours: string[] | null, mode: "dedicated" | "hybrid" = "dedicated", cells: Iterable<number> = []): void {
    this.pixelDisplay = colours ? { colours: colours.slice(0, 64), mode, cells: new Set(cells) } : null;
    this.refreshNow();
  }

  getEvents(): readonly InputEvent[] {
    return this.events;
  }

  getPrefs(): LaunchpadPrefs {
    return this.prefs;
  }

  setColours(colours: Partial<LaunchpadColours>): void {
    this.colours = { ...this.colours, ...colours };
    this.refreshNow();
  }

  private changed(): void {
    this.snap = null;
    this.emit("change", undefined);
    this.scheduleFrame();
  }

  // ───────────────────────────── profiles ─────────────────────────────

  /**
   * Factory profiles (or their saved edits) first, then custom profiles. Cached until the saved profiles
   * change (prefs.profiles is always replaced, never mutated) — the LED engine asks for every button.
   * Read-only: clone before editing (the mapping editor and saveProfile do).
   */
  getProfiles(): LaunchpadProfile[] {
    if (this.profilesCache?.key === this.prefs.profiles) return this.profilesCache.list;
    const stored = new Map(this.prefs.profiles.map((p) => [p.id, p]));
    const factory = factoryProfileList();
    const ids = new Set(factory.map((f) => f.id));
    const out = factory.map((f) => stored.get(f.id) ?? f);
    for (const p of this.prefs.profiles) if (!ids.has(p.id)) out.push(p);
    this.profilesCache = { key: this.prefs.profiles, list: out };
    return out;
  }

  private profilesCache: { key: LaunchpadProfile[]; list: LaunchpadProfile[] } | null = null;

  activeProfile(): LaunchpadProfile {
    const all = this.getProfiles();
    return all.find((p) => p.id === this.profileId) ?? all[0];
  }

  isFactory(id: string): boolean {
    return !!factoryProfile(id);
  }

  isModified(id: string): boolean {
    return this.isFactory(id) && this.prefs.profiles.some((p) => p.id === id);
  }

  private bankOf(p: LaunchpadProfile): number {
    const b = this.prefs.banks[p.id] ?? 0;
    return Math.max(0, Math.min(p.banks.length - 1, b));
  }

  /**
   * Select a profile. `origin` "controller" (hardware or virtual buttons), "ui" and "studio" respect the
   * lock; "system" (entering/leaving diagnostics) does not. Never touches audio.
   */
  selectProfile(id: string, origin: "controller" | "ui" | "studio" | "system" = "ui"): boolean {
    const target = this.getProfiles().find((p) => p.id === id);
    if (!target) return false;
    if (id === this.profileId) {
      if (this.selectorOpen) {
        this.selectorOpen = false;
        this.changed();
      }
      return true;
    }
    if (this.prefs.locked && origin !== "system") {
      this.log?.info("controllers", `Launchpad: profile locked on ${this.activeProfile().name}`);
      return false;
    }
    if (target.kind === "diagnostics" && origin !== "system") {
      this.enterDiagnostics();
      return true;
    }
    if (this.activeProfile().kind === "diagnostics" && origin !== "system") this.previousProfileId = null;
    this.profileId = id;
    if (target.kind === "performance" && origin !== "system") {
      this.prefs = { ...this.prefs, lastProfileId: id, recentProfileIds: [id, ...this.prefs.recentProfileIds.filter((x) => x !== id)].slice(0, 16) };
      this.persist();
    }
    this.selectorOpen = false;
    this.diag.test = null;
    // Phase L2: a profile change releases momentary lighting effects held from the Launchpad.
    this.host.lighting?.releaseOwner("launchpad:hardware");
    this.host.lighting?.releaseOwner("launchpad:virtual");
    // Phase L3: and momentary reactive mappings.
    this.host.intel?.releaseOwner("launchpad:hardware");
    this.host.intel?.releaseOwner("launchpad:virtual");
    // Phase L4: and held show / pattern actions (queued launches stay — they were deliberate).
    this.host.show?.releaseHolds("launchpad:hardware");
    this.host.show?.releaseHolds("launchpad:virtual");
    this.log?.info("controllers", `Launchpad profile: ${target.name}`);
    this.changed();
    return true;
  }

  /** Performance profiles in order (diagnostics is entered deliberately, never by stepping). */
  stepProfile(delta: 1 | -1, origin: "controller" | "ui" = "controller"): boolean {
    const list = this.getProfiles().filter((p) => p.kind === "performance");
    if (list.length < 2) return false;
    const i = Math.max(0, list.findIndex((p) => p.id === this.profileId));
    return this.selectProfile(list[(i + delta + list.length) % list.length].id, origin);
  }

  setBank(bank: number): boolean {
    const p = this.activeProfile();
    if (bank < 0 || bank >= p.banks.length) return false;
    if (bank === this.bankOf(p)) return true;
    this.prefs = { ...this.prefs, banks: { ...this.prefs.banks, [p.id]: bank } };
    this.persist();
    this.changed();
    return true;
  }

  stepBank(delta: 1 | -1): boolean {
    return this.setBank(this.bankOf(this.activeProfile()) + delta);
  }

  toggleSelector(): void {
    if (this.prefs.locked && !this.selectorOpen) return;
    this.selectorOpen = !this.selectorOpen;
    // Open on the page that holds the active profile.
    if (this.selectorOpen) this.selectorPage = Math.max(0, Math.floor(this.getProfiles().findIndex((p) => p.id === this.profileId) / GRID_SIZE));
    this.changed();
  }

  /** The active studio changed (DJ decks ↔ Production Studio ↔ DJ Lighting). Switches only with the opt-in option (and never while the profile is locked). */
  setActiveStudio(studio: Studio): void {
    if (studio === this.studio) return;
    this.studio = studio;
    this.snap = null;
    if (this.prefs.followStudio && this.activeProfile().kind !== "diagnostics") this.selectProfile(this.prefs.studioProfiles[studio], "studio");
    else this.emit("change", undefined);
  }

  private paramEnv(extraIds: string[] = []): ParamEnv {
    return { deckCount: this.host.deckCount, profileIds: [...this.getProfiles().map((p) => p.id), ...extraIds], commandIds: new Set(commandChoices()), stemPresetIds: this.host.stems?.presets().map((p) => p.id) };
  }

  /** Validate and save a profile (new custom profile, edited custom profile, or edits to a factory profile). */
  saveProfile(profile: LaunchpadProfile): { ok: true } | { ok: false; errors: string[] } {
    const errors = validateProfile(profile, this.registry, this.paramEnv([profile.id]));
    if (errors.length) return { ok: false, errors };
    const copy = structuredClone(profile);
    const others = this.prefs.profiles.filter((p) => p.id !== copy.id);
    this.prefs = { ...this.prefs, profiles: [...others, copy] };
    this.persist();
    this.log?.info("controllers", `Launchpad profile saved: ${copy.name}`);
    this.changed();
    return { ok: true };
  }

  duplicateProfile(id: string, name?: string): LaunchpadProfile | null {
    const src = this.getProfiles().find((p) => p.id === id);
    if (!src || src.kind === "diagnostics") return null;
    const newName = (name ?? `${src.name} (copy)`).slice(0, 60);
    const taken = this.getProfiles().map((p) => p.id);
    const base = slugify(newName);
    const copy: LaunchpadProfile = { ...structuredClone(src), id: taken.includes(base) ? uniqueId(base, taken) : base, name: newName, factory: src.factory ?? null };
    const res = this.saveProfile(copy);
    return res.ok ? copy : null;
  }

  renameProfile(id: string, name: string): boolean {
    if (this.isFactory(id)) return false;
    const p = this.prefs.profiles.find((x) => x.id === id);
    const n = name.trim();
    if (!p || !n || n.length > 60) return false;
    this.prefs = { ...this.prefs, profiles: this.prefs.profiles.map((x) => (x.id === id ? { ...x, name: n } : x)) };
    this.persist();
    this.changed();
    return true;
  }

  deleteProfile(id: string): boolean {
    if (this.isFactory(id) || !this.prefs.profiles.some((p) => p.id === id)) return false;
    const { [id]: _bank, ...banks } = this.prefs.banks;
    const fix = (pid: string) => (pid === id ? PROFILE_IDS.dj : pid);
    this.prefs = {
      ...this.prefs,
      banks,
      profiles: this.prefs.profiles.filter((p) => p.id !== id),
      defaultProfileId: fix(this.prefs.defaultProfileId),
      studioProfiles: { dj: fix(this.prefs.studioProfiles.dj), production: fix(this.prefs.studioProfiles.production), lighting: fix(this.prefs.studioProfiles.lighting) },
    };
    if (this.profileId === id) this.profileId = PROFILE_IDS.dj;
    this.persist();
    this.changed();
    return true;
  }

  /** Factory profile → its defaults; custom profile → the mappings of the factory profile it came from. */
  restoreProfileDefaults(id: string): boolean {
    if (this.isFactory(id)) {
      this.prefs = { ...this.prefs, profiles: this.prefs.profiles.filter((p) => p.id !== id), banks: { ...this.prefs.banks, [id]: 0 } };
    } else {
      const p = this.prefs.profiles.find((x) => x.id === id);
      const base = p?.factory ? factoryProfile(p.factory) : null;
      if (!p || !base) return false;
      this.prefs = { ...this.prefs, profiles: this.prefs.profiles.map((x) => (x.id === id ? { ...x, banks: structuredClone(base.banks), factoryVersion: FACTORY_VERSIONS[base.id] } : x)), banks: { ...this.prefs.banks, [id]: 0 } };
    }
    this.persist();
    this.changed();
    return true;
  }

  /** "Restore default mappings": every factory profile, the top row and the modifier button. Custom profiles are kept. */
  restoreDefaultMappings(): void {
    this.prefs = {
      ...this.prefs,
      profiles: this.prefs.profiles.filter((p) => !this.isFactory(p.id)),
      navigation: defaultNavigation(),
      modifierButton: DEFAULT_MODIFIER_BUTTON,
    };
    this.persist();
    this.log?.info("controllers", "Launchpad: default mappings restored");
    this.changed();
  }

  exportProfile(id: string): string | null {
    const p = this.getProfiles().find((x) => x.id === id);
    return p ? exportProfileJson(p) : null;
  }

  importProfile(text: string): ImportResult {
    const res = importProfileJson(text, this.registry, this.paramEnv(), this.getProfiles().map((p) => p.id));
    if (!res.ok) return res;
    const saved = this.saveProfile(res.profile);
    return saved.ok ? res : { ok: false, errors: saved.errors };
  }

  /** Change one top-row (navigation) assignment. */
  setNavigation(index: number, assignment: PadAssignment | null): { ok: true } | { ok: false; errors: string[] } {
    if (index < 0 || index >= GRID_SIZE) return { ok: false, errors: ["No such top button"] };
    if (assignment) {
      const errors = validateAssignment(assignment, `Top button ${index + 1}`, this.registry, this.paramEnv());
      if (errors.length) return { ok: false, errors };
    }
    const navigation = this.prefs.navigation.slice();
    navigation[index] = assignment;
    this.prefs = { ...this.prefs, navigation };
    this.persist();
    this.changed();
    return { ok: true };
  }

  updatePrefs(patch: Partial<Omit<LaunchpadPrefs, "version" | "profiles" | "navigation" | "banks">>): void {
    const next = { ...this.prefs, ...patch };
    if (patch.locked && this.selectorOpen) this.selectorOpen = false;
    if (patch.brightness !== undefined) next.brightness = Math.max(0.1, Math.min(1, patch.brightness));
    if (patch.modifierButton !== undefined) {
      this.modifierHolders.clear();
      this.modifierLatched = false;
    }
    const deviceKeys = ["beatLighting", "feedback", "brightness", "assumeMk2", "preferredPort"] as const;
    const deviceChanged = deviceKeys.some((k) => patch[k] !== undefined && patch[k] !== this.prefs[k]);
    this.prefs = next;
    if (patch.meterFloorDb !== undefined || patch.meterDecay !== undefined) this.applyMeterPrefs();
    this.persist();
    this.changed();
    // The device adapter re-sends LEDs, restarts/stops MIDI clock and re-elects the active unit.
    if (deviceChanged) this.emit("devicePrefs", undefined);
  }

  private persist(): void {
    this.storage.save(this.prefs);
  }

  // ───────────────────────────── devices ─────────────────────────────

  setDevices(devices: LaunchpadDeviceInfo[]): void {
    this.devices = devices;
    this.changed();
  }

  /** A connection-level event for the diagnostics log (connect, disconnect, identity…). */
  noteDeviceEvent(detail: string): void {
    this.pushEvent({ button: "", label: "Device", pressed: false, source: "hardware", result: "diagnostic", detail });
  }

  async measureLatency(): Promise<number | null> {
    if (!this.latencyProbe) return null;
    const ms = await this.latencyProbe();
    this.noteDeviceEvent(ms === null ? "Latency: no reply from the Launchpad" : `MIDI round trip (identity request → reply): ${ms.toFixed(1)} ms`);
    return ms;
  }

  // ───────────────────────────── input ─────────────────────────────

  private modifierActive(): boolean {
    return this.modifierHolders.size > 0 || this.modifierLatched;
  }

  /** On-screen helper: latch the modifier for the next pad press (mouse users can't hold two buttons). */
  setModifierLatched(on: boolean): void {
    this.modifierLatched = on;
    this.changed();
  }

  private nav(): PerformanceNav {
    const p = this.activeProfile();
    return {
      profileId: p.id,
      profiles: this.getProfiles().map(({ id, name, colour }) => ({ id, name, colour })),
      bank: this.bankOf(p),
      bankCount: p.banks.length,
      selectorOpen: this.selectorOpen,
      locked: this.prefs.locked,
      selectProfile: (id) => this.selectProfile(id, "controller"),
      stepProfile: (d) => this.stepProfile(d, "controller"),
      stepBank: (d) => this.stepBank(d),
      selectBank: (b) => this.setBank(b),
      toggleSelector: () => this.toggleSelector(),
      enterDiagnostics: () => this.enterDiagnostics(),
      reset: () => this.resetSurface(),
    };
  }

  private context(binding: ActionBinding, def: PadActionDef, colour: string | null, nav = this.nav(), source?: InputSource): ActionContext {
    return { host: this.host, nav, params: this.registry.resolveParams(def, binding.params), colours: this.colours, colour, source };
  }

  /** The assignment behind a button right now (bank pads/side, or the global top row). */
  assignmentFor(id: ButtonId): PadAssignment | null {
    const ref = parseButtonId(id);
    if (!ref) return null;
    if (ref.kind === "top") return this.prefs.navigation[ref.index] ?? null;
    const p = this.activeProfile();
    const bank = p.banks[this.bankOf(p)];
    return (ref.kind === "pad" ? bank?.pads[ref.index] : bank?.side[ref.index]) ?? null;
  }

  /**
   * The single entry point for button presses — physical and virtual alike.
   * Duplicate presses of a button already down (from the same source) are ignored; a release always goes
   * to the action its press went to, even if the profile, bank or modifier changed in between.
   */
  input(id: ButtonId, pressed: boolean, source: InputSource = "virtual", raw?: string): void {
    const ref = parseButtonId(id);
    if (!ref) return;
    const key = `${source}|${id}`;
    const label = buttonLabel(id);
    const now = this.timers.now();
    const ev = (result: InputEvent["result"], detail: string) => this.pushEvent({ button: id, label, pressed, source, raw, result, detail });

    if (pressed) {
      if (this.down.has(key)) return ev("ignored", "Already down (duplicate press ignored)");
      this.down.set(key, now);
    } else {
      const at = this.down.get(key);
      if (at === undefined) return ev("ignored", "Release without a press (ignored)");
      this.down.delete(key);
      const exit = this.exitTimers.get(key);
      if (exit) {
        this.timers.clearTimeout(exit);
        this.exitTimers.delete(key);
      }
      const h = this.held.get(key);
      if (h) {
        this.held.delete(key);
        if (h.longTimer) this.timers.clearTimeout(h.longTimer);
        if (h.def.behaviour === "momentary" && h.def.release) {
          try {
            h.def.release(h.ctx);
          } catch (err) {
            this.log?.error("controllers", `Launchpad release failed: ${String(err)}`);
          }
          return ev("release", h.def.label);
        }
      }
      const diagnostics = this.activeProfile().kind === "diagnostics";
      if (id === this.prefs.modifierButton && this.modifierHolders.has(source) && !diagnostics) return this.modifierUp(source, now - at, ev);
      if (id === this.prefs.modifierButton) this.modifierHolders.delete(source);
      if (diagnostics) {
        this.diag.release(id);
        this.changed();
        return ev("diagnostic", "Released");
      }
      this.scheduleFrame();
      return;
    }

    if (this.activeProfile().kind === "diagnostics") return this.diagnosticPress(id, key, ev);
    if (id === this.prefs.modifierButton) {
      this.modifierHolders.add(source);
      this.modifierUsed = false;
      this.changed();
      return ev("modifier", "Modifier held");
    }
    if (this.selectorOpen && ref.kind === "side") return ev("ignored", "Profile selector open — choose a profile row");
    if (this.selectorOpen && ref.kind === "top" && ref.index <= 1) {
      const pages = Math.ceil(this.getProfiles().length / GRID_SIZE);
      const to = this.selectorPage + (ref.index === 1 ? 1 : -1);
      if (to < 0 || to >= pages) return ev("ignored", "No more profile pages");
      this.selectorPage = to;
      this.changed();
      return ev("navigation", `Profile selector page ${to + 1}/${pages}`);
    }
    if (this.selectorOpen && ref.kind === "pad") {
      const target = this.selectorProfile(ref.row);
      if (target) {
        this.selectProfile(target.id, "controller");
        return ev("navigation", `Profile → ${target.name}`);
      }
      return ev("unassigned", "No profile on this row");
    }
    const a = this.assignmentFor(id);
    if (!a) return ev("unassigned", "Unassigned");
    const modifier = this.modifierActive() && ref.kind !== "top";
    if (modifier) {
      this.modifierUsed = true;
      if (this.modifierLatched) {
        this.modifierLatched = false;
        this.changed();
      }
    }
    const binding: ActionBinding = modifier && a.modifier ? a.modifier : a;
    const result = this.execute(binding, a.colour ?? null, key, false, source);
    if (a.longPress && !modifier && result.ran) {
      const held = this.held.get(key);
      const timer = this.timers.setTimeout(() => {
        if (!this.down.has(key)) return;
        const lp = this.execute(a.longPress!, a.colour ?? null, null, true, source);
        this.pushEvent({ button: id, label, pressed: true, source, result: lp.ran ? "action" : "unavailable", detail: `Long press: ${lp.detail}` });
      }, this.prefs.longPressMs);
      if (held) held.longTimer = timer;
      else this.held.set(key, { def: this.registry.get(binding.action)!, ctx: this.context(binding, this.registry.get(binding.action)!, null), binding, longTimer: timer });
    }
    ev(result.ran ? (ref.kind === "top" ? "navigation" : "action") : "unavailable", `${modifier && a.modifier ? "Modifier: " : ""}${result.detail}`);
  }

  /** Run one binding. Momentary actions remember their press under `key` so the release reaches them. */
  private execute(binding: ActionBinding, colour: string | null, key: string | null, autoRelease = false, source?: InputSource): { ran: boolean; planned: boolean; detail: string } {
    const def = this.registry.get(binding.action);
    if (!def) return { ran: false, planned: false, detail: `Unknown action ${binding.action}` };
    const ctx = this.context(binding, def, colour, this.nav(), source);
    if (def.planned) return { ran: false, planned: true, detail: def.availability(ctx) ?? "Not available yet" };
    const why = def.availability(ctx);
    if (why) return { ran: false, planned: false, detail: why };
    try {
      def.press(ctx);
    } catch (err) {
      this.log?.error("controllers", `Launchpad action ${def.label} failed: ${String(err)}`);
      return { ran: false, planned: false, detail: `Failed: ${String(err)}` };
    }
    if (def.behaviour === "momentary") {
      if (autoRelease) def.release?.(ctx);
      else if (key) this.held.set(key, { def, ctx, binding, longTimer: null });
    }
    this.scheduleFrame();
    return { ran: true, planned: false, detail: def.padLabel(ctx) || def.label };
  }

  private modifierUp(source: InputSource, heldMs: number, ev: (r: InputEvent["result"], d: string) => void): void {
    this.modifierHolders.delete(source);
    const tap = !this.modifierUsed && heldMs < TAP_MS && this.modifierHolders.size === 0;
    this.changed();
    if (!tap) return ev("modifier", "Modifier released");
    // A quick tap runs the button's own action (the Mixer button's profile selector by default).
    const ref = parseButtonId(this.prefs.modifierButton ?? "");
    const a = ref?.kind === "top" ? this.prefs.navigation[ref.index] : this.prefs.modifierButton ? this.assignmentFor(this.prefs.modifierButton) : null;
    if (!a) return ev("modifier", "Modifier tapped");
    const r = this.execute(a, a.colour ?? null, null, true);
    ev(r.ran ? "navigation" : "unavailable", `Tap: ${r.detail}`);
  }

  /** Hardware disconnected (or the window lost the virtual pointer): release everything that source holds. */
  releaseAll(source: InputSource): void {
    // A modifier released by a disconnect is not a "tap": it must not open the profile selector.
    this.modifierUsed = true;
    for (const key of [...this.down.keys()]) {
      if (!key.startsWith(`${source}|`)) continue;
      this.input(key.slice(source.length + 1), false, source);
    }
    this.modifierHolders.delete(source);
    // Hardware gone: its queued (quantised) actions are cancelled and stem holds released.
    if (source === "hardware") this.host.releaseOwner?.("launchpad:hardware");
    this.changed();
  }

  private pushEvent(e: Omit<InputEvent, "id" | "time">): void {
    const full: InputEvent = { ...e, id: this.eventId++, time: this.timers.now() };
    this.events = [full, ...this.events].slice(0, MAX_EVENTS);
    this.emit("input", full);
  }

  // ───────────────────────────── diagnostics ─────────────────────────────

  /**
   * Get the Launchpad itself back to a known state: leave diagnostics, close the profile selector, drop the
   * modifier latch, let go of every held pad and held lighting / reactive / show action, put every profile back on
   * its first bank, and return to the DJ Performance profile (unless the profile is locked). Never touches audio,
   * decks, the mixer or the lights themselves — it only resets the controller surface.
   */
  resetSurface(): string {
    if (this.activeProfile().kind === "diagnostics") this.exitDiagnostics();
    this.selectorOpen = false;
    this.selectorPage = 0;
    this.modifierLatched = false;
    this.modifierUsed = true;
    this.releaseAll("hardware");
    this.releaseAll("virtual");
    for (const owner of ["launchpad:hardware", "launchpad:virtual"]) {
      this.host.lighting?.releaseOwner(owner);
      this.host.intel?.releaseOwner(owner);
      this.host.show?.releaseHolds(owner);
    }
    this.prefs = { ...this.prefs, banks: {} };
    this.persist();
    let note = "";
    if (this.prefs.locked) note = " (the profile is locked, so it stayed on " + this.activeProfile().name + ")";
    else if (this.profileId !== PROFILE_IDS.dj && this.getProfiles().some((p) => p.id === PROFILE_IDS.dj)) this.selectProfile(PROFILE_IDS.dj, "system");
    this.diag.test = null;
    this.log?.info("controllers", "Launchpad reset: first bank of every profile, DJ Performance profile, held pads released");
    this.changed();
    return `Launchpad reset — held pads released, every profile back on its first bank${note}`;
  }

  /** Enter the Hardware Diagnostics profile (remembers the profile to come back to). */
  enterDiagnostics(): void {
    const current = this.activeProfile();
    if (current.kind === "diagnostics") return;
    this.previousProfileId = current.id;
    this.diag = new DiagnosticsSession();
    this.selectProfile(PROFILE_IDS.diagnostics, "system");
    this.noteDeviceEvent("Diagnostics started — no performance actions run until you leave");
  }

  exitDiagnostics(): void {
    if (this.activeProfile().kind !== "diagnostics") return;
    const back = this.previousProfileId && this.getProfiles().some((p) => p.id === this.previousProfileId) ? this.previousProfileId : PROFILE_IDS.dj;
    this.previousProfileId = null;
    this.diag.test = null;
    this.selectProfile(back, "system");
  }

  runDiagnosticTest(test: DiagnosticTest | "clear"): void {
    if (this.activeProfile().kind !== "diagnostics") this.enterDiagnostics();
    if (test === "clear") this.diag.clear();
    else this.diag.start(test, this.timers.now());
    this.noteDeviceEvent(test === "clear" ? "All LEDs cleared" : `Test: ${test}`);
    this.changed();
  }

  private diagnosticPress(id: ButtonId, key: string, ev: (r: InputEvent["result"], d: string) => void): void {
    const ref = parseButtonId(id)!;
    this.diag.press(id);
    if (ref.kind === "side" && SIDE_TEST[ref.index]) {
      const t = SIDE_TEST[ref.index];
      if (t === "clear") this.diag.clear();
      else this.diag.start(t, this.timers.now());
    }
    if (ref.kind === "top") {
      this.exitTimers.set(key, this.timers.setTimeout(() => {
        this.exitTimers.delete(key);
        if (this.down.has(key)) this.exitDiagnostics();
      }, EXIT_HOLD_MS));
    }
    this.changed();
    const where = ref.kind === "pad" ? `row ${ref.row + 1}, col ${ref.col + 1}` : buttonLabel(id);
    ev("diagnostic", ref.kind === "side" && SIDE_TEST[ref.index] ? `${where} · ${SIDE_TEST[ref.index] === "clear" ? "clear all" : `${SIDE_TEST[ref.index]} test`}` : where);
  }

  // ───────────────────────────── LED frames ─────────────────────────────

  /** The profile on a selector row of the current page. */
  selectorProfile(row: number): LaunchpadProfile | null {
    return this.getProfiles()[this.selectorPage * GRID_SIZE + row] ?? null;
  }

  /** Describe one button (tooltips, editor, virtual Launchpad). */
  describe(id: ButtonId): ButtonInfo {
    const ref = parseButtonId(id);
    const name = buttonLabel(id);
    const isMod = id === this.prefs.modifierButton;
    const led = this.frame[id] ?? LED_OFF;
    const scope = ref?.kind === "top" ? "navigation" : "bank";
    const profile = this.activeProfile();
    if (profile.kind === "diagnostics") return { id, name, assignment: null, def: null, label: "", unavailable: null, led, tooltip: `${name} — diagnostics: press to test`, scope, isModifierButton: isMod };
    if (this.selectorOpen && ref?.kind === "pad") {
      const p = this.selectorProfile(ref.row);
      return { id, name, assignment: null, def: null, label: "", unavailable: p ? null : "No profile on this row", led, tooltip: p ? `Switch to ${p.name}` : "No profile on this row", scope, isModifierButton: false };
    }
    const a = this.assignmentFor(id);
    const def = a ? this.registry.get(a.action) ?? null : null;
    let label = "";
    let unavailable: string | null = a ? null : "Unassigned";
    let tooltip = `${name} — unassigned`;
    if (a && def) {
      const ctx = this.context(a, def, a.colour ?? null);
      label = a.label || def.padLabel(ctx);
      unavailable = def.availability(ctx);
      const mod = a.modifier ? this.registry.get(a.modifier.action) : null;
      const lp = a.longPress ? this.registry.get(a.longPress.action) : null;
      tooltip = [
        `${name}: ${def.label}${label && label !== def.label ? ` — ${label}` : ""}`,
        def.description,
        mod ? `Modifier + press: ${mod.label}` : null,
        lp ? `Hold: ${lp.label}` : null,
        unavailable ? `Unavailable: ${unavailable}` : null,
      ].filter(Boolean).join("\n");
    } else if (a) {
      unavailable = `Unknown action ${a.action}`;
      tooltip = `${name}: ${unavailable}`;
    }
    if (isMod) tooltip = `${name}: hold = modifier${a && def ? `; tap = ${def.label}` : ""}`;
    return { id, name, assignment: a, def, label, unavailable, led, tooltip, scope, isModifierButton: isMod };
  }

  /** Recompute LEDs now (tests, reconnects). */
  refreshNow(): LedFrame {
    if (this.frameTimer) {
      this.timers.clearTimeout(this.frameTimer);
      this.frameTimer = null;
    }
    this.lastFrameAt = this.timers.now();
    const next = this.computeFrame();
    const changed = ALL_BUTTONS.some((id) => next[id].colour !== this.frame[id]?.colour || next[id].mode !== this.frame[id]?.mode);
    this.frame = next;
    if (changed) this.emit("frame", next);
    if (this.needsAnimation()) this.scheduleFrame(this.animationInterval());
    return next;
  }

  /** Coalesce state changes into at most one frame per FRAME_MS. */
  scheduleFrame(delay?: number): void {
    const now = this.timers.now();
    const wait = delay ?? Math.max(0, FRAME_MS - (now - this.lastFrameAt));
    // An earlier-due frame is already queued; a later one (e.g. an animation tick) is brought forward.
    if (this.frameTimer && this.frameDueAt <= now + wait) return;
    if (this.frameTimer) this.timers.clearTimeout(this.frameTimer);
    this.frameDueAt = now + wait;
    this.frameTimer = this.timers.setTimeout(() => {
      this.frameTimer = null;
      this.refreshNow();
    }, wait);
  }

  private frameDueAt = Infinity;

  private needsAnimation(): boolean {
    if (this.activeProfile().kind === "diagnostics") return this.diag.animating(this.timers.now()) || !!this.diag.test;
    return (this.prefs.beatLighting === "software" && this.rawHasBlink) || this.hasLive;
  }

  private animationInterval(): number {
    if (this.activeProfile().kind === "diagnostics") return this.diag.test && (this.diag.test.kind === "grid" || this.diag.test.kind === "cycle") ? 80 : Math.max(50, this.diag.test ? this.diag.test.endsAt - this.timers.now() : 250);
    // Live meters: a steady refresh at the chosen rate (the driver only sends LEDs that changed).
    const meterMs = this.hasLive ? 1000 / this.prefs.meterFps : Infinity;
    if (!(this.prefs.beatLighting === "software" && this.rawHasBlink)) return meterMs;
    return Math.min(meterMs, this.beatInterval());
  }

  /** Meter ballistics follow the Launchpad settings (the meter bank is shared with the host). */
  private applyMeterPrefs(): void {
    const m = this.host.meters;
    if (m) m.settings = { ...m.settings, floorDb: this.prefs.meterFloorDb, decayDbPerS: this.prefs.meterDecay };
  }

  /** A pad on the current page shows a live value (meters) and needs a steady refresh. */
  private hasLive = false;

  private beatInterval(): number {
    // Next eighth-of-a-beat boundary of the master clock, so software blinking lands on the beat
    // (not on an arbitrary timer grid). Without a playing master, a steady 120 BPM.
    const clock = this.host.beatClock();
    const beatMs = 60000 / (clock?.playing ? clock.bpm : 120);
    const eighths = (clock?.playing ? clock.phase : (this.timers.now() / beatMs) % 1) * 8;
    return Math.max(15, (Math.floor(eighths + 1e-6) + 1 - eighths) * (beatMs / 8));
  }

  private rawHasBlink = false;

  private computeFrame(): LedFrame {
    const profile = this.activeProfile();
    if (profile.kind === "diagnostics") return this.diag.frame(this.timers.now());
    const out: Record<ButtonId, LedState> = {};
    const nav = this.nav();
    const profiles = this.getProfiles();
    for (const id of ALL_BUTTONS) {
      const ref = parseButtonId(id)!;
      if (this.selectorOpen && ref.kind === "top" && ref.index <= 1) {
        const to = this.selectorPage + (ref.index === 1 ? 1 : -1);
        out[id] = to >= 0 && to * GRID_SIZE < profiles.length ? { colour: SEMANTIC.navActive, mode: "static" } : LED_OFF;
        continue;
      }
      if (this.selectorOpen && ref.kind !== "top") {
        const p = ref.kind === "pad" ? profiles[this.selectorPage * GRID_SIZE + ref.row] : null;
        out[id] = !p ? LED_OFF : p.id === profile.id ? { colour: p.colour, mode: "pulse" } : { colour: scaleHex(p.colour, ref.col === 0 ? 1 : 0.35), mode: "static" };
        continue;
      }
      if (id === this.prefs.modifierButton) {
        out[id] = this.modifierActive() ? { colour: SEMANTIC.navActive, mode: "static" } : this.selectorOpen ? { colour: SEMANTIC.navActive, mode: "static" } : { colour: SEMANTIC.navIdle, mode: "static" };
        continue;
      }
      const a = this.assignmentFor(id);
      const def = a ? this.registry.get(a.action) : undefined;
      if (!a || !def) {
        out[id] = LED_OFF;
        continue;
      }
      try {
        out[id] = def.feedback(this.context(a, def, a.colour ?? null, nav));
      } catch {
        out[id] = LED_OFF;
      }
    }
    this.rawHasBlink = ALL_BUTTONS.some((id) => out[id].mode !== "static");
    this.hasLive = ALL_BUTTONS.some((id) => {
      const a = this.assignmentFor(id);
      return !!(a && this.registry.get(a.action)?.live);
    });
    if (this.pixelDisplay) {
      for (let i = 0; i < 64; i++) {
        const id = `pad:${Math.floor(i / 8)}:${i % 8}`;
        const decorative = this.pixelDisplay.mode === "dedicated" || this.pixelDisplay.cells.has(i);
        // Hybrid pixels never cover an assigned controller action. Dedicated takeover is always explicit.
        if (decorative && (this.pixelDisplay.mode === "dedicated" || out[id]?.colour === "#000000")) out[id] = { colour: this.pixelDisplay.colours[i] ?? "#000000", mode: "static" };
      }
    }
    if (this.prefs.beatLighting === "software" && this.rawHasBlink) return this.softwareBlink(out);
    return out;
  }

  /** Software fallback for flashing/pulsing: the app drives the blink from the master clock. */
  private softwareBlink(frame: Record<ButtonId, LedState>): LedFrame {
    const clock = this.host.beatClock();
    const phase = clock?.playing ? clock.phase : ((this.timers.now() / 500) % 1);
    for (const id of ALL_BUTTONS) {
      const s = frame[id];
      if (s.mode === "flash") frame[id] = { colour: phase < 0.5 ? s.colour : "#000000", mode: "static" };
      else if (s.mode === "pulse") frame[id] = { colour: scaleHex(s.colour, 0.25 + 0.75 * (1 - phase)), mode: "static" };
    }
    return frame;
  }

  /** Master tempo and beat phase for hardware MIDI clock (beatLighting "clock"), or null while the master isn't playing. */
  clockInfo(): { bpm: number; phase: number; epoch: number } | null {
    const c = this.host.beatClock();
    return c?.playing ? { bpm: c.bpm, phase: c.phase, epoch: c.epoch } : null;
  }
}
