/**
 * PresetRuntime (V1.4B): turns a RenderState into a shader draw for one factory preset. It owns every piece of per-frame state a
 * preset needs (envelopes, spectrum smoothing, peak hold, animation phase, palette crossfade, beat governor) so shaders stay stateless.
 *
 * Properties the tests and the assessment rely on:
 *  - deterministic: same state sequence → same draws (no Math.random, no wall clock);
 *  - frame-rate independent: every smoother and the animation phase use dt with an exponential/linear form, dt bounded to 0.1 s;
 *  - silence / paused / absent audio decay smoothly to rest — nothing is invented;
 *  - every audio-driven luminance change passes through the FlashGovernor and the profile's beat-pulse cap before reaching a shader;
 *  - the profile's motion cap multiplies animation speed and every motion-like modulation (Reduced Motion ⇒ little travel/rotation).
 */
import type { RenderState } from "../contracts/render";
import type { Draw } from "../engine/scenes";
import { DEFAULT_PALETTE_ID, factoryPalette, PaletteTransition, validatePalette, type Palette } from "../palette/palette";
import { FlashGovernor, GLOBAL_LIMITS, type SafetyLimits } from "../safety/policy";
import { FACTORY_REACTIVITY, MappingEvaluator, type Sources } from "./mappings";
import { EvolutionClock, sampleEvolution } from "./evolution";
import { GALAXY_MAX_PARTICLES, MAGNETIC_MAX_PARTICLES, RIBBON_MAX, resolveParams } from "./registry";
import type { PresetDef, TimingMode } from "./types";
import { CAMERA_MODES, CameraService, type CameraMode, type CameraOutput } from "../camera/cameraService";
import { organismRadius } from "../camera/organicBounds";
import { centreMean, COSMIC_FOV } from "./particleField";
import { FormationController, HueController, ShockwaveBank } from "./formations";
import { manualGain, readResponse, shapeDrive, type ResponseWeights } from "./response";
import { AccentBank, ColourEvolver, FormationScheduler, WarpBank, applyOrganismFormation } from "./creative";

const clampTo = (v: number, hi: number) => (Number.isFinite(v) ? Math.max(0, Math.min(hi, v)) : 0);
const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const smooth = (cur: number, target: number, dt: number, attackS: number, releaseS: number) => {
  const tau = target > cur ? attackS : releaseS;
  return cur + (target - cur) * (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau));
};
const MOTION_RESPONSE_IDS = ["bassMove", "midMove", "trebleMove", "beatMove", "onsetMove"] as const;
const BASS_END = 0.33, MID_END = 0.77; // positions on the log-spaced bin axis: ≈250 Hz and ≈4 kHz

export interface RuntimeStatus {
  timingRequested: TimingMode;
  /** True when beat/bar sync was requested but the timing information was not reliable, so a smooth free-running wave is used. */
  timingFallback: boolean;
  audioActive: boolean;
  particleCount: number;
}

export class PresetRuntime {
  private env = { bass: 0, mid: 0, treble: 0, level: 0, peak: 0, onset: 0, transient: 0 };
  private spec = new Float32Array(64);
  private lock = new Float32Array(72);
  private peaks = new Float32Array(64);
  private hold = new Float32Array(64);
  private disp = new Float32Array(64);
  private dispPeak = new Float32Array(64);
  private phase = 0;
  private free = 0;
  private gov: FlashGovernor;
  private mapEval = new MappingEvaluator();
  private pal: PaletteTransition;
  private palKey = "";
  private evo = new EvolutionClock();
  private static seq = 0;
  private resetTok = (PresetRuntime.seq += 1000);
  private lastVariant = -1;
  status: RuntimeStatus = { timingRequested: "free", timingFallback: false, audioActive: false, particleCount: 0 };

  /** What the response layer actually used last frame (UI: requested versus effective). */
  response: { calibrated: boolean; manualGain: number; weights: ResponseWeights } = { calibrated: false, manualGain: 1, weights: readResponse({}) };

  /** Opt-in unassessed range (set by the engine; every visual). */
  extendedRange = false;

  constructor(readonly def: PresetDef) {
    this.gov = new FlashGovernor({ ...GLOBAL_LIMITS });
    this.pal = new PaletteTransition(factoryPalette(def.defaultPaletteId) ?? (factoryPalette(DEFAULT_PALETTE_ID) as Palette));
  }

