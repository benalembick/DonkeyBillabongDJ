/**
 * Beat-synchronised performance (WP4): a small scheduler that follows the DJ clock and plays arpeggios, patterns and
 * accompaniment on the beat grid, and queues ("quantises") single notes to the next beat, bar or phrase.
 *
 * Design rules (from the brief):
 *  - It READS the deck clock (position in beats, tempo, playing, grid confidence). It never moves or changes a deck.
 *  - Events are scheduled a short, fixed time ahead (LOOKAHEAD_MS) with an audio-time offset, so timer jitter does not
 *    reach the sound; queued events stay cancellable until then.
 *  - Targets are kept in BEATS, not milliseconds, so a tempo change re-times everything correctly.
 *  - A seek, loop wrap, deck change, track load or stop is detected as a discontinuity: the schedule is re-aligned to the
 *    next grid line, nothing fires twice, and nothing is fired in a burst to "catch up".
 *  - Generated notes always have a finite length, so a stopped deck, a lost grid or a disconnected controller can never
 *    leave a note hanging.
 */
import { Emitter } from "../../core/events";
import { drumParts, drumPatternById, LAYERS } from "../sampler/drums";
import { pc, pitchAtOrAbove } from "../music/theory";
import { arpSequence, DIVISION_BEATS, FACTORY_PATTERNS, mulberry, PATTERN_FORMAT, patternById, sanitisePattern, STYLES, toneToPitch, type ArpMode, type Division, type Pattern, type PatternStep } from "./patterns";

export interface ClockReading { beats: number | null; bpm: number | null; playing: boolean; reliable: boolean; deck: number | null }
export type QuantUnit = "off" | "1/16" | "1/8" | "beat" | "bar" | "phrase";
export const QUANT_BEATS: Record<Exclude<QuantUnit, "off">, number> = { "1/16": 0.25, "1/8": 0.5, beat: 1, bar: 4, phrase: 16 };
export type RhythmMode = "off" | "arp" | "pattern" | "accompaniment";

export interface RhythmConfig {
  mode: RhythmMode;
  quantise: QuantUnit;
  tempoSource: "follow" | "manual";
  manualBpm: number;
  /** When the followed deck has no usable beat grid: stop the pattern (default) or keep going at the manual tempo. */
  onNoGrid: "pause" | "free-run";
  arpMode: ArpMode; arpDivision: Division; arpGate: number; arpOctaves: number; arpSwing: number; arpVelocity: "played" | "fixed"; arpFixedVel: number; arpLength: number;
  retrigger: "restart" | "continue";
  /** How single notes behave when the rhythm modes are off: held while the key is down, switched on/off by presses, or played for a fixed time. */
  noteStyle: "hold" | "toggle" | "oneshot";
  oneShotMs: number;
  latch: boolean;
  /** Drum machine: pattern, which layers play, and level. It only runs while switched on (never at launch). */
  drumPattern: string;
  drumLayers: string[];
  drumLevel: number;
  humanise: number;
  swing: number;
  gateScale: number;
  patternId: string;
  styleId: string;
  /** Where a pattern begins when you press a key: on the next step, beat or bar. */
  startAt: "step" | "beat" | "bar";
  /** Single-Key Performance: different styles for different key ranges. */
  ranges: { low: number; high: number; styleId: string }[];
  custom: Pattern[];
}
export const DEFAULT_RHYTHM: RhythmConfig = {
  mode: "off", quantise: "off", tempoSource: "follow", manualBpm: 120, onNoGrid: "pause",
  arpMode: "up", arpDivision: "1/16", arpGate: 0.6, arpOctaves: 1, arpSwing: 0, arpVelocity: "played", arpFixedVel: 100, arpLength: 0,
  retrigger: "restart", noteStyle: "hold", oneShotMs: 600, latch: false, drumPattern: "house", drumLayers: LAYERS.map((l) => l.id), drumLevel: 0.9, humanise: 0, swing: 0, gateScale: 1, patternId: "stab-house", styleId: "house", startAt: "bar", ranges: [], custom: [],
};
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : d);
const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (typeof v === "string" && (ok as readonly string[]).includes(v) ? (v as T) : d);

