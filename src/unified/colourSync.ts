/**
 * Automatic visual → lighting colour matching.
 *
 * Takes the sampled Program picture (what the audience sees, after visual safety), averages each mapped screen
 * region, smooths it in OKLab, applies intensity / saturation / level limits and hands per-fixture colours to the
 * existing lighting performance layer (`LightingPerformance.automate`) — the same path the Lighting Director uses,
 * so ownership, overrides, colour wheels, the DMX engine layers, the rapid-flash guard, the output limit, blackout
 * and the ARM gate all still apply. This module never arms output, never clears blackout and never writes DMX.
 */
import { Emitter } from "../core/events";
import { adjustColour, harmony, hexToRgb, nearestInPalette, rgbToHex, rgbToLab, labToRgb, smoothLab, type HarmonyMode, type Lab, type Rgb } from "./colour";
import { resolveTargets, sampleRegion, type Frame, type RegionMap, type SampleMode } from "./regions";

export type SyncMode = "follow" | "palette" | "complement" | "analogous" | "triad";
export interface SyncConfig {
  enabled: boolean;
  mode: SyncMode;
  sampling: SampleMode;
  /** Applications per second (1..20). */
  responseHz: number;
  attackMs: number;
  releaseMs: number;
  /** Overall brightness of the lights relative to the picture, 0..1. */
  intensity: number;
  saturation: number;
  minLevel: number;
  maxLevel: number;
  /** Colours used by "palette" mode (#rrggbb). */
  palette: string[];
  /** Keep every change slow enough that the lights cannot flash (floors the smoothing time). */
  gentle: boolean;
  /** IHA-07: a named response profile, or "custom" once any of its values was edited by hand. */
  profile: SyncProfileId;
  /** A fixture's target colour only moves when the picture's colour moved at least this far (OKLab-L*a*b* distance, 0 = always). Only ever slows things down. */
  minChange: number;
  /** A fixture's target colour is held at least this long before it may change again (ms, 0 = no hold). Only ever slows things down. */
  holdMs: number;
  /** Fixtures sound-to-light controls: take only their COLOUR from the picture (needs a fixture with its own dimmer); intensity, strobe and on/off stay with sound-to-light. */
  colourOnSound: boolean;
  /** Accurate colour following: follow mode, plain average, no saturation boost and per-channel (RGB) smoothing, so a channel whose target is 0 only ever falls (the default perceptual smoothing can pass through colours that are in neither the old nor the new target). The flash budget and gentle floor still apply. */
  accurate: boolean;
  /** Take only the COLOUR from the picture and leave every fixture's brightness alone, so something else (the Performance Keys, a fader) controls it. */
  keepBrightness: boolean;
}
export type SyncProfileId = "ambient" | "balanced" | "responsive" | "custom";
/** Response profiles. Every value stays inside the sanitised ranges, and the combined flash budget and gentle floor apply on top of any of them. */
export const SYNC_PROFILES: Record<Exclude<SyncProfileId, "custom">, { label: string; hint: string; values: Pick<SyncConfig, "responseHz" | "attackMs" | "releaseMs" | "minChange" | "holdMs" | "gentle"> }> = {
  ambient: { label: "Ambient", hint: "Slow, smooth washes. Ignores small changes; each colour is held for a moment.", values: { responseHz: 8, attackMs: 900, releaseMs: 1600, minChange: 6, holdMs: 600, gentle: true } },
  balanced: { label: "Balanced", hint: "The default: follows the picture smoothly.", values: { responseHz: 12, attackMs: 140, releaseMs: 420, minChange: 0, holdMs: 0, gentle: true } },
  responsive: { label: "Responsive", hint: "Quicker following. The flash budget still slows the lights if they reverse too often.", values: { responseHz: 20, attackMs: 60, releaseMs: 220, minChange: 0, holdMs: 0, gentle: true } },
};
export const DEFAULT_SYNC: SyncConfig = { enabled: false, mode: "follow", sampling: "average", responseHz: 12, attackMs: 140, releaseMs: 420, intensity: 1, saturation: 1.15, minLevel: 0, maxLevel: 1, palette: [], gentle: true, profile: "balanced", minChange: 0, holdMs: 0, colourOnSound: false, accurate: false, keepBrightness: false };
export const GENTLE_FLOOR_MS = 120;
/** Combined flash budget: a fixture whose lightness reverses by more than REVERSAL_L this many times in one second is slowed (never sped up). */
export const REVERSAL_L = 0.18, MAX_REVERSALS_PER_S = 3, TIGHTEN_MS = 2500, TIGHT_FLOOR_MS = 450;
/** The picture feed is considered lost after this long without a sampled frame while sync is on. */
export const STALE_FEED_MS = 2500, MAX_TRANSPORT_FAILURES = 3;