  /** Identity of what was actually drawn last frame (evidence integrity: benchmarks and assessments record this next to the requested configuration). */
  lastProgramId = ""; framesDrawn = 0;
  effective(): { presetId: string; program: string; lastProgramId: string; framesDrawn: number; framing: string | null; cameraMode: string | null } { const c = this.camOut; return { presetId: this.def.id, program: this.def.program, lastProgramId: this.lastProgramId, framesDrawn: this.framesDrawn, framing: c?.framing?.status ?? null, cameraMode: c?.mode ?? null }; }
  frame(s: RenderState, dtIn: number): Draw { const d = this.frameInner(s, dtIn); this.lastProgramId = (d as { program?: { id?: string } }).program?.id ?? "direct-items"; this.framesDrawn++; return d; }
  private frameInner(s: RenderState, dtIn: number): Draw {
    const dt = Number.isFinite(dtIn) ? Math.max(0, Math.min(0.1, dtIn)) : 0;
    const def = this.def;
    const p = resolveParams(def, s.params, this.extendedRange);
    const a = s.audio;
    const active = !!a && !a.silent && a.playback !== "paused" && a.playback !== "stopped";
    // Global operator multipliers (0..1, default 1). They can only attenuate relative to the assessed response, never exceed it.
    // CV2B.5 response layer (calibrated or manual sensitivity, then style weights <= 1: see presets/response.ts). Movement and brightness are separate weights.
    const rs = readResponse(p);
    const calOn = (p.sensAuto ?? 1) > 0.5 && !!a?.cal;
    const mg = calOn ? 1 : manualGain(p.sensManual ?? 0.5);
    this.response = { calibrated: calOn, manualGain: mg, weights: rs };
    const gl = { speed: clampTo(p.gSpeed ?? 1, 3), react: clampTo(p.gReactivity ?? 1, 4), bass: clamp01(p.gBass ?? 1), mid: clamp01(p.gMid ?? 1), treble: clamp01(p.gTreble ?? 1), beat: clampTo(p.gBeat ?? 1, 4), move: clampTo(p.gMove ?? 1, 4) * rs.rsMove };
    // Classic Visualizers have an independent, amplifying responsiveness (0..4); the legacy presets keep their 0..1.5 range.
    const classic = def.program === "magnetic" || def.program === "liquid" || def.program === "ribbons" || def.program === "feedback" || def.program === "organism" || def.program === "cosmic";
    const react = classic ? clampTo(p.resp ?? 1, 4) * gl.react : clamp01((p.reactivity ?? 1) / 1.5) * 1.5 * gl.react;
    const sf = s.safety;

    // ── envelopes ──
    // Profile response limit: spatial motion of an audio-driven shape crosses pixel edges and each crossing is a luminance transition
    // the safety assessment counts. Every audio smoother therefore has a minimum time constant derived from the active profile's
    // flash-rate limit, so no displayed quantity can swing faster than the profile allows a flash to; a slew limit from the profile's luminance-slew setting also bounds how far it can move per second. Stricter profiles respond slower.
    const floorS = 0.3 / Math.max(0.5, Number.isFinite(sf.maxFlashesPerSecond) ? sf.maxFlashesPerSecond : 1);
    const slewS = Math.max(0.2, Number.isFinite(sf.maxLuminanceSlewPerSec) ? sf.maxLuminanceSlewPerSec : 2); // max change of any displayed audio quantity per second
    // Direction-reversal guard: after a rise a value may not start falling for holdS, so rapid onset trains cannot make a displayed
    // quantity oscillate faster than about 1 / (2 * holdS) per second regardless of the audio.
    const holdS = Math.min(0.6, 0.4 / Math.max(0.5, Number.isFinite(sf.maxFlashesPerSecond) ? sf.maxFlashesPerSecond : 1));
    const attK = (0.7 + 0.6 * rs.rsSmooth) / rs.rsSpeed, relK = (0.6 + 0.8 * rs.rsSmooth) / rs.rsSpeed;
    const sm = (slot: number, cur: number, target: number, att: number, rel: number) => {
      const next = smooth(cur, target, dt, Math.max(att * attK, floorS), Math.max(rel * relK, floorS));   // response speed and smoothing change the time constants; the profile floor still applies
      const lim = slewS * dt;
      const v = cur + Math.max(-lim, Math.min(lim, next - cur));
      const t = this.lock[slot];
      this.lock[slot] = Math.max(0, t - dt);
      if (v > cur + 1e-4) this.lock[slot] = holdS;
      else if (v < cur && t > 0) return cur;
      return v;
    };
    // legacy stream x manual gain, or the calibrated stream; then curve and weight (clamped back to 0..1: a style never adds gain)
    const cal = calOn ? a!.cal! : null;
    const qb = (x: { v: number | null } | undefined, c: number | undefined, wgt: number) => (active ? shapeDrive(cal ? (c ?? 0) : x && x.v !== null ? clamp01(x.v * mg) : 0, wgt * rs.rsOverall, rs.rsCurve) : 0);
    const e = this.env;
    e.bass = sm(64, e.bass, qb(a?.bass, cal?.bass, rs.rsBass), 0.04, 0.22);
    e.mid = sm(65, e.mid, qb(a?.mid, cal?.mid, rs.rsMid), 0.04, 0.25);
    e.treble = sm(66, e.treble, qb(a?.treble, cal?.treble, rs.rsTreble), 0.03, 0.18);
    e.level = sm(67, e.level, qb(a?.level, cal?.level, rs.rsEnergy), 0.06, 0.3);
    e.peak = sm(68, e.peak, qb(a?.peak, cal ? Math.min(1, cal.level * 1.1) : undefined, rs.rsEnergy), 0.02, 0.25);
    const onsetW = shapeDrive(1, rs.rsOnset * rs.rsOverall, 1);
    e.transient = sm(69, e.transient, active && a ? clamp01((cal ? cal.transient : a.transient) * onsetW) : 0, 0.02, 0.2);
    e.onset = sm(70, e.onset, active && (cal ? cal.onset : a?.onset) ? onsetW : 0, 0.015, 0.25);

    // ── spectrum: smoothing, peak hold, distribution and band gains ──
    const smoothing = clamp01(p.smoothing ?? 0.5);
    const relS = 0.12 + smoothing * 0.3;
    for (let i = 0; i < 64; i++) {
      const rawS = active && a ? clamp01(((cal ? cal.spectrum[i] : a.spectrum[i]) ?? 0) / 255 * (cal ? 1 : mg)) : 0;
      const raw = shapeDrive(rawS, (i <= 21 ? rs.rsBass : i <= 49 ? rs.rsMid : rs.rsTreble) * rs.rsOverall, rs.rsCurve);
      this.spec[i] = sm(i, this.spec[i], raw, 0.03, relS);
      if (this.spec[i] >= this.peaks[i]) { this.peaks[i] = this.spec[i]; this.hold[i] = 0.45; }
      else if (this.hold[i] > 0) this.hold[i] = Math.max(0, this.hold[i] - dt);
      else this.peaks[i] = Math.max(this.spec[i], this.peaks[i] - 0.7 * dt);
    }
    const dist = Math.round(p.distribution ?? 0);
    const gb = (p.bassGain ?? 1) * gl.bass, gm = (p.midGain ?? 1) * gl.mid, gt = (p.trebleGain ?? 1) * gl.treble;
    for (let k = 0; k < 64; k++) {
      const u = k / 63;
      const pos = dist === 1 ? Math.log(1 + (16000 / 30 - 1) * u) / Math.log(16000 / 30) : dist === 2 ? Math.pow(u, 1.6) : u;
      const f = pos * 63, i0 = Math.min(63, Math.floor(f)), i1 = Math.min(63, i0 + 1), w = f - i0;
      const gain = pos < BASS_END ? gb : pos < MID_END ? gm : gt;
      this.disp[k] = clamp01((this.spec[i0] * (1 - w) + this.spec[i1] * w) * gain * react);
      this.dispPeak[k] = clamp01((this.peaks[i0] * (1 - w) + this.peaks[i1] * w) * gain * react);
    }

    // ── timing ──
    const requested: TimingMode = s.look?.timing ?? "free";
    this.free += dt;
    let wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * this.free * 0.5); // smooth free-running fallback, 2 s period
    let fallback = false;
    if (requested !== "free") {
      const ph = requested === "bar" ? a?.barPhase : a?.beatPhase;
      if (active && a && ph && ph.v !== null && a.beatConfidence >= 0.5) wave = 0.5 + 0.5 * Math.cos(2 * Math.PI * ph.v);
      else fallback = true;
    }
    this.status = { timingRequested: requested, timingFallback: fallback, audioActive: active, particleCount: 0 };
    const estimated = active && a && a.beatPulse.v !== null ? clamp01(cal && a.beatPulse.q === "estimated" ? cal.beatPulse : a.beatPulse.v) : 0;
    const rawBeat = requested === "free" ? estimated : wave * (active ? 1 : 0);
    this.rawBeatNow = rawBeat;   // the undeformed detection pulse: used only as a TIMING trigger for formation changes and shockwaves (they move matter and hue, never luminance)

    // ── reactivity mappings ──
    const beatW = rs.rsBeat * rs.rsOverall;
    const src: Sources = { bass: e.bass, mid: e.mid, treble: e.treble, level: e.level, peak: e.peak, beatPulse: rawBeat * beatW, onset: e.onset, energy: active && a && a.trackEnergy.v !== null ? clamp01(a.trackEnergy.v) : e.level };
    const maps = s.look?.mappings.length ? s.look.mappings : (FACTORY_REACTIVITY[def.defaultReactivityId]?.mappings ?? []);
    const t = this.mapEval.evaluate(maps, src, dt, def.supportedTargets);
    const motion = clamp01(sf.motion);

