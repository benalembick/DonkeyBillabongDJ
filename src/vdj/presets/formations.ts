/**
 * Spatial musical evolution for the analytic particle fields (cinematic workstream WP6). Pure and deterministic: no GPU work, no randomness except the formation seed.
 *
 *  - FORMATIONS: named layouts of the (up to) 4 attraction centres. "Seeded" is the original seeded layout, so nothing changes unless the operator picks another.
 *  - FormationController: morphs smoothly between layouts (never a jump, also when the choice changes mid-morph), advances on the music ("Change with the music": every N detected
 *    beats, rate-limited) or by operator action (Next formation), and can be locked.
 *  - ShockwaveBank: a bounded, rate-limited ring that expands from the formation centre on strong beats and pushes matter outward. It changes POSITION and hue only, never
 *    luminance, so it cannot raise the flash rate; its strength is also scaled by the profile motion cap.
 *  - HueController: colour evolution that can follow the music's energy and can be held (locked) without a jump.
 */
import { analyticCentres, type Centre } from "./particleField";

export const FORMATION_NAMES = ["Seeded", "Ring", "Line", "Triangle", "Twin clusters", "Spiral arm", "Cross"] as const;
export const FORMATION_COUNT = FORMATION_NAMES.length;
const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const fin = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const smooth = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const rot = (c: Centre, a: number): Centre => ({ x: c.x * Math.cos(a) - c.y * Math.sin(a), y: c.x * Math.sin(a) + c.y * Math.cos(a) });

/** World-xy positions of the 4 centres for a formation. fieldR is the already scaled field radius (control x 1.3). */
export function formationLayout(kind: number, seed: number, orbitPhase: number, fieldR: number): Centre[] {
  const k = ((Math.round(fin(kind, 0)) % FORMATION_COUNT) + FORMATION_COUNT) % FORMATION_COUNT;
  if (k === 0) return analyticCentres(seed, orbitPhase, fieldR);
  const R = fieldR * 1.2 * 1.05, spin = 0.3 + (((seed % 7) + 7) % 7) * 0.12 + orbitPhase * 0.02;
  const squash = (c: Centre): Centre => ({ x: c.x, y: c.y * 0.7 });
  let raw: Centre[];
  switch (k) {
    case 1: raw = [0, 1, 2, 3].map((j) => rot({ x: R, y: 0 }, spin + (j * TAU) / 4)); break;
    case 2: raw = [0, 1, 2, 3].map((j) => rot({ x: (j - 1.5) * R * 0.75, y: 0 }, spin * 0.5)); break;
    case 3: raw = [...[0, 1, 2].map((j) => rot({ x: R, y: 0 }, spin + (j * TAU) / 3)), { x: 0, y: 0 }]; break;
    case 4: raw = [{ x: -R * 0.85, y: -R * 0.12 }, { x: -R * 0.85, y: R * 0.18 }, { x: R * 0.85, y: -R * 0.18 }, { x: R * 0.85, y: R * 0.12 }].map((c) => rot(c, spin * 0.4)); break;
    case 5: raw = [0, 1, 2, 3].map((j) => rot({ x: R * (0.3 + 0.28 * j), y: 0 }, spin + j * 0.95)); break;
    default: raw = [{ x: 0, y: 0 }, { x: R, y: 0 }, { x: -R, y: 0 }, { x: 0, y: R }]; break;
  }
  return raw.map(squash);
}

/** Segments per formation outline (every outline is resampled to exactly this many so formations can morph point by point). */
export const SHAPE_SEGMENTS = 12;
/** Number of floats in a packed outline: 12 segments x (ax, ay, bx, by). */
export const SHAPE_FLOATS = SHAPE_SEGMENTS * 4;
type Pt = { x: number; y: number };
function poly(pts: Pt[], closed: boolean, n: number): Pt[] {
  // resample a polyline to n+1 points evenly by arc length
  const P = closed ? [...pts, pts[0]] : pts; const len: number[] = [0];
  for (let i = 1; i < P.length; i++) len.push(len[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y));
  const L = len[len.length - 1] || 1; const out: Pt[] = []; let j = 1;
  for (let k = 0; k <= n; k++) { const d = (k / n) * L; while (j < P.length - 1 && len[j] < d) j++; const u = clamp((d - len[j - 1]) / Math.max(1e-6, len[j] - len[j - 1]), 0, 1); out.push({ x: P[j - 1].x + (P[j].x - P[j - 1].x) * u, y: P[j - 1].y + (P[j].y - P[j - 1].y) * u }); }
  return out;
}
const ringPts = (cx: number, cy: number, r: number, n: number): Pt[] => Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos((i / n) * TAU), y: cy + r * Math.sin((i / n) * TAU) }));
/**
 * The visible outline of a formation, in VIEW units (a screen-stable coordinate: 0.8 is the top edge at zoom 1), as 12 segments [ax, ay, bx, by]...
 * Index 0 (Seeded) is the free particle field and has no outline (returns null). The same outline is drawn at every depth, so it reads as one structure in the picture.
 */
