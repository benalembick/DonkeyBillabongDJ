/**
 * Performance Keys — MIDI foundation (WP1). Owns keyboard devices, their profiles, MIDI Learn, soft takeover, note
 * ownership, diagnostics and Panic. It produces *events* (note / param / action); the instrument engine arrives in WP2.
 *
 * Every input — a physical port (through the PerformanceKeysDriver) or the on-screen keyboard — goes through input(),
 * so virtual and hardware play identically. Nothing here touches the audio engine, and input() never throws.
 */
import { Emitter } from "../core/events";
import { SoftTakeover, type Pickup } from "../controllers/softTakeover";
import { findConflicts, type MappingIssue } from "./conflicts";
import { describeKeyMsg, noteName, parseKeyMsg, type KeyMsg } from "./midi";
import { NoteOwnership, type NoteOrigin, type Voice } from "./ownership";
import {
  cloneProfile, factoryProfiles, GENERIC_PROFILE_ID, isCmdTarget, PK_PROFILE_FORMAT, PK_SCHEMA, PK_TARGETS, selectorFromMessage, selectorMatches, targetMeta, validateProfile,
  type ControlDef, type KeyboardProfile,
} from "./profile";

export interface PkStore { get(): string | null; set(value: string): boolean; quarantine?(raw: string): void }
export interface NoteEvent { kind: "on" | "off"; deviceId: string; /** Id of the key press that owns this pitch (a chord shares one id). */ voice: number; /** Start/stop this many ms from now (audio-time offset; absent = now). */ delayMs?: number; /** "drums": played by the drum machine's own kit instead of the active instrument. */ target?: "drums"; pitch: number; velocity: number; origin: NoteOrigin; reason: "input" | "panic" | "disconnect" | "sustain" | "retrigger" | "octave" }
export interface ParamEvent { target: string; value: number; deviceId: string }
export interface ActionEvent { id: string; pressed: boolean; deviceId: string }
export interface DiagEntry { id: number; at: number; deviceId: string; text: string; routed: string }
export interface DeviceView { id: string; name: string; origin: "hardware" | "virtual"; connected: boolean; profileId: string; octave: number; sustain: boolean; messages: number; lastSeen: number; seen: string[] }
export interface PkStats { count: number; p50: number; p95: number; max: number; errors: number }
export interface PkSnapshot {
  version: number; devices: DeviceView[]; profiles: KeyboardProfile[]; params: Record<string, number>; pickups: Pickup[]; held: Voice[]; diag: DiagEntry[]; stats: PkStats;
  learn: { deviceId: string | null; controlId: string } | null; claimed: string[]; issues: Record<string, MappingIssue[]>; loadIssues: string[]; values: Record<string, Record<string, number>>;
}

export interface PkOptions {
  store: PkStore;
  /** Run an existing app action (CommandBus). Optional: without it, "cmd:" targets are ignored. */
  dispatch?: (action: string, value: number) => void;
  hasCommand?: (action: string) => boolean;
  onClaimsChanged?: () => void;
  warn?: (msg: string) => void;
}

export interface RhythmPort {
  usesRhythm(): boolean;
  noteStyle(): { style: "hold" | "toggle" | "oneshot"; ms: number };
  press(key: string, id: number, inNote: number, pitches: number[], velocity: number): void;
  release(key: string): void;
  queueNote(label: string, fire: (delayMs: number) => void, dropped?: (reason: string) => void): number | null;
  cancel(id: number): boolean;
  stopAll(): void;
  releaseDevice(prefix: string): void;
}
export interface GeneratedPlay { target?: "drums"; pitches: number[]; velocity: number; delayMs: number; durMs: number; tag: string }

type Events = { note: NoteEvent; param: ParamEvent; action: ActionEvent; panic: { released: number }; raw: { deviceId: string; t: string; note?: number; vel?: number }; change: PkSnapshot; learned: { deviceId: string; controlId: string; profileId: string } };

const DIAG_MAX = 200;
const STATS_MAX = 1000;
/** Ports that already belong to another controller are never claimable, however the user or a pattern asks. */
const PROTECTED_PORTS = [/DDJ[- ]?SB/i, /launchpad/i];
export const VIRTUAL_ID = "virtual-keyboard";

interface Device { id: string; name: string; origin: "hardware" | "virtual"; connected: boolean; profileId: string; octave: number; messages: number; lastSeen: number; seen: Set<string>; primed: boolean; toggles: Map<string, boolean> }

