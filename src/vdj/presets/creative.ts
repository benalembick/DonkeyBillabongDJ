/**
 * Shared spatial evolution controllers for the cinematic visualisers (Magnetic Universe, Electric Organism; Cosmic Drift keeps its own geometry controller in formations.ts).
 * Pure and deterministic, no GPU work:
 *  - FormationScheduler: which formation is shown, which is next, morph progress; Manual / Musical (every N detected beats) / Continuous (every N seconds, no beat grid).
 *    A change requested during a morph is queued and starts when the morph completes, so the picture never jumps between two half-finished states.
 *  - AccentBank: one bounded musical accent at a time (attack / sustain / decay, cooldown), triggered by beat, onset or energy peaks. Moves matter and hue only.
 *  - ColourEvolver: automatic colour evolution modes with an exact Lock (no jump on lock or unlock).
 */
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const fin = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const smooth = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

export interface SchedulerInput {
  dt: number;
  /** operator's choice 0..count-1 */
  kind: number;
  /** number of formations; the automatic cycle visits 1..count-1 (0 = the free field) */
  count: number;
  morphS: number;
  /** 0 Manual, 1 Musical, 2 Continuous */
  mode: number;
  beatsPer: number;
  holdS: number;
  lock: boolean;
  next: number;
  /** undeformed beat pulse 0..1 (timing trigger only) */
  beat: number;
}
export interface SchedulerState {
  from: number; to: number; morph: number; morphing: boolean;
  /** formation shown (the one being morphed to) and the next automatic one */
  effective: number; next: number;
  untilChange: number | null;
  /** true when Musical mode is selected but no beat has been detected for a while, so changes fall back to the Continuous timer */
  fallback: boolean;
}
export const nextInCycle = (k: number, count: number): number => (k <= 0 ? 1 : (k % (count - 1)) + 1);

export class FormationScheduler {
  private from = 0; private to = 0; private m = 1; private pending = -1; private lastKind = NaN; private lastNext = NaN;
  private beatHigh = false; private sinceBeat = 9; private beatsSince = 0; private since = 0; private sinceAnyBeat = 99;
  reset(): void { this.from = 0; this.to = 0; this.m = 1; this.pending = -1; this.lastKind = NaN; this.lastNext = NaN; this.beatHigh = false; this.sinceBeat = 9; this.beatsSince = 0; this.since = 0; this.sinceAnyBeat = 99; }
  step(i: SchedulerInput): SchedulerState {
    const dt = clamp(fin(i.dt, 0), 0, 0.05), count = Math.max(2, Math.round(i.count));
    const kind = ((Math.round(fin(i.kind, 0)) % count) + count) % count;
    let want = -1;
    if (Number.isNaN(this.lastKind)) { this.from = this.to = kind; this.m = 1; }
    else if (kind !== this.lastKind) want = kind;
    this.lastKind = kind;
    const nx = Math.round(fin(i.next, 0));
    if (!Number.isNaN(this.lastNext) && nx !== this.lastNext && !i.lock) want = nextInCycle(this.pending >= 0 ? this.pending : this.to, count);
    this.lastNext = nx;
    this.sinceBeat += dt; this.sinceAnyBeat += dt;
    const b = fin(i.beat, 0);
    if (b > 0.75 && !this.beatHigh && this.sinceBeat > 0.25) { this.beatHigh = true; this.sinceBeat = 0; this.beatsSince++; this.sinceAnyBeat = 0; }
    if (b < 0.4) this.beatHigh = false;
    const beatsPer = clamp(Math.round(fin(i.beatsPer, 32)), 4, 128), holdS = clamp(fin(i.holdS, 20), 3, 300), mode = Math.round(fin(i.mode, 0));
    let until: number | null = null, fallback = false;
    if (i.lock || mode === 0) { this.beatsSince = 0; this.since = 0; }
    else if (this.m >= 1 && this.pending < 0) {
      this.since += dt;
      fallback = mode === 1 && this.sinceAnyBeat > 8;
      if (mode === 2 || fallback) { until = Math.max(0, holdS - this.since); if (this.since >= holdS && want < 0) want = nextInCycle(this.to, count); }
      else { until = Math.max(0, beatsPer - this.beatsSince); if (this.beatsSince >= beatsPer && want < 0) want = nextInCycle(this.to, count); }
    }
    if (want >= 0) { this.beatsSince = 0; this.since = 0; if (want !== this.to || this.pending >= 0) { if (this.m >= 1) this.start(want); else this.pending = want === this.to ? -1 : want; } }
    if (this.m < 1) {
      this.m = Math.min(1, this.m + dt / clamp(fin(i.morphS, 5), 0.5, 20));
      if (this.m >= 1) { this.from = this.to; if (this.pending >= 0) { const p = this.pending; this.pending = -1; if (p !== this.to) this.start(p); } }
    }
    const shown = this.pending >= 0 ? this.pending : this.to;
    return { from: this.from, to: this.to, morph: smooth(this.m), morphing: this.m < 1, effective: shown, next: nextInCycle(shown, count), untilChange: until, fallback };
  }
  private start(k: number): void { this.from = this.to; this.to = k; this.m = 0; }
}

