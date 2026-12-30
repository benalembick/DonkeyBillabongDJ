/**
 * Lighting composition root: DMX engine + fixture patch + sound-to-light + outputs.
 *
 *   control sources ──► DmxEngine layers ──► compute() @ 40 Hz ──► output providers
 *   (desk, virtual console,                                          (Art-Net / sACN in the main process,
 *    sound-to-light, Art-Net in,                                      USB DMX Pro via Web Serial)
 *    later scenes/chases/MIDI/Auto DJ)
 *
 * Controls are also exposed as command-bus actions (lighting.*) so the DDJ-SB or any
 * MIDI controller can be mapped to them later without touching this module.
 */
import { Emitter } from "../core/events";
import type { CommandBus } from "../core/commands";
import type { DJEngine } from "../core/engine/DJEngine";
import type { EventLog } from "../core/log";
import { DmxEngine, LAYER_DESK, LAYER_IDENTIFY, LAYER_INPUT, LAYER_PERFORM } from "./DmxEngine";
import { DEFAULT_PERFORMANCE_SETTINGS, DEFAULT_SAFETY, defaultPerformanceConfig, type LightingPerformanceConfig, type LightingSafety } from "./performance/types";
import { DMX_SLOTS } from "./protocol";
import { GENERIC_FIXTURES, INTENSITY_TYPES, findDef, fitsUniverse, modeOf, nextFreeAddress, overlaps, type FixtureDef, type PatchedFixture } from "./fixtures";
import { addPlaceholderMode, parseQlcDefinition, parseQlcFixtureList, placeholderDef, qlcDefId, qlcFileKind } from "./qlcImport";
import { defaultIo, type ExitBehaviour, type IoStatus, type UniverseIo } from "./io";
import { DEFAULT_LOOK, DEFAULT_SOUND_SETTINGS, SoundToLight, STROBE_MAX_HZ, type ChannelLink, type FixtureLook, type MovementSettings, type SoundSettings, type StrobeSettings } from "./SoundToLight";
import { makeBeatSource, makeProbe, MicInput, type AnalysisTapProvider } from "./audioInputs";
import { DEFAULT_FLASH_GUARD, FlashGuard } from "./flashGuard";
import { atStartup, sanitiseIntelligence } from "./intelligence/config";
import { sanitiseStudio } from "./show/model";
import { sanitiseIntegration } from "./integration/config";
import { UsbProOutput } from "./usbPro";
import { assignFixtureSlots } from "./performance/registry";
import { sanitiseCalibration } from "./performance/movement";
import { LaserOutputPolicy, type LaserRigFixture } from "../laser/policy";
import { builtinProfile, LASER_FIXTURE_DEFS } from "../laser/pes";
import { darkValues } from "../laser/profile";
import { effectSettings, isEffectType } from "./performance/effects";
import { LightingTimingDiagnostics } from "./timing/TimingDiagnostics";

/** Virtual Console widgets: the MVP ships Sound-to-Light; new types register here. */
export type VcWidgetType = "soundToLight";
export interface VcWidget {
  id: string;
  type: VcWidgetType;
  title: string;
}
export const VC_WIDGET_TYPES: { type: VcWidgetType; label: string; description: string }[] = [
  { type: "soundToLight", label: "Sound Activated Light Control", description: "Bass / mid / high and beats from the DJ mix drive the selected fixtures" },
];

export interface LightingConfig {
  version: 1;
  universes: UniverseIo[];
  fixtures: PatchedFixture[];
  sound: SoundSettings;
  console: { widgets: VcWidget[] };
  exitBehaviour: ExitBehaviour;
  master: number;
  /** Imported fixture definitions (QLC+ .qxf) and stand-ins for ones not imported yet. */
  customDefs: FixtureDef[];
  /** Phase L1: fixture groups, colours, palettes, scenes and performance settings. */
  performance: LightingPerformanceConfig;
  /** Phase L1: no-rapid-flashing switch and the highest permitted output. */
  safety: LightingSafety;
  /**
   * Phase L1 output arming: send DMX as soon as the app starts (true) or only after OUTPUT is armed
   * (false). New setups start disarmed; setups saved before L1 keep transmitting at start (their
   * existing behaviour) — see docs/architecture/lighting-performance-integration.md "Output arming".
   */
  armAtStart: boolean;
}

/** Gate for standards-based external DMX input. It cannot arm output or clear blackout. */
export interface ExternalControlConfig {
  enabled: boolean;
  allowedUniverses: number[];
  allowedGroups: string[];
  timeoutMs: number;
  loss: "release" | "hold";
}

export interface QlcImportReport {
  fixtures: number;
  withDefinition: string[];
  needDefinition: string[];
  definitions: string[];
  skipped: string[];
  notes: string[];
  errors: string[];
}

export function defaultLightingConfig(): LightingConfig {
  return {
    version: 1,
    universes: [defaultIo(1)],
    fixtures: [],
    sound: { ...DEFAULT_SOUND_SETTINGS },
    console: { widgets: [{ id: "vc-stl-1", type: "soundToLight", title: "Sound Activated Light Control" }] },
    exitBehaviour: "blackout",
    master: 1,
    customDefs: [],
    performance: defaultPerformanceConfig(),
    safety: { ...DEFAULT_SAFETY },
    armAtStart: false,
  };
}

/** Main-process side (desktop): network outputs, input and the config file. */
export interface LightingBridge {
  load(): Promise<unknown>;
  save(cfg: LightingConfig): Promise<void>;
  /** `laserDark` (LS1A): every laser channel and its documented dark value, so a held look is darkened at exit. */
  configure(io: UniverseIo[], exit: ExitBehaviour, laserDark?: { universe: number; channel: number; value: number }[]): Promise<unknown>;
  frame(universe: number, data: Uint8Array): void;
  onStatus(cb: (universe: number, s: IoStatus) => void): () => void;
  onInput(cb: (universe: number, data: Uint8Array) => void): () => void;
}