/** The DJ FX keyboard and zones (WP6): what a physical key means before Smart Play sees it. */
type ZoneFxHit = { kind: "fx"; zone: { name: string }; key: { label: string } | null };
type ZoneShowHit = { kind: "show"; zone: { name: string }; presetId: string | null };
export interface ZonePort {
  resolve(note: number): { kind: "play"; shift: number; smart: boolean } | { kind: "off"; zone: { name: string } } | ZoneFxHit | ZoneShowHit | null;
  actionFor(hit: ZoneFxHit): string | null;
}

export class PerformanceKeys extends Emitter<Events> {
  readonly takeover: SoftTakeover;
  readonly ownership = new NoteOwnership();
  private userProfiles: KeyboardProfile[] = [];
  private readonly factory = factoryProfiles();
  private assignments: Record<string, string> = {};
  private claimed = new Set<string>();
  private devices = new Map<string, Device>();
  private params = new Map<string, number>();
  private values = new Map<string, Map<string, number>>();
  private heldCmds = new Map<string, { deviceId: string; action: string }>();
  private diag: DiagEntry[] = [];
  private diagSeq = 0;
  private times: number[] = [];
  private errors = 0;
  private learn: { deviceId: string | null; controlId: string } | null = null;
  private loadIssues: string[] = [];
  private version = 0;
  private snap: PkSnapshot | null = null;
  private dirty = false;
  private rhythm: RhythmPort | null = null;
  private genSeq = 0;
  /** Toggle style: keys currently switched on. One-shot style: voices whose stop is already scheduled. */
  private toggled = new Set<string>();
  private oneShots = new Set<number>();
  /** Quantised notes: queue id while waiting for the beat, then the wall-clock time the sound starts. */
  private waiting = new Map<number, { qid: number | null; startsAt: number }>();
  private zones: ZonePort | null = null;
  private showFire: ((presetId: string) => string) | null = null;
  private smart: { map(note: number, velocity: number): { pitches: number[]; label: string }; resetVoicing(): void } | null = null;

  constructor(private readonly opts: PkOptions) {
    super();
    for (const t of PK_TARGETS) if (t.kind === "param") this.params.set(t.id, t.defaultValue ?? 0);
    this.takeover = new SoftTakeover((t) => this.params.get(t) ?? null);
    this.load();
  }

  /** Attach keyboard zones / the DJ FX keyboard (WP6). Without it every key plays. */
  setZones(z: ZonePort | null): void { this.zones = z; }
  /** Show keys (WP8): fire a show preset. Returns a short result for the diagnostics. */
  setShowPort(f: ((presetId: string) => string) | null): void { this.showFire = f; }

  /** Attach the beat engine (WP4). Without it nothing is quantised or generated. */
  setRhythm(r: RhythmPort | null): void { this.rhythm = r; }

  /** A note produced by the rhythm engine (arpeggio, pattern, accompaniment). Always finite, so it can never hang. */
  playGenerated(n: GeneratedPlay): void {
    const voice = -(++this.genSeq);
    for (const pitch of n.pitches) {
      this.emit("note", { kind: "on", deviceId: "generated", voice, delayMs: n.delayMs, ...(n.target ? { target: n.target } : {}), pitch, velocity: n.velocity, origin: "generated", reason: "input" });
      this.emit("note", { kind: "off", deviceId: "generated", voice, delayMs: n.delayMs + n.durMs, ...(n.target ? { target: n.target } : {}), pitch, velocity: 0, origin: "generated", reason: "input" });
    }
  }

  /** Attach Smart Play (WP3). Without it every key plays its own note. */
  setSmartPlay(sp: { map(note: number, velocity: number): { pitches: number[]; label: string }; resetVoicing(): void } | null): void { this.smart = sp; }

  // ───────────────────────────── profiles ─────────────────────────────

  profiles(): KeyboardProfile[] { return [...this.factory, ...this.userProfiles]; }
  profile(id: string): KeyboardProfile | null { return this.profiles().find((p) => p.id === id) ?? null; }

  /** Profile chosen for a port: explicit assignment, else a profile whose device pattern matches, else the generic one. */
  resolveProfileId(portName: string): string {
    const a = this.assignments[portName];
    if (a && this.profile(a)) return a;
    for (const p of this.profiles()) for (const pat of p.deviceMatch) { try { if (new RegExp(pat, "i").test(portName)) return p.id; } catch { /* validated on load */ } }
    return GENERIC_PROFILE_ID;
  }