export interface AccentInput {
  dt: number; on: boolean;
  /** 0 beat, 1 onset, 2 energy peak */
  source: number;
  beat: number; onset: number; level: number;
  /** 0..2: 0.3 subtle, 0.7 moderate, 1.2 strong, 2 dramatic */
  strength: number;
  attackS: number; decayS: number; durationS: number; cooldownS: number;
  /** profile motion cap 0..1 */
  motion: number;
  /** 0..2 how strongly the trigger's own size scales the accent */
  influence: number;
}
export interface AccentOut { active: boolean; env: number; progress: number; amp: number }
/** Cinematic warp (Cosmic Drift): a bounded multiplier on the apparent TRAVEL speed through the star field. It accelerates and decelerates smoothly, follows the musical energy and takes beat-triggered pulses (duration, cooldown). It never touches the audio transport. */
export interface WarpInput { dt: number; on: boolean; pulses: boolean; amount: number; musical: number; accel: number; decel: number; durS: number; coolS: number; beat: number; level: number; motion: number }
export class WarpBank {
  factor = 1; env = 0; private age = -1; private cool = 0; private high = false;
  reset(): void { this.factor = 1; this.env = 0; this.age = -1; this.cool = 0; this.high = false; }
  step(i: WarpInput): { factor: number; env: number; active: boolean } {
    const dt = Math.max(0, Math.min(0.05, Number.isFinite(i.dt) ? i.dt : 0));
    this.cool = Math.max(0, this.cool - dt);
    const b = Number.isFinite(i.beat) ? i.beat : 0;
    if (b < 0.4) this.high = false;
    const dur = Math.max(0.5, i.durS);
    if (i.on && i.pulses && b > 0.8 && !this.high) { this.high = true; if (this.age < 0 && this.cool <= 0) { this.age = 0; this.cool = Math.max(0, i.coolS) + dur; } }
    if (this.age >= 0) { this.age += dt; const x = this.age / dur; this.env = x < 0.2 ? x / 0.2 : x < 0.6 ? 1 : Math.max(0, 1 - (x - 0.6) / 0.4); if (this.age > dur) { this.age = -1; this.env = 0; } } else this.env = 0;
    const m = Math.max(0, Math.min(1, i.motion));
    const target = i.on ? 1 + Math.max(0, i.amount) * m * (Math.max(0, i.musical) * Math.max(0, Math.min(1.5, i.level)) * 1.1 + this.env * 2.0) : 1;
    const t = Math.min(4, target), rate = Math.max(0.2, t > this.factor ? i.accel : i.decel);
    this.factor += (t - this.factor) * (1 - Math.exp(-dt * rate * 2));
    this.factor = Math.max(1, Math.min(4, this.factor));
    return { factor: this.factor, env: this.env, active: this.age >= 0 };
  }
}

