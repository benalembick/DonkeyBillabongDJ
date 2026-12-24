/**
 * Live laser performance (LS6). Trigger effects from pads or the screen, over or instead of a timeline show, and record the performance
 * into an editable show.
 *
 * Model
 *  - 16 SLOTS, each holds an effect id (a preset or a user effect). A trigger is HOLD (active while held) or LATCH (toggle).
 *  - Triggers start immediately or QUANTISED to the next beat / bar of the master clock (when one exists; otherwise immediately).
 *  - The newest active trigger wins (effects are never merged). BLACKOUT (hold or latch) overrides everything. STOP ALL clears all.
 *  - OVERRIDE: while anything is active it replaces the timeline; releasing returns to the timeline (`overriding` is false again).
 *  - RECORD: every activation becomes a segment; `toShow()` makes an editable show with one clip per segment (time unit, so it replays exactly).
 *
 * Hard rules: nothing in this module arms or enables output. PHYSICAL output is a separate switch that only the on-screen UI sets
 * (`setPhysical`) — pad actions are REQUESTS: they always drive the virtual path, and reach the real lasers only while that switch is on
 * and Lighting output is armed (the LaserLiveDriver / DMX gate decide the rest). Reconnecting a controller or switching profile never
 * changes that switch.
 */
import { Emitter } from "../core/events";
import { evaluateEffect, type EvalState } from "./effects/evaluator";
import type { EffectDoc } from "./effects/model";
import { makeClip, withClip } from "./show/timeline";
import { newShow, type ShowDoc } from "./show/model";

export const SLOT_COUNT = 16;
export type Quantise = "off" | "beat" | "bar";
export type TriggerMode = "hold" | "latch";

export interface PerfDeps {
  effect(id: string): EffectDoc | null;
  /** Monotonic seconds. */
  now(): number;
  /** Master clock for quantising, or null. `beat` is fractional beats since the master's first downbeat. */
  clock(): { bpm: number; beat: number } | null;
  /** Receives the state to show (null = nothing active → timeline / dark). Called on every tick while running. */
  output(st: EvalState | null, physical: boolean): void;
  load(): { slots?: (string | null)[]; quantise?: Quantise } | null;
  save(v: { slots: (string | null)[]; quantise: Quantise }): void;
}

interface Active { slot: number; effectId: string; mode: TriggerMode; startAt: number; startBeat: number; bpm: number | null; held: boolean }
export interface Segment { effectId: string; start: number; end: number | null }
export interface PerfStatus {
  slots: (string | null)[];
  active: number[];
  pending: number[];
  blackout: boolean;
  overriding: boolean;
  physical: boolean;
  quantise: Quantise;
  recording: boolean;
  recorded: number;
}

export class LaserPerformance extends Emitter<{ change: void }> {
  private slots: (string | null)[] = new Array(SLOT_COUNT).fill(null);
  private quantise: Quantise = "off";
  private active: Active[] = [];
  private pending: { slot: number; mode: TriggerMode; at: number; atBeat: number; held: boolean }[] = [];
  private blackHold = false;
  private blackLatch = false;
  private physical = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private rec: { t0: number; segments: Segment[]; open: Map<number, Segment> } | null = null;
  private lastRec: Segment[] = [];
  constructor(private readonly deps: PerfDeps, private readonly tickMs = 40) {
    super();
    const s = deps.load();
    if (s?.slots) this.slots = Array.from({ length: SLOT_COUNT }, (_, i) => (typeof s.slots?.[i] === "string" ? (s.slots[i] as string) : null));
    if (s?.quantise === "beat" || s?.quantise === "bar") this.quantise = s.quantise;
  }

  // ───── configuration ─────
  assign(slot: number, effectId: string | null): void {
    if (slot < 0 || slot >= SLOT_COUNT) return;
    this.slots[slot] = effectId;
    this.persist(); this.emit("change", undefined);
  }
  slotEffect(slot: number): string | null { return this.slots[slot] ?? null; }
  setQuantise(q: Quantise): void { this.quantise = q; this.persist(); this.emit("change", undefined); }
  private persist(): void { this.deps.save({ slots: [...this.slots], quantise: this.quantise }); }