const num = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
export function sanitiseSync(x: unknown): SyncConfig {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const modes: SyncMode[] = ["follow", "palette", "complement", "analogous", "triad"]; const samp: SampleMode[] = ["average", "dominant", "vibrant"];
  const palette = Array.isArray(o.palette) ? o.palette.filter((h): h is string => typeof h === "string" && !!hexToRgb(h)).slice(0, 16) : [];
  const minLevel = num(o.minLevel, DEFAULT_SYNC.minLevel, 0, 1), maxLevel = num(o.maxLevel, DEFAULT_SYNC.maxLevel, 0, 1);
  return {
    enabled: false,    // never persisted as ON: nothing automatic runs at start-up
    mode: modes.includes(o.mode as SyncMode) ? (o.mode as SyncMode) : DEFAULT_SYNC.mode, sampling: samp.includes(o.sampling as SampleMode) ? (o.sampling as SampleMode) : DEFAULT_SYNC.sampling,
    responseHz: num(o.responseHz, DEFAULT_SYNC.responseHz, 1, 20), attackMs: num(o.attackMs, DEFAULT_SYNC.attackMs, 20, 5000), releaseMs: num(o.releaseMs, DEFAULT_SYNC.releaseMs, 20, 8000),
    intensity: num(o.intensity, 1, 0, 1), saturation: num(o.saturation, DEFAULT_SYNC.saturation, 0, 2), minLevel: Math.min(minLevel, maxLevel), maxLevel, palette, gentle: o.gentle !== false,
    profile: o.profile === "ambient" || o.profile === "balanced" || o.profile === "responsive" || o.profile === "custom" ? o.profile : "balanced",
    minChange: num(o.minChange, 0, 0, 30), holdMs: num(o.holdMs, 0, 0, 3000), colourOnSound: o.colourOnSound === true, accurate: o.accurate === true, keepBrightness: o.keepBrightness === true,
  };
}
/** The profile whose values the config currently matches exactly, else "custom". */
export function profileOf(c: SyncConfig): SyncProfileId {
  for (const [id, p] of Object.entries(SYNC_PROFILES)) { const v = p.values; if (c.responseHz === v.responseHz && c.attackMs === v.attackMs && c.releaseMs === v.releaseMs && c.minChange === v.minChange && c.holdMs === v.holdMs && c.gentle === v.gentle) return id as SyncProfileId; }
  return "custom";
}

/** The slice of LightingPerformance this module needs (keeps it testable and keeps the coupling narrow). */
export interface SyncHost {
  fixtures(): { id: string; name: string; universe: number; address: number; type: string; canColour: boolean; hasDimmer?: boolean }[];
  groups(): { id: string; name: string; fixtureIds: string[] }[];
  automate(plan: { fixtureIds: string[]; colours: Record<string, string>; dimmer: number; fadeMs: number; colourOnly?: boolean; keepDimmer?: boolean }): string | null;
  releaseFixtures(ids: string[], fadeMs: number): void;
  ownedBy(fixtureId: string): string | null;
  isBlackout(): boolean;
  isArmed(): boolean;
}
export interface SyncStatus { /** Fixtures whose colour (only) is taken from the picture while sound-to-light keeps their intensity / strobe. */ soundColour: string[]; tightened: boolean; failures: number; stale: boolean; running: boolean; message: string; driven: number; skipped: { id: string; name: string; reason: string }[]; armed: boolean; blackout: boolean; appliedHz: number; frames: number }
/** One fixture's colour at each pipeline stage (all #rrggbb; null = not reached, e.g. a skipped fixture). */
export interface ColourTrace { fixtureId: string; region: string; source: "picture" | "test-source"; sampled: string; processed: string; smoothed: string | null; requested: string | null; mode: "accurate" | "creative"; skipped: string | null }
export interface RegionLive { regionId: string; hex: string }