export function sanitiseRhythm(raw: unknown, sanitisePattern: (p: unknown) => Pattern | null): RhythmConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_RHYTHM;
  const custom: Pattern[] = []; if (Array.isArray(r.custom)) for (const p of r.custom.slice(0, 100)) { const c = sanitisePattern(p); if (c) custom.push({ ...c, factory: false }); }
  const ranges: RhythmConfig["ranges"] = []; if (Array.isArray(r.ranges)) for (const x of r.ranges.slice(0, 8)) { const o = (x ?? {}) as Record<string, unknown>; if (typeof o.styleId === "string" && STYLES.some((s) => s.id === o.styleId)) ranges.push({ low: num(o.low, 0, 127, 0), high: num(o.high, 0, 127, 127), styleId: o.styleId }); }
  return {
    mode: pick(r.mode, ["off", "arp", "pattern", "accompaniment"] as const, d.mode), quantise: pick(r.quantise, ["off", "1/16", "1/8", "beat", "bar", "phrase"] as const, d.quantise),
    tempoSource: pick(r.tempoSource, ["follow", "manual"] as const, d.tempoSource), manualBpm: num(r.manualBpm, 40, 220, d.manualBpm), onNoGrid: pick(r.onNoGrid, ["pause", "free-run"] as const, d.onNoGrid),
    arpMode: pick(r.arpMode, ["up", "down", "updown", "downup", "random", "played", "chord", "octaves"] as const, d.arpMode),
    arpDivision: pick(r.arpDivision, ["1/1", "1/2", "1/4", "1/8", "1/16", "1/32", "1/4T", "1/8T", "1/16T"] as const, d.arpDivision), arpGate: num(r.arpGate, 0.05, 2, d.arpGate),
    arpOctaves: Math.round(num(r.arpOctaves, 1, 4, d.arpOctaves)), arpSwing: num(r.arpSwing, 0, 1, d.arpSwing), arpVelocity: pick(r.arpVelocity, ["played", "fixed"] as const, d.arpVelocity),
    arpFixedVel: Math.round(num(r.arpFixedVel, 1, 127, d.arpFixedVel)), arpLength: Math.round(num(r.arpLength, 0, 64, d.arpLength)), retrigger: pick(r.retrigger, ["restart", "continue"] as const, d.retrigger),
    noteStyle: pick(r.noteStyle, ["hold", "toggle", "oneshot"] as const, d.noteStyle), oneShotMs: Math.round(num(r.oneShotMs, 50, 8000, d.oneShotMs)), latch: r.latch === true, drumPattern: drumPatternById(String(r.drumPattern)) ? String(r.drumPattern) : d.drumPattern, drumLayers: Array.isArray(r.drumLayers) ? r.drumLayers.filter((x): x is string => typeof x === "string" && LAYERS.some((l) => l.id === x)) : d.drumLayers, drumLevel: num(r.drumLevel, 0, 1.2, d.drumLevel), humanise: num(r.humanise, 0, 1, d.humanise), swing: num(r.swing, 0, 1, d.swing), gateScale: num(r.gateScale, 0.25, 2, d.gateScale),
    patternId: typeof r.patternId === "string" ? r.patternId.slice(0, 60) : d.patternId, styleId: STYLES.some((s) => s.id === r.styleId) ? (r.styleId as string) : d.styleId,
    startAt: pick(r.startAt, ["step", "beat", "bar"] as const, d.startAt), ranges, custom,
  };
}

export interface GeneratedNote { /** Where it plays: the drum machine's own kit, or the active instrument. */ target?: "drums"; pitches: number[]; velocity: number; /** Start this many ms from now (audio-time offset). */ delayMs: number; durMs: number; tag: string }
export interface QueuedView { id: number; label: string; unit: QuantUnit; beatsAway: number; msAway: number }
export interface RhythmState {
  config: RhythmConfig;
  running: boolean;
  status: "idle" | "running" | "paused" | "waiting";
  message: string;
  queued: QueuedView[];
  held: number[];
  drums: { on: boolean; pattern: string; fillPending: string | null; fillActive: boolean };
  bpm: number | null;
  /** Step position (0-based) within the first part, for the visual indicator. */
  step: number | null;
  stats: { fired: number; skippedLate: number; resyncs: number; cancelled: number };
}