export class AccentBank {
  private age = -1; private cool = 9; private high = false; private amp = 0; private dur = 1; private lvlAvg = 0;
  reset(): void { this.age = -1; this.cool = 9; this.high = false; this.amp = 0; this.lvlAvg = 0; }
  get active(): boolean { return this.age >= 0; }
  step(i: AccentInput): AccentOut {
    const dt = clamp(fin(i.dt, 0), 0, 0.05); this.cool += dt;
    const src = Math.round(fin(i.source, 0));
    const lvl = clamp(fin(i.level, 0), 0, 1.5); this.lvlAvg += (lvl - this.lvlAvg) * Math.min(1, dt / 1.5);
    const trig = src === 1 ? fin(i.onset, 0) : src === 2 ? clamp((lvl - this.lvlAvg) * 4 + 0.3, 0, 1.2) : fin(i.beat, 0);
    if (trig < 0.4) this.high = false;
    const str = clamp(fin(i.strength, 0.8), 0, 2) * clamp(fin(i.motion, 1), 0, 1);
    const cooldown = clamp(fin(i.cooldownS, 1), 0.2, 10);
    if (i.on && str > 0 && trig > 0.75 && !this.high) {
      this.high = true;
      if (this.age < 0 && this.cool >= cooldown) { this.age = 0; this.cool = 0; this.dur = clamp(fin(i.durationS, 2.4), 0.5, 8); this.amp = str * (1 - clamp(fin(i.influence, 1), 0, 2) * 0.35 * (1 - Math.min(1, trig))); }
    }
    if (this.age < 0) return { active: false, env: 0, progress: 0, amp: 0 };
    this.age += dt;
    if (this.age > this.dur) { this.age = -1; return { active: false, env: 0, progress: 0, amp: 0 }; }
    const atk = clamp(fin(i.attackS, 0.15), 0.02, 2), dec = clamp(fin(i.decayS, 1.2), 0.1, 6);
    const env = smooth(this.age / atk) * (1 - smooth((this.age - (this.dur - dec)) / dec));
    return { active: true, env, progress: this.age / this.dur, amp: this.amp };
  }
}

export const COLOUR_MODE_NAMES = ["Palette (default)", "Musical", "Slow", "Continuous", "Beat accent", "Seeded journey"] as const;
export interface ColourInput { /** the visual's own legacy colour progression (hue units) so Lock can freeze the total exactly */ legacyHue?: number; dt: number; mode: number; speed: number; amount: number; music: number; energy: number; beat: number; lock: boolean; seed: number; enabled: boolean }
export interface ColourOut {
  /** extra hue offset added to the palette position (0 in the default mode) */
  hue: number;
  /** true when the visual's own legacy colour progression should keep running (default mode only; always false while locked) */
  legacyProgress: boolean;
  /** 0..1: how strongly the hue varies across the structure (flows along arcs / branches) */
  spatial: number;
}
export class ColourEvolver {
  private dyn = 0; private shift = 0; private kick = 0; private high = false; private wasLocked = false; private frozen = 0; private t = 0; private frozenSp = 0;
  reset(): void { this.dyn = 0; this.shift = 0; this.kick = 0; this.high = false; this.wasLocked = false; this.frozen = 0; this.t = 0; this.frozenSp = 0; }
  step(i: ColourInput): ColourOut {
    const dt = clamp(fin(i.dt, 0), 0, 0.05), mode = i.enabled ? Math.round(fin(i.mode, 0)) : 0, spd = clamp(fin(i.speed, 1), 0, 3), amt = clamp(fin(i.amount, 1), 0, 2), mus = clamp(fin(i.music, 1), 0, 2);
    const b = fin(i.beat, 0); if (b < 0.4) this.high = false;
    if (!i.lock) {
      this.t += dt * spd;
      if (mode === 1) this.dyn += dt * 0.03 * spd * amt * (0.15 + mus * clamp(fin(i.energy, 0), 0, 1.5));
      else if (mode === 2) this.dyn += dt * 0.004 * spd * amt;
      else if (mode === 3) this.dyn += dt * 0.03 * spd * amt;
      else if (mode === 4) { if (b > 0.75 && !this.high) { this.high = true; this.kick += 0.07 * amt * (0.4 + 0.6 * mus); } this.kick = Math.max(0, this.kick - dt * 0.05 * (0.5 + spd)); }
      else if (mode === 5) { const s = fin(i.seed, 0) * 0.137; this.dyn = amt * (0.28 * Math.sin(this.t * 0.05 + s) + 0.17 * Math.sin(this.t * 0.0123 + s * 2.3) + 0.1 * Math.sin(this.t * 0.0311 + s * 5.1)); }
    }
    const L = fin(i.legacyHue, 0), dynOut = this.dyn + this.kick;
    const outNow = mode === 0 ? this.shift : dynOut + this.shift, totalNow = outNow + (mode === 0 ? L : 0), spatial = mode === 0 ? 0 : clamp(amt * 0.5, 0, 1);
    if (i.lock) { if (!this.wasLocked) { this.frozen = totalNow; this.frozenSp = spatial; this.wasLocked = true; } return { hue: this.frozen, legacyProgress: false, spatial: this.frozenSp }; }
    if (this.wasLocked) { this.shift = this.frozen - (mode === 0 ? L : dynOut); this.wasLocked = false; return { hue: mode === 0 ? this.shift : dynOut + this.shift, legacyProgress: mode === 0, spatial }; }
    return { hue: outNow, legacyProgress: mode === 0, spatial };
  }
}