  /** The ONLY way output reaches the real lasers from here. Set by the on-screen UI; pads can never call it. */
  setPhysical(on: boolean): void { this.physical = on; if (!on) this.deps.output(null, true); this.emit("change", undefined); }

  // ───── triggers (pads and screen) ─────
  /** Press a slot. HOLD: active until `release`. LATCH: toggles. Returns false when the slot is empty / unknown. */
  trigger(slot: number, mode: TriggerMode = "hold"): boolean {
    const id = this.slots[slot];
    if (!id || !this.deps.effect(id)) return false;
    if (mode === "latch") {
      const i = this.active.findIndex((a) => a.slot === slot && a.mode === "latch");
      if (i >= 0) { this.end(this.active[i]); this.active.splice(i, 1); this.changed(); return true; }
    }
    const q = this.nextBoundary();
    if (q) this.pending.push({ slot, mode, at: q.at, atBeat: q.beat, held: true });
    else this.begin(slot, mode, this.deps.now(), this.deps.clock());
    this.changed();
    return true;
  }
  release(slot: number): void {
    for (const p of this.pending) if (p.slot === slot && p.mode === "hold") p.held = false;
    this.pending = this.pending.filter((p) => p.mode === "latch" || p.held);
    for (let i = this.active.length - 1; i >= 0; i--) if (this.active[i].slot === slot && this.active[i].mode === "hold") { this.end(this.active[i]); this.active.splice(i, 1); }
    this.changed();
  }
  /** A controller went away: end everything it was HOLDING (latched triggers and the physical switch are untouched). */
  releaseHolds(): void {
    for (let i = this.active.length - 1; i >= 0; i--) if (this.active[i].mode === "hold") { this.end(this.active[i]); this.active.splice(i, 1); }
    this.pending = this.pending.filter((p) => p.mode === "latch");
    this.blackHold = false; this.changed();
  }
  /** Blackout: hold (momentary) or latch (toggle). */
  blackout(on: boolean, latch = false): void { if (latch) this.blackLatch = on; else this.blackHold = on; this.changed(); }
  toggleBlackout(): void { this.blackLatch = !this.blackLatch; this.changed(); }
  stopAll(): void { for (const a of this.active) this.end(a); this.active = []; this.pending = []; this.blackHold = false; this.blackLatch = false; this.changed(); }

  // ───── evaluation / output ─────
  private nextBoundary(): { at: number; beat: number } | null {
    if (this.quantise === "off") return null;
    const c = this.deps.clock();
    if (!c || !(c.bpm > 0)) return null;
    const unit = this.quantise === "bar" ? 4 : 1;
    const nextBeat = Math.ceil(c.beat / unit - 1e-9) * unit;
    const wait = Math.max(0, nextBeat - c.beat) * 60 / c.bpm;
    return { at: this.deps.now() + wait, beat: nextBeat };
  }
  private begin(slot: number, mode: TriggerMode, at: number, clock: { bpm: number; beat: number } | null, startBeat?: number): void {
    const effectId = this.slots[slot]; if (!effectId) return;
    this.active = this.active.filter((a) => !(a.slot === slot)); // re-triggering restarts the slot
    this.active.push({ slot, effectId, mode, startAt: at, startBeat: startBeat ?? clock?.beat ?? 0, bpm: clock?.bpm ?? null, held: true });
    if (this.rec) { const seg: Segment = { effectId, start: at - this.rec.t0, end: null }; this.rec.segments.push(seg); this.rec.open.set(slot, seg); }
  }
  private end(a: Active): void {
    const seg = this.rec?.open.get(a.slot);
    if (seg && this.rec) { seg.end = this.deps.now() - this.rec.t0; this.rec.open.delete(a.slot); }
  }