/** copies (1-3) draws the Triangle again at other scales and rotations (the 'many triangles' look); only the Triangle uses it, the other outlines stay single. Computed on the CPU so the shader is unchanged. */
export function formationShape(kind: number, seed: number, spin: number, copies = 1): number[] | null {
  const k = ((Math.round(fin(kind, 0)) % FORMATION_COUNT) + FORMATION_COUNT) % FORMATION_COUNT;
  if (k === 0) return null;
  const R = 0.5; let pts: Pt[]; let closed = true;
  switch (k) {
    case 1: pts = ringPts(0, 0, R, 12); break;
    case 2: pts = [{ x: -0.78, y: -0.2 }, { x: 0.78, y: 0.2 }]; closed = false; break;
    case 3: pts = [0, 1, 2].map((j) => ({ x: 0.62 * Math.cos(Math.PI / 2 + (j * TAU) / 3), y: 0.62 * Math.sin(Math.PI / 2 + (j * TAU) / 3) - 0.08 })); break;
    case 4: pts = []; break;
    case 5: pts = Array.from({ length: 40 }, (_, i) => { const t = i / 39, a = t * TAU * 1.6, r = 0.06 + 0.58 * t; return { x: r * Math.cos(a), y: r * Math.sin(a) }; }); closed = false; break;
    default: pts = []; break;
  }
  let out: Pt[][] = [];
  if (k === 4) { out = [poly(ringPts(-0.45, 0, 0.22, 6), true, 6), poly(ringPts(0.45, 0, 0.22, 6), true, 6)]; }
  else if (k === 6) { out = [poly([{ x: -0.6, y: 0 }, { x: 0.6, y: 0 }], false, 6), poly([{ x: 0, y: -0.6 }, { x: 0, y: 0.6 }], false, 6)]; }
  else if (k === 3 && copies >= 2) {
    const nC = Math.min(3, Math.round(copies)), SC = [1, 0.55, 1.75], RT = [0, 0.7, -0.45];
    for (let c = 0; c < nC; c++) { const cc = Math.cos(RT[c]), sn = Math.sin(RT[c]); const tp = pts.map((q) => ({ x: (q.x * cc - q.y * sn) * SC[c], y: (q.x * sn + q.y * cc) * SC[c] })); out.push([...tp, tp[0]]); }
  }
  else out = [poly(pts, closed, SHAPE_SEGMENTS)];
  const a = fin(spin, 0) + (k === 1 || k === 4 ? 0 : (((seed % 5) + 5) % 5) * 0.0), ca = Math.cos(a), sa = Math.sin(a);
  const res: number[] = [];
  for (const line of out) for (let i = 0; i < line.length - 1; i++) { const A = line[i], B = line[i + 1]; res.push(A.x * ca - A.y * sa, A.x * sa + A.y * ca, B.x * ca - B.y * sa, B.x * sa + B.y * ca); }
  while (res.length < SHAPE_FLOATS) res.push(0, 0, 0, 0);
  return res.slice(0, SHAPE_FLOATS);
}
const SHAPE_KINDS = FORMATION_COUNT - 1;
/** The formation that Next / automatic change goes to: cycles through the six outlined formations (Seeded steps to Ring). */
export const nextFormation = (k: number): number => (k <= 0 ? 1 : (k % SHAPE_KINDS) + 1);

export type EvolutionMode = 0 | 1 | 2;   // Manual, Musical (every N detected beats), Continuous (every N seconds, no beat grid needed)
export const EVOLUTION_MODE_NAMES = ["Manual", "Musical", "Continuous"] as const;