const STORAGE_KEY = "dbdj.lighting.v1";
const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1);

/** Older setups have no performance section; keep only well-formed entries. */
export function migratePerformance(raw: unknown): LightingPerformanceConfig {
  const base = defaultPerformanceConfig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<LightingPerformanceConfig>;
  type Loose = Record<string, unknown>;
  const arr = <T,>(v: unknown, ok: (x: Loose) => boolean): T[] => (Array.isArray(v) ? (v as Loose[]).filter((x) => !!x && typeof x === "object" && ok(x)) as T[] : []);
  return {
    groups: arr<LightingPerformanceConfig["groups"][number]>(r.groups, (g) => typeof g.id === "string" && typeof g.name === "string" && Array.isArray(g.fixtureIds) && typeof g.slot === "number"),
    colours: arr<LightingPerformanceConfig["colours"][number]>(r.colours, (c) => typeof c.id === "string" && typeof c.name === "string" && typeof c.hex === "string"),
    palettes: arr<LightingPerformanceConfig["palettes"][number]>(r.palettes, (p) => typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.colours)),
    scenes: arr<LightingPerformanceConfig["scenes"][number]>(r.scenes, (s) => typeof s.id === "string" && typeof s.name === "string" && typeof s.slot === "number" && !!s.looks && typeof s.looks === "object"),
    settings: { ...DEFAULT_PERFORMANCE_SETTINGS, ...(r.settings && typeof r.settings === "object" ? r.settings : {}) },
    // Phase L2 (absent in older setups).
    fixtureSlots: r.fixtureSlots && typeof r.fixtureSlots === "object" ? Object.fromEntries(Object.entries(r.fixtureSlots).filter(([, v]) => Number.isInteger(v))) : {},
    movement: r.movement && typeof r.movement === "object" ? Object.fromEntries(Object.entries(r.movement).map(([id, c]) => [id, sanitiseCalibration(c)])) : {},
    effectPresets: arr<LightingPerformanceConfig["effectPresets"][number]>(r.effectPresets, (p) => typeof p.id === "string" && typeof p.name === "string" && typeof p.slot === "number" && isEffectType(p.type) && !!p.settings && typeof p.settings === "object").map((p) => ({ ...p, settings: effectSettings(p.type, p.settings) })),
    positionPresets: arr<LightingPerformanceConfig["positionPresets"][number]>(r.positionPresets, (p) => typeof p.id === "string" && typeof p.name === "string" && typeof p.slot === "number" && !!p.positions && typeof p.positions === "object"),
    // Phase L3 (absent in older setups): sanitised; nothing reactive runs by itself after a restart.
    ...(r.intelligence && typeof r.intelligence === "object" ? { intelligence: atStartup(sanitiseIntelligence(r.intelligence)) } : {}),
    // Phase L4 (absent in older setups): sanitised and bounded; record-arm never survives a restart and no show
    // starts playing by itself.
    ...(r.shows && typeof r.shows === "object" ? { shows: sanitiseStudio(r.shows) } : {}),
    // Phase L5 (absent in older setups): sanitised; integration and Auto DJ lighting stay off unless saved on.
    ...(r.integration && typeof r.integration === "object" ? { integration: sanitiseIntegration(r.integration) } : {}),
  };
}

/** Phase L2: every patched fixture keeps a stable pad slot; new fixtures take the lowest free one, removed ones free theirs. */
function withFixtureSlots(perf: LightingPerformanceConfig, fixtures: readonly { id: string }[]): LightingPerformanceConfig {
  const slots = assignFixtureSlots(fixtures.map((f) => f.id), perf.fixtureSlots);
  const same = Object.keys(slots).length === Object.keys(perf.fixtureSlots).length && Object.entries(slots).every(([k, v]) => perf.fixtureSlots[k] === v);
  return same ? perf : { ...perf, fixtureSlots: slots };
}
const TICK_MS = 25; // 40 Hz — the usual DMX refresh
/** No-rapid-flashing guard: a full 0→255 swing of a light-output channel takes at least this long (s). */
export const FLASH_GUARD_S = 0.25;

export class LightingService extends Emitter<{ config: LightingConfig; status: void; tick: number }> {
  readonly engine = new DmxEngine();
  private external: ExternalControlConfig = { enabled: false, allowedUniverses: [], allowedGroups: [], timeoutMs: 1500, loss: "release" };
  private externalSeen = new Map<number, number>();
  private externalTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private defsCache: { custom: FixtureDef[]; all: FixtureDef[] } | null = null;
  /** Built-in generic fixtures + imported definitions. */
  get defs(): FixtureDef[] {
    const custom = this.cfg?.customDefs ?? [];
    if (this.defsCache?.custom !== custom) this.defsCache = { custom, all: [...GENERIC_FIXTURES, ...LASER_FIXTURE_DEFS, ...custom] };
    return this.defsCache.all;
  }
  readonly sound: SoundToLight;
  readonly mic = new MicInput();
  /** Other consumers that need the microphone open (music-reactive lighting's "External input" source). */
  private micClaims = new Set<string>();
  readonly usb: UsbProOutput;
  private cfg: LightingConfig = defaultLightingConfig();
  private netStatus = new Map<number, IoStatus>();
  private received = new Map<number, { data: Uint8Array; at: number }>();
  private lastSent = new Map<number, { data: Uint8Array; at: number }>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0;
  private readonly bridge: LightingBridge | null;
  private readonly log: EventLog;
  /** Output arming (runtime): false = nothing is transmitted (Phase L1). */
  private armed = false;
  /**
   * Phase LS1A: the central, fail-closed gate for every channel of a patched laser fixture. It runs on the final frame of
   * every transmitted universe (tick), after the flash guard, so no layer can bypass it. See src/laser/policy.ts.
   */
  readonly laser: LaserOutputPolicy;