  assignProfile(deviceId: string, profileId: string): void {
    const d = this.devices.get(deviceId);
    if (!d || !this.profile(profileId)) return;
    this.profileSwitch(d, profileId);
    this.assignments[deviceId] = profileId;
    this.save();
    this.touch();
  }

  duplicateProfile(id: string, name?: string): KeyboardProfile | null {
    const src = this.profile(id);
    if (!src) return null;
    const copy = cloneProfile(src);
    copy.id = `user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    copy.name = (name ?? `${src.name} (copy)`).slice(0, 80);
    copy.factory = false; copy.favourite = false;
    this.userProfiles.push(copy);
    this.save(); this.touch();
    return copy;
  }

  updateProfile(id: string, patch: Partial<Pick<KeyboardProfile, "name" | "favourite" | "keyCount" | "lowestNote" | "channel" | "velocitySensitive" | "fixedVelocity" | "velocityCurve" | "octave" | "transpose" | "deviceMatch">>): boolean {
    const p = this.userProfiles.find((x) => x.id === id);
    if (!p) return false; // factory profiles are read-only: duplicate first
    const v = validateProfile({ ...p, ...patch });
    if (!v.ok) return false;
    Object.assign(p, v.profile, { factory: false });
    this.save(); this.touch();
    return true;
  }

  setControl(profileId: string, controlId: string, patch: Partial<Pick<ControlDef, "target" | "selector" | "invert" | "behaviour" | "label">>): boolean {
    const p = this.userProfiles.find((x) => x.id === profileId);
    const c = p?.controls.find((x) => x.id === controlId);
    if (!p || !c) return false;
    Object.assign(c, patch);
    this.save(); this.touch();
    return true;
  }

  deleteProfile(id: string): boolean {
    const i = this.userProfiles.findIndex((p) => p.id === id);
    if (i < 0) return false;
    this.userProfiles.splice(i, 1);
    for (const [k, v] of Object.entries(this.assignments)) if (v === id) delete this.assignments[k];
    for (const d of this.devices.values()) if (d.profileId === id) this.profileSwitch(d, this.resolveProfileId(d.name));
    this.save(); this.touch();
    return true;
  }

  /** Back to the shipped profiles: removes user profiles and assignments (claimed ports are kept). */
  factoryReset(): void {
    this.panic();
    this.userProfiles = []; this.assignments = {};
    for (const d of this.devices.values()) this.profileSwitch(d, this.resolveProfileId(d.name));
    this.save(); this.touch();
  }

  exportProfile(id: string): string | null {
    const p = this.profile(id);
    return p ? JSON.stringify({ ...p, factory: false }, null, 2) : null;
  }

  importProfile(text: string): { ok: true; profile: KeyboardProfile; warnings: string[] } | { ok: false; errors: string[] } {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return { ok: false, errors: ["That isn't valid JSON"] }; }
    const v = validateProfile(raw);
    if (!v.ok) return v;
    const p = { ...v.profile, factory: false, favourite: false };
    if (this.profile(p.id)) p.id = `user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.userProfiles.push(p);
    this.save(); this.touch();
    return { ok: true, profile: p, warnings: v.warnings };
  }

  // ───────────────────────────── devices ─────────────────────────────

  /** Does Performance Keys handle this port? Explicit claims and profile device patterns only; other controllers' ports never. */
  claims(portName: string): boolean {
    if (PROTECTED_PORTS.some((r) => r.test(portName))) return false;
    if (this.claimed.has(portName)) return true;
    return this.profiles().some((p) => p.deviceMatch.some((pat) => { try { return new RegExp(pat, "i").test(portName); } catch { return false; } }));
  }
  claimPort(name: string): boolean { if (PROTECTED_PORTS.some((r) => r.test(name))) return false; this.claimed.add(name); this.save(); this.touch(); this.opts.onClaimsChanged?.(); return true; }
  releasePort(name: string): void { this.claimed.delete(name); this.save(); this.touch(); this.opts.onClaimsChanged?.(); }

  deviceConnected(id: string, name: string): void {
    const d = this.ensureDevice(id, name, "hardware");
    const was = d.connected;
    d.connected = true;
    // A reconnect: the knobs may have moved while unplugged, so every control waits for pickup again (as for DDJ/Launchpad).
    if (!was && d.primed) this.takeover.reset(`pk:${id}|`);
    this.touch();
  }

