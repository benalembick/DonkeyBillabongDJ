/**
 * Musical energy and events (Phase L3). Deterministic, explainable rules over the shared analysis frame —
 * not a trained model.
 *
 * Energy: a weighted mix of loudness, bass, onset density and spectral brightness, each RELATIVE to the source's
 * own recent range (BandAnalyser auto-gain), so a quiet and a loud mix both span the scale. States use hysteresis
 * and a minimum dwell, so the lights don't flicker between two states on a borderline passage.
 *
 * Events, in order of trust:
 *   1. known structure (user-confirmed sections, then analysed sections) — anticipated before they happen;
 *   2. live inference from sustained energy / bass changes — reported as "detected" AFTER they happen, with a
 *      confidence, a threshold and a cooldown. A single loud transient never qualifies.
 */
import { ENERGY_STATES, type EnergyFrame, type EnergyLevel, type MusicEvent, type MusicEventType, type StructureFrame, type TimingFrame } from "./types";
import { coef } from "./spectrum";

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
/** Lower edges of each energy state (ambient starts at 0). */
export const ENERGY_THRESHOLDS: Record<EnergyLevel, number> = { ambient: 0, low: 0.18, medium: 0.38, high: 0.6, peak: 0.8 };

export interface EnergyInputs {
  signal: boolean;
  /** 0..1 normalised loudness. */
  level: number;
  /** 0..1 bass (sub + bass bands). */
  bass: number;
  /** Onsets per second. */
  onsetRate: number;
  /** 0..1. */
  brightness: number;
  /** 0..1 audible drum stem level when separated stems exist (replaces part of the onset term). */
  drums: number | null;
  /** Phase L5: absolute evidence (when given, it replaces the auto-gained level / bass in the energy mix). */
  levelRel?: number;
  bassPresence?: number;
}

/** Energy 0..1 from the inputs (pure — also used by tests and the dashboard's explanation). */
export function energyOf(i: EnergyInputs): number {
  if (!i.signal) return 0;
  const onsets = clamp01(i.onsetRate / 4); // 4+ onsets/s (16ths at 120 BPM… quarter kicks ≈ 2/s) reads as full
  const rhythm = i.drums !== null ? 0.5 * onsets + 0.5 * clamp01(i.drums) : onsets;
  // Phase L5: loudness and bass against the track's own long-term level (not the fast automatic gain), so a breakdown
  // reads as lower energy within a bar or two instead of being re-normalised back up.
  const level = i.levelRel !== undefined ? 0.5 * clamp01(i.levelRel) + 0.5 * clamp01(i.level) : clamp01(i.level);
  const bass = i.bassPresence !== undefined ? clamp01(i.bassPresence) : clamp01(i.bass);
  return clamp01(0.42 * level + 0.26 * bass + 0.22 * rhythm + 0.1 * clamp01(i.brightness));
}

/** The state a value belongs to, keeping `current` unless the value is clearly (hysteresis) past an edge. */
export function classifyEnergy(v: number, current: EnergyLevel | null, hysteresis: number): EnergyLevel {
  const plain = [...ENERGY_STATES].reverse().find((s) => v >= ENERGY_THRESHOLDS[s]) ?? "ambient";
  if (!current || plain === current) return plain;
  const ci = ENERGY_STATES.indexOf(current);
  const pi = ENERGY_STATES.indexOf(plain);
  // Up: must exceed the next state's edge by the hysteresis; down: must fall below the current edge by it.
  if (pi > ci) return v >= ENERGY_THRESHOLDS[ENERGY_STATES[ci + 1]] + hysteresis ? plain : current;
  return v < ENERGY_THRESHOLDS[current] - hysteresis ? plain : current;
}

export class EnergyTracker {
  private smoothed = 0;
  private fast = 0;
  private mid = 0;
  private slow = 0;
  private stateNow: EnergyLevel = "ambient";
  private stateSince = 0;
  /** Candidate state and how long it has been wanted (a new state must persist before it takes over). */
  private pending: EnergyLevel | null = null;
  private pendingFor = 0;
  private t = 0;
  private signalFor = 0;
  frame: EnergyFrame = { instant: 0, smoothed: 0, trendShort: 0, trendLong: 0, level: "ambient", trend: "steady", confidence: 0, track: null };