  constructor(opts: { bus: CommandBus; log: EventLog; dj: DJEngine; audio: AnalysisTapProvider; bridge: LightingBridge | null; /** Analysed sections of the track on a deck (for strobe-on-drop). */ sections?: (deck: number) => { kind: string; start: number }[] | null; /** Tests inject a policy with a mock emission path; production never does. */ laserPolicy?: LaserOutputPolicy }) {
    super();
    this.bridge = opts.bridge;
    this.log = opts.log;
    this.laser = opts.laserPolicy ?? new LaserOutputPolicy();
    this.usb = new UsbProOutput(() => {
      this.syncLaserInterfaces();
      this.emit("status", undefined);
    });
    this.sound = new SoundToLight({
      engine: this.engine,
      probe: makeProbe(opts.audio, this.mic),
      beats: makeBeatSource(opts.dj, opts.audio, opts.sections),
      rig: () => ({ defs: this.defs, fixtures: this.cfg.fixtures }),
    });
    this.bridge?.onStatus((u, s) => {
      this.netStatus.set(u, s);
      this.syncLaserInterfaces();
      this.emit("status", undefined);
    });
    this.bridge?.onInput((u, data) => {
      this.received.set(u, { data: data.slice(), at: performance.now() }); // for the connection monitor, accepted or not
      if (!this.external.enabled || (this.external.allowedUniverses.length && !this.external.allowedUniverses.includes(u))) return;
      const f = new Uint8Array(DMX_SLOTS);
      f.set(data.subarray(0, DMX_SLOTS));
      if (this.external.allowedGroups.length) {
        const ids = new Set(this.cfg.performance.groups.filter((g) => this.external.allowedGroups.includes(g.id)).flatMap((g) => g.fixtureIds));
        const mask = new Uint8Array(DMX_SLOTS);
        for (const fixture of this.cfg.fixtures) if (fixture.universe === u && ids.has(fixture.id)) for (let i = 0; i < fixture.channelCount && fixture.address - 1 + i < DMX_SLOTS; i++) mask[fixture.address - 1 + i] = 1;
        f.forEach((_, i) => { if (!mask[i]) f[i] = 0; });
      }
      this.engine.writeLayer(LAYER_INPUT, u, f);
      this.externalSeen.set(u, performance.now());
      const old = this.externalTimers.get(u); if (old) clearTimeout(old);
      if (this.external.loss === "release") this.externalTimers.set(u, setTimeout(() => { this.engine.writeLayer(LAYER_INPUT, u, new Uint8Array(DMX_SLOTS)); this.externalTimers.delete(u); this.emit("status", undefined); }, this.external.timeoutMs));
    });
    // Phase L1: a deliberate performance look beats sound-to-light links; identification beats both.
    this.engine.setClaimPriority(LAYER_PERFORM, 10);
    this.engine.setClaimPriority(LAYER_IDENTIFY, 20);
    this.registerActions(opts.bus);
  }

  externalControl(): ExternalControlConfig & { lastInput: Record<string, number> } {
    return { ...this.external, allowedUniverses: [...this.external.allowedUniverses], allowedGroups: [...this.external.allowedGroups], lastInput: Object.fromEntries(this.externalSeen) };
  }

  setExternalControl(patch: Partial<ExternalControlConfig>): void {
    this.external = {
      enabled: patch.enabled ?? this.external.enabled,
      allowedUniverses: (patch.allowedUniverses ?? this.external.allowedUniverses).filter((x) => Number.isInteger(x) && x > 0 && x <= 32767),
      allowedGroups: (patch.allowedGroups ?? this.external.allowedGroups).filter((x) => this.cfg.performance.groups.some((g) => g.id === x)),
      timeoutMs: Math.max(250, Math.min(30_000, patch.timeoutMs ?? this.external.timeoutMs)),
      loss: patch.loss === "hold" ? "hold" : patch.loss === "release" ? "release" : this.external.loss,
    };
    if (!this.external.enabled) for (const u of this.engine.getUniverses()) this.engine.writeLayer(LAYER_INPUT, u, new Uint8Array(DMX_SLOTS));
    this.emit("status", undefined);
  }

  // ───────────────────────── lifecycle ─────────────────────────

  async start(): Promise<void> {
    await this.load();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    if (this.cfg.universes.some((u) => u.output === "usb-pro")) void this.usb.reconnect();
    if (typeof window !== "undefined") window.addEventListener("beforeunload", () => this.shutdown());
  }