/** Formation inventories and discrete-option labels per cinematic visualiser (the UI reads these; the renderers use the numeric ids). */
export const FORMATION_SETS: Record<string, { names: string[]; thumbPrefix: string }> = {
  "factory.cosmic-drift": { names: ["Seeded", "Ring", "Line", "Triangle", "Twin clusters", "Spiral arm", "Cross"], thumbPrefix: "form" },
  "factory.magnetic-universe": { names: ["Seeded field", "Magnetic arcs", "Orbital rings", "Cosmic web", "Magnetic vortex", "Interacting fields", "Magnetic ribbons"], thumbPrefix: "mag" },
  "factory.electric-organism": { names: ["Seeded organism", "Radial life", "Neural network", "Root system", "Tendril forest", "Living spiral", "Interconnected colonies"], thumbPrefix: "org" },
};
const ACCENT_TYPES: Record<string, string[]> = {
  "factory.cosmic-drift": ["Expanding ring", "Travelling displacement wave", "Stellar redistribution"],
  "factory.magnetic-universe": ["Radial magnetic shockwave", "Travelling field disturbance", "Orbital expansion pulse", "Temporary magnetic repulsion", "Ribbon displacement", "Directional particle wave"],
  "factory.electric-organism": ["Growth pulse", "Branch surge", "Breathing wave", "Neural pulse", "Tendril wave", "Organic bloom"],
};
export function paramEnum(presetId: string | null | undefined, id: string): string[] | undefined {
  if (id === "formAuto") return ["Manual", "Musical", "Continuous"];
  if (id === "waveSrc") return ["Beat", "Onset", "Energy peak"];
  if (id === "waveType") return presetId ? ACCENT_TYPES[presetId] : undefined;
  if (id === "colMode") return [...COLOUR_MODE_NAMES];
  if (id === "nodePlace") return ["Mixed", "Junctions", "Tips", "Along branches", "Organic centres"];
  if (id === "enDir") return ["Forward", "Reverse", "Alternating (seeded)"];
  if (id === "pulseDir") return ["Root to tip", "Tip to root", "Alternating (seeded)", "Both directions"];
  return undefined;
}

/**
 * Electric Organism structure profiles. Each formation is a set of absolute structural settings for the branch hierarchy (arm count, depth, spread, ratio, curvature, twist, links, independence, timing,
 * thickness) plus layout terms: spiral twist, whole-tree rotation, origin offset and colony count. Morphing blends the numbers and the tree retracts while the arm count changes, then regrows.
 * Formation 0 (Seeded organism) is the variation's own settings.
 */