  reset(): void {
    this.smoothed = this.fast = this.mid = this.slow = 0;
    this.stateNow = "ambient";
    this.stateSince = this.t;
    this.pending = null;
    this.pendingFor = 0;
    this.signalFor = 0;
  }

  update(i: EnergyInputs, dtS: number, opts: { hysteresis: number; dwellS: number; bias: number; track: number | null }): EnergyFrame {
    this.t += dtS;
    const instant = clamp01(energyOf(i) + opts.bias);
    this.smoothed += (instant - this.smoothed) * coef(1000, dtS);
    this.fast += (instant - this.fast) * coef(2000, dtS);
    this.mid += (instant - this.mid) * coef(6000, dtS);
    this.slow += (instant - this.slow) * coef(20000, dtS);
    this.signalFor = i.signal ? this.signalFor + dtS : 0;
    const trendShort = Math.max(-1, Math.min(1, (this.fast - this.mid) * 2));
    const trendLong = Math.max(-1, Math.min(1, (this.mid - this.slow) * 2));
    // Dwell: a state lasts at least dwellS, and a new one must be wanted for half that (≥ 1 s) — a brief dip or
    // burst never changes the state (no flapping).
    const want = classifyEnergy(this.smoothed, this.stateNow, opts.hysteresis);
    if (want === this.stateNow) {
      this.pending = null;
      this.pendingFor = 0;
    } else {
      this.pendingFor = want === this.pending ? this.pendingFor + dtS : dtS;
      this.pending = want;
      if (this.t - this.stateSince >= opts.dwellS && this.pendingFor >= Math.max(1, opts.dwellS / 2)) {
        this.stateNow = want;
        this.stateSince = this.t;
        this.pending = null;
        this.pendingFor = 0;
      }
    }
    const trend = trendShort > 0.06 && trendLong >= -0.02 ? "building" : trendShort < -0.06 ? "falling" : "steady";
    this.frame = {
      instant,
      smoothed: this.smoothed,
      trendShort,
      trendLong,
      level: this.stateNow,
      trend,
      confidence: i.signal ? Math.min(0.9, (this.signalFor / 8) * 0.9) : 0,
      track: opts.track,
    };
    return this.frame;
  }
}

export interface EventSettings {
  /** Minimum confidence for an inferred event (0..1). Below it a live guess is only a candidate. */
  confidence: number;
  /** Seconds before the same event type can fire again. */
  cooldownS: number;
}

/**
 * Phase L5: absolute evidence for live inference (BandAnalyser), kept apart from the auto-gained levels.
 * Absent (older callers / tests) → `bass` is used as presence with fixed thresholds.
 */
export interface EventEvidence {
  /** 0..1 bass presence against the track's long-term bass level (not auto-gained). */
  bassPresence: number;
  bassPresent: boolean;
  /** 0..1 overall level against its long-term level. */
  levelRel: number;
  /** Onsets per second. */
  onsetRate: number;
  /** 0..1 smoothed spectral change. */
  flux: number;
  /** Silence gate closed. */
  silent: boolean;
  /** Smoothed absolute level (dBFS, ~1 s). Builds are a rise in real level, not in auto-gained level. */
  levelDb?: number;
  /** dB the low end sits above its own long-term average right now (a "bass surge"), 0 when not present. */
  lowRiseDb?: number;
  /** Smoothed absolute 4–12 kHz level (dBFS): hats, risers and rolls rising are a build cue. */
  hfDb?: number;
}

/** Absolute-level history for build detection: one sample per ¼ s, 16 s, fixed size (no unbounded growth). */
const HIST_N = 64;
const HIST_S = 0.25;

