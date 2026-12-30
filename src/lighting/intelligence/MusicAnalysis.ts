/**
 * Shared music analysis for lighting (Phase L3). ONE frame per analysis tick, read by every reactive mapping and the
 * Director — no per-fixture or per-mapping analysis, no extra timers (it runs inside the lighting's existing 40 Hz
 * tick, throttled to the configured analysis rate), no second decoding or stem separation.
 *
 * Reused, not repeated:
 *   - spectrum: the existing AnalyserNode taps (master, each deck after EQ/FX, the studio buses, the microphone),
 *     one FFT read per tap per frame, shared with sound-to-light (audioInputs.readSpectrum);
 *   - stems: the existing separated-stem envelopes (StemService, 150 fps) at each deck's playhead, × the deck's stem
 *     gains (mute / solo / volume), channel fader, crossfader and master — what the audience hears;
 *   - timing: the shared scheduler's master-deck timing (beat grid incl. hand corrections, phrase anchor);
 *   - structure: user-confirmed sections (track preparation record) › analysed sections (existing track analysis);
 *   - track energy: the track's analysed energy, shown next to the live value.
 *
 * Everything external comes through `MusicPorts`, so the analysis runs headless in tests.
 */
import type { DeckTiming } from "../../core/engine/timing";
import { BandAnalyser, coef, type SpectrumRead } from "./spectrum";
import { EnergyTracker, EventDetector } from "./energy";
import { structureAt, trackSections, TimingTracker, type AnalysedSection } from "./structure";
import {
  AUDIO_SOURCE_LABELS,
  BAND_IDS,
  STEM_IDS,
  type AnalysisFrame,
  type AudioSourceId,
  type BandId,
  type IntelligenceConfig,
  type PlaybackState,
  type StemAvailability,
  type StemFrame,
  type StemId,
  type TrackLightingMeta,
} from "./types";

/** Below this combined gain a deck counts as routed away (same as the ON AIR badge, −40 dB). */
export const ON_AIR = 0.01;
const DECK_NAMES = ["Deck A", "Deck B", "Deck C", "Deck D"];

export type TapId = "master" | number | "studio" | "looper" | "mic";

export interface DeckSnapshot {
  status: "empty" | "loading" | "ready" | "error";
  playing: boolean;
  position: number;
  duration: number;
  /** Channel fader × crossfader × trim × mute (linear). */
  outputGain: number;
  stemsEnabled: boolean;
  /** Effective stem gains (mute / solo / volume / trim applied). */
  stemGains: number[];
  stemMuted: boolean[];
  stemSoloed: boolean[];
  stemVolume: number[];
  stemReadiness: "unsupported" | "failed" | "not-prepared" | "preparing" | "partial" | "ready";
  /** Separated audio exists at the playhead. */
  stemsAtPlayhead: boolean;
  /** Hand-marked phrase start (s) of the grid, or null. */
  phraseAnchor: number | null;
  /** Changes whenever the beat grid changes (bpm:firstBeat). */
  gridKey: string | null;
}

export interface StemEnvelopesLike {
  vocals: Float32Array;
  drums: Float32Array;
  bass: Float32Array;
  instruments: Float32Array;
  hop: number;
}

export interface MusicPorts {
  decks(): DeckSnapshot[];
  /** Master level as linear gain. */
  masterGain(): number;
  /** Shared scheduler master-deck timing. */
  timing(): DeckTiming | null;
  /** One FFT read of a tap (null = no signal path, e.g. audio not started or microphone off). */
  spectrum(tap: TapId): SpectrumRead | null;
  stemEnvelopes(deck: number): StemEnvelopesLike | null;
  analysedSections(deck: number): AnalysedSection[] | null;
  /** The track's analysed energy 0..1 (null = unknown). */
  trackEnergy(deck: number): number | null;
  trackLighting(deck: number): TrackLightingMeta | null;
  /** Audio device problem (null = fine). */
  audioIssue(): string | null;
}

const emptyStem = (availability: StemAvailability): StemFrame => ({ level: null, peak: 0, onsetRate: 0, audibility: 0, muted: false, soloed: false, gain: 1, availability, decks: [] });

/** Analysis state for one stem across decks. */
class StemFollower {
  peak = 0.05;
  env = { env: 0, smooth: 0 };
  hold = 0;
  prev = 0;
  onsets: number[] = [];
  last = -1;
  rate = 0;
}