export interface OrganismProfile { arms: number; levels: number; angle: number; ratio: number; curvature: number; twist: number; links: number; asym: number; stagger: number; thick: number; spiral: number; rot: number; yoff: number; colony: number }
export const ORGANISM_PROFILES: Record<number, OrganismProfile> = {
  1: { arms: 6, levels: 6, angle: 0.55, ratio: 0.72, curvature: 0.35, twist: 0.2, links: 0, asym: 0.25, stagger: 0.25, thick: 1.0, spiral: 0, rot: 0, yoff: 0, colony: 0 },
  2: { arms: 7, levels: 4, angle: 0.95, ratio: 0.64, curvature: 0.2, twist: 0.1, links: 1, asym: 0.3, stagger: 0.2, thick: 0.6, spiral: 0, rot: 0, yoff: 0, colony: 0 },
  3: { arms: 1, levels: 7, angle: 0.55, ratio: 0.78, curvature: 0.75, twist: 0.4, links: 0, asym: 0.9, stagger: 0.5, thick: 1.25, spiral: 0, rot: Math.PI / 2, yoff: 0.62, colony: 0 },
  4: { arms: 10, levels: 3, angle: 0.22, ratio: 0.88, curvature: 1.6, twist: 1.0, links: 0, asym: 1, stagger: 0.9, thick: 0.55, spiral: 0, rot: 0, yoff: 0, colony: 0 },
  5: { arms: 3, levels: 5, angle: 0.5, ratio: 0.74, curvature: 0.5, twist: 0.5, links: 0, asym: 0.45, stagger: 0.4, thick: 0.9, spiral: 2.4, rot: 0, yoff: 0, colony: 0 },
  6: { arms: 4, levels: 4, angle: 0.6, ratio: 0.7, curvature: 0.4, twist: 0.3, links: 0.5, asym: 0.5, stagger: 0.4, thick: 0.9, spiral: 0, rot: 0, yoff: 0, colony: 1 },
};
/** Apply an Electric Organism formation (blend between two profiles) to the working parameter set; returns the layout terms for the shader. Mutates `pp`. */
export function applyOrganismFormation(pp: Record<string, number>, from: number, to: number, morph: number, amt: number): { spiral: number; rot: number; yoff: number; colony: number; retract: number } {
  const own: OrganismProfile = { arms: pp.symmetry ?? 5, levels: pp.complexity ?? 6, angle: pp.brAngle ?? 0.6, ratio: pp.branchLen ?? 0.7, curvature: pp.curvature ?? 0.6, twist: pp.twistAmt ?? 0.4, links: pp.links ?? 0, asym: pp.asym ?? 0, stagger: pp.stagger ?? 0, thick: 1, spiral: 0, rot: 0, yoff: 0, colony: 0 };
  const a = ORGANISM_PROFILES[from] ?? own, b = ORGANISM_PROFILES[to] ?? own, m = clamp(morph, 0, 1), k = clamp(amt, 0, 1);
  const mix = (x: number, y: number) => x + (y - x) * m;
  const bl = (_id: string, own0: number, v: number) => own0 + (v - own0) * k;
  pp.symmetry = Math.round(bl("arms", own.arms, m < 0.5 ? a.arms : b.arms));
  pp.complexity = Math.round(bl("levels", own.levels, mix(a.levels, b.levels)));
  pp.brAngle = bl("angle", own.angle, mix(a.angle, b.angle)); pp.branchLen = bl("ratio", own.ratio, mix(a.ratio, b.ratio));
  pp.curvature = bl("curv", own.curvature, mix(a.curvature, b.curvature)); pp.twistAmt = bl("twist", own.twist, mix(a.twist, b.twist)); pp.links = bl("links", own.links, mix(a.links, b.links));
  pp.asym = Math.max(own.asym, mix(a.asym, b.asym) * k); pp.stagger = Math.max(own.stagger, mix(a.stagger, b.stagger) * k);
  pp.tendril = (pp.tendril ?? 0.014) * (1 + (mix(a.thick, b.thick) - 1) * k);
  const retract = from !== to && m < 1 ? Math.sin(Math.PI * m) : 0;
  pp.grow = clamp((pp.grow ?? 0.9) * (1 - 0.7 * retract), 0.15, 1);
  return { spiral: mix(a.spiral, b.spiral) * k, rot: mix(a.rot, b.rot) * k, yoff: mix(a.yoff, b.yoff) * k, colony: mix(a.colony, b.colony) * k, retract };
}