  /** Safe output on exit: zero the lights unless the user chose "hold". (Network outputs are also zeroed by the main process.) */
  shutdown(): void {
    this.laser.revokeAll("application shutdown");
    if (this.cfg.exitBehaviour === "blackout") void this.usb.zero();
    else this.darkenLasersOnHold();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  getConfig(): LightingConfig {
    return this.cfg;
  }

  private async load(): Promise<void> {
    let raw: unknown = null;
    try {
      raw = this.bridge ? await this.bridge.load() : JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    } catch (err) {
      this.log.warn("lighting", `Couldn't read the lighting setup: ${String(err)}`);
    }
    const base = defaultLightingConfig();
    const c = (raw && typeof raw === "object" ? raw : {}) as Partial<LightingConfig>;
    this.cfg = {
      ...base,
      ...c,
      universes: Array.isArray(c.universes) && c.universes.length ? c.universes.map((u) => ({ ...defaultIo(u.universe), ...u, artnet: { ...defaultIo(u.universe).artnet, ...u.artnet }, sacn: { ...defaultIo(u.universe).sacn, ...u.sacn } })) : base.universes,
      fixtures: Array.isArray(c.fixtures) ? c.fixtures : [],
      customDefs: Array.isArray(c.customDefs) ? c.customDefs : [],
      // Sound control never starts by itself; movement settings merged so older setups get the new fields.
      sound: { ...base.sound, ...c.sound, enabled: false, movement: { ...base.sound.movement, ...c.sound?.movement }, channelLinks: Array.isArray(c.sound?.channelLinks) ? c.sound.channelLinks : [], fixtureLooks: c.sound?.fixtureLooks && typeof c.sound.fixtureLooks === "object" ? c.sound.fixtureLooks : {}, strobe: { ...base.sound.strobe, ...c.sound?.strobe } },
      console: c.console?.widgets ? c.console : base.console,
      performance: withFixtureSlots(migratePerformance(c.performance), Array.isArray(c.fixtures) ? c.fixtures : []),
      // Phase L4D: new setups restrict rapid flashing; existing setups keep their stored choice (absent = off, the
      // behaviour they had) and see a one-time notice about the new default (flashDefaultReviewed unset).
      safety: { ...DEFAULT_SAFETY, ...(raw ? { noRapidFlashing: false, flashDefaultReviewed: false } : {}), ...(c.safety && typeof c.safety === "object" ? c.safety : {}), maxOutput: clamp01(typeof c.safety?.maxOutput === "number" ? c.safety.maxOutput : 1), uvMax: clamp01(typeof c.safety?.uvMax === "number" ? c.safety.uvMax : 1) },
      // Setups saved before Phase L1 transmitted at start: keep that (documented); new setups start disarmed.
      armAtStart: typeof c.armAtStart === "boolean" ? c.armAtStart : !!raw,
    };
    this.armed = this.cfg.armAtStart;
    // The laser gate never inherits anything from a saved setup: authorisation is session-only and starts closed.
    this.laser.noteArmed(this.armed);
    if (raw) this.log.info("lighting", `Lighting setup restored: ${this.cfg.fixtures.length} fixture(s), ${this.cfg.universes.length} universe(s)`);
    this.apply(true);
  }

  private update(patch: Partial<LightingConfig>, reconfigureOutputs = false): void {
    this.cfg = { ...this.cfg, ...patch };
    // Phase L2: stable fixture pad slots follow the patch (new fixtures get a free slot; nobody else moves).
    if (patch.fixtures || patch.performance) {
      const perf = withFixtureSlots(this.cfg.performance, this.cfg.fixtures);
      if (perf !== this.cfg.performance) this.cfg = { ...this.cfg, performance: perf };
    }
    this.apply(reconfigureOutputs);
    this.emit("config", this.cfg);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.persist(), 300);
  }