export interface FormationInput {
  dt: number;
  /** operator choice 0..N-1 (0 = seeded layout) */
  kind: number;
  /** morph duration in seconds */
  morphS: number;
  /** 0 Manual, 1 Musical (every beatsPer detected beats), 2 Continuous (every holdS seconds). Legacy: auto=true meant Musical. */
  mode?: number;
  auto?: boolean;
  beatsPer: number;
  holdS?: number;
  /** hold the current formation: automatic changes and Next are ignored while locked */
  lock: boolean;
  /** monotonically changing counter: a change means "Next formation" */
  next: number;
  /** Triangle copies 1..3 */
  copies?: number;
  /** beat pulse 0..2 */
  beat: number;
  seed: number;
  orbitPhase: number;
  fieldR: number;
}
export interface FormationState {
  effective: number; mix: number; morphing: boolean; centres: Centre[];
  /** formation being shown (target of a morph) and the one that comes next */
  next: number; progress: number;
  /** the outline to draw, packed (SHAPE_FLOATS), and how strongly it is present 0..1 (fades when going to / from the free field) */
  shape: number[]; shapeAmt: number;
  /** seconds (Continuous) or beats (Musical) until the next automatic change, or null */
  untilChange: number | null;
}

export class FormationController {
  private cur = 0; private lastKind = NaN; private lastNext = NaN; private beatHigh = false; private beatsSince = 0; private sinceBeat = 9; private since = 0;
  private snap: Centre[] | null = null; private m = 1; private shown: Centre[] = [];
  private shapeFrom: number[] | null = null; private shapeTo: number[] | null = null; private shapeShown: number[] = new Array(SHAPE_FLOATS).fill(0); private ampFrom = 0; private ampTo = 0; private prevCur = 0;
  reset(): void { this.cur = 0; this.lastKind = NaN; this.lastNext = NaN; this.beatHigh = false; this.beatsSince = 0; this.sinceBeat = 9; this.since = 0; this.snap = null; this.m = 1; this.shown = []; this.shapeFrom = null; this.shapeTo = null; this.shapeShown = new Array(SHAPE_FLOATS).fill(0); this.ampFrom = 0; this.ampTo = 0; this.prevCur = 0; }
  get effective(): number { return this.cur; }
  step(i: FormationInput): FormationState {
    const dt = clamp(fin(i.dt, 0), 0, 0.05);
    const kind = ((Math.round(fin(i.kind, 0)) % FORMATION_COUNT) + FORMATION_COUNT) % FORMATION_COUNT;
    const first = this.shown.length === 0;
    let go = -1;
    if (kind !== this.lastKind) { if (!Number.isNaN(this.lastKind) || first) go = kind; this.lastKind = kind; }
    const nx = Math.round(fin(i.next, 0));
    if (!Number.isNaN(this.lastNext) && nx !== this.lastNext && !i.lock) go = nextFormation(go >= 0 ? go : this.cur);
    this.lastNext = nx;
    const mode = i.mode ?? (i.auto ? 1 : 0);
    this.sinceBeat += dt;
    const b = fin(i.beat, 0);
    if (b > 0.75 && !this.beatHigh && this.sinceBeat > 0.25) { this.beatHigh = true; this.sinceBeat = 0; this.beatsSince++; }
    if (b < 0.4) this.beatHigh = false;
    const beatsPer = clamp(Math.round(fin(i.beatsPer, 32)), 4, 128), holdS = clamp(fin(i.holdS ?? 20, 20), 3, 300);
    let until: number | null = null;
    if (i.lock || mode === 0) { this.beatsSince = 0; this.since = 0; }
    else if (this.m >= 1) {   // the countdown runs only once the previous morph has finished, so a formation is always shown for at least its hold
      this.since += dt;
      if (mode === 2) { until = Math.max(0, holdS - this.since); if (this.since >= holdS && go < 0) go = nextFormation(this.cur); }
      else { until = Math.max(0, beatsPer - this.beatsSince); if (this.beatsSince >= beatsPer && go < 0) go = nextFormation(this.cur); }
    }
    if (go >= 0) { this.beatsSince = 0; this.since = 0; }
    const want = go >= 0 ? go : first ? kind : this.cur;
    const target = formationLayout(want, fin(i.seed, 0), fin(i.orbitPhase, 0), fin(i.fieldR, 1.3));
    const sh = formationShape(want, fin(i.seed, 0), 0, i.copies ?? 1);
    if (first) { this.cur = want; this.prevCur = want; this.shown = target; this.m = 1; this.shapeTo = sh; this.shapeFrom = sh; this.ampFrom = this.ampTo = sh ? 1 : 0; this.shapeShown = sh ?? this.shapeShown; return this.state(false, until); }
    if (want !== this.cur) {
      this.snap = this.shown.map((c) => ({ ...c })); this.m = 0; this.prevCur = this.cur; this.cur = want;
      // the outline morphs point by point; when the old formation had no outline (free field) the new one fades in, and the other way round
      this.shapeFrom = formationShape(this.prevCur, fin(i.seed, 0), 0) ? this.shapeShown.slice() : sh ?? this.shapeShown.slice(); this.ampFrom = this.ampTo; this.shapeTo = sh ?? this.shapeFrom; this.ampTo = sh ? 1 : 0;
    }
    if (this.m < 1) {
      this.m = Math.min(1, this.m + dt / clamp(fin(i.morphS, 5), 0.5, 20));
      const e = smooth(this.m), s = this.snap!;
      this.shown = target.map((c, j) => ({ x: s[j].x + (c.x - s[j].x) * e, y: s[j].y + (c.y - s[j].y) * e }));
      const f = this.shapeFrom!, t = this.shapeTo ?? f; this.shapeShown = f.map((v, j) => v + ((t[j] ?? v) - v) * e);
    } else { this.shown = target; if (sh) this.shapeShown = sh; }
    return this.state(this.m < 1, until);
  }
  private state(morphing: boolean, until: number | null): FormationState {
    const e = smooth(this.m);
    return { effective: this.cur, mix: this.m, morphing, centres: this.shown, next: nextFormation(this.cur), progress: this.m, shape: this.shapeShown, shapeAmt: this.ampFrom + (this.ampTo - this.ampFrom) * e, untilChange: until };
  }
}