/**
 * Builds, drops, breakdowns, recoveries and phrase transitions. Known structure is preferred: while the playing
 * track has user or analysed sections, live inference of drops / breakdowns is OFF (it would only add guesses).
 *
 * Phase L5 live inference (all after the fact, labelled "detected", tier "inferred"):
 *   • it works on ABSOLUTE evidence — bass presence against the track's own long-term bass level, the overall level
 *     against its long-term level, onset density and spectral change — never on the auto-gained band level alone;
 *   • conditions must persist (minimum durations in bars), states use hysteresis, every type has a cooldown;
 *   • nothing is inferred until the signal has been stable for 4 bars (no "build" because music started), and the
 *     state is reset by a timing discontinuity (seek / track change) or 3 s of silence;
 *   • a rule that holds with confidence below the threshold yields a CANDIDATE (reported, never acted on).
 */
export class EventDetector {
  private t = 0;
  private lastFired = new Map<MusicEventType, number>();
  private lastSectionKey: string | null = null;
  private announced = new Set<string>();
  // live inference state
  private signalFor = 0;
  private silentFor = 0;
  private bassOnFor = 0;
  private bassOffFor = 0;
  /** Length (s) of the last bass-less stretch, and when it ended (bass came back), or -inf. */
  private lastGap = 0;
  private gapEndedAt = -Infinity;
  /** A full passage (bass + rhythm) lasted ≥ 4 bars since the last breakdown. */
  private hadFull = false;
  private fullFor = 0;
  private inBreakdown = false;
  private risingFor = 0;
  private buildArmed = true;
  private levelAtGapStart = 0;
  private hist = new Float64Array(HIST_N).fill(NaN);
  private hfHist = new Float64Array(HIST_N).fill(NaN);
  private histAt = 0;
  private histT = 0;
  private surgeFor = 0;
  /** When a drop (fired or below threshold) was last recognised. */
  private dropSeenAt = -Infinity;
  /** Candidates raised by the last update (below the confidence threshold). */
  candidates: MusicEvent[] = [];

  reset(): void {
    this.lastFired.clear();
    this.lastSectionKey = null;
    this.announced.clear();
    this.resetLive();
  }

  private resetLive(): void {
    this.signalFor = this.silentFor = this.bassOnFor = this.bassOffFor = this.lastGap = this.fullFor = this.risingFor = 0;
    this.gapEndedAt = -Infinity;
    this.hadFull = this.inBreakdown = false;
    this.buildArmed = true;
    this.hist.fill(NaN);
    this.hfHist.fill(NaN);
    this.histT = 0;
    this.surgeFor = 0;
    this.dropSeenAt = -Infinity;
  }

  /** Absolute level (or high-frequency level) `secondsAgo` (NaN if not known). */
  private levelAgo(secondsAgo: number, h = this.hist): number {
    const k = Math.round(secondsAgo / HIST_S);
    if (k >= HIST_N) return NaN;
    return h[(this.histAt - 1 - k + HIST_N * 2) % HIST_N];
  }

  private ready(type: MusicEventType, cooldownS: number): boolean {
    const last = this.lastFired.get(type);
    return last === undefined || this.t - last >= cooldownS;
  }