  /** Port gone or session replaced: everything it was holding is released (never relies on a note-off that won't come). */
  deviceDisconnected(id: string): void {
    const d = this.devices.get(id);
    if (!d) return;
    d.connected = false;
    this.releaseHeld(id, "disconnect");
    this.touch();
  }

  private ensureDevice(id: string, name: string, origin: "hardware" | "virtual"): Device {
    let d = this.devices.get(id);
    if (!d) {
      const assigned = this.assignments[id];
      const profile = (assigned ? this.profile(assigned) : null) ?? this.profile(origin === "virtual" ? GENERIC_PROFILE_ID : this.resolveProfileId(name)) ?? this.profile(GENERIC_PROFILE_ID)!;
      d = { id, name, origin, connected: true, profileId: profile.id, octave: profile.octave, messages: 0, lastSeen: 0, seen: new Set(), primed: false, toggles: new Map() };
      this.devices.set(id, d);
      this.prime(d);
    }
    return d;
  }

  private prime(d: Device): void {
    const p = this.profile(d.profileId);
    if (!p) return;
    this.takeover.prime(p.controls.map((c) => c.target).filter((t): t is string => !!t && !!targetMeta(t) && targetMeta(t)!.kind === "param" && !targetMeta(t)!.bypassTakeover));
    d.primed = true;
  }

  private profileSwitch(d: Device, profileId: string): void {
    // Release first: a different profile may change octave/transpose, and nothing may be left sounding or orphaned.
    this.releaseHeld(d.id, "disconnect");
    d.profileId = profileId;
    d.octave = this.profile(profileId)?.octave ?? 0;
    d.toggles.clear();
    // Hardware knobs keep their positions across a profile change: none may jump a parameter until picked up.
    this.takeover.requirePickup((t) => t.startsWith("pk."));
    this.prime(d);
  }

  setOctave(deviceId: string, octave: number): void {
    const d = this.devices.get(deviceId);
    if (!d) return;
    d.octave = Math.max(-4, Math.min(4, Math.round(octave)));
    this.touch();
  }

  // ───────────────────────────── input ─────────────────────────────

  /** One raw MIDI message from a device. Safe: errors are counted and swallowed so a fault can't reach the caller. */
  input(deviceId: string, deviceName: string, bytes: ArrayLike<number>, origin: "hardware" | "virtual" = "hardware"): void {
    const t0 = performance.now();
    let routed = "ignored";
    let text = "";
    try {
      const m = parseKeyMsg(bytes);
      if (!m) return; // clock, active sensing, SysEx: not performance data
      text = describeKeyMsg(m);
      this.emit("raw", { deviceId, t: m.t, ...(m.t === "noteOn" || m.t === "noteOff" ? { note: m.note, vel: m.t === "noteOn" ? m.vel : 0 } : {}) });
      const d = this.ensureDevice(deviceId, deviceName, origin);
      d.messages++; d.lastSeen = Date.now();
      routed = this.learn && (this.learn.deviceId === null || this.learn.deviceId === deviceId) && this.tryLearn(d, m) ? "MIDI Learn" : this.route(d, m);
    } catch (err) {
      this.errors++;
      routed = `error: ${String(err)}`;
      this.opts.warn?.(`Performance Keys input error: ${String(err)}`);
    }
    const dt = performance.now() - t0;
    this.times.push(dt);
    if (this.times.length > STATS_MAX) this.times.splice(0, this.times.length - STATS_MAX);
    if (text) {
      this.diag.push({ id: ++this.diagSeq, at: Date.now(), deviceId, text, routed });
      if (this.diag.length > DIAG_MAX) this.diag.splice(0, this.diag.length - DIAG_MAX);
    }
    this.touch();
  }

  /** On-screen keyboard (and tests): the same path as a physical keyboard. */
  virtualNote(down: boolean, note: number, velocity = 100): void {
    this.input(VIRTUAL_ID, "Virtual keyboard", [down ? 0x90 : 0x80, note, down ? velocity : 0], "virtual");
  }

  private route(d: Device, m: KeyMsg): string {
    const p = this.profile(d.profileId);
    if (!p) return "no profile";
    const control = p.controls.find((c) => c.selector && selectorMatches(c.selector, m));
    if (control) { d.seen.add(control.id); return this.control(d, control, m); }
    switch (m.t) {
      case "noteOn": return this.noteOn(d, p, m.ch, m.note, m.vel);
      case "noteOff": return this.noteOff(d, m.ch, m.note);
      case "cc": return m.cc === 123 || m.cc === 120 ? (this.releaseHeld(d.id, "panic"), "all notes off") : "unassigned CC";
      default: return "unassigned";
    }
  }