export class ColourSync extends Emitter<{ change: void }> {
  config: SyncConfig = { ...DEFAULT_SYNC };
  map: RegionMap | null = null;
  private state = new Map<string, Lab>();
  private sent = new Map<string, string>();
  private driven = new Set<string>();
  private last = 0;
  private frames = 0;
  private rate = 0; private rateAt = 0; private rateN = 0;
  private msg = "Off";
  /** Per-fixture lightness history for the flash budget: [time, L, direction]. */
  private hist = new Map<string, { t: number; dir: number }[]>();
  /** Last accepted target per fixture, for the minimum-change and hold controls. */
  private tgt = new Map<string, { lab: Lab; at: number }>();
  private procMs = 0; private lastIntervalMs = 0;
  private tightUntil = 0; private failures = 0; private isStale = false;
  private skipped: SyncStatus["skipped"] = []; private soundColour: string[] = [];
  /** Per-channel smoothing state of the accurate mode. */
  private rgbState = new Map<string, Rgb>();
  /** Colour trace: the value at every stage of the pipeline, per fixture (last frame). */
  private traces = new Map<string, ColourTrace>();
  /** Deterministic test source: exact #rrggbb per region (cycled), used instead of the sampled picture. Everything after sampling is the normal pipeline. */
  testSource: string[] | null = null;
  regionColours: RegionLive[] = [];
  fixtureColours = new Map<string, string>();

  constructor(private host: SyncHost, private now: () => number = () => performance.now()) { super(); }

  setConfig(patch: Partial<SyncConfig>): void {
    const was = this.config.enabled;
    // Choosing a named profile applies its values; editing any of those values by hand makes it "custom".
    const prof = patch.profile && patch.profile !== "custom" ? SYNC_PROFILES[patch.profile as Exclude<SyncProfileId, "custom">]?.values : null;
    const merged = { ...this.config, ...(prof ?? {}), ...patch, enabled: false };
    this.config = { ...this.config, ...sanitiseSync(merged), enabled: patch.enabled ?? this.config.enabled };
    if (!patch.profile || patch.profile === "custom") this.config.profile = profileOf(this.config);
    if (was && !this.config.enabled) this.release();
    if (!was && this.config.enabled) { this.state.clear(); this.rgbState.clear(); this.sent.clear(); this.last = 0; this.msg = "Waiting for the picture…"; }
    this.emit("change", undefined);
  }
  setTestSource(cols: string[] | null): void {
    this.testSource = cols && cols.length ? cols.filter((h) => !!hexToRgb(h)).slice(0, 16) : null; if (this.testSource && !this.testSource.length) this.testSource = null;
    this.sent.clear(); this.state.clear(); this.rgbState.clear(); this.tgt.clear(); this.last = 0; this.emit("change", undefined);
  }
  trace(fixtureId: string): ColourTrace | null { return this.traces.get(fixtureId) ?? null; }
  setMap(map: RegionMap | null): void { this.map = map; this.sent.clear(); this.emit("change", undefined); }

  status(): SyncStatus {
    return { soundColour: this.soundColour, tightened: this.now() < this.tightUntil, failures: this.failures, stale: this.isStale, running: this.config.enabled, message: this.msg, driven: this.driven.size, skipped: this.skipped, armed: this.host.isArmed(), blackout: this.host.isBlackout(), appliedHz: Math.round(this.rate * 10) / 10, frames: this.frames };
  }

  /**
   * Measured software timing of the colour pathway (IHA-07). `sampleAgeMs` and `processMs` are measured; `estimatedMs` is a MODEL
   * (sampling interval + the smoothing time to reach ~63% of a step), not a measurement of the lights.
   */
  timing(t: number = this.now()): { sampleAgeMs: number | null; intervalMs: number; processMs: number; smoothingMs: number; estimatedMs: number; hz: number } {
    const smoothingMs = Math.max(this.config.gentle ? GENTLE_FLOOR_MS : 20, Math.min(this.config.attackMs, this.config.releaseMs));
    const intervalMs = this.lastIntervalMs > 0 ? this.lastIntervalMs : 1000 / this.config.responseHz;
    return { sampleAgeMs: this.last ? Math.round(t - this.last) : null, intervalMs: Math.round(intervalMs), processMs: this.procMs, smoothingMs, estimatedMs: Math.round(intervalMs / 2 + smoothingMs + this.procMs), hz: this.config.responseHz };
  }

  /** Count lightness reversals per fixture; too many in one second tightens the slew floor for a while. Only ever slows things down. */
  private budget(id: string, prevL: number | undefined, L: number, t: number): void {
    if (prevL === undefined) return; const d = L - prevL; if (Math.abs(d) < REVERSAL_L / 4) return;
    const h = this.hist.get(id) ?? []; const dir = d > 0 ? 1 : -1; const lastDir = h.length ? h[h.length - 1].dir : 0;
    if (dir !== lastDir && Math.abs(d) >= REVERSAL_L / 4) h.push({ t, dir });
    while (h.length && t - h[0].t > 1000) h.shift();
    this.hist.set(id, h);
    if (h.length > MAX_REVERSALS_PER_S) { this.tightUntil = t + TIGHTEN_MS; h.length = 0; this.msg = "Rapid light changes — slowing the lights down"; }
  }