export class MusicAnalysis {
  private bands = new BandAnalyser();
  private deckBands = [new BandAnalyser(), new BandAnalyser(), new BandAnalyser(), new BandAnalyser()];
  private energy = new EnergyTracker();
  private events = new EventDetector();
  private lastTrackKey: string | null = null;
  private timing = new TimingTracker();
  private stems: Record<StemId, StemFollower> = { vocals: new StemFollower(), drums: new StemFollower(), bass: new StemFollower(), instruments: new StemFollower() };
  private dominant: number | null = null;
  private dominantChallenger: { deck: number; for: number } | null = null;
  private seq = 0;
  private t = 0;
  private quietFor = 0;
  private lastSource: AudioSourceId | null = null;
  private sumPowers = new Float64Array(BAND_IDS.length);
  private extra = new Map<AudioSourceId, BandAnalyser>();
  /** Deck whose structure is shown (null = automatic: the master deck when on air, else the source's loudest deck). */
  structureDeckOverride: number | null = null;
  frame: AnalysisFrame | null = null;

  constructor(private readonly ports: MusicPorts) {}

  /** Forget adaptive state (source changed, analysis switched on again). */
  reset(): void {
    this.bands.reset();
    for (const b of this.deckBands) b.reset();
    this.energy.reset();
    this.events.reset();
    this.timing.reset();
    for (const s of STEM_IDS) this.stems[s] = new StemFollower();
    this.dominant = null;
    this.quietFor = 0;
  }