    // ── governed beat drive (the only audio path to luminance) ──
    const limits: SafetyLimits = { ...GLOBAL_LIMITS, maxFlashesPerSecond: sf.maxFlashesPerSecond, minFlashSpacingMs: sf.minFlashSpacingMs, maxLuminanceSlewPerSec: sf.maxLuminanceSlewPerSec, maxBeatPulse: sf.beatPulse };
    this.gov.setLimits(limits);
    const drive = clamp01((rawBeat * beatW * clamp01(p.beatPulse ?? 0.5) * gl.beat + t.brightness * 0.5) * rs.rsBright * react);   // the ONLY audio path to luminance: scaled by the brightness weight, never by the movement weight
    const beat = this.gov.step(drive, dt) * clamp01(sf.beatPulse);

    // ── animation phase (frame-rate independent; motion cap applies) ──
    const speed = (p.speed ?? p.flow ?? 1) * gl.speed;
    this.phase += dt * speed * motion * (1 + 0.5 * t.speed);

    // ── palette (always a timed crossfade after the first) ──
    this.syncPalette(s);
    this.pal.step(dt);
    const ps = this.pal.sample();
    const bgScale = p.bgLevel ?? 1;

    // ── quality-dependent counts ──
    const detail = s.quality.detail;
    let count = 0;
    if (def.program === "galaxy") count = Math.round(GALAXY_MAX_PARTICLES * clamp01(p.density ?? 0.6) * detail);
    else if (def.program === "magnetic") count = Math.min(Math.round(MAGNETIC_MAX_PARTICLES * clamp01(p.particles ?? 0.35) * Math.max(0.15, detail)), Math.max(64, Math.round(s.quality.width * s.quality.height * 0.012))); // particle budget follows the pixel count so coverage (and shimmer) is resolution-independent
    else if (def.program === "ribbons") count = Math.max(1, Math.min(RIBBON_MAX, Math.round(p.ribbons ?? 10)));
    this.status.particleCount = count;
    const pp = { ...p };
    for (const k of MOTION_RESPONSE_IDS) if (classic && pp[k] !== undefined) pp[k] = p[k] * rs.rsMove;   // the audio-to-motion drivers follow the movement weight (attenuation only)
    if (pp.lumResp !== undefined) pp.lumResp = Math.min(1, p.lumResp * rs.rsBright);   // each visual's own brightness response follows the brightness weight only
    if (def.program === "plasma") pp.complexity = Math.min(p.complexity ?? 4, detail < 0.4 ? 2 : detail < 0.7 ? 3 : 5);
    let oevo: number[] | null = null;
    if (def.program === "organism") {
      const ce = this.creativeStep(p, 7, dt, e, Math.min(1, motion * gl.move), active, (pp.colourEvo ?? 1) * (this.phase * 0.012 + sampleEvolution(p.evoSeed ?? 0, this.evo.t).colour * ((p.evoOn ?? 0) > 0.5 ? (p.evoAmt ?? 0) : 0) * 2)); this.formInfo = ce.info;
      const lay = applyOrganismFormation(pp, ce.uForm[0], ce.uForm[1], ce.uForm[2], ce.uForm[3]);
      if (ce.uFxB[3] > 0.5) pp.colourEvo = 0;   // automatic colour (or Lock) owns the colour progression
      oevo = new Array(64).fill(0);
      // CR1: neural nodes, energy pulses, internal flow and thickness variation (CPU-side values for the shader; effective node density follows the quality level)
      const nd = clamp01(p.nodeDensity ?? 0.5) * Math.min(1, 0.35 + detail * 0.9); this.requestedVsEffective.nodeDensity = nd;
      oevo[31] = (p.nodeOn ?? 0) > 0.5 ? 1 : 0; oevo[32] = p.nodeSize ?? 1; oevo[33] = nd; oevo[34] = p.nodeGlow ?? 0.8; oevo[35] = p.nodeBreathe ?? 0.6; oevo[36] = Math.round(p.nodePlace ?? 0); oevo[37] = clamp01(p.nodeVar ?? 0.5); oevo[38] = p.nodeMusic ?? 1;
      oevo[39] = (p.pulseOn ?? 0) > 0.5 ? 1 : 0; oevo[40] = p.pulseSpeed ?? 1; oevo[41] = p.pulseLen ?? 0.5; oevo[42] = p.pulseFreq ?? 1; oevo[43] = p.pulseStr ?? 0.8; oevo[44] = Math.round(p.pulseDir ?? 0); oevo[45] = p.pulseMusic ?? 1;
      oevo[46] = clamp01(p.flowAmt ?? 0); oevo[47] = p.flowSpeed ?? 1; oevo[48] = p.coreThick ?? 0.26; oevo[49] = p.coreVis ?? 0.75; oevo[50] = p.bandLen ?? 1.2; oevo[51] = p.flowMusic ?? 1;
      oevo[52] = clamp01(p.thickVar ?? 0); oevo[53] = clamp01(p.tipTaper ?? 0.8); oevo[54] = p.thickMusic ?? 0;
      oevo[11] = ce.uFxB[0]; oevo[20] = lay.spiral; oevo[21] = lay.rot; oevo[22] = lay.yoff; oevo[23] = lay.colony; oevo[25] = ce.uFxA[0]; oevo[26] = ce.uFxA[1]; oevo[27] = ce.uFxA[2]; oevo[28] = ce.uFxA[3]; oevo[29] = ce.uFxB[1];
    }
    const up = def.pack(pp, { particleCount: count, quality: detail });
    const variant = s.look?.variant ?? 0;
    const bright = s.blackout ? 0 : clamp01(sf.brightness) * clamp01(sf.intensity);
    if (def.program === "feedback" || def.program === "organism" || def.program === "cosmic") return this.feedbackDraw({ p, pp, s, dt, e, ps, bgScale, beat, active, motion, gl, react, t, variant, bright, detail, up, org: def.program === "organism", cos: def.program === "cosmic", oevo });