export interface WaveInput { dt: number; on: boolean; beat: number; amount: number; speed: number; motion: number }
export interface WaveOut { radius: number; strength: number; width: number; accent: number }
/** At most one wave at a time (its life is the minimum spacing), so the shader needs one ring and strength fades to 0 before the next can start. */
export class ShockwaveBank {
  private age = -1; private last = 9; private high = false; private amp = 0; private life = 2.4;
  reset(): void { this.age = -1; this.last = 9; this.high = false; this.amp = 0; }
  get active(): boolean { return this.age >= 0; }
  step(i: WaveInput): WaveOut {
    const dt = clamp(fin(i.dt, 0), 0, 0.05), sp = clamp(fin(i.speed, 1), 0.4, 2.5), amt = clamp(fin(i.amount, 0.6), 0, 1.5) * clamp(fin(i.motion, 1), 0, 1);
    this.last += dt; const b = fin(i.beat, 0);
    if (b < 0.4) this.high = false;
    if (i.on && amt > 0 && b > 0.8 && !this.high) { this.high = true; if (this.age < 0 && this.last > 0.5) { this.age = 0; this.last = 0; this.amp = amt * Math.min(1, b); this.life = 2.6 / sp; } }
    if (this.age < 0) return { radius: 0, strength: 0, width: 0.4, accent: 0 };
    this.age += dt;
    if (this.age > this.life) { this.age = -1; return { radius: 0, strength: 0, width: 0.4, accent: 0 }; }
    const u = this.age / this.life, fade = Math.pow(1 - u, 1.5) * smooth(this.age / 0.3);
    return { radius: this.age * sp * 1.6, strength: this.amp * fade, width: 0.35 + 0.5 * u, accent: fade };
  }
}

export interface HueInput { dt: number; live: number; mode: number; energy: number; lock: boolean; amount: number }
/** Extra hue offset for the particle colours. Lock holds the current hue exactly and resumes from it (no jump). */
export class HueController {
  private acc = 0; private off = 0; private wasLocked = false; private frozen = 0;
  reset(): void { this.acc = 0; this.off = 0; this.wasLocked = false; this.frozen = 0; }
  /** returns { hueExtra, progression }: progression 0 while locked (the shader's own hue progression is switched off). */
  step(i: HueInput): { hueExtra: number; progression: number } {
    const dt = clamp(fin(i.dt, 0), 0, 0.05);
    if (i.lock) {
      if (!this.wasLocked) { this.frozen = fin(i.live, 0) + this.off + this.acc; this.wasLocked = true; }
      return { hueExtra: this.frozen, progression: 0 };
    }
    if (this.wasLocked) { this.off = this.frozen - fin(i.live, 0) - this.acc; this.wasLocked = false; }
    if (Math.round(fin(i.mode, 0)) === 1) this.acc += dt * 0.03 * clamp(fin(i.amount, 1), 0, 2) * (0.15 + clamp(fin(i.energy, 0), 0, 1.5));
    return { hueExtra: this.off + this.acc, progression: 1 };
  }
}