interface Held { key: string; id: number; pitches: number[]; vel: number; at: number; down: boolean; inNote: number }
interface Part { key: string; pattern: Pattern; level: number; k0: number; lastIndex: number; arp: boolean; drum?: boolean; fill?: boolean }
interface Queued { id: number; label: string; unit: Exclude<QuantUnit, "off">; target: number; fire: (delayMs: number) => void; dropped?: (reason: string) => void }

export const LOOKAHEAD_MS = 60;
const TICK_MS = 15;
const RESYNC_BEATS = 0.6;
const MAX_QUEUE = 32;
const MAX_STEPS_PER_PUMP = 32;
const LATE_MS = 80;

export interface RhythmStore { get(): string | null; set(v: string): boolean }
export interface RhythmDeps {
  store?: RhythmStore;
  clock: () => ClockReading;
  play: (n: GeneratedNote) => void;
  /** Wall-clock milliseconds. Injected so tests control time. */
  now?: () => number;
  seed?: number;
  warn?: (m: string) => void;
}

export class RhythmEngine extends Emitter<{ change: RhythmState }> {
  private cfg: RhythmConfig = { ...DEFAULT_RHYTHM };
  private held: Held[] = [];
  private parts: Part[] = [];
  private queue: Queued[] = [];
  private seq = 0;
  private rng: () => number;
  private last: { now: number; r: ClockReading } | null = null;
  private freeT0: number | null = null;
  private stats = { fired: 0, skippedLate: 0, resyncs: 0, cancelled: 0 };
  private message = "";
  private status: RhythmState["status"] = "idle";
  private currentStep: number | null = null;
  private drumsOn = false;
  private pendingFill: string | null = null;
  private fillParts: Part[] = [];
  private fillWin: { start: number; end: number } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: RhythmDeps) {
    super();
    this.rng = mulberry(deps.seed ?? 0x9e3779b9);
    try { const raw = deps.store?.get(); if (raw) { this.cfg = sanitiseRhythm(JSON.parse(raw).config, sanitisePattern); this.cfg.mode = "off"; /* never start sounding on launch */ } } catch { this.cfg = { ...DEFAULT_RHYTHM }; }
  }

  private now(): number { return this.deps.now ? this.deps.now() : Date.now(); }

  // ───────────── config ─────────────
  config(): RhythmConfig { return this.cfg; }
  setConfig(next: RhythmConfig): void {
    const modeChanged = next.mode !== this.cfg.mode;
    this.cfg = next;
    if (modeChanged) { this.parts = []; this.rebuild(); if (next.mode === "off") this.stopAll(); }
    else this.rebuild();
    this.ensureTimer(); this.touch();
  }
  update(patch: Partial<RhythmConfig>): void { this.setConfig(sanitiseRhythm({ ...this.cfg, ...patch }, sanitisePattern)); this.save(); }
  private save(): void { try { this.deps.store?.set(JSON.stringify({ version: 1, config: this.cfg })); } catch { /* optional */ } }

  // ───────────── pattern library ─────────────
  allPatterns(): Pattern[] { return [...FACTORY_PATTERNS, ...this.cfg.custom]; }
  savePattern(p: Pattern): Pattern | null {
    const clean = sanitisePattern(p); if (!clean) return null;
    const isFactory = FACTORY_PATTERNS.some((f) => f.id === clean.id);
    const stored: Pattern = { ...clean, id: isFactory || !clean.id.startsWith("user.") ? `user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}` : clean.id, factory: false };
    const rest = this.cfg.custom.filter((x) => x.id !== stored.id);
    this.update({ custom: [...rest, stored].slice(-100), patternId: stored.id });
    return stored;
  }
  /** Install a pattern under its own id without selecting it (package import). */
  putPattern(p: unknown): boolean { const c = sanitisePattern(p); if (!c || FACTORY_PATTERNS.some((f) => f.id === c.id)) return false; const stored: Pattern = { ...c, factory: false }; this.update({ custom: [...this.cfg.custom.filter((x) => x.id !== stored.id), stored].slice(-100) }); return true; }
  duplicatePattern(id: string): Pattern | null { const src = patternById(id, this.cfg.custom); return src ? this.savePattern({ ...src, id: "copy", name: `${src.name} (copy)`, steps: src.steps.map((x) => ({ ...x, tones: [...x.tones] })) }) : null; }
  deletePattern(id: string): void { this.update({ custom: this.cfg.custom.filter((p) => p.id !== id), patternId: this.cfg.patternId === id ? "stab-house" : this.cfg.patternId }); }
  exportPattern(id: string): string | null { const p = patternById(id, this.cfg.custom); return p ? JSON.stringify({ format: PATTERN_FORMAT, version: 1, pattern: { ...p, factory: undefined } }, null, 2) : null; }
  importPattern(text: string): { ok: true; pattern: Pattern } | { ok: false; error: string } {
    try {
      const j = JSON.parse(text) as { format?: string; pattern?: unknown };
      if (j.format !== PATTERN_FORMAT) return { ok: false, error: "Not a Performance Keys pattern file" };
      const clean = sanitisePattern(j.pattern); if (!clean) return { ok: false, error: "The pattern is empty or damaged" };
      const saved = this.savePattern({ ...clean, id: "import" }); return saved ? { ok: true, pattern: saved } : { ok: false, error: "Could not save the pattern" };
    } catch { return { ok: false, error: "That is not valid JSON" }; }
  }

  /** Start/stop the internal 15 ms pump. Tests call pump() themselves and never start it. */
  start(): void { this.autoTimer = true; this.ensureTimer(); }
  private autoTimer = false;
  private ensureTimer(): void {
    const need = this.autoTimer && (this.parts.length > 0 || this.queue.length > 0);
    if (need && !this.timer) this.timer = setInterval(() => this.pump(), TICK_MS);
    if (!need && this.timer) { clearInterval(this.timer); this.timer = null; }
  }
  dispose(): void { this.autoTimer = false; if (this.timer) clearInterval(this.timer); this.timer = null; this.stopAll(); }

  // ───────────── input from the keyboard ─────────────
  usesRhythm(): boolean { return this.cfg.mode !== "off"; }
  noteStyle(): { style: RhythmConfig["noteStyle"]; ms: number } { return { style: this.cfg.noteStyle, ms: this.cfg.oneShotMs }; }

  /** A key goes down while a rhythm mode is on. `key` identifies the physical key (for latch toggling). */
  press(key: string, id: number, inNote: number, pitches: number[], velocity: number): void {
    const toggleOff = this.cfg.latch && this.held.length > 0 && this.held.every((h) => !h.down) && this.held.length === 1 && this.held[0]!.key === key;
    if (toggleOff) { this.stopAll(); this.touch(); return; }
    if (this.cfg.latch && this.held.every((h) => !h.down)) this.held = []; // a fresh phrase replaces the latched one
    this.held = this.held.filter((h) => h.key !== key);
    const first = this.held.length === 0;
    this.held.push({ key, id, pitches: [...pitches].sort((a, b) => a - b), vel: velocity, at: this.now(), down: true, inNote });
    if (first && this.cfg.retrigger === "restart") this.parts = [];
    this.rebuild();
    this.ensureTimer(); this.touch();
  }
  release(key: string): void {
    const h = this.held.find((x) => x.key === key);
    if (!h) return;
    if (this.cfg.latch) h.down = false; else this.held = this.held.filter((x) => x !== h);
    this.rebuild(); this.ensureTimer(); this.touch();
  }
  /** Stops the arpeggio/pattern and clears latch. Notes already scheduled finish within their gate, so nothing hangs. */
  stopAll(): void { this.held = []; this.parts = []; this.drumsOn = false; this.pendingFill = null; this.fillParts = []; this.fillWin = null; this.cancelAll("stopped"); this.status = "idle"; this.message = ""; this.currentStep = null; this.ensureTimer(); this.touch(); }
  /** A device was unplugged: forget its keys. */
  releaseDevice(prefix: string): void { const n = this.held.length; this.held = this.held.filter((h) => !h.key.startsWith(prefix)); if (this.held.length !== n) { this.rebuild(); this.ensureTimer(); this.touch(); } }

  // ───────────── parts ─────────────
  private styleFor(inNote: number): string {
    const r = this.cfg.ranges.find((x) => inNote >= x.low && inNote <= x.high);
    return r ? r.styleId : this.cfg.styleId;
  }
  private rebuild(): void {
    const cfg = this.cfg;
    const keep = (key: string) => this.parts.find((p) => p.key === key);
    const want: { key: string; pattern: Pattern; level: number; arp: boolean; drum?: boolean }[] = [];
    const latest = this.held[this.held.length - 1];
    if (latest && cfg.mode !== "off") {
      if (cfg.mode === "arp") want.push({ key: `arp:${cfg.arpMode}:${cfg.arpDivision}:${this.poolSize()}:${cfg.arpOctaves}:${cfg.arpLength}`, pattern: this.arpPattern(), level: 1, arp: true });
      else if (cfg.mode === "pattern") { const p = patternById(cfg.patternId, cfg.custom); if (p) want.push({ key: `pat:${p.id}`, pattern: p, level: 1, arp: false }); }
      else { const st = STYLES.find((s) => s.id === this.styleFor(latest.inNote)); if (st) for (const part of st.parts) { const p = patternById(part.pattern, cfg.custom); if (p) want.push({ key: `acc:${st.id}:${p.id}`, pattern: p, level: part.level, arp: false }); } }
    }
    if (this.drumsOn) {
      const dp = drumPatternById(cfg.drumPattern);
      if (dp) for (const x of drumParts(dp, new Set(cfg.drumLayers))) want.push({ key: x.key, pattern: x.pattern, level: cfg.drumLevel, arp: false, drum: true });
    }
    const next: Part[] = [];
    for (const w of want) {
      const old = keep(w.key) ?? (w.arp ? this.parts.find((p) => p.arp) : undefined);
      next.push(old ? { ...old, key: w.key, pattern: w.pattern, level: w.level, drum: w.drum } : { key: w.key, pattern: w.pattern, level: w.level, k0: Number.NaN, lastIndex: Number.NaN, arp: w.arp, drum: w.drum });
    }
    this.parts = next;
  }
  private poolSize(): number { return this.pool().length; }

  /** Held notes (sorted, or in the order played for the "as played" arpeggio). */
  private pool(): number[] {
    const all = this.held.flatMap((h) => h.pitches.map((p) => ({ p, at: h.id })));
    const uniq = new Map<number, number>(); for (const x of all) if (!uniq.has(x.p)) uniq.set(x.p, x.at);
    const list = [...uniq.entries()];
    return this.cfg.arpMode === "played" && this.cfg.mode === "arp" ? list.sort((a, b) => a[1] - b[1] || a[0] - b[0]).map((x) => x[0]) : list.map((x) => x[0]).sort((a, b) => a - b);
  }
  private arpPattern(): Pattern {
    const c = this.cfg, n = Math.max(1, this.pool().length);
    let seq = arpSequence(c.arpMode, n, c.arpOctaves);
    if (c.arpLength > 0) seq = Array.from({ length: c.arpLength }, (_, i) => seq[i % seq.length]!);
    const steps: PatternStep[] = seq.map((tones, i) => ({ tones, oct: 0, vel: c.arpVelocity === "fixed" ? c.arpFixedVel / 127 : -1, gate: c.arpGate, prob: 1, accent: i === 0, random: c.arpMode === "random" }));
    return { id: "arp", name: "Arpeggio", role: "arp", division: c.arpDivision, swing: c.arpSwing, steps };
  }

  // ───────────── drum machine ─────────────
  isDrums(): boolean { return this.drumsOn; }
  /** Start or stop the drum pattern. It starts on the beat grid, and stops when switched off (notes already scheduled finish). */
  setDrums(on: boolean): void { if (this.drumsOn === on) return; this.drumsOn = on; if (!on) { this.pendingFill = null; this.fillParts = []; this.fillWin = null; } this.rebuild(); this.ensureTimer(); this.touch(); }
  toggleDrums(): void { this.setDrums(!this.drumsOn); }
  /** Play a one-bar fill at the next bar line, replacing the groove for that bar. Needs the drums to be running. */
  fill(id: string): boolean { const p = drumPatternById(id); if (!p || !p.fill || !this.drumsOn || this.pendingFill || this.fillWin) return false; this.pendingFill = id; this.ensureTimer(); this.touch(); return true; }
  toggleLayer(layer: string): void { const set = new Set(this.cfg.drumLayers); if (set.has(layer)) set.delete(layer); else set.add(layer); this.update({ drumLayers: [...set] }); }

  // ───────────── quantised single notes ─────────────
  /** Queue a direct note for the next boundary. Returns null if it should simply play now (no usable beat clock or no quantise). */
  queueNote(label: string, fire: (delayMs: number) => void, dropped?: (reason: string) => void): number | null {
    if (this.cfg.quantise === "off" || this.queue.length >= MAX_QUEUE) return null;
    const r = this.read(this.now());
    if (!this.usable(r)) return null;
    const unit = this.cfg.quantise as Exclude<QuantUnit, "off">;
    const size = QUANT_BEATS[unit];
    const target = this.nextBoundary(r.beats!, size);
    if (!this.last || !this.usable(this.last.r)) this.last = { now: this.now(), r };
    const item: Queued = { id: ++this.seq, label, unit, target, fire, dropped };
    this.queue.push(item);
    this.ensureTimer(); this.touch();
    return item.id;
  }
  cancel(id: number): boolean {
    const i = this.queue.findIndex((q) => q.id === id);
    if (i < 0) return false;
    this.queue.splice(i, 1); this.stats.cancelled++; this.ensureTimer(); this.touch();
    return true;
  }
  cancelAll(reason: string): void {
    const q = this.queue; this.queue = [];
    for (const i of q) { this.stats.cancelled++; try { i.dropped?.(reason); } catch { /* ignore */ } }
    if (q.length) this.touch();
  }

  // ───────────── the clock ─────────────
  private usable(r: ClockReading): boolean { return r.beats !== null && r.bpm !== null && r.bpm > 20 && r.bpm < 400 && r.playing && r.reliable && Number.isFinite(r.beats); }
  private nextBoundary(beats: number, size: number): number { const k = Math.floor(beats / size + 1e-9) + 1; return k * size; }

  private read(now: number): ClockReading {
    if (this.cfg.tempoSource === "manual") return this.free(now);
    let r: ClockReading;
    try { r = this.deps.clock(); } catch { r = { beats: null, bpm: null, playing: false, reliable: false, deck: null }; }
    if (!this.usable(r) && this.cfg.onNoGrid === "free-run") return this.free(now);
    return r;
  }
  private free(now: number): ClockReading {
    if (this.freeT0 === null) this.freeT0 = now;
    return { beats: ((now - this.freeT0) * this.cfg.manualBpm) / 60000, bpm: this.cfg.manualBpm, playing: true, reliable: true, deck: -1 };
  }

  /** Run one scheduling pass. Called every ~15 ms by the pump timer (or directly by tests). */
  pump(): void {
    const now = this.now();
    const r = this.read(now);
    const ok = this.usable(r);
    const prev = this.last;
    this.last = { now, r };

    if (!ok) {
      if (this.queue.length) this.cancelAll("no-clock");
      if (this.parts.length) { this.status = "paused"; this.message = !r.playing ? "Paused: the followed deck is not playing" : !r.reliable ? "Paused: the beat grid is not reliable" : "Paused: no tempo available"; }
      else this.status = "idle";
      this.markUnarmed();
      return;
    }
    const beats = r.beats!, bpm = r.bpm!, msPerBeat = 60000 / bpm;

    // Discontinuity: seek, loop wrap, deck change, resume after a stop, or a beat-grid correction.
    if (prev && this.usable(prev.r)) {
      const expected = prev.r.beats! + ((now - prev.now) / 60000) * ((prev.r.bpm! + bpm) / 2);
      if (prev.r.deck !== r.deck || Math.abs(beats - expected) > RESYNC_BEATS) this.resync(beats);
    } else if (prev) this.resync(beats);

    // Queued single notes: fire when inside the lookahead window.
    if (this.queue.length) {
      const due: Queued[] = [], rest: Queued[] = [];
      for (const q of this.queue) ((q.target - beats) * msPerBeat <= LOOKAHEAD_MS ? due : rest).push(q);
      this.queue = rest;
      for (const q of due) { try { q.fire(Math.max(0, (q.target - beats) * msPerBeat)); this.stats.fired++; } catch (e) { this.deps.warn?.(`Quantised note failed: ${String(e)}`); } }
      if (due.length) this.touch();
    }

    // A pending fill takes over at the next bar line.
    if (this.pendingFill && !this.fillWin) {
      const fp = drumPatternById(this.pendingFill);
      if (fp) {
        const start = this.nextBoundary(beats, 4); this.fillWin = { start, end: start + 4 };
        this.fillParts = drumParts(fp, new Set(LAYERS.map((l) => l.id))).map((x) => ({ key: `fill:${x.key}`, pattern: x.pattern, level: this.cfg.drumLevel, k0: Math.ceil(start / 0.25 - 1e-9), lastIndex: Math.ceil(start / 0.25 - 1e-9) - 1, arp: false, drum: true, fill: true }));
      }
      this.pendingFill = null;
    }
    if (this.fillWin && beats > this.fillWin.end + 0.25) { this.fillParts = []; this.fillWin = null; this.touch(); }

    // Patterns and arpeggios.
    const windowEnd = beats + LOOKAHEAD_MS / msPerBeat;
    let fired = false;
    for (const part of [...this.parts, ...this.fillParts]) {
      const stepBeats = DIVISION_BEATS[part.pattern.division];
      if (!Number.isFinite(part.k0)) this.arm(part, beats, stepBeats);
      const swing = clamp(part.pattern.swing + this.cfg.swing, 0, 1);
      const timeOf = (idx: number) => idx * stepBeats + ((idx - part.k0) % 2 !== 0 ? (swing * stepBeats) / 3 : 0);
      let guard = 0;
      while (guard++ < MAX_STEPS_PER_PUMP) {
        const idx = part.lastIndex + 1, t = timeOf(idx);
        if (t >= windowEnd) break;
        part.lastIndex = idx;
        if ((t - beats) * msPerBeat < -LATE_MS) { this.stats.skippedLate++; continue; } // a late step is skipped, never played in a burst
        if (part.drum && !part.fill && this.fillWin && t >= this.fillWin.start - 1e-6 && t < this.fillWin.end) continue; // the fill replaces the groove for its bar
        if (part.fill && this.fillWin && t >= this.fillWin.end - 1e-6) continue;
        if (this.fire(part, idx, t, beats, msPerBeat)) fired = true;
      }
    }
    if (this.parts.length) {
      const p0 = this.parts[0]!;
      const st = Math.max(0, p0.lastIndex - p0.k0);
      this.currentStep = Number.isFinite(st) ? st % p0.pattern.steps.length : null;
      this.status = "running"; this.message = "";
    }
    if (fired || this.parts.length) this.touchLazy();
    this.ensureTimer();
  }

  private arm(part: Part, beats: number, stepBeats: number): void {
    const startBeat = this.cfg.startAt === "bar" ? this.nextBoundary(beats, 4) : this.cfg.startAt === "beat" ? this.nextBoundary(beats, 1) : this.nextBoundary(beats, stepBeats);
    part.k0 = Math.ceil(startBeat / stepBeats - 1e-9);
    part.lastIndex = part.k0 - 1;
  }
  private markUnarmed(): void { for (const p of [...this.parts, ...this.fillParts]) { p.k0 = Number.NaN; p.lastIndex = Number.NaN; } }
  private resync(beats: number): void {
    this.stats.resyncs++;
    this.fillParts = []; this.fillWin = null; // a fill is tied to one bar line; after a jump it is simply over
    for (const p of this.parts) { const sb = DIVISION_BEATS[p.pattern.division]; const next = Math.ceil(beats / sb - 1e-9); if (!Number.isFinite(p.k0)) { this.arm(p, beats, sb); continue; } p.lastIndex = next - 1; }
    for (const q of this.queue) q.target = this.nextBoundary(beats, QUANT_BEATS[q.unit]);
  }

  /** Play one pattern step. Returns true when something was scheduled. */
  private fire(part: Part, idx: number, t: number, beats: number, msPerBeat: number): boolean {
    const pat = part.pattern, step = pat.steps[(((idx - part.k0) % pat.steps.length) + pat.steps.length) % pat.steps.length]!;
    if (step.rest) return false;
    if (step.prob < 1 && this.rng() > step.prob) return false;
    const pool = this.pool();
    const hold = this.held[this.held.length - 1];
    if (!part.drum && (!pool.length || !hold)) return false;
    const pitches = part.drum && step.pitch !== undefined ? [step.pitch] : this.stepPitches(part, step, pool);
    if (!pitches.length) return false;
    const h = this.cfg.humanise;
    const baseVel = step.vel >= 0 ? step.vel : (hold?.vel ?? 100) / 127;
    let vel = baseVel * part.level * (step.accent ? 1.12 : 1);
    if (h > 0) vel *= 1 + (this.rng() - 0.5) * 0.3 * h;
    const velocity = clamp(Math.round(vel * 127), 1, 127);
    const jitter = h > 0 ? (this.rng() - 0.5) * 24 * h : 0;
    const delayMs = Math.max(0, (t - beats) * msPerBeat + jitter);
    const durMs = Math.max(20, step.gate * DIVISION_BEATS[pat.division] * msPerBeat * this.cfg.gateScale);
    try { this.deps.play({ ...(part.drum ? { target: "drums" as const } : {}), pitches, velocity, delayMs, durMs, tag: part.key }); this.stats.fired++; return true; } catch (e) { this.deps.warn?.(`Pattern note failed: ${String(e)}`); return false; }
  }

  private stepPitches(part: Part, step: PatternStep, pool: number[]): number[] {
    const role = part.pattern.role;
    if (role === "bass") {
      const root = pc(pool[0]!);
      return [clamp(pitchAtOrAbove(root, 28) + 12 * (step.oct + 2), 12, 72)];
    }
    // Chord parts leave out a separate bass note (one that sits more than an octave under the rest).
    let chord = pool;
    if (role !== "arp" && chord.length >= 3 && chord[1]! - chord[0]! >= 12) chord = chord.slice(1);
    const idxs = step.random ? [Math.floor(this.rng() * Math.max(1, chord.length * Math.max(1, this.cfg.arpOctaves)))] : step.tones;
    return [...new Set(idxs.map((i) => clamp(toneToPitch(chord, i, step.oct), 0, 127)))];
  }

  /** Beat within the bar (1–4) from the followed deck's clock, for display only. Null when there is no usable clock. Reads, never moves, a deck. */
  beatInBar(): number | null {
    try { const r = this.deps.clock(); if (!this.usable(r)) return null; return (((Math.floor(r.beats!) % 4) + 4) % 4) + 1; } catch { return null; }
  }

  // ───────────── state ─────────────
  state(): RhythmState {
    const r = this.last?.r ?? null, bpm = r?.bpm ?? null, msPerBeat = bpm ? 60000 / bpm : 0, beats = r?.beats ?? null;
    const queued = this.queue.map((q) => { const away = beats === null ? 0 : Math.max(0, q.target - beats); return { id: q.id, label: q.label, unit: q.unit, beatsAway: away, msAway: away * msPerBeat }; });
    const waiting = this.parts.length > 0 && this.status === "running" && this.parts.some((p) => !Number.isFinite(p.k0));
    return {
      config: this.cfg, running: this.parts.length > 0, status: this.parts.length === 0 ? "idle" : waiting ? "waiting" : this.status, message: this.parts.length === 0 ? "" : this.message, queued,
      held: this.pool(), drums: { on: this.drumsOn, pattern: this.cfg.drumPattern, fillPending: this.pendingFill, fillActive: this.fillWin !== null }, bpm, step: this.currentStep, stats: { ...this.stats },
    };
  }
  private lastTouch = 0;
  private touchLazy(): void { const n = this.now(); if (n - this.lastTouch > 120) { this.lastTouch = n; this.touch(); } }
  private touch(): void { this.emit("change", this.state()); }
}