  /** Produce the next frame. */
  update(now: number, dtS: number, cfg: IntelligenceConfig): AnalysisFrame {
    this.t += dtS;
    if (cfg.source !== this.lastSource) {
      this.bands.reset();
      this.lastSource = cfg.source;
    }
    const decks = this.ports.decks();
    const master = this.ports.masterGain();
    const weights = decks.map((d) => (d.playing ? d.outputGain * master : 0));
    const timing = this.ports.timing();
    const audible = cfg.audibility === "audible";

    // ── source → spectrum ──
    let read: SpectrumRead | null = null;
    let powers: Float64Array | undefined;
    let rms: number | undefined;
    let issue: string | null = null;
    let detail = AUDIO_SOURCE_LABELS[cfg.source];
    let srcDecks: number[] = [];
    const deckIssue = (d: number) => (!decks[d] || decks[d].status !== "ready" ? `${DECK_NAMES[d]} has no track` : !decks[d].playing ? `${DECK_NAMES[d]} is not playing` : weights[d] <= ON_AIR ? `${DECK_NAMES[d]} is playing but not on air (fader / crossfader / mute)` : null);
    const useDeck = (d: number | null, label: string) => {
      if (d === null) {
        issue = "No deck is playing";
        return;
      }
      srcDecks = [d];
      detail = `${DECK_NAMES[d]}${label}`;
      const why = deckIssue(d);
      if (why && (audible || !decks[d]?.playing)) {
        issue = why;
        return;
      }
      read = this.ports.spectrum(d);
      if (!read) issue = "Audio isn't running yet";
    };
    switch (cfg.source) {
      case "master":
      case "studio":
      case "looper":
      case "mic": {
        read = this.ports.spectrum(cfg.source);
        if (!read) issue = cfg.source === "mic" ? "The microphone isn't open (Lighting → Fixtures & Patch → Inputs & Outputs)" : "Audio isn't running yet";
        if (cfg.source === "master") srcDecks = decks.map((_, i) => i).filter((i) => weights[i] > ON_AIR);
        break;
      }
      case "deck0":
      case "deck1":
      case "deck2":
      case "deck3":
        useDeck(Number(cfg.source.slice(4)), "");
        break;
      case "masterDeck":
        useDeck(timing?.deck ?? null, " (master deck)");
        break;
      case "dominant":
        useDeck(this.pickDominant(decks, weights, dtS), " (dominant)");
        break;
      case "combined": {
        // Sum band power over the on-air decks, each weighted by what reaches the master (power ∝ gain²).
        this.sumPowers.fill(0);
        let sq = 0;
        let any = false;
        decks.forEach((d, i) => {
          const w = audible ? weights[i] : d.playing ? 1 : 0;
          if (w <= (audible ? ON_AIR : 0)) return;
          const r = this.ports.spectrum(i);
          if (!r) return;
          any = true;
          srcDecks.push(i);
          const bp = this.deckBands[i];
          bp.update(r, cfg.bands, dtS);
          const p = bp.lastPowers();
          for (let b = 0; b < p.length; b++) this.sumPowers[b] += p[b] * w * w;
          sq += r.rms * r.rms * w * w;
        });
        if (any) {
          powers = this.sumPowers;
          rms = Math.sqrt(sq);
        } else issue = "No deck is on air";
        detail = srcDecks.length ? `Combined: ${srcDecks.map((i) => DECK_NAMES[i]).join(" + ")}` : "Combined audible decks";
        break;
      }
    }
    this.bands.update(read, cfg.bands, dtS, powers, rms);
    const levelDb = this.bands.levelDb;
    // Phase L5: the silence gate (not just "any path") decides whether there is a signal — background noise below
    // the gate never counts as music, and automatic gain is frozen meanwhile (BandAnalyser).
    const signal = (read !== null || powers !== undefined) && !this.bands.silent;

    // ── stems ──
    const stems = this.updateStems(decks, weights, srcDecks, audible, dtS, cfg.source);

    // ── timing / structure / energy / events ──
    const deckSnap = timing ? decks[timing.deck] : undefined;
    // Phase L5: a different track (or grid) on the master deck → the absolute references re-learn from it.
    const trackKey = timing ? `${timing.deck}:${deckSnap?.gridKey ?? ""}` : null;
    if (trackKey !== null && this.lastTrackKey !== null && trackKey !== this.lastTrackKey) this.bands.rebaseline();
    this.lastTrackKey = trackKey ?? this.lastTrackKey;
    const tf = this.timing.update(timing, dtS, { phraseBars: cfg.phraseBars, phraseAnchor: deckSnap?.phraseAnchor ?? null, gridKey: deckSnap?.gridKey ?? null });
    const sDeck = this.structureDeck(timing?.deck ?? null, decks, weights, srcDecks);
    const meta = sDeck !== null ? this.ports.trackLighting(sDeck) : null;
    const sections = sDeck !== null ? trackSections(meta?.sections, this.ports.analysedSections(sDeck)) : [];
    const structure = structureAt(sDeck, sections, sDeck !== null ? decks[sDeck]?.position ?? null : null, sDeck !== null && timing?.deck === sDeck ? timing.bpm : tf.bpm);
    const bass = Math.max(this.bands.frame.sub.level, this.bands.frame.bass.level);
    const drums = stems.drums.level;
    const be = this.bands.bassEvidence();
    // Stem evidence when genuinely separated: the bass stem's audible level overrides spectral bass presence.
    const bassStem = stems.bass.availability === "ready" && stems.bass.level !== null ? stems.bass : null;
    const bassPresence = bassStem ? Math.max(0, Math.min(1, (bassStem.level as number) * 1.4)) : be.presence;
    const bassPresent = bassStem ? (bassStem.level as number) > 0.2 : be.present;
    const evidence = { levelRel: this.bands.levelRel, bassPresence, bassPresent, silent: this.bands.silent, flux: this.bands.flux, onsetRate: this.bands.onsetRate, levelDb: this.bands.levelSlowDb, lowRiseDb: bassStem ? 0 : be.riseDb, hfDb: this.bands.hfSlowDb };
    const energy = this.energy.update(
      { signal, level: this.bands.level, bass, onsetRate: this.bands.onsetRate, brightness: this.bands.brightness, drums, levelRel: this.bands.levelRel, bassPresence },
      dtS,
      { hysteresis: cfg.energyHysteresis, dwellS: cfg.energyDwellS, bias: cfg.director.energyBias * 0.3 + (meta?.energyAdjust ?? 0), track: sDeck !== null ? this.ports.trackEnergy(sDeck) : null },
    );
    const events = this.events.update({ dtS, now, energy, bass, signal, structure, timing: tf, settings: { confidence: cfg.director.eventConfidence, cooldownS: cfg.director.eventCooldownS }, evidence });

    // ── playback state ──
    const playback = this.playbackState(decks, signal, levelDb, cfg, dtS, issue, read !== null || powers !== undefined);

    const bandsOut = {} as AnalysisFrame["bands"];
    for (const b of BAND_IDS) bandsOut[b as BandId] = { ...this.bands.frame[b as BandId] };
    this.frame = {
      seq: ++this.seq,
      at: now,
      source: cfg.source,
      sourceDetail: detail,
      sourceIssue: issue,
      signal,
      level: this.bands.level,
      levelDb,
      bands: bandsOut,
      onsetRate: this.bands.onsetRate,
      brightness: this.bands.brightness,
      stems,
      audibility: cfg.audibility,
      timing: tf,
      structure,
      energy,
      events,
      candidates: this.events.candidates,
      evidence: { levelRel: evidence.levelRel, bassPresence, bassPresent, silent: evidence.silent, flux: evidence.flux, levelDb: evidence.levelDb, lowRiseDb: evidence.lowRiseDb, hfDb: evidence.hfDb },
      playback,
      deckWeights: weights.map((w) => Math.min(1, w)),
    };
    return this.frame;
  }