/**
 * Bundled demonstration configurations. They are not stored in the user's saved-preset storage: applying one selects the visual's first factory variation and sets the listed parameters as the current
 * working settings (the same state any slider move changes). Names of parameters are the real ones shown in the Controls tab.
 */
export interface DemoConfig { id: string; name: string; presetId: string; summary: string; params: Record<string, number>; /** variation slug within the preset (default: the first variation) */ variation?: string; sees: string; music: string; features: string; controls: string }
export const DEMO_CONFIGS: readonly DemoConfig[] = Object.freeze<DemoConfig[]>([
  { id: "demo.cosmic-geometric", name: "Cosmic Drift – Geometric Journey", presetId: "factory.cosmic-drift", summary: "Three nested glowing triangles and other recognisable shapes that change every 14 s with smooth morphs; clean points, no streaking.",
    sees: "Nested glowing triangles over a star field, then ring, line, twin clusters, spiral and cross, each morphing into the next.", music: "Strong beats send a spatial shockwave through the stars; colours drift continuously.", features: "Formations (Triangle copies 3), Continuous evolution, shockwave accent, continuous colour; star streaks and warp are off so the shapes stay sharp.",
    controls: "Formation evolution (mode, seconds, Hold), Triangle copies, Musical accents, Colour evolution.",
    params: { camMode: 0, formation: 3, formCopies: 3, formAuto: 2, formSecs: 14, formMorph: 5, formAmt: 0.9, waveOn: 1, waveAmt: 1, waveType: 0, nebDensity: 0.4, colMode: 3, colAmt: 1, colSpeed: 1, trailOn: 0, warpOn: 0 } },
  { id: "demo.cosmic-deep-space", name: "Cosmic Drift – Deep Space Journey", presetId: "factory.cosmic-drift", summary: "Cinematic forward travel: radial star streaks that lengthen with speed and depth, music-driven warp pulses and atmospheric nebulae.",
    sees: "You fly through the star field: stars stretch into radial streaks, longer near the edge and for nearer stars, through coloured nebulae.", music: "Energy raises the travel speed smoothly; strong beats trigger a warp pulse (bounded, with cooldown) that lengthens the streaks; colours follow the music.", features: "Star streaks (camera + music driven), depth influence, Warp travel, journey camera, travelling displacement accent, musical colour.",
    controls: "Space travel and star trails (Trail length, Depth influence, Warp intensity, Warp pulse duration / cooldown), Camera, Colour evolution.",
    params: { camMode: 5, formation: 0, formAuto: 0, formAmt: 0.7, waveOn: 1, waveAmt: 0.8, waveType: 1, waveSrc: 0, colMode: 1, colAmt: 1.2, nebDensity: 0.18, pDens: 1.1, persist: 0.1, fbAmount: 0.25, softness: 0.05, turb: 0.1, bloom: 0.4, flow: 0.9, trailOn: 1, trailLen: 1.1, trailDepth: 0.8, trailInt: 1.5, trailCam: 1, trailMusic: 0.5, warpOn: 1, warpAmt: 1.2, warpMusic: 1, warpBeat: 1, warpDur: 2.2, warpCool: 5 } },
  { id: "demo.magnetic-symphony", name: "Magnetic Universe – Magnetic Symphony", presetId: "factory.magnetic-universe", summary: "A dense dipole field with a bright bar between two poles; energy travels along the field lines and the formation evolves every 16 s.",
    sees: "Hundreds of field lines looping between two poles, then orbital rings, a web, a vortex, interacting fields and ribbons.", music: "Travelling energy pulses move along the lines (speed follows the music); strong beats send a travelling disturbance; colours evolve slowly.", features: "Field-line density 0.85, travelling energy, Continuous evolution, journey camera, slow colour evolution.",
    controls: "Magnetic fields and orbits (Field-line density, Energy flow), Particle density / size (particles per line and thickness), Formation evolution.",
    params: { camMode: 5, formation: 1, formAuto: 2, formSecs: 16, formMorph: 5, waveOn: 1, waveType: 1, waveAmt: 1, colOn: 1, colMode: 2, colSpeed: 1.5, particles: 0.5, trail: 0.7, dotSize: 1.6, fieldDens: 0.85, enOn: 1, enStr: 1, enSpeed: 1.2, enLen: 0.35, enMusic: 1, enDir: 0, ringCount: 9, cenN: 3 } },
  { id: "demo.magnetic-storm", name: "Magnetic Universe – Orbital Storm", presetId: "factory.magnetic-universe", summary: "Ten glowing orbital rings at different tilts, each moving on its own; complexity builds with the music.",
    sees: "Concentric, differently inclined rings with a luminous core; rings turn at their own speeds and directions.", music: "Rings appear and thin out as the energy changes (smoothed, no popping); energy travels around the rings; strong beats send a radial shockwave.", features: "Ring count 10, independent ring rotation and speed variation, inclination variation, automatic complexity, travelling orbital energy.",
    controls: "Magnetic fields and orbits (Orbital ring count, Ring spacing, Ring inclination, Independent ring rotation, Automatic complexity), Orbit strength.",
    params: { camMode: 2, formation: 2, formAuto: 0, orbit: 1.4, waveOn: 1, waveType: 0, waveAmt: 1.4, waveSrc: 0, colOn: 1, colMode: 1, colAmt: 1.3, particles: 0.5, trail: 0.5, ringCount: 10, ringSpace: 1.1, ringIncl: 0.35, ringIndep: 1, ringSpeedVar: 0.8, cxAuto: 1, cxMin: 0.4, cxMax: 1, cxMusic: 1.2, enOn: 1, enStr: 0.9, enSpeed: 1.4, enLen: 0.3, enFreq: 1.4 } },
  { id: "demo.organism-network", name: "Electric Organism – Living Network", presetId: "factory.electric-organism", variation: "neural-network", summary: "A neural network with glowing node bulbs at the junctions and tips; energy runs along the branches between them.",
    sees: "Branching structures studded with soft glowing nodes that have bright cores; pulses of light travel along the branches.", music: "Nodes swell with the bass and the beat, each in its own time; pulses run faster with the mid-range; strong beats trigger growth pulses.", features: "Neural nodes (mixed placement, density 0.75), travelling energy pulses (alternating directions), internal flow, independent branch development, automatic colour.",
    controls: "Neural nodes and energy (Node size / density / glow / placement, Pulse speed / length / frequency, Internal flow), Branch independence.",
    params: { camMode: 2, camMove: 0.5, formation: 2, formAuto: 2, formSecs: 24, formMorph: 6, asym: 0.5, stagger: 0.5, waveOn: 1, waveType: 0, waveAmt: 1.2, colOn: 1, colMode: 3, colAmt: 1, persist: 0, fbAmount: 0, distort: 0.1, turb: 0.1, softness: 0.1, rot: 0.03, zoom: 0, swirl: 0, drift: 0, bloom: 0.4, moveAmt: 0.5, bassMove: 0.6, midMove: 0.6, trebleMove: 0.5, beatMove: 0.5, onsetMove: 0.5, nodeOn: 1, nodePlace: 0, nodeSize: 1.5, nodeDensity: 0.75, nodeGlow: 1.1, nodeBreathe: 0.8, nodeVar: 0.6, nodeMusic: 1.2, pulseOn: 1, pulseDir: 2, pulseSpeed: 1.2, pulseLen: 0.5, pulseFreq: 1, pulseStr: 1, pulseMusic: 1, flowAmt: 0.4, flowSpeed: 1 } },
  { id: "demo.organism-evolution", name: "Electric Organism – Organic Evolution", presetId: "factory.electric-organism", summary: "Thick tapered tentacles of different thicknesses, with energy flowing through their glowing cores, that retract and regrow.",
    sees: "Thick, tapered, glowing tentacles; root systems, tendril forests and spirals that retract and regrow with natural asymmetry.", music: "Branch thickness swells with the bass; bands of energy travel through the cores; strong beats surge selected branches.", features: "Thickness variation 0.8, tip taper, internal flow, independent growth timing, branch-surge accent, seeded colour journey.",
    controls: "Organic structure (Thickness variation, Tip taper, Musical thickness response), Neural nodes and energy (Internal flow, Core thickness), Branch independence.",
    params: { camMode: 0, formation: 3, formAuto: 2, formSecs: 20, formMorph: 7, asym: 0.8, stagger: 0.7, waveOn: 1, waveType: 1, waveAmt: 1.2, colOn: 1, colMode: 5, colAmt: 1, persist: 0, fbAmount: 0, distort: 0.1, turb: 0.1, softness: 0.1, rot: 0.03, zoom: 0, swirl: 0, drift: 0, bloom: 0.4, moveAmt: 0.5, bassMove: 0.6, midMove: 0.6, trebleMove: 0.5, beatMove: 0.5, onsetMove: 0.5, thickVar: 0.8, tipTaper: 0.85, thickMusic: 0.9, flowAmt: 0.75, flowSpeed: 1.1, bandLen: 1.1, flowMusic: 1, coreThick: 0.3, coreVis: 0.85 } },
]);