  private async persist(): Promise<void> {
    try {
      if (this.bridge) await this.bridge.save(this.cfg);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(this.cfg));
    } catch (err) {
      this.log.warn("lighting", `Couldn't save the lighting setup: ${String(err)}`);
    }
  }

  private apply(reconfigureOutputs: boolean): void {
    const wanted = new Set(this.cfg.universes.map((u) => u.universe));
    for (const u of this.engine.getUniverses()) if (!wanted.has(u)) this.engine.removeUniverse(u);
    for (const u of wanted) this.engine.addUniverse(u);
    // Grand master scales light output only: position/strobe/effect channels are masked out.
    for (const u of wanted) {
      const mask = new Uint8Array(DMX_SLOTS).fill(1);
      for (const f of this.cfg.fixtures) {
        if (f.universe !== u) continue;
        const mode = modeOf(this.defs, f);
        mode?.channels.forEach((c, i) => {
          const a = f.address + i;
          if (a >= 1 && a <= DMX_SLOTS && !INTENSITY_TYPES.has(c.type)) mask[a - 1] = 0;
        });
      }
      this.engine.setMasterMask(u, mask);
      // QLC+-style output modifiers (e.g. inverted pan on a mirrored moving head).
      const inv: number[] = [];
      for (const f of this.cfg.fixtures) if (f.universe === u) for (const m of f.modifiers ?? []) if (m.curve === "invert") inv.push(f.address + m.channel);
      this.engine.setInvertedChannels(u, inv);
    }
    // Output limit (Phase L1): the grand master can never exceed the configured maximum.
    this.engine.setMaster(Math.min(this.cfg.master, this.cfg.safety.maxOutput));
    this.sound.settings = this.cfg.sound;
    this.sound.flashingAllowed = !this.cfg.safety.noRapidFlashing;
    if (this.cfg.safety.noRapidFlashing && this.sound.manualStrobe) this.sound.setManualStrobe(false);
    this.syncLaserRig();
    // The reply carries each universe's status now: events only follow changes, so a reloaded window would otherwise stay on "Starting…".
    if (reconfigureOutputs) void this.bridge?.configure(this.cfg.universes, this.cfg.exitBehaviour, this.laser.darkSpec()).then((r) => {
      if (!Array.isArray(r)) return;
      for (const x of r as { universe: number; status: IoStatus }[]) this.netStatus.set(x.universe, x.status);
      this.syncLaserInterfaces();
      this.emit("status", undefined);
    }).catch((err) => this.log.error("lighting", `DMX output: ${String(err)}`));
  }

  // ───────────────────────── laser output gate (Phase LS1A) ─────────────────────────

  /** Tell the laser policy which patched fixtures are lasers (explicit definition metadata) and what output exists. */
  private syncLaserRig(): void {
    const fx = this.cfg.fixtures;
    const rig: LaserRigFixture[] = [];
    for (const f of fx) {
      if (!findDef(this.defs, f.defId)?.laser) continue;
      const profile = builtinProfile(f.defId);
      const conflict = fx.some((o) => o.id !== f.id && o.universe === f.universe && o.address < f.address + f.channelCount && f.address < o.address + o.channelCount);
      rig.push({ id: f.id, name: f.name, universe: f.universe, address: f.address, channelCount: f.channelCount, defId: f.defId, profileId: profile?.id ?? null, dark: profile ? darkValues(profile) : [], conflict });
    }
    const key = JSON.stringify([rig.map((r) => [r.id, r.universe, r.address, r.channelCount, r.defId, r.profileId, r.conflict]), this.cfg.universes.map((u) => [u.universe, u.output, u.artnet.host, u.artnet.portAddress, u.sacn.universe, u.sacn.host])]);
    this.laser.setRig(rig, key, this.cfg.universes.filter((u) => u.output !== "none").map((u) => u.universe));
    this.syncLaserInterfaces();
  }

  /** Feed the interface state of every outputting universe to the gate; any state change revokes authorisation. */
  private syncLaserInterfaces(): void {
    if (!this.laser.hasLasers()) return;
    for (const io of this.cfg.universes) if (io.output !== "none") this.laser.noteConnection(io.universe, this.statusOf(io.universe).output);
  }

  /**
   * "Hold last look" holds conventional fixtures, never a laser: before the output stops, send the last frame with every
   * laser channel dark. (The main process does the same at quit — a laser is never left running by a held frame.)
   */
  private darkenLasersOnHold(): void {
    if (!this.laser.hasLasers() || !this.armed) return;
    let usbUsed = false;
    for (const io of this.cfg.universes) {
      if (io.output === "none") continue;
      const base = this.lastSent.get(io.universe)?.data ?? new Uint8Array(DMX_SLOTS);
      const dark = this.laser.darkened(io.universe, base);
      if (io.output === "usb-pro") {
        if (usbUsed) continue;
        usbUsed = true;
        this.usb.send(dark);
      } else this.bridge?.frame(io.universe, dark);
    }
  }

  // ───────────────────────── output loop ─────────────────────────

  /** Phase L5: passive timing diagnostics of the existing tick → output path (src/lighting/timing). */
  readonly timing = new LightingTimingDiagnostics();

  private tick(): void {
    const now = performance.now();
    this.timing.beginTick(now);
    const dt = this.lastTick ? Math.min(0.1, (now - this.lastTick) / 1000) : TICK_MS / 1000;
    this.lastTick = now;
    const s = this.cfg.sound;
    const wantMic = (s.enabled && s.source === "mic") || this.micClaims.size > 0;
    if (wantMic && this.mic.state === "off") void this.mic.start().then(() => this.emit("status", undefined));
    if (!wantMic && this.mic.state !== "off") this.mic.stop();
    this.sound.update(dt);
    this.emit("tick", now);
    // Output arming (Phase L1): while disarmed nothing is transmitted (the look is still computed for the UI).
    if (!this.armed) {
      this.timing.endTick(false);
      return;
    }
    let usbUsed = false;
    let submitted = false;
    for (const io of this.cfg.universes) {
      if (io.output === "none") continue;
      let frame = this.guardFlashing(io.universe, this.engine.compute(io.universe), dt);
      // Phase LS1A: the laser gate is the LAST step — nothing after it can change a laser channel, nothing before it can bypass it.
      if (this.laser.hasLasers()) frame = this.laser.apply(io.universe, frame.slice(), this.engine, this.engine.isBlackout());
      const prev = this.lastSent.get(io.universe);
      const changed = !prev || prev.data.some((v, i) => v !== frame[i]);
      if (io.output === "usb-pro") {
        if (usbUsed) continue; // one USB interface → one universe
        usbUsed = true;
        if (changed || now - (prev?.at ?? 0) > 1000) {
          this.usb.send(frame);
          submitted = true;
        }
      } else if (changed && this.bridge) {
        this.bridge.frame(io.universe, frame);
        submitted = true;
      }
      if (changed || now - (prev?.at ?? 0) > 1000) this.lastSent.set(io.universe, { data: frame, at: now });
    }
    this.timing.endTick(submitted);
  }

  /** No-rapid-flashing output guard (src/lighting/flashGuard.ts). */
  readonly flashGuard = new FlashGuard({ ...DEFAULT_FLASH_GUARD, fullSwingS: FLASH_GUARD_S });

  /**
   * Final-output guard: with "no rapid flashing" on, light-output channels (the grand master's channels) can't
   * swing faster than full range in FLASH_GUARD_S (Phase L2), and repeated changes of 20 % or more — partial
   * swings, colour alternation, and many fixtures changing together — are limited to 2.5 flashes per second
   * (Phase L3), whatever the source (desk, sound-to-light, effects, scenes, reactive mappings, the Lighting
   * Director, MIDI). Blackout bypasses it (dark immediately). Not a certified safety function.
   */
  guardFlashing(u: number, frame: Uint8Array, dt: number): Uint8Array {
    if (!this.cfg.safety.noRapidFlashing || this.engine.isBlackout() || !this.flashGuard.has(u)) {
      this.flashGuard.reset(u, frame);
      return frame;
    }
    return this.flashGuard.apply(u, frame, this.engine.intensityMask(u), dt);
  }

  /** Keep the microphone open for another consumer (on = claim, off = release). It opens on the next tick. */
  claimMic(id: string, on: boolean): void {
    if (on) this.micClaims.add(id);
    else this.micClaims.delete(id);
  }

  // ───────────────────────── output arming (Phase L1) ─────────────────────────

  isArmed(): boolean {
    return this.armed;
  }

  /** Start transmitting (frames go out on the next tick). */
  arm(): void {
    if (this.armed) return;
    this.armed = true;
    this.laser.noteArmed(true); // arming conventional output grants a laser nothing
    this.lastSent.clear();
    this.flashGuard.clear();
    this.log.info("lighting", "Lighting output ARMED — DMX is being transmitted");
    this.emit("status", undefined);
  }

  /**
   * Stop transmitting, with the configured safe behaviour: exit behaviour "blackout" sends one dark frame
   * to every output first (fixtures go dark); "hold" just stops (most fixtures hold the last look).
   */
  disarm(): void {
    if (!this.armed) return;
    this.laser.revokeAll("lighting output disarmed");
    if (this.cfg.exitBehaviour === "blackout") {
      const zero = new Uint8Array(DMX_SLOTS);
      for (const io of this.cfg.universes) {
        if (io.output === "usb-pro") void this.usb.zero();
        else if (io.output !== "none") this.bridge?.frame(io.universe, zero);
      }
    } else this.darkenLasersOnHold(); // hold keeps conventional fixtures — never a laser
    this.armed = false;
    this.laser.noteArmed(false);
    this.lastSent.clear();
    this.log.info("lighting", "Lighting output DISARMED — nothing is transmitted");
    this.emit("status", undefined);
  }

  setArmAtStart(on: boolean): void {
    this.update({ armAtStart: on });
  }

  /** The last frame actually transmitted for a universe (null: none since arming / disarmed). */
  transmitted(u: number): Uint8Array | null {
    return this.lastSent.get(u)?.data ?? null;
  }

  // ───────────────────────── Phase L1 configuration ─────────────────────────

  /** Replace parts of the performance configuration (groups, colours, palettes, scenes, settings). */
  patchPerformance(patch: Partial<LightingPerformanceConfig>): void {
    this.update({ performance: { ...this.cfg.performance, ...patch } });
  }

  setSafety(patch: Partial<LightingSafety>): void {
    // Changing the rapid-flashing switch yourself is an explicit choice: the new-default notice is done with.
    const safety = { ...this.cfg.safety, ...patch, ...("noRapidFlashing" in patch ? { flashDefaultReviewed: true } : {}) };
    safety.maxOutput = clamp01(safety.maxOutput);
    this.update({ safety });
  }

  /**
   * Phase L4D: a setup saved before rapid flashing was restricted by default, with flashing still allowed — tell
   * the performer once (Lighting → Live Performance → Safety). The setting stays theirs; nothing changes by itself.
   */
  safetyNotice(): string | null {
    const s = this.cfg.safety;
    if (s.flashDefaultReviewed !== false || s.noRapidFlashing) return null;
    return "New setups now start with \"Disable rapid flashing\" switched on. Your setup was saved before this change, so rapid flashing is still allowed (strobe, fast effects). Review the setting — it's a best-effort software restriction, not certified photosensitivity protection.";
  }

  /** Close the notice, optionally switching the restriction on (the performer's choice). */
  dismissSafetyNotice(restrict: boolean): void {
    this.setSafety(restrict ? { noRapidFlashing: true } : { flashDefaultReviewed: true });
  }

  // ───────────────────────── status ─────────────────────────

  /** The last frame transmitted on a universe (nothing until armed), and the last one received from another desk. */
  monitorFrames(u: number): { sent: Uint8Array | null; received: Uint8Array | null } {
    return { sent: this.lastSent.get(u)?.data ?? null, received: this.received.get(u)?.data ?? null };
  }

  statusOf(u: number): IoStatus {
    const io = this.cfg.universes.find((x) => x.universe === u);
    if (!io) return { output: "disabled", input: "disabled", detail: "" };
    const net = this.netStatus.get(u);
    const input = io.input === "none" ? "disabled" : !this.bridge ? "unavailable" : (net?.input ?? "disconnected");
    switch (io.output) {
      case "none":
        return { output: "disabled", input, detail: "" };
      case "usb-pro": {
        const first = this.cfg.universes.find((x) => x.output === "usb-pro")?.universe === u;
        return first ? { output: this.usb.state, input, detail: this.usb.detail } : { output: "error", input, detail: "Only one USB DMX interface is supported — it is used by another universe" };
      }
      default:
        if (!this.bridge) return { output: "unavailable", input, detail: "Art-Net / sACN need the desktop app (browsers can't send UDP)" };
        return net ? { ...net, input } : { output: "disconnected", input, detail: "Starting…" };
    }
  }

  // ───────────────────────── universes & I/O ─────────────────────────

  addUniverse(): number {
    const u = Math.max(0, ...this.cfg.universes.map((x) => x.universe)) + 1;
    this.update({ universes: [...this.cfg.universes, defaultIo(u)] }, true);
    return u;
  }

  removeUniverse(u: number): void {
    if (this.cfg.universes.length <= 1) return;
    this.update({ universes: this.cfg.universes.filter((x) => x.universe !== u), fixtures: this.cfg.fixtures.filter((f) => f.universe !== u) }, true);
  }

  setIo(u: number, patch: Partial<UniverseIo>): void {
    this.update({ universes: this.cfg.universes.map((x) => (x.universe === u ? { ...x, ...patch, artnet: { ...x.artnet, ...patch.artnet }, sacn: { ...x.sacn, ...patch.sacn } } : x)) }, true);
  }

  setExitBehaviour(b: ExitBehaviour): void {
    this.update({ exitBehaviour: b }, true);
  }

  // ───────────────────────── fixtures ─────────────────────────

  /**
   * Add or update a fixture. Returns the overlapping fixtures instead of saving when the
   * addresses collide and `allowOverlap` isn't set (the UI asks the user to confirm).
   */
  saveFixture(f: PatchedFixture, allowOverlap = false): { ok: true } | { ok: false; overlaps?: PatchedFixture[]; error?: string } {
    if (!fitsUniverse(f)) return { ok: false, error: `Doesn't fit: DMX ${f.address}–${f.address + f.channelCount - 1} runs past channel 512` };
    const hits = overlaps(this.cfg.fixtures, f);
    if (hits.length && !allowOverlap) return { ok: false, overlaps: hits };
    const exists = this.cfg.fixtures.some((x) => x.id === f.id);
    this.update({ fixtures: exists ? this.cfg.fixtures.map((x) => (x.id === f.id ? f : x)) : [...this.cfg.fixtures, f] });
    return { ok: true };
  }

  removeFixture(id: string): void {
    this.update({ fixtures: this.cfg.fixtures.filter((f) => f.id !== id), sound: { ...this.cfg.sound, fixtures: this.cfg.sound.fixtures.filter((x) => x !== id) } });
  }

  suggestAddress(universe: number, count: number): number | null {
    return nextFreeAddress(this.cfg.fixtures, universe, count);
  }

  // ───────────────────────── desk ─────────────────────────

  setDesk(u: number, channel: number, value: number): void {
    this.engine.setChannel(LAYER_DESK, u, channel, value);
  }

  setDeskMany(u: number, values: [number, number][]): void {
    this.engine.setChannels(LAYER_DESK, u, values);
  }

  /** Full on: every light-output channel of the universe to 255 (never pan/tilt/strobe/effects). */
  deskFullOn(u: number): void {
    const mask = new Uint8Array(DMX_SLOTS).fill(1);
    for (const f of this.cfg.fixtures) {
      if (f.universe !== u) continue;
      const laser = !!findDef(this.defs, f.defId)?.laser;
      const mode = modeOf(this.defs, f);
      for (let i = 0; i < f.channelCount && f.address + i <= DMX_SLOTS; i++) {
        const c = mode?.channels[i];
        // Never switch on lasers, unknown channels, position or effect channels.
        if (laser || !c || !INTENSITY_TYPES.has(c.type)) mask[f.address + i - 1] = 0;
      }
    }
    const vals: [number, number][] = [];
    for (let c = 1; c <= DMX_SLOTS; c++) if (mask[c - 1]) vals.push([c, 255]);
    this.engine.setChannels(LAYER_DESK, u, vals);
  }

  deskClear(u?: number): void {
    this.engine.clearLayer(LAYER_DESK, u);
  }

  // ───────────────────────── master / blackout / sound ─────────────────────────

  setMaster(v: number): void {
    this.update({ master: Math.max(0, Math.min(1, v)) });
  }

  setBlackout(on: boolean): void {
    this.engine.setBlackout(on);
    this.emit("status", undefined);
  }

  /** Freeze: hold the current look (blackout and the master still apply on top). */
  setFrozen(on: boolean): void {
    this.engine.setFrozen(on);
    this.emit("status", undefined);
  }

  setSound(patch: Partial<SoundSettings>): void {
    this.update({ sound: { ...this.cfg.sound, ...patch } });
  }

  /** Per-fixture sound setup (drive, colour, level, strobe participation). */
  setFixtureLook(id: string, patch: Partial<FixtureLook>): void {
    const cur = { ...DEFAULT_LOOK, ...this.cfg.sound.fixtureLooks[id] };
    this.setSound({ fixtureLooks: { ...this.cfg.sound.fixtureLooks, [id]: { ...cur, ...patch } } });
  }

  resetFixtureLook(id: string): void {
    const { [id]: _gone, ...rest } = this.cfg.sound.fixtureLooks;
    this.setSound({ fixtureLooks: rest });
  }

  setStrobe(patch: Partial<StrobeSettings>): void {
    this.setSound({ strobe: { ...this.cfg.sound.strobe, ...patch, rateHz: Math.max(1, Math.min(STROBE_MAX_HZ, patch.rateHz ?? this.cfg.sound.strobe.rateHz)) } });
  }

  /** Manual STROBE (runtime only). Refused while rapid flashing is disabled (Phase L1 safety). */
  strobe(on: boolean): void {
    if (on && this.cfg.safety.noRapidFlashing) {
      this.log.warn("lighting", "Strobe is off: rapid flashing is disabled (Lighting → Live Performance → Safety)");
      return;
    }
    this.sound.setManualStrobe(on);
    this.emit("status", undefined);
  }

  setMovement(patch: Partial<MovementSettings>): void {
    this.setSound({ movement: { ...this.cfg.sound.movement, ...patch } });
  }

  /** Allocate a DMX Desk channel to part of the music (null removes the link). */
  setChannelLink(universe: number, channel: number, link: Omit<ChannelLink, "universe" | "channel"> | null): void {
    const others = this.cfg.sound.channelLinks.filter((x) => x.universe !== universe || x.channel !== channel);
    this.setSound({ channelLinks: link ? [...others, { ...link, universe, channel }] : others });
  }

  channelLink(universe: number, channel: number): ChannelLink | undefined {
    return this.cfg.sound.channelLinks.find((x) => x.universe === universe && x.channel === channel);
  }

  /**
   * Import QLC+ files: fixture lists (.qxfl) / workspaces (.qxw) recreate the patch;
   * fixture definitions (.qxf) give each channel its real function. Files can come in any
   * order or separately — patched fixtures pick up definitions imported later.
   */
  importQlc(files: { name: string; text: string }[], opts: { replaceFixtures: boolean }): QlcImportReport {
    const report: QlcImportReport = { fixtures: 0, withDefinition: [], needDefinition: [], definitions: [], skipped: [], notes: [], errors: [] };
    const defs = new Map(this.cfg.customDefs.map((d) => [d.id, d]));
    // Definitions first, so a list imported together with them links straight away.
    for (const f of files) {
      if (qlcFileKind(f.text) !== "definition") continue;
      try {
        const d = parseQlcDefinition(f.text, f.name);
        defs.set(d.id, d);
        report.definitions.push(`${d.manufacturer} ${d.model} (${d.modes.map((m) => m.name).join(", ")})${d.laser ? " — laser" : ""}`);
      } catch (err) {
        report.errors.push(`${f.name}: ${String(err)}`);
      }
    }
    let fixtures = this.cfg.fixtures;
    let universes = this.cfg.universes;
    const lists = files.filter((f) => {
      const k = qlcFileKind(f.text);
      if (!k) report.errors.push(`${f.name}: not a QLC+ fixture list, workspace or fixture definition`);
      return k === "fixtureList" || k === "workspace";
    });
    if (lists.length && opts.replaceFixtures) fixtures = [];
    let n = 0;
    for (const f of lists) {
      try {
        const list = parseQlcFixtureList(f.text);
        report.skipped.push(...list.skipped.map((s) => `${s.name}: ${s.reason}`));
        for (const e of list.fixtures) {
          const id = qlcDefId(e.manufacturer, e.model);
          const existing = defs.get(id);
          if (!existing) defs.set(id, placeholderDef(e));
          else if (existing.placeholder) defs.set(id, addPlaceholderMode(existing, e));
          const def = defs.get(id)!;
          const mode = def.modes.find((m) => m.name === e.mode) ?? def.modes.find((m) => m.channels.length === e.channels);
          if (!mode) report.notes.push(`${e.name}: definition has no "${e.mode}" mode — using its channel count (${e.channels})`);
          const pf: PatchedFixture = {
            id: `qlc-${Date.now().toString(36)}-${n++}`,
            name: e.name,
            defId: id,
            mode: mode?.name ?? e.mode,
            universe: e.universe,
            address: e.address,
            channelCount: e.channels,
            ...(e.modifiers.length ? { modifiers: e.modifiers } : {}),
          };
          if (e.unsupportedModifiers.length) report.notes.push(`${e.name}: QLC+ curve(s) not reproduced yet — ${e.unsupportedModifiers.join("; ")} (output is linear)`);
          const clash = overlaps(fixtures, pf);
          if (clash.length) report.notes.push(`${e.name} (DMX ${pf.address}–${pf.address + pf.channelCount - 1}) overlaps ${clash.map((c) => c.name).join(", ")}`);
          fixtures = [...fixtures.filter((x) => !(opts.replaceFixtures === false && x.name === pf.name && x.universe === pf.universe)), pf];
          if (!universes.some((u) => u.universe === pf.universe)) universes = [...universes, defaultIo(pf.universe)].sort((a, b) => a.universe - b.universe);
          report.fixtures++;
        }
      } catch (err) {
        report.errors.push(`${f.name}: ${String(err)}`);
      }
    }
    // Report which patched fixtures have a real definition.
    for (const pf of fixtures) {
      const d = defs.get(pf.defId) ?? findDef(GENERIC_FIXTURES, pf.defId);
      const label = `${pf.name} — ${d?.manufacturer ?? "?"} ${d?.model ?? ""}`.trim();
      if (!d || d.placeholder) report.needDefinition.push(label);
      else report.withDefinition.push(label);
    }
    // Lasers stay out of sound control unless allowed.
    const customDefs = [...defs.values()];
    const all = [...GENERIC_FIXTURES, ...customDefs];
    const soundFixtures = this.cfg.sound.fixtures.filter((id) => fixtures.some((f) => f.id === id && (!findDef(all, f.defId)?.laser || this.cfg.sound.allowLasers)));
    this.update({ customDefs, fixtures, universes, sound: { ...this.cfg.sound, fixtures: soundFixtures } }, true);
    return report;
  }

  setWidgets(widgets: VcWidget[]): void {
    this.update({ console: { widgets } });
  }

  /** Stable, MIDI-mappable control ids (see actions.ts "Lighting"). */
  private registerActions(bus: CommandBus): void {
    const pressed = (fn: () => void) => (v: number) => {
      if (v > 0) fn();
    };
    bus.handle("lighting.blackout", pressed(() => this.setBlackout(!this.engine.isBlackout())));
    // Phase L1: explicit blackout on / off (a pad can switch it on instantly and need a deliberate release).
    bus.handle("lighting.blackout.on", pressed(() => this.setBlackout(true)));
    bus.handle("lighting.blackout.off", pressed(() => this.setBlackout(false)));
    bus.handle("lighting.output.arm", pressed(() => this.arm()));
    bus.handle("lighting.output.disarm", pressed(() => this.disarm()));
    bus.handle("lighting.freeze", pressed(() => this.setFrozen(!this.engine.isFrozen())));
    bus.handle("lighting.master.up", pressed(() => this.setMaster(Math.min(this.cfg.safety.maxOutput, Math.round((this.cfg.master + 0.05) * 100) / 100))));
    bus.handle("lighting.master.down", pressed(() => this.setMaster(Math.round((this.cfg.master - 0.05) * 100) / 100)));
    bus.handle("lighting.master", (v) => this.setMaster(v));
    bus.handle("lighting.desk.clear", pressed(() => this.deskClear()));
    bus.handle("lighting.sound.enable", pressed(() => this.setSound({ enabled: !this.cfg.sound.enabled })));
    bus.handle("lighting.sound.beatFlash", pressed(() => this.setSound({ beatFlash: !this.cfg.sound.beatFlash })));
    bus.handle("lighting.sound.downbeatAccent", pressed(() => this.setSound({ downbeatAccent: !this.cfg.sound.downbeatAccent })));
    bus.handle("lighting.sound.brightness", (v) => this.setSound({ brightness: Math.max(0, Math.min(1, v)) }));
    bus.handle("lighting.sound.sensitivity", (v) => this.setSound({ sensitivity: Math.max(0, Math.min(1, v)) }));
    bus.handle("lighting.sound.speed", (v) => this.setSound({ speed: Math.max(0, Math.min(1, v)) }));
    bus.handle("lighting.sound.movement", pressed(() => this.setMovement({ enabled: !this.cfg.sound.movement.enabled })));
    // Strobe: momentary (press = on, release = off) unless latch is on; toggle always latches.
    bus.handle("lighting.strobe", (v) => {
      if (this.cfg.sound.strobe.latch) { if (v > 0) this.strobe(!this.sound.manualStrobe); }
      else this.strobe(v > 0);
    });
    bus.handle("lighting.strobe.toggle", pressed(() => this.strobe(!this.sound.manualStrobe)));
    bus.handle("lighting.sound.movement.size", (v) => this.setMovement({ size: Math.max(0, Math.min(1, v)) }));
  }
}