  private noteOn(d: Device, p: KeyboardProfile, ch: number, note: number, vel: number): string {
    if (p.channel !== 0 && p.channel !== ch) return `wrong channel (profile listens on ${p.channel})`;
    let zoneShift = 0, useSmart = true;
    const hit = this.zones?.resolve(note) ?? null;
    if (hit) {
      if (hit.kind === "off") return `${hit.zone.name}: no sound`;
      if (hit.kind === "show") { if (!hit.presetId) return `${hit.zone.name}: key has no show preset`; if (!this.showFire) return "show control unavailable"; try { return `${hit.presetId}: ${this.showFire(hit.presetId)}`; } catch (err) { this.errors++; return `show error: ${String(err)}`; } }
      if (hit.kind === "fx") {
        const action = this.zones!.actionFor(hit);
        if (!action) return hit.key ? `${hit.key.label}: no deck to act on` : `${hit.zone.name}: key has no effect`;
        if (!this.opts.dispatch || !(this.opts.hasCommand?.(action) ?? true)) return `${action} unavailable`;
        this.heldCmds.set(`${d.id}|zone|${ch}|${note}`, { deviceId: d.id, action }); this.opts.dispatch(action, 1);
        return `${hit.key!.label} on (${action})`;
      }
      zoneShift = hit.shift; useSmart = hit.smart;
    }
    const base = p.velocitySensitive ? vel : p.fixedVelocity;
    const v = Math.max(1, Math.min(127, Math.round(127 * Math.pow(base / 127, p.velocityCurve === "soft" ? 0.7 : p.velocityCurve === "hard" ? 1.4 : 1))));
    const shift = 12 * d.octave + p.transpose + zoneShift;
    const clamp = (n: number) => Math.max(0, Math.min(127, n));
    // Smart Play maps the physical key to the note(s) that sound, once, now. Held notes are never re-mapped later.
    let mapped: number[] = [clamp(note + shift)];
    let detail = "";
    if (this.smart && useSmart) {
      try { const r = this.smart.map(note, v); mapped = r.pitches.map((x) => clamp(x + shift)); detail = ` ${r.label}`; } catch (err) { this.errors++; this.opts.warn?.(`Smart Play error: ${String(err)}`); }
    }
    const out = mapped[0] ?? clamp(note + shift);
    const keyId = `${d.id}|${ch}|${note}`;
    const style = this.rhythm && !this.rhythm.usesRhythm() ? this.rhythm.noteStyle() : { style: "hold" as const, ms: 0 };
    if (style.style === "toggle" && this.toggled.delete(keyId)) { const was = this.ownership.take(d.id, ch, note); if (was) this.emitOff(was, "input"); return "toggled off"; }
    const origin = d.origin === "virtual" ? "virtual" : "physical";
    const { voice, replaced } = this.ownership.on(d.id, ch, note, out, v, origin, Date.now(), mapped);
    if (replaced) { this.dropWaiting(replaced.id); this.emitOff(replaced, "retrigger"); }
    // Rhythm modes: this key feeds the arpeggiator / pattern / accompaniment instead of sounding by itself.
    if (this.rhythm?.usesRhythm()) {
      voice.silent = true;
      this.rhythm.press(`${d.id}|${ch}|${note}`, voice.id, note, mapped, v);
      return `rhythm: ${mapped.join("+")} vel ${v}${detail}`;
    }
    const start = (delayMs: number) => { if (delayMs > 0) this.waiting.set(voice.id, { qid: null, startsAt: Date.now() + delayMs }); else this.waiting.delete(voice.id); for (const pitch of mapped) this.emit("note", { kind: "on", deviceId: d.id, voice: voice.id, delayMs, pitch, velocity: v, origin: voice.origin, reason: "input" }); };
    const qid = mapped.length ? (this.rhythm?.queueNote(`${detail.trim() || noteName(out)}`, start, (reason) => { const live = this.ownership.held().some((h) => h.id === voice.id); this.waiting.delete(voice.id); if (reason === "no-clock" && live) start(0); }) ?? null) : null;
    if (qid !== null) { this.waiting.set(voice.id, { qid, startsAt: Infinity }); return `queued ${mapped.join("+")} for the next ${this.quantLabel()}${detail}`; }
    start(0);
    if (style.style === "toggle") this.toggled.add(keyId);
    if (style.style === "oneshot" && mapped.length && qid === null) { this.oneShots.add(voice.id); for (const pitch of mapped) this.emit("note", { kind: "off", deviceId: d.id, voice: voice.id, delayMs: style.ms, pitch, velocity: 0, origin: voice.origin, reason: "input" }); }
    return mapped.length ? `note ${mapped.join("+")} vel ${v}${detail}` : `silent (no note for this key)${detail}`;
  }