  /** Fixtures colour sync is currently driving (lighting → visual matching ignores these so the two can never chase each other). */
  drivenIds(): string[] { return [...this.driven]; }

  /** Called on a timer: if the picture feed stops while sync is on, give the lights back instead of freezing them. */
  watchdog(t: number = this.now()): void {
    if (!this.config.enabled || this.isStale) return;
    if (this.last && t - this.last > STALE_FEED_MS && !this.host.isBlackout()) { this.isStale = true; this.release(600); this.msg = "Picture feed lost — lights released (sync resumes when it returns)"; this.emit("change", undefined); }
  }

  /** Give back every fixture this module is driving (colours go back to the desk / other layers). */
  release(fadeMs = 0): void {
    if (this.driven.size) this.host.releaseFixtures([...this.driven], fadeMs);
    this.driven.clear(); this.sent.clear(); this.state.clear(); this.rgbState.clear(); this.traces.clear(); this.fixtureColours.clear(); this.hist.clear(); this.tgt.clear(); this.msg = "Off"; this.emit("change", undefined);
  }

  private target(c: Rgb): Rgb {
    const m = this.config.mode;
    let t = c;
    if (m === "complement") t = harmony(c, "complement"); else if (m === "analogous") t = harmony(c, "analogous+"); else if (m === "triad") t = harmony(c, "triad+");
    if (m === "palette" && this.config.palette.length) { const n = nearestInPalette(c, this.config.palette); const p = n && hexToRgb(n.hex); if (p) { const lab = rgbToLab(p), src = rgbToLab(c); t = labToRgb({ L: src.L, a: lab.a, b: lab.b }); } }
    return t;
  }