/** CV2B.4 recommended demonstrations for the two classic visuals. Kept separate from the six cinematic demonstrations (which are unchanged); like them they only set the current settings and never touch saved presets, blackout or storage. */
export const CLASSIC_DEMOS: readonly DemoConfig[] = Object.freeze<DemoConfig[]>([
  { id: "demo.liquid-living-colour", name: "Liquid Light – Living Colour Flow", presetId: "factory.liquid-light", variation: "liquid-rainbow", summary: "Rainbow liquid that flows like real fluid: separated colours, musical ripples and waves, and trails that follow the flow.",
    sees: "Broad streams of clearly different colours (no muddy mixing) moving across the screen, leaving soft flowing trails.",
    music: "Bass swells the large waves, mids steer the flow direction, treble adds fine ripples, beats send ripples outward.",
    features: "Frame feedback, colour separation, musical ripples and waves, slow direction drift.",
    controls: "Fluid dynamics (Viscosity, Flow direction, Ripples, Waves, Colour separation), Feedback and trails (Persistence, Distortion).",
    params: { flow: 0.6, distort: 1.6, turb: 1, colSep: 1, ripples: 0.9, waves: 0.8, visc: 0.2, flowDir: 20, dirDrift: 0.6, fbOn: 1, fbInt: 0.9, fbPersist: 0.6, fbDecay: 0.5, fbDist: 0.7, colourEvo: 1.2 } },
  { id: "demo.ribbons-silk-depth", name: "Harmonic Ribbons – Silk Depth", presetId: "factory.harmonic-ribbons", variation: "harmonic-flow", summary: "Thick, lit, turning silk ribbons at different depths, deforming with the music, with energy pulses travelling along them and flowing trails.",
    sees: "Ten broad ribbons that twist and turn, some nearer and brighter, some further and dimmer, leaving soft trails.",
    music: "Each ribbon follows its own part of the spectrum; bass bends the large shapes, treble ripples the edges, beats send pulses along them.",
    features: "Independent ribbon movement, depth layering, 3D shading, travelling pulses, frame feedback.",
    controls: "Ribbon structure (Independent movement, Deformation, 3D shading), Depth and energy (Depth, Pulses), Feedback and trails.",
    params: { ribbons: 10, width: 1.9, indep: 0.6, deform: 1, shade: 0.85, depthMix: 0.8, pulse: 0.8, pulseSpd: 1.2, pulseW: 0.4, fbOn: 1, fbInt: 0.9, fbPersist: 0.55, fbDecay: 0.5, fbDist: 0.3, orbitCam: 0.6, colourEvo: 1.2 } },
]);