  update(o: { dtS: number; now: number; energy: EnergyFrame; bass: number; signal: boolean; structure: StructureFrame; timing: TimingFrame; settings: EventSettings; evidence?: EventEvidence }): MusicEvent[] {
    this.t += o.dtS;
    const out: MusicEvent[] = [];
    this.candidates = [];
    /** Fire if confident and off cooldown; otherwise report a candidate (never acted on). Returns true if fired. */
    const live = (e: Omit<MusicEvent, "at" | "timing" | "source" | "tier">, cooldown = o.settings.cooldownS): boolean => {
      if (!this.ready(e.type, cooldown)) return false;
      if (e.confidence < o.settings.confidence) {
        this.candidates.push({ ...e, timing: "detected", source: "inferred", tier: "candidate", at: o.now, detail: `${e.detail} — low confidence, not acted on` });
        return false;
      }
      this.lastFired.set(e.type, this.t);
      out.push({ ...e, timing: "detected", source: "inferred", tier: "inferred", at: o.now });
      return true;
    };
    const fireKnown = (e: Omit<MusicEvent, "at">, cooldown: number) => {
      if (!this.ready(e.type, cooldown)) return;
      this.lastFired.set(e.type, this.t);
      out.push({ ...e, at: o.now });
    };
    const barS = o.timing.bpm ? (4 * 60) / o.timing.bpm : 2;
    // 1) Known structure: entering a section, and anticipation of the next one.
    const cur = o.structure.current;
    const known = !!cur && (cur.source === "user" || cur.source === "analysed");
    if (known && cur) {
      const key = `${o.structure.deck}:${cur.label}:${cur.start}`;
      if (key !== this.lastSectionKey) {
        this.lastSectionKey = key;
        if (cur.label === "drop" || cur.label === "breakdown" || cur.label === "build") fireKnown({ type: cur.label, timing: "at", source: cur.source, tier: cur.source === "user" ? "confirmed" : "analysed", confidence: cur.confidence, detail: `${cur.source === "user" ? "Confirmed" : "Analysed"} ${cur.label} section starts` }, 4);
        if (cur.label !== "breakdown") this.inBreakdown = false;
      }
      const nx = o.structure.next;
      if (nx && o.structure.barsToNext !== null && o.structure.barsToNext <= 8 && (nx.label === "drop" || nx.label === "breakdown")) {
        const ak = `${o.structure.deck}:${nx.label}:${nx.start}`;
        if (!this.announced.has(ak) && nx.confidence >= o.settings.confidence) {
          this.announced.add(ak);
          out.push({ type: nx.label === "drop" ? "build" : "breakdown", timing: "anticipated", source: nx.source, tier: "anticipated", confidence: nx.confidence, at: o.now, inBars: Math.round(o.structure.barsToNext), detail: `${nx.label === "drop" ? "Drop" : "Breakdown"} expected in ${Math.max(1, Math.round(o.structure.barsToNext))} bar(s) (${nx.source})` });
        }
      }
    } else this.lastSectionKey = null;
    // 2) Live inference (only without known structure).
    const ev: EventEvidence = o.evidence ?? { bassPresence: o.bass, bassPresent: o.bass > 0.55 || (o.bass >= 0.25 && this.bassOnFor > 0), levelRel: o.energy.instant, onsetRate: 0, flux: 0, silent: !o.signal };
    const silent = !o.signal || ev.silent;
    this.silentFor = silent ? this.silentFor + o.dtS : 0;
    if (o.timing.discontinuity || this.silentFor >= 3) this.resetLive();
    if (!known && !silent) {
      this.signalFor += o.dtS;
      if (ev.levelDb !== undefined) {
        this.histT += o.dtS;
        if (this.histT >= HIST_S) {
          this.histT -= HIST_S;
          this.hist[this.histAt] = ev.levelDb;
          this.hfHist[this.histAt] = ev.hfDb ?? NaN;
          this.histAt = (this.histAt + 1) % HIST_N;
        }
      }
      const e = o.energy;
      const high = e.level === "high" || e.level === "peak";
      const lowish = e.level === "ambient" || e.level === "low" || e.level === "medium";
      // Bass presence with its own timers (the BandAnalyser already applies hysteresis to `bassPresent`).
      if (ev.bassPresent) {
        if (this.bassOffFor > 0) {
          this.lastGap = this.bassOffFor;
          this.gapEndedAt = this.t;
        }
        this.bassOnFor += o.dtS;
        this.bassOffFor = 0;
      } else {
        if (this.bassOffFor === 0) this.levelAtGapStart = ev.levelRel;
        this.bassOffFor += o.dtS;
        this.bassOnFor = 0;
      }
      const rhythm = o.evidence ? ev.onsetRate >= 0.75 : true;
      this.fullFor = ev.bassPresent && rhythm && (high || e.level === "medium") ? this.fullFor + o.dtS : Math.max(0, this.fullFor - o.dtS * 0.5);
      if (this.fullFor >= 4 * barS) this.hadFull = true;
      const stable = this.signalFor >= 4 * barS;
      // Breakdown: after a full passage, the bass stays absent for 2+ bars. Lower energy and fewer onsets add
      // confidence; a crossfader dip (everything quieter, bass still there) doesn't qualify — bass presence is
      // measured against the track's own level, and the whole mix dipping keeps bass relative to it.
      if (this.hadFull && !this.inBreakdown && this.bassOffFor >= 2 * barS) {
        let conf = 0.5 + Math.min(0.15, 0.05 * (this.bassOffFor / barS - 2));
        if (lowish || e.trend === "falling") conf += 0.1;
        if (o.evidence && ev.onsetRate < 1.5) conf += 0.1;
        if (o.evidence && ev.levelRel < this.levelAtGapStart - 0.05) conf += 0.05;
        conf = Math.min(0.9, conf);
        if (live({ type: "breakdown", confidence: conf, detail: `Bass absent for ${Math.round(this.bassOffFor / barS)}+ bars after a full passage (inferred)` })) {
          this.inBreakdown = true;
          this.hadFull = false;
          this.fullFor = 0;
        }
      }
      // Drop — detected after it happened, needing BOTH a low-end change and a real level jump (≥ 3 dB vs just
      // before it; a quiet kick creeping in under a build is not a drop):
      //   a) the bass returns (present ≥ ½ bar — a single hit doesn't count) after ≥ 2 bars without it, or
      //   b) a surge: the low end sits ≥ 9 dB above its own average for ≥ ½ bar (the bass hits while the kick ran).
      const sinceReturn = this.t - this.gapEndedAt;
      const surge = (ev.lowRiseDb ?? 0) >= 9 && ev.bassPresent;
      this.surgeFor = surge ? this.surgeFor + o.dtS : 0;
      const before = (s: number) => (ev.levelDb !== undefined ? this.levelAgo(s) : NaN);
      const jumpReturn = ev.levelDb !== undefined ? ev.levelDb - before(sinceReturn + 0.5 * barS) : Infinity;
      const jumpSurge = ev.levelDb !== undefined ? ev.levelDb - before(this.surgeFor + 0.5 * barS) : -Infinity;
      const returned = ev.bassPresent && this.lastGap >= 2 * barS && sinceReturn >= 0.5 * barS && sinceReturn <= 2 * barS && !(jumpReturn < 3);
      const surged = this.surgeFor >= 0.5 * barS && this.surgeFor <= 2 * barS && jumpSurge >= 4;
      if (returned || surged) {
        let conf = 0.55;
        if (this.inBreakdown || this.lastGap >= 4 * barS || this.risingFor > 0) conf += 0.1;
        if (high || e.instant >= 0.55) conf += 0.1;
        if (o.evidence && ev.onsetRate >= 1.5) conf += 0.05;
        if (o.evidence && ev.flux > 0.12) conf += 0.05;
        if (Math.max(Number.isFinite(jumpReturn) ? jumpReturn : 0, Number.isFinite(jumpSurge) ? jumpSurge : 0) >= 6) conf += 0.05;
        conf = Math.min(0.9, conf);
        const fired = live({ type: "drop", confidence: conf, detail: "Bass returned with rhythm after a passage without it (inferred drop, detected after it happened)" }, Math.max(o.settings.cooldownS, 16));
        if (fired || !this.ready("drop", Math.max(o.settings.cooldownS, 16)) || conf < o.settings.confidence) {
          this.lastGap = 0;
          this.surgeFor = 2 * barS + 1; // one drop per surge
          this.gapEndedAt = this.t;
          this.dropSeenAt = this.t;
          this.inBreakdown = false;
          this.buildArmed = false;
          this.risingFor = 0;
        }
      }
      // Build: the REAL level (absolute dB, not auto-gained) rises gradually — ≥ 3 dB over 2 bars and ≥ 5 dB over 4,
      // and not mostly in the last half bar (that is a jump, e.g. a drop or a variable-energy loop) — without the
      // bass coming back, once the signal has been stable for 4 bars. Re-armed only after the rise ends.
      let rise2 = NaN;
      let rise4 = NaN;
      let recent = NaN;
      if (ev.levelDb !== undefined) {
        rise2 = ev.levelDb - this.levelAgo(2 * barS);
        rise4 = ev.levelDb - this.levelAgo(4 * barS);
        recent = ev.levelDb - this.levelAgo(0.5 * barS);
      }
      // …or the high frequencies (hats, risers, rolls) rise gradually by ≥ 6 dB over 2 bars and ≥ 9 dB over 4.
      let hf4 = NaN;
      let hfRising = false;
      if (ev.hfDb !== undefined && ev.hfDb > -100) {
        const hf2 = ev.hfDb - this.levelAgo(2 * barS, this.hfHist);
        hf4 = ev.hfDb - this.levelAgo(4 * barS, this.hfHist);
        const hfRecent = ev.hfDb - this.levelAgo(0.5 * barS, this.hfHist);
        const hfFirstHalf = this.levelAgo(barS, this.hfHist) - this.levelAgo(2 * barS, this.hfHist);
        hfRising = hf2 >= 6 && hf4 >= 9 && hfRecent < 0.6 * hf2 && hfFirstHalf >= 0.25 * hf2 && hf2 - hfFirstHalf >= 0.25 * hf2;
      }
      // Gradual = both halves of the 2-bar window rose (≥ ¼ of the rise each) — a jump that is merely old isn't a build.
      const firstHalf = ev.levelDb !== undefined ? this.levelAgo(barS) - this.levelAgo(2 * barS) : NaN;
      const levelRising = rise2 >= 3 && rise4 >= 5 && recent < 0.6 * rise2 && firstHalf >= 0.25 * rise2 && rise2 - firstHalf >= 0.25 * rise2;
      const rising = ev.levelDb !== undefined ? (levelRising || hfRising) && !high : e.trendShort > 0.05 && e.trendLong > 0 && !high;
      this.risingFor = rising ? this.risingFor + o.dtS : Math.max(0, this.risingFor - o.dtS * 2);
      if (!rising && this.risingFor === 0) this.buildArmed = true;
      const minRise = ev.levelDb !== undefined ? 0.5 * barS : 2 * barS;
      // No build right after the bass came back or a drop (the level is still settling upwards).
      const afterDrop = this.t - this.dropSeenAt < 4 * barS;
      if (stable && this.buildArmed && !afterDrop && this.risingFor >= minRise && !(ev.bassPresent && this.bassOnFor < barS)) {
        let conf = 0.5 + (Number.isFinite(rise4) ? Math.min(0.2, Math.max(rise4 / 40, Number.isFinite(hf4) ? hf4 / 60 : 0)) : Math.min(0.15, 0.05 * (this.risingFor / barS)));
        if (levelRising && hfRising) conf += 0.05;
        if (e.trendShort > 0.08) conf += 0.05;
        if (o.evidence && ev.onsetRate >= 1) conf += 0.05;
        conf = Math.min(0.85, conf);
        if (live({ type: "build", confidence: conf, detail: `${levelRising ? "Level" : "High frequencies"} rising steadily${levelRising && Number.isFinite(rise4) ? ` (+${rise4.toFixed(0)} dB over 4 bars)` : Number.isFinite(hf4) ? ` (+${hf4.toFixed(0)} dB over 4 bars)` : ""} (inferred build)` })) this.buildArmed = false;
        else if (conf < o.settings.confidence) this.buildArmed = false;
      }
      // Recovery: back to medium+ from a breakdown without a drop (no bass return).
      if (this.inBreakdown && (e.level === "medium" || high) && !ev.bassPresent && e.trend !== "falling" && this.bassOffFor >= 4 * barS && e.trendShort > 0.04) {
        if (live({ type: "recovery", confidence: 0.6, detail: "Energy recovered after a breakdown without the bass (inferred)" })) this.inBreakdown = false;
      }
    } else if (!known && this.silentFor >= 1) this.signalFor = 0; // a gap between quiet notes isn't a stop: ≥ 1 s is
    // 3) Phrase transitions (user-marked phrase anchor, or the labelled estimated grid).
    if (o.timing.phraseCrossed && o.timing.playing && !o.timing.discontinuity) {
      out.push({ type: "phrase", timing: "at", source: o.timing.phraseSource, tier: o.timing.phraseSource === "user" ? "confirmed" : "inferred", confidence: o.timing.phraseSource === "user" ? 0.95 : o.timing.confidence * 0.6, at: o.now, detail: `${o.timing.phraseBars}-bar phrase boundary (${o.timing.phraseSource === "user" ? "marked phrase" : "estimated phrase grid"})` });
    }
    if (this.announced.size > 64) this.announced.clear();
    return out;
  }
}