  /** Feed one sampled picture. Cheap when throttled; call it from the visual frame tap. */
  feed(frame: Frame, t: number = this.now()): void {
    if (!this.config.enabled || !this.map) return;
    const period = 1000 / this.config.responseHz;
    if (this.last && t - this.last < period - 1) return;
    if (this.host.isBlackout()) { this.msg = "Blackout — holding"; this.last = t; this.emit("change", undefined); return; }
    const p0 = typeof performance !== "undefined" ? performance.now() : 0;
    const dt = this.last ? Math.min(1000, t - this.last) : 0; this.lastIntervalMs = dt; this.last = t; this.frames++; this.isStale = false;
    const known = new Set(this.host.fixtures().map((f) => f.id)); const groups = this.host.groups(); const fx = new Map(this.host.fixtures().map((f) => [f.id, f]));
    const gentle = this.config.gentle ? GENTLE_FLOOR_MS : 20;
    const floor = t < this.tightUntil ? TIGHT_FLOOR_MS : gentle;
    const attack = Math.max(floor, this.config.attackMs), release = Math.max(floor, this.config.releaseMs);
    const colours: Record<string, string> = {}; const live: RegionLive[] = []; this.skipped = []; const soundIds = new Set<string>();
    const acc = this.config.accurate; const ts = this.testSource;
    for (const [ri, r] of this.map.regions.entries()) {
      const exact = ts ? hexToRgb(ts[ri % ts.length]) : null;
      const raw = exact ?? sampleRegion(frame, r, acc ? "average" : this.config.sampling);
      const wanted = acc
        ? adjustColour(raw, { saturation: 1, intensity: this.config.intensity, minLevel: this.config.minLevel, maxLevel: this.config.maxLevel })
        : adjustColour(this.target(raw), { saturation: this.config.saturation, intensity: this.config.intensity, minLevel: this.config.minLevel, maxLevel: this.config.maxLevel });
      const tr = (id: string, extra: Partial<ColourTrace>) => this.traces.set(id, { fixtureId: id, region: r.name, source: exact ? "test-source" : "picture", sampled: rgbToHex(raw), processed: rgbToHex(wanted), smoothed: null, requested: null, mode: acc ? "accurate" : "creative", skipped: null, ...extra });
      live.push({ regionId: r.id, hex: rgbToHex(wanted) });
      for (const id of resolveTargets(r, groups, known)) {
        const f = fx.get(id); if (!f) continue;
        if (f.type === "laser") { this.skipped.push({ id, name: f.name, reason: "Laser fixtures are never driven by colour sync" }); tr(id, { skipped: "laser" }); continue; }
        const owner = this.host.ownedBy(id);
        if (owner) {
          if (!this.config.colourOnSound) { this.skipped.push({ id, name: f.name, reason: `Owned by ${owner}` }); tr(id, { skipped: `owned by ${owner}` }); continue; }
          if (!f.hasDimmer) { this.skipped.push({ id, name: f.name, reason: "Sound-to-light controls this fixture and it has no separate dimmer, so its colour cannot be taken without its intensity" }); continue; }
          soundIds.add(id);
        }
        let want = rgbToLab(wanted); const held = this.tgt.get(id); let wantRgb: Rgb = wanted;
        if (held && ((this.config.holdMs > 0 && t - held.at < this.config.holdMs) || (this.config.minChange > 0 && Math.hypot(want.L * 100 - held.lab.L * 100, (want.a - held.lab.a) * 100, (want.b - held.lab.b) * 100) < this.config.minChange))) { want = held.lab; wantRgb = labToRgb(want); }
        else this.tgt.set(id, { lab: want, at: t });
        if (acc) {
          const prev = this.rgbState.get(id) ?? null; const out: Rgb = prev ? { r: 0, g: 0, b: 0 } : { ...wantRgb };
          if (prev) for (const k of ["r", "g", "b"] as const) { const k2 = 1 - Math.exp(-Math.max(0, dt) / Math.max(1, wantRgb[k] >= prev[k] ? attack : release)); out[k] = prev[k] + (wantRgb[k] - prev[k]) * k2; }
          this.budget(id, prev ? rgbToLab(prev).L : undefined, rgbToLab(out).L, t);
          this.rgbState.set(id, out); colours[id] = rgbToHex(out); tr(id, { smoothed: colours[id] });
          continue;
        }
        const next = smoothLab(this.state.get(id) ?? null, want, dt, attack, release);
        this.budget(id, this.state.get(id)?.L, next.L, t);
        this.state.set(id, next); colours[id] = rgbToHex(labToRgb(next)); tr(id, { smoothed: colours[id] });
      }
    }
    this.regionColours = live; this.soundColour = [...soundIds]; for (const [id, hex] of Object.entries(colours)) { const x = this.traces.get(id); if (x) x.requested = hex; }
    const tag = (id: string, hex: string) => (soundIds.has(id) ? hex + "|c" : hex);
    const changed = Object.entries(colours).filter(([id, hex]) => this.sent.get(id) !== tag(id, hex));
    if (changed.length) {
      let err: string | null = null;
      try {
        const all = Object.keys(colours); const own = all.filter((id) => soundIds.has(id)); const rest = all.filter((id) => !soundIds.has(id));
        if (rest.length) err = this.host.automate({ fixtureIds: rest, colours, dimmer: 1, fadeMs: 0, ...(this.config.keepBrightness ? { keepDimmer: true } : {}) });
        if (!err && own.length) err = this.host.automate({ fixtureIds: own, colours, dimmer: 1, fadeMs: 0, colourOnly: true });
      } catch (e) { err = e instanceof Error ? e.message : "lighting write failed"; }
      if (err) {
        this.failures++; this.msg = err;
        if (this.failures >= MAX_TRANSPORT_FAILURES) { this.config = { ...this.config, enabled: false }; this.release(); this.msg = `Colour sync stopped after ${this.failures} failed lighting writes: ${err}`; return; }
      } else {
        this.failures = 0; for (const [id, hex] of changed) this.sent.set(id, tag(id, hex)); for (const id of Object.keys(colours)) this.driven.add(id); this.fixtureColours = new Map(Object.entries(colours)); this.msg = this.host.isArmed() ? "Following the picture" : "Following the picture (output not armed — simulation only)"; this.rateN++; }
    } else if (Object.keys(colours).length) this.msg = this.host.isArmed() ? "Following the picture" : "Following the picture (output not armed — simulation only)";
    else this.msg = this.map.regions.some((r) => r.targets.length) ? "No usable fixtures (see the list below)" : "Assign fixtures or groups to the regions";
    if (typeof performance !== "undefined") this.procMs = Math.round((this.procMs * 0.8 + (performance.now() - p0) * 0.2) * 100) / 100;
    if (t - this.rateAt >= 1000) { this.rate = (this.rateN * 1000) / Math.max(1, t - this.rateAt); this.rateN = 0; this.rateAt = t; }
    this.emit("change", undefined);
  }
}

export type { HarmonyMode };