  private quantLabel(): string { return "grid line"; }
  private dropWaiting(id: number): boolean {
    const w = this.waiting.get(id); this.waiting.delete(id);
    if (w && w.qid !== null && w.startsAt === Infinity) { this.rhythm?.cancel(w.qid); return true; }
    return false;
  }

  private emitOff(v: Voice, reason: NoteEvent["reason"]): void {
    if (this.oneShots.delete(v.id)) return; // its stop was scheduled when it started
    if (v.silent) { this.rhythm?.release(`${v.deviceId}|${v.channel}|${v.inNote}`); return; }
    const w = this.waiting.get(v.id); this.waiting.delete(v.id);
    if (w && w.qid !== null && w.startsAt === Infinity) { this.rhythm?.cancel(w.qid); return; } // released before its beat: it never sounds
    // Released just after it was scheduled but before it started: stop it right after it starts, never before.
    const delayMs = w && Number.isFinite(w.startsAt) ? Math.max(0, w.startsAt - Date.now()) + (w.startsAt > Date.now() ? 30 : 0) : 0;
    for (const pitch of v.outNotes) this.emit("note", { kind: "off", deviceId: v.deviceId, voice: v.id, ...(delayMs > 0 ? { delayMs } : {}), pitch, velocity: 0, origin: v.origin, reason });
  }

  private noteOff(d: Device, ch: number, note: number): string {
    const zk = `${d.id}|zone|${ch}|${note}`; const zc = this.heldCmds.get(zk);
    if (zc) { this.heldCmds.delete(zk); try { this.opts.dispatch?.(zc.action, 0); } catch { /* the action's owner handles it */ } return `${zc.action} released`; }
    if (this.toggled.has(`${d.id}|${ch}|${note}`)) return "toggle: stays on until pressed again";
    const v = this.ownership.off(d.id, ch, note);
    if (!v) return this.ownership.isSustaining(d.id) ? "held by sustain" : "no matching note";
    this.emitOff(v, "input");
    return `note ${v.outNotes.join("+")} off`;
  }

  private control(d: Device, c: ControlDef, m: KeyMsg): string {
    const target = c.target;
    if (!target) return `${c.label}: unassigned`;
    const meta = targetMeta(target);
    const isNoteSel = m.t === "noteOn" || m.t === "noteOff";
    const raw = m.t === "cc" ? m.value / 127 : m.t === "bend" ? m.value / 16383 : m.t === "pressure" ? m.value / 127 : m.t === "noteOn" ? 1 : m.t === "noteOff" ? 0 : m.t === "program" ? 1 : 0;
    const norm = c.invert ? 1 - raw : raw;
    this.values.set(d.id, (this.values.get(d.id) ?? new Map()).set(c.id, norm));
    const pressed = raw > 0 && (m.t !== "cc" || m.value >= 64 || c.kind === "button" || c.kind === "pad");

    if (meta?.kind === "param") {
      let value: number | null = norm;
      if (!meta.bypassTakeover) {
        value = this.takeover.process(target, `pk:${d.id}|${c.id}`, norm);
        if (value === null) return `${c.label}: waiting for pickup`;
      }
      this.params.set(target, value);
      if (!meta.bypassTakeover) this.takeover.commit(target);
      this.emit("param", { target, value, deviceId: d.id });
      return `${target} = ${value.toFixed(2)}`;
    }
    // Buttons, pads, pedals.
    if (target === "pk.sustain") {
      const down = isNoteSel ? m.t === "noteOn" : m.t === "cc" && m.value >= 64;
      for (const v of this.ownership.sustain(d.id, down)) this.emitOff(v, "sustain");
      return `sustain ${down ? "down" : "up"}`;
    }
    const isPress = c.behaviour === "latch" ? true : isNoteSel ? m.t === "noteOn" : pressed;
    if (isCmdTarget(target)) {
      const action = target.slice(4);
      if (!this.opts.dispatch || !(this.opts.hasCommand?.(action) ?? true)) return `${c.label}: action ${action} unavailable`;
      const absolute = c.kind === "knob" || c.kind === "slider" || c.kind === "wheel";
      const key = `${d.id}|${c.id}`;
      if (absolute) { this.opts.dispatch(action, norm); return `${action} = ${norm.toFixed(2)}`; }
      if (c.behaviour === "toggle") { if (!isPress) return "toggle release"; this.opts.dispatch(action, 1); return action; }
      this.opts.dispatch(action, isPress ? 1 : 0);
      if (isPress) this.heldCmds.set(key, { deviceId: d.id, action }); else this.heldCmds.delete(key);
      return `${action} ${isPress ? "pressed" : "released"}`;
    }
    if (c.behaviour === "toggle") {
      if (!isPress) return `${target} toggle release`;
      const on = !(d.toggles.get(c.id) ?? false);
      d.toggles.set(c.id, on);
      this.emit("action", { id: target, pressed: on, deviceId: d.id });
      return `${target} ${on ? "on" : "off"}`;
    }
    if (isPress && target === "pk.panic") { this.panic(); return "PANIC"; }
    if (isPress && target === "pk.octave.up") { this.setOctave(d.id, d.octave + 1); return `octave ${d.octave}`; }
    if (isPress && target === "pk.octave.down") { this.setOctave(d.id, d.octave - 1); return `octave ${d.octave}`; }
    this.emit("action", { id: target, pressed: isPress, deviceId: d.id });
    return `${target} ${isPress ? "pressed" : "released"}`;
  }