    const mcam = def.program === "magnetic" ? this.magneticCamera(p, s, dt, e, react, gl, beat, active, motion, variant) : null;
    const mag = def.program === "magnetic" ? this.magneticExtras(p, dt, e, react, detail) : null;
    const mevo = def.program === "magnetic" ? this.creativeStep(p, 7, dt, e, Math.min(1, motion * gl.move), active, (p.colourEvo ?? 1) * this.phase * 0.02) : null;
    if (mevo) this.formInfo = mevo.info;
    const sfb = def.program === "magnetic" || def.program === "liquid" || def.program === "ribbons" ? this.sourceFeedback(def.program, p, s, dt, e, react, motion, detail, variant) : null;
    return {
      background: [0, 0, 0], fill: 0, items: [], shaderLoops: 0, particleCount: 0,
      program: {
        id: def.program, kind: def.program === "galaxy" || def.program === "magnetic" ? "points" : def.program === "ribbons" ? "ribbons" : "quad", count, seed: s.seed,
        uniforms: {
          uRes: [s.quality.width, s.quality.height], uPhase: this.phase, uSpec: this.disp, uPeak: this.dispPeak,
          uAud: [e.bass * react * gl.bass, e.mid * react * gl.mid, e.treble * react * gl.treble, e.level * react], uAud2: [beat, wave, e.transient, active ? 0 : 1],
          uPal: ps.stops, uBg: [ps.bg[0] * bgScale, ps.bg[1] * bgScale, ps.bg[2] * bgScale], uBright: bright, uP: up,
          uMod: [t.scale * motion * react * gl.move, t.rotation * motion * react * gl.move, t.distortion * react * gl.move, t.cameraMovement * motion * react * gl.move], uVar: variant,
          ...(mcam ? { uCamA: mcam.camA, uCamB: mcam.camB } : {}),
          ...(mevo ? { uForm: mevo.uForm, uFxA: mevo.uFxA, uFxB: mevo.uFxB, uFxC: mevo.uFxC } : {}),
          ...(mag ? mag : {}),
          ...(sfb ? sfb : {}),
        },
      },
    };
  }

  /** Genuine frame feedback for the directly drawn classics (CV2B.4). Returns the uniforms that switch the renderer to source feedback, or null when the operator turned it off (then nothing is kept: the history is released). */
  private sfbVariant = -1; private sfbTok = 0;
  private sourceFeedback(program: string, p: Record<string, number>, s: RenderState, dt: number, e: { bass: number }, react: number, motion: number, detail: number, variant: number): Record<string, number | number[]> | null {
    if ((p.fbOn ?? 0) <= 0.5) { this.sfbVariant = -1; return null; }
    if (variant !== this.sfbVariant) { if (this.sfbVariant !== -1) this.sfbTok++; this.sfbVariant = variant; }
    const d = Math.max(0, Math.min(0.05, dt)), mv = Math.min(1, Math.max(0, motion));
    const halfLife = 0.04 + 1.5 * Math.pow(clamp01(p.fbPersist ?? 0.5), 1.5);                  // seconds for a trail to fall to half; frame-rate independent
    const keep = Math.pow(0.5, d / halfLife);
    const dec = clamp01(p.fbDecay ?? 0.5);
    const floorPerFrame = d * (0.004 + 0.3 * dec * dec);                                         // linear floor: no ghost pixel can freeze
    const sf = s.safety;
    const slew = Number.isFinite(sf.maxLuminanceSlewPerSec) ? Math.max(0.2, sf.maxLuminanceSlewPerSec) : 2;
    const scale = detail >= 0.7 ? 1 : detail >= 0.4 ? 0.75 : 0.5;
    this.requestedVsEffective.fbScale = scale;
    let fx = 0, fy = 0;
    if (program === "liquid") { const a = ((p.flowDir ?? 0) * Math.PI) / 180 + (p.dirDrift ?? 0) * this.phase * 0.035, sp = 0.05 * (p.flow ?? 0.6) * mv; fx = Math.cos(a) * sp; fy = Math.sin(a) * sp; }
    return {
      uSrc: 3, uFbScale: scale, uResetTok: this.sfbTok,
      uFb: [d, slew, Number.isFinite(sf.maxFlashesPerSecond) ? sf.maxFlashesPerSecond : 1, 0],
      uFbA: [clamp01(p.fbInt ?? 0.9), keep, floorPerFrame, Math.max(0, Math.min(2, p.fbDist ?? 0.4)) * mv],
      uFbB: [Math.max(-2, Math.min(2, p.fbRot ?? 0)) * 0.35 * mv, Math.max(-1, Math.min(1, p.fbZoom ?? 0)) * 0.25 * mv, fx, fy],
      uFbC: [Math.max(0, Math.min(1.5, e.bass * react)), program === "liquid" ? 1 : 0, 0, 0],
      uGlowOn: 0,
    };
  }

  /** One call into the shared camera for every visual that has one (Cosmic Drift, Magnetic Universe, Electric Organism). Renderer adapters supply only the analytic formation data. */
  private stepCamera(p: Record<string, number>, mode: CameraMode, c: { e: { bass: number; mid: number; treble: number; level: number }; react: number; beat: number; active: boolean; dt: number; profileMove: number; profileSpeed: number; tgt: { x: number; y: number }; frame: NonNullable<Parameters<CameraService["step"]>[1]["frame"]> }): CameraOutput {
    const soft = (v: number) => (v <= 1 ? v : 1 + 0.3 * Math.log(v));
    const { e, react, beat, active, dt } = c;
    return this.camera.step({ mode, speed: (p.camSpeed ?? 1) * soft(c.profileSpeed), move: (p.camMove ?? 1) * soft(c.profileMove), dist: p.camDist ?? 1, music: (p.camMusic ?? 1) * react, orbitR: p.camOrbitR ?? 1, elev: p.camElev ?? 0, az: p.camAz ?? 0,
      panX: p.camPanX ?? 0, panY: p.camPanY ?? 0, fov: p.camFov ?? 1, track: p.camTrack ?? 1, trackResp: p.camTrackResp ?? 1, smooth: p.camSmooth ?? 1, variation: p.camVar ?? 1, seed: p.camSeed ?? 7, run: p.camRun ?? 0, dir: 1,
      sway: Math.max(0, p.sway ?? 1), yawAmt: Math.max(0, p.dirMove ?? 1),
      frameOn: p.frameOn ?? 1, frameMargin: p.frameMargin ?? 0.15, frameResp: p.frameResp ?? 1, framePreserve: p.framePreserve ?? 0.7, frameMinZ: p.frameMinD ?? 0.85, frameMaxZ: p.frameMaxD ?? 1.9, frameOffX: p.frameOffX ?? 0, frameOffY: p.frameOffY ?? 0 },
      { dt, bass: e.bass * react, mid: e.mid * react, treble: e.treble * react, beat: Math.min(2, Math.max(0, beat)) * (active ? 1 : 0), onset: this.env.transient, energy: e.level * react, target: c.tgt, frame: c.frame });
  }
  private flyW = 0;
  /** Magnetic Universe adapter: bounded 3D formation -> view uniforms. Cosmic-camera units are scaled by MAG_K into formation units. */
  private magneticCamera(p: Record<string, number>, s: RenderState, dt: number, e: { bass: number; mid: number; treble: number; level: number }, react: number, gl: { bass: number; speed: number; move: number }, beat: number, active: boolean, motion: number, variant: number): { camA: number[]; camB: number[] } {
    const K = 0.22, fs = Math.max(0.5, p.fieldScale ?? 1.15);
    const modeIx = Math.max(0, Math.min(CAMERA_MODES.length - 1, Math.round(p.camMode ?? 2)));
    const mode: CameraMode = CAMERA_MODES[modeIx];
    const nAtt = Math.max(variant > 2.5 ? 2 : 1, Math.min(5, Math.round(p.field ?? 3)));
    const prev = this.camera.pose, yaw = (prev?.yaw ?? 0) * 1.4, pitch = 0.55 + (prev?.pitch ?? 0) * 1.2;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const centres: { x: number; y: number }[] = [];
    for (let k = 0; k < nAtt; k++) {
      const t = this.phase * 0.3;
      const ax = Math.sin(t * (0.37 + 0.21 * k) + k * 1.7) * 0.55 * fs, ay = Math.sin(t * (0.53 + 0.17 * k) + k * 2.3) * 0.30 * fs, az = Math.cos(t * (0.29 + 0.13 * k) + k * 0.9) * 0.55 * fs;
      const cx = cy * ax - sy * az, cz0 = sy * ax + cy * az;                                    // yaw about Y, then pitch about X (same order as the vertex shader)
      centres.push({ x: cx / K, y: (cp * ay - sp * cz0) / K });
    }
    const att = Math.max(0, p.attract ?? 1), bassS = e.bass * react * gl.bass * (p.bassMove ?? 1);
    const clusterV = 0.62 * fs / (1 + 0.35 * att) * 0.8;                                         // typical outermost orbit radius (view units) after attraction; the long eccentric tails are allowed to leave the frame
    const profileMove = Math.max(0, motion * gl.move), profileSpeed = Math.max(0, motion * gl.speed);
    const out = this.stepCamera(p, mode, { e, react, beat, active, dt, profileMove, profileSpeed, tgt: { x: 0, y: 0 }, frame: { aspect: s.quality.width / Math.max(1, s.quality.height), centres, clusterR: clusterV / K, yBias: 1, refDepth: 2.4 - (prev?.z ?? 0) * K, projScale: 2.2 * K, expansion: 1 + 0.4 * bassS } });
    this.camOut = out;
    // Fly Through (and Journey fly legs): dolly in towards the formation so near particles cross the foreground; blended in and out, never a jump
    const isFly = out.mode === "fly" || out.leg === "fly";
    this.flyW += ((isFly ? 1 : 0) - this.flyW) * (1 - Math.exp(-Math.min(dt, 0.05) / 1.5));
    const dolly = this.flyW * 1.0 * (0.5 + 0.5 * Math.sin(0.12 * this.camera.pathTime * (0.8 + 0.5 * out.travelMul)));
    return { camA: [out.x * K, out.y * K, out.z * K + dolly, mode === "static" ? 0 : 1], camB: [out.yaw * 1.4, 0.55 + out.pitch * 1.2, out.roll, out.fov] };
  }
  /** Electric Organism adapter: analytic reach of the branch hierarchy -> framing bounds in screen units. Pan scale (cosmic units -> screen units) is ORG_PAN. */
  private organismCamera(p: Record<string, number>, s: RenderState, dt: number, e: { bass: number; mid: number; treble: number; level: number }, react: number, gl: { bass: number; speed: number; move: number }, beat: number, active: boolean, motion: number): { camA: number[]; camB: number[] } {
    const PAN = 0.16;
    const modeIx = Math.max(0, Math.min(CAMERA_MODES.length - 1, Math.round(p.camMode ?? 0)));
    const mode: CameraMode = CAMERA_MODES[modeIx];
    const bassS = e.bass * react * gl.bass * (p.bassMove ?? 1), beatS = beat * (p.beatMove ?? 1);
    const R = organismRadius(p, bassS, beatS);                                                      // analytic reach of the branch hierarchy (src/vdj/camera/organicBounds.ts)
    const profileMove = Math.max(0, motion * gl.move), profileSpeed = Math.max(0, motion * gl.speed);
    const out = this.stepCamera(p, mode, { e, react, beat, active, dt, profileMove, profileSpeed, tgt: { x: 0, y: 0 }, frame: { aspect: s.quality.width / Math.max(1, s.quality.height), centres: [{ x: 0, y: 0 }], clusterR: R / PAN, yBias: 1, refDepth: 1, projScale: PAN, expansion: 1 + 0.18 * bassS } });
    this.camOut = out;
    return { camA: [out.x, out.y, out.z, 0], camB: [out.yaw, out.pitch, out.roll, out.fov] };
  }

  /** Infinite Feedback: same inputs as the other classics plus the evolution clock, a reset token (history clears when it changes) and the quality-dependent feedback/glow resolution. */
  private wig = 0;
  private orb = 0;
  /** WP6 spatial musical evolution (Cosmic Drift): formation morphing, shockwave, colour evolution. */
  private readonly formation = new FormationController(); private readonly waves = new ShockwaveBank(); private readonly hue = new HueController();
  /** Latest formation state for the UI (name/morphing) or null. */
  formationInfo(): { effective: number; morphing: boolean; next: number; progress: number; untilChange: number | null; fallback?: boolean } | null { return this.formInfo; }
  private rawBeatNow = 0;
  private cxState = 1; private cxLevel = 0;
  /** Magnetic Universe creative controls (CR3): field-line density, ring count and motion, music-driven complexity (smoothed, with hysteresis), travelling energy, interacting centres. CPU-side values only. */
  private magneticExtras(p: Record<string, number>, dt: number, e: { level: number; bass: number }, react: number, detail: number): Record<string, number[]> {
    const d = Math.max(0, Math.min(0.05, dt)), lvl = Math.max(0, Math.min(1.5, e.level * react));
    // complexity: slow-smoothed energy sets a target; the shown value only moves when the target differs by more than a dead band (hysteresis), then glides, so structure never flickers
    const cxMax = clamp01(p.cxMax ?? 1), cxMin = Math.min(cxMax, clamp01(p.cxMin ?? 0.3)), speed = Math.max(0.2, p.cxSpeed ?? 1);
    this.cxLevel += (lvl - this.cxLevel) * (1 - Math.exp(-d / (1.2 / speed)));
    if ((p.cxAuto ?? 0) > 0.5) { const tgt = cxMin + (cxMax - cxMin) * clamp01(this.cxLevel * (p.cxMusic ?? 1) * 1.1); if (Math.abs(tgt - this.cxState) > 0.04) this.cxState += (tgt - this.cxState) * (1 - Math.exp(-d * 0.4 * speed)); }
    else this.cxState = cxMax;
    const ringReq = Math.max(1, Math.min(14, Math.round(p.ringCount ?? 7))), ringEff = detail < 0.4 ? Math.min(ringReq, 9) : ringReq;
    this.requestedVsEffective.ringCount = ringEff; this.requestedVsEffective.complexity = this.cxState;
    const musicBoost = (p.enMusic ?? 1) * Math.min(1.2, this.cxLevel) * 0.8;
    return {
      uMagA: [clamp01(p.fieldDens ?? 0.4), p.fieldSpace ?? 1, clamp01(p.fieldVar ?? 0), ringEff],
      uMagB: [p.ringSpace ?? 1, clamp01(p.ringIncl ?? 0.1), (p.ringIndep ?? 0) > 0.5 ? clamp01(p.ringSpeedVar ?? 0.5) + 0.02 : 0, this.cxState],
      uMagC: [(p.enOn ?? 0) > 0.5 ? (p.enStr ?? 0.8) : 0, p.enSpeed ?? 1, p.enLen ?? 0.4, p.enFreq ?? 1],
      uMagD: [Math.round(p.enDir ?? 0), musicBoost, Math.max(2, Math.min(4, Math.round(p.cenN ?? 2))), p.cenSep ?? 1],
      uMagE: [p.cenInter ?? 0.5, p.cenMove ?? 0.5, p.cenBal ?? 0.2, (p.cenMusic ?? 1) * Math.min(1.2, this.cxLevel)],
    };
  }
  private readonly warp = new WarpBank(); private vTravel = 0; private lastYaw = 0; private yawRate = 0;
  /** Requested versus effective values for creative settings that quality reduces (node density, ring count, field density, trail quality): the UI shows the effective value next to the request. */
  readonly requestedVsEffective: Record<string, number> = {};
  /** Shared creative evolution (Magnetic Universe, Electric Organism): formation scheduler, one musical accent at a time, automatic colour. */
  private readonly sched = new FormationScheduler(); private readonly accent = new AccentBank(); private readonly colour = new ColourEvolver(); private accN = 0; private accWas = false;
  /** Advance the shared creative evolution one frame and return the renderer uniforms (formation, accent, colour). Positions and hue only: nothing here touches luminance. */
  private creativeStep(p: Record<string, number>, count: number, dt: number, e: { level: number }, motion: number, active: boolean, legacy = 0): { uForm: number[]; uFxA: number[]; uFxB: number[]; uFxC: number[]; info: { effective: number; morphing: boolean; next: number; progress: number; untilChange: number | null; fallback: boolean } } {
    const beat = this.rawBeatNow, ons = Math.min(1, this.env.transient * 1.6);
    const fs = this.sched.step({ dt, kind: p.formation ?? 0, count, morphS: p.formMorph ?? 5, mode: Math.round(p.formAuto ?? 0), beatsPer: p.formBeats ?? 32, holdS: p.formSecs ?? 20, lock: (p.formLock ?? 0) > 0.5, next: p.formNext ?? 0, beat });
    const ac = this.accent.step({ dt, on: (p.waveOn ?? 0) > 0.5, source: Math.round(p.waveSrc ?? 0), beat, onset: ons, level: e.level, strength: p.waveAmt ?? 1, attackS: p.waveAtk ?? 0.15, decayS: p.waveDec ?? 1.2, durationS: p.waveDur ?? 2.4, cooldownS: p.waveCool ?? 1, motion, influence: p.waveMusic ?? 1 });
    if (ac.active && !this.accWas) this.accN++;
    this.accWas = ac.active;
    const seed = (((p.evoSeed ?? 7) + (p.evoRun ?? 0) * 37) % 1000 + 1000) % 1000, a0 = seed * 0.37 + this.accN * 2.4;
    const co = this.colour.step({ dt, legacyHue: legacy, mode: Math.round(p.colMode ?? 0), speed: p.colSpeed ?? 1, amount: p.colAmt ?? 1, music: p.colMusic ?? 1, energy: active ? e.level : 0, beat, lock: (p.colLock ?? 0) > 0.5, seed: p.colSeed ?? 11, enabled: (p.colOn ?? 0) > 0.5 || (p.colLock ?? 0) > 0.5 });
    return {
      uForm: [fs.from, fs.to, fs.morph, Math.max(0, Math.min(1, p.formAmt ?? 1))],
      uFxA: [ac.progress, ac.env * ac.amp, Math.max(0, Math.min(5, Math.round(p.waveType ?? 0))), Math.max(0.4, Math.min(2.5, p.waveSpeed ?? 1))],
      uFxB: [co.hue, co.spatial, seed * 0.011, co.legacyProgress ? 0 : 1], uFxC: [Math.cos(a0), 0.35 * Math.sin(a0 * 0.7), Math.sin(a0), 0.2 + 0.12 * (p.waveSpeed ?? 1)],
      info: { effective: fs.effective, morphing: fs.morphing, next: fs.next, progress: fs.morph, untilChange: fs.untilChange, fallback: fs.fallback },
    };
  }
  private formInfo: { effective: number; morphing: boolean; next: number; progress: number; untilChange: number | null; fallback?: boolean } | null = null;
  /** The shared camera (CV2B.3B.1). Lives here so it survives slider moves; reset with the runtime. Runtime-only: manual-override offsets are never saved. */
  readonly camera = new CameraService();
  private camOut: CameraOutput | null = null;
  private camTravel = 1;
  /** Engineering A/B switches for the CV2B.3B.2 rendering changes (all on in production; the Chromium harness turns them off to measure the CV2B.3B.1 behaviour with identical methodology). */
  /** Treble micro-motion phase: advances with treble energy (own clock, so fine movement does not depend on Flow). */
  private trebPh = 0;
  readonly features = { fineTreble: true, orbit: true, accents: true };
  /** Latest resolved camera (mode label, override flag, pose) for the UI status line; null before the first frame or for visuals without a camera. */
  cameraInfo(): CameraOutput | null { return this.camOut; }
  private feedbackDraw(c: { p: Record<string, number>; pp: Record<string, number>; s: RenderState; dt: number; e: { level: number; bass: number; mid: number; treble: number }; ps: { stops: ArrayLike<number>; bg: number[] }; bgScale: number; beat: number; active: boolean; motion: number; gl: { speed: number; move: number }; react: number; t: { scale: number; rotation: number; distortion: number; cameraMovement: number }; variant: number; bright: number; detail: number; up: number[]; org?: boolean; cos?: boolean; oevo?: number[] | null }): Draw {
    const { p, s, dt, e, ps, bgScale, beat, active, motion, gl, react, t, variant, bright, detail, up, org, cos } = c;
    const pCam = c.pp;   // organism: the structure the formation produces (reach for framing)
    const a = s.audio;
    if (variant !== this.lastVariant) { if (this.lastVariant !== -1) this.resetTok++; this.lastVariant = variant; this.evo.reset(); }
    if (this.evo.sync(Math.round(p.evoRun ?? 0), p.evoSeed ?? 0)) this.resetTok++;
    const on = (p.evoOn ?? 0) > 0.5;
    const energy = active && a && a.trackEnergy.v !== null ? clamp01(a.trackEnergy.v) : e.level;
    if (on) this.evo.step(dt, p.evoSpeed ?? 1, energy, p.evoMusic ?? 1);
    const es = sampleEvolution(p.evoSeed ?? 0, this.evo.t);
    const amt = on ? clamp01(p.evoAmt ?? 0) : 0;
    const base = [p.patSpiral ?? 0, p.patBlobs ?? 0, p.patRings ?? 0, p.patLines ?? 0];
    const w = org || cos ? es.formation.map((f) => 1 + (f - 0.5) * amt * 1.0) : base.map((b, i) => b * (1 + (0.1 + 1.4 * es.formation[i] - 1) * amt));
    const wmax = Math.max(...w);
    if (!org && !cos && wmax < 0.35 && wmax > 0) for (let i = 0; i < 4; i++) w[i] *= 0.35 / wmax;
    const sf = s.safety;
    const slew = Number.isFinite(sf.maxLuminanceSlewPerSec) ? Math.max(0.2, sf.maxLuminanceSlewPerSec) : 2;
    const mv = Math.max(0, (p.moveAmt ?? 1) * motion * gl.speed * gl.move);
    up[26] = mv;
    if (cos) { this.trebPh = (this.trebPh + dt * (0.5 + 2.5 * Math.min(1.5, e.treble * react * Math.max(0, p.trebleMove ?? 1))) * (mv <= 1 ? mv : 1 + 0.3 * Math.log(mv))) % 6283; up[44] = this.trebPh; up[45] = this.features.fineTreble ? 1 : 0; up[46] = this.features.orbit ? 1 : 0; up[47] = this.features.accents ? 1 : 0; }
    if (org) this.wig = (this.wig + dt * (0.5 + 2.4 * e.mid * react * Math.max(0, p.midMove ?? 1) * mv)) % 2000;   // writhing phase: mid-range energy speeds it up, continuous so the structure never jumps
    const seedC = (((p.evoSeed ?? 0) + (p.evoRun ?? 0) * 37) % 1000 + 1000) % 1000;
    let camA = [0, 0, 0, 1], camB = [0, 0, 0, 1], cen = new Float32Array(64), trail = [0, 1, 0.7, 0.6], trailB = [0.9, 0, 0, 0];
    if (cos) {
      const mvT = mv <= 1 ? mv : 1 + 0.3 * Math.log(mv);   // soft saturation: Speed / Movement boosts accelerate travel and orbit far less than linearly (fast fine particles raise pixel flicker; found by the CV2B.3A assessment)
      this.orb = (this.orb + dt * (0.4 + 2.2 * e.mid * react * Math.max(0, p.midMove ?? 1) + (this.features.accents ? 1.2 : 0) * Math.max(0, Math.min(1, beat)) * Math.max(0, p.beatMove ?? 1)) * Math.max(0, p.orbit ?? 1) * mvT) % 100000;
      // attraction centres: CPU, double precision, once per frame (shared by the shader and by camera target tracking)
      const fs = this.formation.step({ dt, kind: p.formation ?? 0, morphS: p.formMorph ?? 5, mode: Math.max(0, Math.min(2, Math.round(p.formAuto ?? 0))), holdS: p.formSecs ?? 20, beatsPer: p.formBeats ?? 32, lock: (p.formLock ?? 0) > 0.5, copies: Math.max(1, Math.min(3, Math.round(p.formCopies ?? 1))), next: p.formNext ?? 0, beat: this.rawBeatNow, seed: seedC, orbitPhase: this.orb, fieldR: Math.max(0.3, p.fieldR ?? 1) * 1.3 });
      this.formInfo = { effective: fs.effective, morphing: fs.morphing, next: fs.next, progress: fs.progress, untilChange: fs.untilChange };
      const centres = fs.centres;
      for (let j = 0; j < 4; j++) { cen[j * 2] = centres[j].x; cen[j * 2 + 1] = centres[j].y; }
      cen[12] = Math.max(0, Math.min(1, p.formAmt ?? 0.85)) * fs.shapeAmt; for (let q = 0; q < fs.shape.length; q++) cen[16 + q] = fs.shape[q];   // outline: 12 segments in view units
      // musical accent (shared bounded accent bank: trigger, attack, decay, duration, cooldown) and automatic colour (shared evolver, exact Lock)
      const acc = this.accent.step({ dt, on: (p.waveOn ?? 0) > 0.5, source: Math.round(p.waveSrc ?? 0), beat: this.rawBeatNow, onset: Math.min(1, this.env.transient * 1.6), level: e.level, strength: p.waveAmt ?? 0.6, attackS: p.waveAtk ?? 0.3, decayS: p.waveDec ?? 1.2, durationS: p.waveDur ?? 2.6, cooldownS: p.waveCool ?? 1, motion: Math.min(1, motion * gl.move), influence: p.waveMusic ?? 1 });
      if (acc.active && !this.accWas) this.accN++;
      this.accWas = acc.active;
      const wsp = Math.max(0.4, Math.min(2.5, p.waveSpeed ?? 1)), wa = seedC * 0.37 + this.accN * 2.4;
      cen[8] = acc.progress * Math.max(0.5, p.waveDur ?? 2.6) * wsp * 1.6; cen[9] = acc.env * acc.amp; cen[10] = 0.35 + 0.5 * acc.progress; cen[13] = Math.max(0, Math.min(2, Math.round(p.waveType ?? 0))); cen[14] = Math.cos(wa); cen[15] = Math.sin(wa);
      const hv = this.colour.step({ dt, legacyHue: (p.colourEvo ?? 1) * (this.phase * 0.01 + es.colour * up[18] * 2), mode: Math.round(p.colMode ?? 0), speed: p.colSpeed ?? 1, amount: p.colAmt ?? 1, music: p.colMusic ?? 1, energy: e.level * react, beat: this.rawBeatNow, lock: (p.colLock ?? 0) > 0.5, seed: p.colSeed ?? 11, enabled: true });
      cen[11] = hv.hue; if (!hv.legacyProgress) up[12] = 0;
      const nC = Math.max(1, Math.min(4, Math.round(p.symmetry ?? 3)));
      const tgt = centreMean(centres, nC);
      const modeIx = Math.max(0, Math.min(CAMERA_MODES.length - 1, Math.round(p.camMode ?? 2)));
      const mode: CameraMode = CAMERA_MODES[modeIx];
      const profileMove = Math.max(0, motion * gl.move), profileSpeed = Math.max(0, motion * gl.speed);   // the profile motion cap (Reduced Motion / Ambient) calms the camera exactly as it calms the particle field
      const L = Math.max(3, Math.min(12, Math.floor((p.complexity ?? 8) * Math.max(0.4, Math.min(1, 0.4 + 0.6 * detail)) + 0.5))), Dmax = L * 0.9 * (p.cloudDepth ?? 1) * 1;
      const bassR = e.bass * react * (p.bassMove ?? 1), exRef = 1 + Math.max(0, p.expand ?? 1) * 0.45 * bassR * Math.min(Math.max(mv, 0), 2);   // the shader's bass expansion at the reference depth
      const out = this.stepCamera(p, mode, { e, react, beat, active, dt, profileMove, profileSpeed, tgt, frame: { aspect: s.quality.width / Math.max(1, s.quality.height), centres: centres.slice(0, nC), clusterR: Math.max(0.3, p.fieldR ?? 1) * 1.3 * 0.6, refDepth: 0.7 * Dmax, projScale: COSMIC_FOV, expansion: exRef } });
      this.camOut = out;
      this.camTravel += (out.travelMul - this.camTravel) * (1 - Math.exp(-Math.min(dt, 0.05) / 0.6));
      // Cosmic Drift: travel distance advances with the "Movement speed" control, the musical energy and the camera mode (continuous, frame-rate independent, never jumps)
      const wp = this.warp.step({ dt, on: (p.warpOn ?? 0) > 0.5, pulses: (p.warpBeat ?? 1) > 0.5, amount: p.warpAmt ?? 1, musical: p.warpMusic ?? 1, accel: p.warpAcc ?? 1, decel: p.warpDec ?? 0.8, durS: p.warpDur ?? 2, coolS: p.warpCool ?? 4, beat: this.rawBeatNow, level: e.level * react, motion: Math.min(1, profileMove) });
      const dWig = dt * Math.max(0, p.flow ?? 0.5) * (0.3 + 1.4 * Math.min(1.5, e.level * react)) * mvT * this.camTravel * wp.factor;
      this.wig = (this.wig + dWig) % 100000;
      // star streaks (CR2): the length follows the ACTUAL resolved travel speed (camera mode x warp), plus an independent music term; formations reduce it so the outline stays readable
      this.vTravel += ((dt > 0 ? dWig / dt : 0) - this.vTravel) * (1 - Math.exp(-dt / 0.15));
      if (dt > 0) { const yr = (out.yaw - this.lastYaw) / dt; this.yawRate += (yr - this.yawRate) * (1 - Math.exp(-dt / 0.2)); } this.lastYaw = out.yaw;
      const trailOn = (p.trailOn ?? 0) > 0.5, camK = (p.trailCam ?? 1) * Math.min(2.5, this.vTravel / 0.7), musK = (p.trailMusic ?? 0.3) * Math.min(1.5, e.level * react) * 0.8;
      const formQ = 1 - 0.6 * cen[12];
      const trK = trailOn ? Math.max(0, Math.min(1.4, (p.trailLen ?? 0.6) * 0.12 * (camK + musK) * formQ)) : 0;
      this.requestedVsEffective.trailScale = trailOn ? formQ : 1; this.requestedVsEffective.warpFactor = wp.factor;
      trail = [trK, p.trailThick ?? 1, p.trailTaper ?? 0.7, p.trailDepth ?? 0.6]; trailB = [p.trailInt ?? 0.9, Math.max(-0.9, Math.min(0.9, Math.atan2(this.yawRate * 0.8, Math.max(0.2, this.vTravel)))) * (p.trailCam ?? 1), trailOn ? 1 : 0, 0];
      camA = [out.x, out.y, out.z, Math.max(0, Math.min(1, (p.frameDepth ?? 1) * (mode === "fly" ? 0.3 : 1)))]; camB = [out.yaw, out.pitch, out.roll, out.fov];
    }
    if (org && c.oevo) cen.set(c.oevo);
    if (org) { const oc = this.organismCamera(pCam, s, dt, e as never, react, gl as never, beat, active, motion); camA = oc.camA; camB = oc.camB; }
    const lowQ = detail < 0.4;
    return {
      background: [0, 0, 0], fill: 0, items: [], shaderLoops: 0, particleCount: 0,
      program: {
        id: cos ? "cosmic" : org ? "organism" : "feedback", kind: "feedback", count: 0, seed: s.seed,
        uniforms: {
          uRes: [s.quality.width, s.quality.height], uPhase: this.phase, uAud: [e.bass * react, e.mid * react, e.treble * react, e.level * react], uAud2: [beat, org || cos ? this.wig : 0, this.env.transient, active ? 0 : 1],
          uPal: Array.from(ps.stops), uBg: [ps.bg[0] * bgScale * 0.5, ps.bg[1] * bgScale * 0.5, ps.bg[2] * bgScale * 0.5], uBright: bright, uP: up,
          uMod: cos ? [0, 0, 0, Math.max(0.4, Math.min(1, 0.4 + 0.6 * detail))] : [t.scale * motion * react * gl.move, t.rotation * motion * react * gl.move, t.distortion * react * gl.move, t.cameraMovement * motion * react * gl.move], uVar: variant,
          uFb: [Math.min(dt, 0.05), slew, Number.isFinite(sf.maxFlashesPerSecond) ? sf.maxFlashesPerSecond : 1, 0], uEvoA: [es.rot, es.distort, es.colour, es.dir], uEvoB: [w[0], w[1], w[2], w[3]], uEvoC: [es.scale, es.complexity, cos || org ? seedC : 0, cos ? this.orb : 0], uCamA: camA, uCamB: camB, uCen: cen, uTrail: trail, uTrailB: trailB,
          uFbScale: cos ? (detail >= 0.7 ? 0.7 : detail >= 0.4 ? 0.55 : 0.42) : detail >= 0.7 ? 1 : detail >= 0.4 ? 0.75 : 0.5, uBloomScale: detail >= 0.7 ? 0.5 : 0.25, uBloomTaps: lowQ ? 0 : 1, uBloomThr: p.bloomThr ?? 0.3, uBloomRad: p.glowRad ?? 1,
          uGlowOn: (p.bloom ?? 0) > 0.02 ? 1 : 0, uGlowAmt: Math.min(1.5, p.bloom ?? 0) * 0.4, uResetTok: this.resetTok, uSrc: cos ? 2 : org ? 1 : 0,
        },
      },
    };
  }

  private syncPalette(s: RenderState): void {
    const lp = s.look?.palette;
    if (!lp) { if (!this.palKey) this.palKey = "default"; return; }
    const key = lp.id + "|" + lp.stops.map((x) => x.color + x.pos.toFixed(3)).join(",") + "|" + lp.background;
    if (key === this.palKey) return;
    const v = validatePalette({ id: lp.id, name: lp.id, owner: "factory", stops: lp.stops, background: lp.background });
    if (!v.ok) return;
    const first = this.palKey === "" || this.palKey === "default";
    this.pal.set(v.palette, 1.5, first);
    this.palKey = key;
  }

  /** True while a palette crossfade is in progress (UI/diagnostics). */
  get paletteTransitioning(): boolean { return this.pal.active; }
  reset(): void { this.env = { bass: 0, mid: 0, treble: 0, level: 0, peak: 0, onset: 0, transient: 0 }; this.spec.fill(0); this.peaks.fill(0); this.hold.fill(0); this.phase = 0; this.wig = 0; this.orb = 0; this.trebPh = 0; this.camera.reset(); this.warp.reset(); this.sfbTok++; this.vTravel = 0; this.formation.reset(); this.waves.reset(); this.hue.reset(); this.sched.reset(); this.accent.reset(); this.colour.reset(); this.accN = 0; this.accWas = false; this.formInfo = null; this.camOut = null; this.camTravel = 1; this.free = 0; this.gov.reset(0); this.mapEval.reset(); this.evo.reset(); this.resetTok++; this.lastVariant = -1; }
}