  /**
   * Band frames for another single source (a mapping with its own audio source): one more FFT read of that tap per
   * analysis frame. Composite sources (combined) aren't available per mapping — they use the global source.
   */
  extraBands(source: AudioSourceId, cfg: IntelligenceConfig, dtS: number): AnalysisFrame["bands"] | null {
    const tap: TapId | null =
      source === "master" || source === "studio" || source === "looper" || source === "mic" ? source : source.startsWith("deck") ? Number(source.slice(4)) : source === "masterDeck" ? this.ports.timing()?.deck ?? null : source === "dominant" ? this.dominant : null;
    if (tap === null) return null;
    let a = this.extra.get(source);
    if (!a) this.extra.set(source, (a = new BandAnalyser()));
    a.update(this.ports.spectrum(tap), cfg.bands, dtS);
    return a.frame;
  }

  /** Forget per-mapping sources nobody uses any more. */
  keepExtra(sources: ReadonlySet<AudioSourceId>): void {
    for (const k of [...this.extra.keys()]) if (!sources.has(k)) this.extra.delete(k);
  }

  /** Dominant audible deck: loudest on-air deck (what reaches the master); switches only after 1 s of being 1.4× louder. */
  private pickDominant(decks: DeckSnapshot[], weights: number[], dtS: number): number | null {
    let best: number | null = null;
    let bestV = 0;
    const loud = (i: number) => {
      const r = weights[i] > ON_AIR ? this.ports.spectrum(i) : null;
      return r ? r.rms * weights[i] : 0;
    };
    const values = decks.map((_, i) => loud(i));
    values.forEach((v, i) => {
      if (v > bestV) {
        bestV = v;
        best = i;
      }
    });
    if (this.dominant === null || values[this.dominant] <= 0) {
      this.dominant = best;
      this.dominantChallenger = null;
    } else if (best !== null && best !== this.dominant && bestV > values[this.dominant] * 1.4) {
      const c = this.dominantChallenger?.deck === best ? this.dominantChallenger : { deck: best, for: 0 };
      c.for += dtS;
      this.dominantChallenger = c;
      if (c.for >= 1) {
        this.dominant = best;
        this.dominantChallenger = null;
      }
    } else this.dominantChallenger = null;
    return this.dominant;
  }

  /** The deck whose track structure applies: the master deck when on air, else the loudest contributing deck. */
  private structureDeck(masterDeck: number | null, decks: DeckSnapshot[], weights: number[], srcDecks: number[]): number | null {
    if (this.structureDeckOverride !== null) return decks[this.structureDeckOverride]?.status === "ready" ? this.structureDeckOverride : null;
    if (srcDecks.length === 1) return srcDecks[0];
    if (masterDeck !== null && decks[masterDeck]?.playing && weights[masterDeck] > ON_AIR) return masterDeck;
    let best: number | null = null;
    for (const i of srcDecks) if (best === null || weights[i] > weights[best]) best = i;
    return best;
  }