  // ───────────────────────────── parameters ─────────────────────────────

  getParam(target: string): number | null { return this.params.get(target) ?? null; }
  /** Software change (UI, preset). A knob that disagrees waits for pickup before it can move this value again. */
  setParam(target: string, value: number): void {
    if (!this.params.has(target)) return;
    this.params.set(target, Math.max(0, Math.min(1, value)));
    this.emit("param", { target, value: this.params.get(target)!, deviceId: "software" });
    this.touch();
  }

  // ───────────────────────────── learn ─────────────────────────────

  startLearn(controlId: string, deviceId: string | null = null): void { this.learn = { deviceId, controlId }; this.touch(); }
  cancelLearn(): void { if (this.learn) { this.learn = null; this.touch(); } }

  private tryLearn(d: Device, m: KeyMsg): boolean {
    const sel = selectorFromMessage(m);
    if (!sel || !this.learn) return false; // note-offs etc. are swallowed only once a learnable message arrives
    let p = this.profile(d.profileId);
    if (!p) return false;
    if (!this.userProfiles.some((x) => x.id === p!.id)) {
      // Never edit a shipped profile in place: learning creates (and switches the device to) an editable copy.
      p = this.duplicateProfile(p.id, `${p.name} (custom)`)!;
      this.assignments[d.id] = p.id;
      this.profileSwitch(d, p.id);
    }
    const c = p.controls.find((x) => x.id === this.learn!.controlId);
    if (!c) { this.learn = null; return false; }
    c.selector = sel; c.observed = true;
    this.learn = null;
    this.save();
    this.emit("learned", { deviceId: d.id, controlId: c.id, profileId: p.id });
    return true;
  }

  // ───────────────────────────── panic and release ─────────────────────────────

  private releaseHeld(deviceId: string, reason: "panic" | "disconnect"): number {
    const voices = this.ownership.releaseDevice(deviceId);
    for (const v of voices) this.emitOff(v, reason);
    this.rhythm?.releaseDevice(`${deviceId}|`);
    for (const k of [...this.toggled]) if (k.startsWith(`${deviceId}|`)) this.toggled.delete(k);
    for (const [k, h] of [...this.heldCmds]) if (h.deviceId === deviceId) { this.heldCmds.delete(k); try { this.opts.dispatch?.(h.action, 0); } catch { /* the action's own owner handles failures */ } }
    return voices.length;
  }

  /**
   * Performance Panic: stops everything Performance Keys started and nothing else. Deck playback, the DDJ-SB and the
   * Launchpad are never touched. Parameters keep their values; momentary app actions it was holding are released.
   */
  panic(): void {
    const voices = this.ownership.releaseAll();
    for (const v of voices) this.emitOff(v, "panic");
    this.rhythm?.stopAll(); this.waiting.clear(); this.toggled.clear(); this.oneShots.clear();
    this.smart?.resetVoicing();
    for (const h of [...this.heldCmds.values()]) { try { this.opts.dispatch?.(h.action, 0); } catch { /* ignore */ } }
    this.heldCmds.clear();
    for (const d of this.devices.values()) d.toggles.clear();
    this.cancelLearn();
    this.emit("panic", { released: voices.length });
    this.touch();
  }