  /** What the lasers should show now: null when nothing is active (timeline / dark takes over). */
  current(now = this.deps.now()): EvalState | null {
    this.promote(now);
    if (this.blackHold || this.blackLatch) return this.dark();
    const top = this.active[this.active.length - 1];
    if (!top) return null;
    const e = this.deps.effect(top.effectId); if (!e) return null;
    const c = this.deps.clock();
    const bpm = c?.bpm ?? top.bpm ?? e.previewBpm;
    return evaluateEffect(e, { seconds: Math.max(0, now - top.startAt), beat: c ? Math.max(0, c.beat - top.startBeat) : undefined, bpm });
  }
  private dark(): EvalState {
    return { params: { pattern: "", colour: "#000000", rotation: 0, flipH: false, flipV: false, posH: 0, posV: 0, size: 0.8, zoom: 0.5, patternAnim: 1, blackout: true } as EvalState["params"], pattern: null, activeLayers: [], warnings: [], local: 0, phase: 0, beat: 0 };
  }
  private promote(now: number): void {
    if (!this.pending.length) return;
    const due = this.pending.filter((p) => now >= p.at - 1e-6);
    if (!due.length) return;
    this.pending = this.pending.filter((p) => !due.includes(p));
    for (const p of due) {
      if (p.mode === "hold" && !p.held) continue;
      const c = this.deps.clock();
      this.begin(p.slot, p.mode, p.at, c ? { bpm: c.bpm, beat: p.atBeat } : null, p.atBeat);
    }
    this.emit("change", undefined);
  }

  /** Called by the driver loop (and tests). Pushes the current state to the output. */
  tick(): void {
    const st = this.current();
    this.deps.output(st, this.physical);
  }
  private changed(): void {
    this.emit("change", undefined);
    const running = this.active.length > 0 || this.pending.length > 0 || this.blackHold || this.blackLatch;
    if (running && !this.timer) this.timer = setInterval(() => this.tick(), this.tickMs);
    if (!running && this.timer) { clearInterval(this.timer); this.timer = null; this.deps.output(null, this.physical); }
    if (running) this.tick();
  }
  dispose(): void { if (this.timer) clearInterval(this.timer); this.timer = null; this.stopAll(); }

  // ───── recording ─────
  startRecording(): void { this.rec = { t0: this.deps.now(), segments: [], open: new Map() }; this.lastRec = []; for (const a of this.active) { const seg: Segment = { effectId: a.effectId, start: 0, end: null }; this.rec.segments.push(seg); this.rec.open.set(a.slot, seg); } this.emit("change", undefined); }
  stopRecording(): Segment[] {
    if (!this.rec) return this.lastRec;
    const dur = this.deps.now() - this.rec.t0;
    for (const s of this.rec.segments) if (s.end === null) s.end = dur;
    this.lastRec = this.rec.segments.filter((s) => (s.end ?? 0) - s.start >= 0.05);
    this.rec = null; this.emit("change", undefined);
    return this.lastRec;
  }
  get recording(): boolean { return this.rec !== null; }
  /** The last recording as an editable show: one lane, one time-unit clip per segment (overlaps go to extra lanes so nothing is lost). */
  toShow(id: string, name: string, bpm: number | null, now: number): ShowDoc | null {
    const segs = this.lastRec; if (!segs.length) return null;
    let show = newShow(id, now, name); if (bpm && bpm > 0) show.tempo = { bpm, firstBeat: 0, source: "manual-bpm" };
    const laneEnd: number[] = [];
    for (const [i, s] of [...segs].sort((a, b) => a.start - b.start).entries()) {
      const eff = this.deps.effect(s.effectId); if (!eff) continue;
      let lane = laneEnd.findIndex((e) => e <= s.start + 1e-6);
      if (lane < 0) { lane = laneEnd.length; laneEnd.push(0); if (lane > 0) show.lanes.push({ id: `lane${lane + 1}`, name: `Lane ${lane + 1}`, target: "all", muted: false }); }
      const dur = Math.max(0.05, (s.end ?? s.start) - s.start); laneEnd[lane] = s.start + dur;
      const clip = makeClip(show, eff, show.lanes[lane].id, s.start, { durationSec: dur, unit: "time", now: now + i });
      show = withClip(show, { ...clip, id: `rec${i}`, loop: "loop" });
    }
    return show;
  }

  status(): PerfStatus {
    return { slots: [...this.slots], active: this.active.map((a) => a.slot), pending: this.pending.map((p) => p.slot), blackout: this.blackHold || this.blackLatch, overriding: this.active.length > 0 || this.blackHold || this.blackLatch, physical: this.physical, quantise: this.quantise, recording: this.rec !== null, recorded: this.lastRec.length };
  }
}