  private updateStems(decks: DeckSnapshot[], weights: number[], srcDecks: number[], audible: boolean, dtS: number, source: AudioSourceId): Record<StemId, StemFrame> {
    const out = {} as Record<StemId, StemFrame>;
    const pool = source === "studio" || source === "looper" || source === "mic" ? [] : srcDecks.length ? srcDecks : decks.map((_, i) => i).filter((i) => decks[i].playing);
    const playing = pool.filter((i) => decks[i]?.playing);
    for (const [k, id] of STEM_IDS.entries()) {
      const f = this.stems[id];
      if (!playing.length) {
        out[id] = emptyStem(source === "studio" || source === "looper" || source === "mic" ? "unsupported" : "no-track");
        f.env.env = f.env.smooth = 0;
        continue;
      }
      let sum = 0;
      let audibleShare = 0;
      let have = false;
      let availability: StemAvailability = "not-prepared";
      const rank: Record<StemAvailability, number> = { ready: 6, partial: 5, preparing: 4, "not-prepared": 3, failed: 2, unsupported: 1, "no-track": 0 };
      const contributing: number[] = [];
      for (const d of playing) {
        const s = decks[d];
        const a: StemAvailability = s.stemReadiness === "ready" || s.stemReadiness === "partial" ? (s.stemsAtPlayhead ? s.stemReadiness : "preparing") : s.stemReadiness;
        if (rank[a] > rank[availability]) availability = a;
        if (!s.stemsAtPlayhead || (s.stemReadiness !== "ready" && s.stemReadiness !== "partial")) continue;
        const env = this.ports.stemEnvelopes(d);
        const arr = env?.[id];
        if (!env || !arr || !(env.hop > 0)) continue;
        const i = Math.floor(s.position / env.hop);
        let v = 0;
        for (let j = Math.max(0, i - 2); j <= Math.min(arr.length - 1, i + 1); j++) v = Math.max(v, arr[j]);
        const stemGain = s.stemsEnabled ? s.stemGains[k] ?? 1 : 1;
        const g = audible ? stemGain * weights[d] : 1;
        audibleShare = Math.max(audibleShare, Math.min(1, stemGain * weights[d]));
        sum += (v * g) * (v * g);
        have = true;
        contributing.push(d);
      }
      const first = decks[contributing[0] ?? playing[0]];
      const muted = playing.every((d) => decks[d].stemsEnabled && (decks[d].stemGains[k] ?? 1) <= 1e-3);
      if (!have) {
        out[id] = { ...emptyStem(availability), muted, soloed: !!first?.stemSoloed[k], gain: first?.stemVolume[k] ?? 1, decks: [] };
        continue;
      }
      const raw = Math.sqrt(sum);
      f.peak = Math.max(raw, 0.02, f.peak * Math.exp(-dtS / 10));
      const norm = Math.min(1, raw / f.peak);
      const lv = this.followStem(f, norm, dtS);
      f.hold = Math.max(norm, f.hold * Math.exp(-dtS / 0.6));
      if (norm - f.prev > 0.2 && norm > 0.4 && this.t - f.last > 0.1) {
        f.last = this.t;
        f.onsets.push(this.t);
      }
      f.prev += (norm - f.prev) * coef(40, dtS);
      while (f.onsets.length && this.t - f.onsets[0] > 4) f.onsets.shift();
      f.rate += (f.onsets.length / 4 - f.rate) * coef(500, dtS);
      out[id] = { level: lv, peak: f.hold, onsetRate: f.rate, audibility: audibleShare, muted, soloed: !!first?.stemSoloed[k], gain: first?.stemVolume[k] ?? 1, availability, decks: contributing };
    }
    return out;
  }

  private followStem(f: StemFollower, v: number, dtS: number): number {
    const k = v > f.env.env ? coef(15, dtS) : coef(180, dtS);
    f.env.env += (v - f.env.env) * k;
    f.env.smooth = f.env.env;
    return f.env.env;
  }

  private playbackState(decks: DeckSnapshot[], signal: boolean, levelDb: number, cfg: IntelligenceConfig, dtS: number, _issue: string | null, hasPath: boolean): PlaybackState {
    if (this.ports.audioIssue()) return "device-failure";
    const anyPlaying = decks.some((d) => d.playing);
    const external = cfg.source === "studio" || cfg.source === "looper" || cfg.source === "mic";
    if (!hasPath && (external || cfg.source === "master")) return "no-analysis";
    const quiet = !signal || levelDb < cfg.stopped.silenceDb;
    this.quietFor = quiet ? this.quietFor + dtS : 0;
    if (external) return this.quietFor >= cfg.stopped.silenceGraceS ? "silence" : "playing";
    if (!anyPlaying) {
      if (decks.some((d) => d.status === "loading")) return "loading";
      return decks.some((d) => d.status === "ready" && d.position > 0.5 && d.position < d.duration - 0.5) ? "paused" : "stopped";
    }
    return this.quietFor >= cfg.stopped.silenceGraceS ? "silence" : "playing";
  }
}