  shutdown(): void { this.panic(); }

  // ───────────────────────────── persistence ─────────────────────────────

  private save(): void {
    const body = { format: "dbdj.pk-state", schema: PK_SCHEMA, profiles: this.userProfiles, assignments: this.assignments, claimed: [...this.claimed] };
    try { if (!this.opts.store.set(JSON.stringify(body))) this.opts.warn?.("Performance Keys: settings could not be saved"); } catch (err) { this.opts.warn?.(`Performance Keys: settings could not be saved (${String(err)})`); }
  }

  private load(): void {
    let raw: string | null = null;
    try { raw = this.opts.store.get(); } catch { raw = null; }
    if (!raw) return;
    let o: Record<string, unknown>;
    try { o = JSON.parse(raw) as Record<string, unknown>; if (!o || typeof o !== "object") throw new Error("not an object"); } catch {
      // Keep the unreadable text for support, start clean: a damaged file must never stop the app or the keyboard working.
      try { this.opts.store.quarantine?.(raw); } catch { /* best effort */ }
      this.loadIssues.push("Saved Performance Keys settings were unreadable; started with factory profiles (the damaged copy was kept).");
      return;
    }
    if (typeof o.schema === "number" && o.schema > PK_SCHEMA) { this.loadIssues.push(`Saved settings use a newer schema (${o.schema}); ignored.`); return; }
    const ids = new Set(this.factory.map((p) => p.id));
    for (const rp of Array.isArray(o.profiles) ? o.profiles : []) {
      const v = validateProfile(rp);
      if (!v.ok) { this.loadIssues.push(`A saved profile was dropped: ${v.errors.join("; ")}`); continue; }
      if (ids.has(v.profile.id)) { this.loadIssues.push(`A saved profile reused a factory id and was dropped (${v.profile.id})`); continue; }
      ids.add(v.profile.id);
      this.userProfiles.push({ ...v.profile, factory: false });
      for (const w of v.warnings) this.loadIssues.push(`${v.profile.name}: ${w}`);
    }
    if (o.assignments && typeof o.assignments === "object") for (const [k, v] of Object.entries(o.assignments as Record<string, unknown>)) if (typeof v === "string") this.assignments[k] = v;
    if (Array.isArray(o.claimed)) for (const c of o.claimed) if (typeof c === "string" && !PROTECTED_PORTS.some((r) => r.test(c))) this.claimed.add(c);
  }

  // ───────────────────────────── snapshot ─────────────────────────────

  private touch(): void {
    this.dirty = true; this.snap = null; this.version++;
    if (this.pendingEmit) return;
    this.pendingEmit = true;
    queueMicrotask(() => { this.pendingEmit = false; if (this.dirty) { this.dirty = false; this.emit("change", this.getSnapshot()); } });
  }
  private pendingEmit = false;

  getSnapshot(): PkSnapshot {
    if (this.snap) return this.snap;
    const sorted = [...this.times].sort((a, b) => a - b);
    const q = (f: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))]! : 0);
    const issues: Record<string, MappingIssue[]> = {};
    for (const p of this.profiles()) issues[p.id] = findConflicts(p, this.opts.hasCommand);
    const values: Record<string, Record<string, number>> = {};
    for (const [k, v] of this.values) values[k] = Object.fromEntries(v);
    this.snap = {
      version: this.version,
      devices: [...this.devices.values()].map((d) => ({ id: d.id, name: d.name, origin: d.origin, connected: d.connected, profileId: d.profileId, octave: d.octave, sustain: this.ownership.isSustaining(d.id), messages: d.messages, lastSeen: d.lastSeen, seen: [...d.seen] })),
      profiles: this.profiles(), params: Object.fromEntries(this.params), pickups: this.takeover.getPickups(), held: this.ownership.held(), diag: this.diag.slice(-60).reverse(),
      stats: { count: this.times.length, p50: q(0.5), p95: q(0.95), max: sorted.length ? sorted[sorted.length - 1]! : 0, errors: this.errors },
      learn: this.learn, claimed: [...this.claimed], issues, loadIssues: this.loadIssues, values,
    };
    return this.snap;
  }
  subscribe(fn: () => void): () => void { return this.on("change", fn); }
}

export { PK_PROFILE_FORMAT };
