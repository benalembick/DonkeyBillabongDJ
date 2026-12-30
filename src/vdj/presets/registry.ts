/**
 * The six original factory presets (V1.4C) and their curated variations (V1.4D). This registry is the ONLY source of the production
 * library; the five engineering scenes in engine/scenes.ts are deliberately not listed here and cannot be selected as presets.
 * Safety statuses start "not-assessed" and are set from the recorded assessment run (docs/testing/VDJ_FACTORY_PRESET_ASSESSMENT.md);
 * nothing here claims a configuration is safe.
 */
import { QUALITY_LEVEL_IDS } from "../contracts/render";
import { VISUAL_AUDIO_SOURCES } from "../contracts/audioFrame";
import { TIMING_MODES, type MappingTarget, type ParamSpec, type ParamValues, type PresetDef, type RenderCost, type SafetyAssessmentRef, type Variation } from "./types";
import { ASSESSMENT_RESULTS } from "./assessmentStatus";
import { RESPONSE_PARAM_SPECS } from "./response";

const P = (id: string, label: string, min: number, max: number, def: number, step = 0.01, group?: string): ParamSpec => (group ? { id, label, min, max, def, step, group } : { id, label, min, max, def, step });
const defaults = (ps: ParamSpec[]): ParamValues => Object.fromEntries(ps.map((p) => [p.id, p.def]));
const ASSESS_DOC = "docs/testing/VDJ_FACTORY_PRESET_ASSESSMENT.md";
const safetyFor = (id: string): SafetyAssessmentRef => ASSESSMENT_RESULTS[id] ?? { status: "not-assessed", algorithmVersion: 0, ref: ASSESS_DOC };
const ATTR = "Original DonkeyBillabongDJ implementation (no third-party shader or preset used).";
const ALL_TARGETS: MappingTarget[] = ["scale", "rotation", "speed", "brightness", "distortion", "cameraMovement"];
const V = (parent: string, id: string, name: string, variant: number, params: ParamValues, paletteId: string, reactivityId: string, cost: RenderCost): Variation =>
  ({ id: `${parent}.${id}`, name, parent, variant, params, paletteId, reactivityId, safety: safetyFor(`${parent}.${id}`), cost });
const common = { version: 1, owner: "factory" as const, attribution: ATTR, supportedAudioInputs: VISUAL_AUDIO_SOURCES, supportedTimingModes: TIMING_MODES, supportedQualityLevels: QUALITY_LEVEL_IDS };

// ───────── 1. Spectrum Bars ─────────
const barsParams = [
  P("barCount", "Bar count", 8, 64, 48, 1), P("spacing", "Spacing", 0, 0.8, 0.25), P("peakMarker", "Peak indicators", 0, 1, 0.5), P("height", "Height", 0.3, 1, 0.8),
  P("gradientMode", "Gradient: height / bar", 0, 1, 0, 1), P("baseline", "Baseline", 0, 0.3, 0.06), P("distribution", "Frequency distribution", 0, 2, 0, 1),
  P("reactivity", "Audio reactivity", 0, 1.2, 1), P("smoothing", "Smoothing", 0, 1, 0.5), P("bassGain", "Bass response", 0, 2, 1), P("midGain", "Mid response", 0, 2, 1), P("trebleGain", "Treble response", 0, 2, 1),
  P("bgLevel", "Background level", 0, 1, 1), P("beatPulse", "Beat pulse", 0, 1, 0.6),
];
const bars: PresetDef = {
  ...common, id: "factory.spectrum-bars", name: "Spectrum Bars", category: "Audio Spectrum", program: "bars", thumbnail: "thumbnails/factory.spectrum-bars.png",
  description: "Classic frequency visualisation with mirrored modes, gradients, smooth peak indicators and configurable frequency response.",
  params: barsParams, defaultParams: defaults(barsParams), defaultPaletteId: "neon", defaultReactivityId: "balanced", supportedTargets: ["scale", "brightness"],
  renderCost: "low", motion: "low", safety: safetyFor("factory.spectrum-bars"), resources: { programs: 1, geometries: 1, particlesMax: 0 },
  lifecycle: { init: "compile one fragment program on first use", update: "smoothed spectrum and peaks resampled to the bar count every frame", dispose: "program released with the renderer" },
  pack: (p) => [p.barCount, p.spacing, p.peakMarker, p.height, p.gradientMode, p.baseline, 0, 0],
  limitations: ["Silence and paused playback decay smoothly to the baseline; the bars never invent activity.", "Frequency bands are fixed log-spaced analysis bins (30 Hz – 16 kHz)."],
  variations: [
    V("factory.spectrum-bars", "classic", "Classic", 0, {}, "neon", "balanced", "low"),
    V("factory.spectrum-bars", "mirrored", "Mirrored", 1, { barCount: 40, spacing: 0.3, height: 0.7, baseline: 0 }, "ocean", "balanced", "low"),
    V("factory.spectrum-bars", "neon", "Neon", 2, { barCount: 32, spacing: 0.35, peakMarker: 0.8, bgLevel: 0.6 }, "purple-pink", "highEnergy", "low-medium"),
    V("factory.spectrum-bars", "minimal", "Minimal", 3, { barCount: 24, spacing: 0.5, peakMarker: 0.2, gradientMode: 1 }, "monochrome", "gentle", "low"),
  ],
};

// ───────── 2. Circular Spectrum ─────────
const circParams = [P("radius", "Ring radius", 0.08, 0.35, 0.2), P("segments", "Segments", 24, 128, 72, 1), P("rings", "Rings", 1, 3, 2, 1), P("amplitude", "Amplitude", 0.3, 1.2, 1),
  P("thickness", "Thickness", 0.2, 1.5, 0.6), P("rotation", "Rotation", 0, 1.4, 0.6), P("speed", "Speed", 0, 1.4, 1), P("reactivity", "Audio reactivity", 0, 1.2, 1), P("smoothing", "Smoothing", 0, 1, 0.5), P("beatPulse", "Beat pulse", 0, 1, 0.6)];
const circular: PresetDef = {
  ...common, id: "factory.circular-spectrum", name: "Circular Spectrum", category: "Audio Spectrum", program: "circular", thumbnail: "thumbnails/factory.circular-spectrum.png",
  description: "Radial spectrum with concentric rings, beat-responsive scaling and slow rotation.",
  params: circParams, defaultParams: defaults(circParams), defaultPaletteId: "donkeybillabong", defaultReactivityId: "balanced", supportedTargets: ALL_TARGETS.filter((t) => ["scale", "rotation", "brightness"].includes(t)) as MappingTarget[],
  renderCost: "low-medium", motion: "moderate", safety: safetyFor("factory.circular-spectrum"), resources: { programs: 1, geometries: 1, particlesMax: 0 },
  lifecycle: { init: "compile one fragment program on first use", update: "mirrored spectrum around the ring; rotation phase accumulates with dt", dispose: "program released with the renderer" },
  pack: (p) => [p.radius, p.segments, p.rings, p.amplitude, p.thickness, p.rotation, 0, 0],
  limitations: ["The optional inner waveform is NOT offered: the audio frame carries a spectrum, not an authoritative waveform, and none is fabricated."],
  variations: [
    V("factory.circular-spectrum", "halo", "Halo", 0, {}, "donkeybillabong", "balanced", "low-medium"),
    V("factory.circular-spectrum", "orbit", "Orbit", 1, { rings: 3, radius: 0.14, rotation: 0.9 }, "sunset", "beatDriven", "low-medium"),
    V("factory.circular-spectrum", "solar", "Solar", 2, { rings: 2, amplitude: 1.2, segments: 96 }, "fire", "bassDriven", "low-medium"),
    V("factory.circular-spectrum", "minimal-ring", "Minimal Ring", 3, { segments: 48, thickness: 0.4, rotation: 0.2 }, "pastel", "gentle", "low"),
  ],
};

// ───────── 3. Neon Tunnel ─────────
const tunParams = [P("speed", "Travel speed", 0, 1.4, 0.6), P("depth", "Tunnel depth", 0.15, 0.5, 0.3), P("sides", "Cross-section sides", 3, 8, 6, 1), P("glow", "Glow", 0, 1.2, 0.8),
  P("twist", "Twist", 0, 1.4, 0.5), P("lineWidth", "Line width", 0.08, 0.4, 0.16), P("reactivity", "Audio reactivity", 0, 1.2, 1), P("beatPulse", "Beat pulse", 0, 1, 0.5)];
const tunnel: PresetDef = {
  ...common, id: "factory.neon-tunnel", name: "Neon Tunnel", category: "Geometric and Immersive", program: "tunnel", thumbnail: "thumbnails/factory.neon-tunnel.png",
  description: "Procedural tunnel with continuous forward movement, polygonal or circular cross-section, bass-driven depth and treble-driven detail.",
  params: tunParams, defaultParams: defaults(tunParams), defaultPaletteId: "neon", defaultReactivityId: "balanced", supportedTargets: ["scale", "rotation", "speed", "brightness"],
  renderCost: "medium", motion: "high", safety: safetyFor("factory.neon-tunnel"), resources: { programs: 1, geometries: 1, particlesMax: 0 },
  lifecycle: { init: "compile one fragment program on first use", update: "travel phase accumulates with dt × speed × motion cap", dispose: "program released with the renderer" },
  pack: (p) => [p.depth, p.sides, 1, p.glow, p.twist, p.lineWidth, 0, 0],
  limitations: ["Reduced Motion substantially reduces travel, twist and camera movement (travel is multiplied by the profile's motion cap).", "Stripe/pattern risk (ITU-R BT.1702-3 Guideline 2) is not assessed; ring density near the centre is faded out and line width has a floor as a conservative measure."],
  variations: [
    V("factory.neon-tunnel", "hexagonal", "Hexagonal", 0, {}, "neon", "balanced", "medium"),
    V("factory.neon-tunnel", "circular", "Circular", 1, { glow: 0.9, twist: 0.2 }, "cool-blue", "bassDriven", "medium"),
    V("factory.neon-tunnel", "retro-grid", "Retro Grid", 2, { speed: 0.6, lineWidth: 0.22, depth: 0.3 }, "sunset", "beatDriven", "medium"),
    V("factory.neon-tunnel", "deep-space", "Deep Space", 3, { speed: 0.5, glow: 0.9 }, "purple-pink", "gentle", "medium"),
  ],
};

// ───────── 4. Particle Galaxy ─────────
const galParams = [P("speed", "Speed", 0, 1.4, 1), P("density", "Particle density", 0.1, 0.8, 0.6), P("arms", "Spiral arms", 1, 6, 3, 1), P("twist", "Twist", 0, 1.4, 1), P("size", "Particle size", 1, 4.5, 2.5, 0.1),
  P("spread", "Spread", 0.2, 1.6, 1), P("camera", "Camera movement", 0, 0.8, 0.5), P("reactivity", "Audio reactivity", 0, 1.2, 1), P("beatPulse", "Beat pulse", 0, 1, 0.5)];
export const GALAXY_MAX_PARTICLES = 20000;
const galaxy: PresetDef = {
  ...common, id: "factory.particle-galaxy", name: "Particle Galaxy", category: "Particles and Space", program: "galaxy", thumbnail: "thumbnails/factory.particle-galaxy.png",
  description: "Three-dimensional particle structures that expand, orbit and sparkle with bass, mid-frequency and treble.",
  params: galParams, defaultParams: defaults(galParams), defaultPaletteId: "sunset", defaultReactivityId: "balanced", supportedTargets: ["scale", "rotation", "speed", "cameraMovement"],
  renderCost: "medium-high", motion: "moderate", safety: safetyFor("factory.particle-galaxy"), resources: { programs: 1, geometries: 1, particlesMax: GALAXY_MAX_PARTICLES },
  lifecycle: { init: "build one seed buffer (20 000 × 3 floats, deterministic from the seed) and one program on first use", update: "positions computed in the vertex shader; only the draw range changes with density and quality (no restart)", dispose: "buffer and program released with the renderer" },
  pack: (p, c) => [Math.max(0.6, Math.min(2.5, Math.sqrt(8000 / Math.max(1, c.particleCount)))), p.arms, p.twist, p.size, p.spread, p.camera, 0, 0],
  limitations: ["Particle count is bounded (20 000 maximum) and scaled by the quality level; additive blending is applied in display space (a visual simplification).", "Quality changes alter the draw range only; they do not restart the scene."],
  variations: [
    V("factory.particle-galaxy", "spiral", "Spiral", 0, {}, "sunset", "balanced", "medium-high"),
    V("factory.particle-galaxy", "nebula", "Nebula", 1, { density: 0.5, size: 3.5, spread: 1.4, camera: 0.3 }, "purple-pink", "gentle", "medium"),
    V("factory.particle-galaxy", "starfield", "Starfield", 2, { density: 0.45, size: 1.6, camera: 0.2 }, "cool-blue", "trebleDetail", "medium"),
    V("factory.particle-galaxy", "orbital", "Orbital", 3, { density: 0.3, size: 2.2, spread: 0.8, camera: 0.6 }, "donkeybillabong", "beatDriven", "medium"),
  ],
};

// ───────── 5. Reactive Plasma ─────────
const plaParams = [P("speed", "Speed", 0, 1.4, 1), P("complexity", "Complexity", 1, 5, 4, 1), P("warp", "Distortion", 0, 2, 1.4), P("scale", "Scale", 0.6, 3, 1.4), P("reactivity", "Audio reactivity", 0, 1.2, 1), P("beatPulse", "Beat pulse", 0, 1, 0.4)];
const plasma: PresetDef = {
  ...common, id: "factory.reactive-plasma", name: "Reactive Plasma", category: "Organic and Abstract", program: "plasma", thumbnail: "thumbnails/factory.reactive-plasma.png",
  description: "Flowing procedural colour fields with organic distortion driven by bass displacement, mid-frequency flow and treble detail.",
  params: plaParams, defaultParams: defaults(plaParams), defaultPaletteId: "purple-pink", defaultReactivityId: "balanced", supportedTargets: ["scale", "distortion", "brightness", "speed"],
  renderCost: "medium", motion: "moderate", safety: safetyFor("factory.reactive-plasma"), resources: { programs: 1, geometries: 1, particlesMax: 0 },
  lifecycle: { init: "compile one fragment program on first use", update: "octave count follows complexity, treble and the quality level", dispose: "program released with the renderer" },
  pack: (p) => [p.complexity, p.warp, p.scale, 1, 0, 0, 0, 0],
  limitations: ["Colour comes from a continuous gradient lookup: there is no colour inversion or hard colour cut. Octave count is reduced at low quality, which smooths fine detail.", "Shader fallback: if the program fails to compile, the renderer reports an error and the engine fails safe to black (no alternative look is substituted)."],
  variations: [
    V("factory.reactive-plasma", "liquid", "Liquid", 0, {}, "ocean", "balanced", "medium"),
    V("factory.reactive-plasma", "aurora", "Aurora", 1, { warp: 1.0, scale: 1.1, speed: 0.7 }, "neon", "gentle", "medium"),
    V("factory.reactive-plasma", "cosmic", "Cosmic", 2, { warp: 1.8, complexity: 4 }, "purple-pink", "trebleDetail", "medium"),
    V("factory.reactive-plasma", "lava", "Lava", 3, { scale: 0.9, warp: 1.2, speed: 0.7 }, "fire", "bassDriven", "medium"),
  ],
};

// ───────── 6. Geometric Pulse ─────────
const geoParams = [P("speed", "Speed", 0, 1.4, 1), P("symmetry", "Symmetry", 3, 12, 6, 1), P("rings", "Rings", 1, 8, 4, 1), P("layers", "Complexity (layers)", 1, 4, 2, 1), P("lineWidth", "Line width", 0.02, 0.12, 0.05, 0.005),
  P("sides", "Shape sides", 3, 8, 6, 1), P("reactivity", "Audio reactivity", 0, 1.2, 1), P("beatPulse", "Beat pulse", 0, 1, 0.5)];
const geometric: PresetDef = {
  ...common, id: "factory.geometric-pulse", name: "Geometric Pulse", category: "Geometric and Rhythmic", program: "geometric", thumbnail: "thumbnails/factory.geometric-pulse.png",
  description: "Symmetrical geometric structures with beat-responsive expansion, rotation and scale modulation.",
  params: geoParams, defaultParams: defaults(geoParams), defaultPaletteId: "rainbow", defaultReactivityId: "beatDriven", supportedTargets: ["scale", "rotation", "brightness"],
  renderCost: "low-medium", motion: "moderate", safety: safetyFor("factory.geometric-pulse"), resources: { programs: 1, geometries: 1, particlesMax: 0 },
  lifecycle: { init: "compile one fragment program on first use", update: "ring phase and rotation accumulate with dt", dispose: "program released with the renderer" },
  pack: (p) => [p.symmetry, p.rings, p.layers, p.lineWidth, p.sides, 0, 0, 0],
  limitations: ["Pattern (stripe) assessment is unsupported. Conservative limits are applied by construction: at most 8 rings and 4 layers, a line-width floor of 0.02, and brightness fade toward the edge."],
  variations: [
    V("factory.geometric-pulse", "mandala", "Mandala", 0, {}, "rainbow", "beatDriven", "low-medium"),
    V("factory.geometric-pulse", "polygon", "Polygon", 1, { sides: 5, rings: 5, layers: 2 }, "gold", "balanced", "low-medium"),
    V("factory.geometric-pulse", "kaleidoscope", "Kaleidoscope", 2, { symmetry: 8, layers: 3, rings: 4 }, "neon", "highEnergy", "medium"),
    V("factory.geometric-pulse", "minimal-geometry", "Minimal Geometry", 3, { sides: 6, lineWidth: 0.07 }, "monochrome", "gentle", "low"),
  ],
};


// ───────── 7–9. Classic Visualizers (CV1) ─────────
// Per-visual musical response is independent and amplifying (0..6), not reduction-only; the ONLY audio path to brightness is the governed beat
// pulse scaled by "Brightness response" (0..1). Parameter ids are deliberately distinct from the legacy dynamic-envelope ids: these visuals
// are not subject to the legacy 70 % envelope, their protection is the runtime (governor, profile caps, blackout) plus the numerical clamps below.
const AUD = "Musical response";
const audioParams = (bass: number, mid: number, treb: number, beat: number, onset: number): ParamSpec[] => [
  P("resp", "Overall musical responsiveness", 0, 2, 1, 0.01, AUD), P("bassMove", "Bass response", 0, 2, bass, 0.01, AUD), P("midMove", "Mid-range response", 0, 2, mid, 0.01, AUD), P("trebleMove", "Treble response", 0, 2, treb, 0.01, AUD),
  P("beatMove", "Beat response", 0, 2, beat, 0.01, AUD), P("onsetMove", "Onset response", 0, 2, onset, 0.01, AUD), P("lumResp", "Brightness response", 0, 1, 0.3, 0.01, AUD),
];
/** CV2B.3B.1 shared camera settings (requested values; saved with presets). Runtime state (manual-override offsets, path time, smoothing) is never saved. */
export const CAM_GROUP = "Camera";
const cameraParams = (defMode: number, defFrame = 1): ParamSpec[] => [
  P("camMode", "Camera mode", 0, 5, defMode, 1, CAM_GROUP), P("camSpeed", "Camera speed", 0, 3, 1, 0.01, CAM_GROUP), P("camMove", "Camera movement amount", 0, 2, 1, 0.01, CAM_GROUP),
  P("camDist", "Camera distance", 0.4, 2.5, 1, 0.01, CAM_GROUP), P("camMusic", "Camera musical influence", 0, 2, 1, 0.01, CAM_GROUP),
  P("camOrbitR", "Orbit radius", 0.3, 2.5, 1, 0.01, CAM_GROUP), P("camElev", "Orbit elevation", -0.7, 0.7, 0, 0.01, CAM_GROUP), P("camAz", "Orbit angle (manual)", -1, 1, 0, 0.01, CAM_GROUP),
  P("camPanX", "Pan horizontal", -1, 1, 0, 0.01, CAM_GROUP), P("camPanY", "Pan vertical", -1, 1, 0, 0.01, CAM_GROUP), P("camFov", "Field of view (zoom)", 0.6, 1.6, 1, 0.01, CAM_GROUP),
  P("camTrack", "Target tracking", 0, 1.5, 1, 0.01, CAM_GROUP), P("camTrackResp", "Tracking responsiveness", 0.1, 3, 1, 0.01, CAM_GROUP), P("camSmooth", "Transition smoothness", 0.2, 3, 1, 0.01, CAM_GROUP),
  P("camVar", "Path variation", 0, 2, 1, 0.01, CAM_GROUP), P("camSeed", "Camera seed", 0, 999, 7, 1, CAM_GROUP), P("camRun", "Camera restart counter", 0, 9999, 0, 1, CAM_GROUP),
  // CV2B.3B.2 automatic framing (same "Camera" group, own section in the UI). Style 0..2 = Tight / Balanced / Wide, 3 = Custom.
  P("frameOn", "Automatic framing", 0, 1, defFrame, 1, CAM_GROUP), P("frameStyle", "Framing style", 0, 3, 1, 1, CAM_GROUP), P("frameMargin", "Framing margin", 0, 0.45, 0.15, 0.01, CAM_GROUP),
  P("frameResp", "Framing responsiveness", 0.2, 3, 1, 0.01, CAM_GROUP), P("framePreserve", "Preserve musical expansion", 0, 1, 0.7, 0.01, CAM_GROUP), P("frameDepth", "Automatic depth adjustment", 0, 1, 1, 0.01, CAM_GROUP),
  P("frameMinD", "Closest framing (zoom-in limit)", 0.6, 1.2, 0.85, 0.01, CAM_GROUP), P("frameMaxD", "Widest framing (zoom-out limit)", 1, 2.4, 1.9, 0.01, CAM_GROUP),
  P("frameOffX", "Framing offset horizontal", -1, 1, 0, 0.01, CAM_GROUP), P("frameOffY", "Framing offset vertical", -1, 1, 0, 0.01, CAM_GROUP),
];
const FEG = "Formation evolution", SWG = "Musical accents", CEG = "Colour evolution";
/** Shared creative-evolution controls (Magnetic Universe, Electric Organism): formation, musical accents, automatic colour. All CPU-side; defaults leave the original look unchanged. */
const evoParams = (formations: number): ParamSpec[] => [
  P("formation", "Formation shape", 0, formations - 1, 0, 1, FEG), P("formAuto", "Formation change mode (Manual / Musical / Continuous)", 0, 2, 0, 1, FEG), P("formMorph", "Morph time (seconds)", 1, 12, 5, 0.1, FEG),
  P("formAmt", "Formation strength", 0, 1, 1, 0.01, FEG), P("formSecs", "Seconds per formation (Continuous)", 5, 120, 20, 1, FEG), P("formBeats", "Beats per formation (Musical)", 8, 64, 32, 1, FEG),
  P("formLock", "Hold this formation", 0, 1, 0, 1, FEG), P("formNext", "Next formation counter", 0, 9999, 0, 1, FEG), P("evoSeed", "Formation seed", 0, 999, 7, 1, FEG), P("evoRun", "Restart counter", 0, 9999, 0, 1, FEG),
  P("waveOn", "Musical accents on strong beats", 0, 1, 0, 1, SWG), P("waveType", "Accent type", 0, 5, 0, 1, SWG), P("waveSrc", "Accent trigger (Beat / Onset / Energy peak)", 0, 2, 0, 1, SWG), P("waveAmt", "Accent strength (subtle → dramatic)", 0, 2, 1, 0.01, SWG), P("waveSpeed", "Accent speed", 0.4, 2.5, 1, 0.01, SWG),
  P("waveAtk", "Accent attack (seconds)", 0.02, 1, 0.15, 0.01, SWG), P("waveDec", "Accent decay (seconds)", 0.1, 4, 1.2, 0.01, SWG), P("waveDur", "Accent duration (seconds)", 0.5, 6, 2.4, 0.1, SWG), P("waveCool", "Accent cooldown (seconds)", 0.3, 6, 1, 0.1, SWG), P("waveMusic", "Musical influence on accents", 0, 2, 1, 0.01, SWG),
  P("colOn", "Automatic colour evolution", 0, 1, 0, 1, CEG), P("colMode", "Colour evolution mode", 0, 5, 1, 1, CEG), P("colSpeed", "Colour speed", 0, 3, 1, 0.01, CEG), P("colAmt", "Colour amount", 0, 2, 1, 0.01, CEG), P("colMusic", "Musical influence on colour", 0, 2, 1, 0.01, CEG),
  P("colLock", "Lock current colours", 0, 1, 0, 1, CEG), P("colSeed", "Colour seed", 0, 999, 11, 1, CEG),
];
const STG = "Space travel and star trails", MFG = "Magnetic fields and orbits", SFG = "Feedback and trails", FLG = "Fluid dynamics", RSG = "Ribbon structure", RDG = "Depth and energy";
/** Genuine frame feedback for the classic visualisers that draw directly (CV2B.4): Magnetic Universe, Liquid Light, Harmonic Ribbons. CPU-side values (they never take a GPU parameter slot). */
const sfbParams = (on: number, persist: number, dist: number, rot = 0, zoom = 0, intensity = 0.9): ParamSpec[] => [
  P("fbOn", "Frame feedback (trails that carry the previous frame)", 0, 1, on, 1, SFG), P("fbInt", "Feedback intensity", 0, 1, intensity, 0.01, SFG), P("fbPersist", "Trail persistence", 0, 1, persist, 0.01, SFG),
  P("fbDecay", "Trail decay (higher clears ghosts faster)", 0, 1, 0.5, 0.01, SFG), P("fbDist", "Feedback distortion", 0, 2, dist, 0.01, SFG), P("fbRot", "Feedback rotation", -2, 2, rot, 0.01, SFG), P("fbZoom", "Feedback zoom (out / in)", -1, 1, zoom, 0.01, SFG),
];
export const MAGNETIC_MAX_PARTICLES = 20000;
export const MAGNETIC_TRAIL_STEPS = 8;
const magParams = [
  P("particles", "Particle density", 0.05, 0.5, 0.35), P("dotSize", "Particle size", 0.5, 3, 2.2), P("flow", "Movement speed", 0, 1, 0.6), P("orbit", "Orbit strength", 0, 1.5, 1),
  P("attract", "Attraction", 0, 1.5, 1, 0.01, "Particles & fields"), P("repulse", "Repulsion", 0, 1.5, 0.8, 0.01, "Particles & fields"), P("turb", "Turbulence", 0, 1.5, 1, 0.01, "Particles & fields"),
  P("field", "Field complexity (attractors)", 1, 5, 3, 1, "Particles & fields"), P("fieldScale", "Formation size", 0.5, 1.6, 1.15, 0.01, "Particles & fields"), P("cohesion", "Ribbon formation", 0, 1, 0.7, 0.01, "Particles & fields"),
  P("trail", "Trail persistence", 0, 0.75, 0.55, 0.01, "Look"), P("orbitCam", "Camera movement", 0, 1.2, 0.6, 0.01, "Look"), P("bloom", "Glow", 0, 1.5, 1, 0.01, "Look"), P("colourEvo", "Colour evolution", 0, 1.5, 1, 0.01, "Look"),
  ...audioParams(1, 1, 1, 1, 0.8),
  ...evoParams(7),
  // Magnetic fields and orbits (CR3): CPU-side values (uMagA..uMagE); defaults keep the earlier look. Particles per line and line thickness reuse Particle density and Particle size.
  P("fieldDens", "Field-line density (sparse to dense)", 0, 1, 0.4, 0.01, MFG), P("fieldSpace", "Field-line spacing", 0.5, 1.8, 1, 0.01, MFG), P("fieldVar", "Field-line variation", 0, 1, 0, 0.01, MFG),
  P("ringCount", "Orbital ring count", 1, 14, 7, 1, MFG), P("ringSpace", "Ring spacing", 0.5, 1.8, 1, 0.01, MFG), P("ringIncl", "Ring inclination variation", 0, 1, 0.1, 0.01, MFG), P("ringIndep", "Independent ring rotation", 0, 1, 0, 1, MFG), P("ringSpeedVar", "Orbital speed variation", 0, 1, 0.5, 0.01, MFG),
  P("cxAuto", "Automatic complexity (follows the music)", 0, 1, 0, 1, MFG), P("cxMin", "Minimum complexity", 0, 1, 0.3, 0.01, MFG), P("cxMax", "Maximum complexity", 0, 1, 1, 0.01, MFG), P("cxMusic", "Complexity musical influence", 0, 2, 1, 0.01, MFG), P("cxSpeed", "Complexity response speed", 0.2, 3, 1, 0.01, MFG),
  P("enOn", "Energy travels along the field lines", 0, 1, 0, 1, MFG), P("enStr", "Energy strength", 0, 1.5, 0.8, 0.01, MFG), P("enSpeed", "Energy flow speed", 0.2, 3, 1, 0.01, MFG), P("enLen", "Energy pulse length", 0.1, 1.5, 0.4, 0.01, MFG), P("enFreq", "Energy pulse frequency", 0.2, 3, 1, 0.01, MFG), P("enDir", "Energy flow direction", 0, 2, 0, 1, MFG), P("enMusic", "Energy musical influence", 0, 2, 1, 0.01, MFG),
  P("cenN", "Number of interacting centres", 2, 4, 2, 1, MFG), P("cenSep", "Centre separation", 0.4, 2, 1, 0.01, MFG), P("cenInter", "Interaction strength", 0, 1.5, 0.5, 0.01, MFG), P("cenMove", "Centre movement", 0, 2, 0.5, 0.01, MFG), P("cenBal", "Attraction (+) / repulsion (−) balance", -1, 1, 0.2, 0.01, MFG), P("cenMusic", "Centres: musical influence", 0, 2, 1, 0.01, MFG),
  ...sfbParams(0, 0.3, 0.25, 0, 0, 0.8),   // CV2B.4: genuine frame feedback (trails carry the formation, which is always drawn at full strength on top)
  ...cameraParams(2, 0),   // cinematic workstream WP3: shared camera (perspective viewpoint on the 3D particle formation); default Drift
];
const magnetic: PresetDef = {
  ...common, id: "factory.magnetic-universe", name: "Magnetic Universe", category: "Classic Visualizers", program: "magnetic", thumbnail: "thumbnails/factory.magnetic-universe.png",
  description: "An organic magnetic particle universe: luminous particles orbit moving attractors, flow into ribbons and filaments and are thrown outward by bass and onsets.",
  params: magParams, defaultParams: defaults(magParams), defaultPaletteId: "purple-pink", defaultReactivityId: "balanced", supportedTargets: ["scale", "rotation", "speed", "distortion", "cameraMovement"],
  renderCost: "medium-high", motion: "high", safety: safetyFor("factory.magnetic-universe"), resources: { programs: 1, geometries: 1, particlesMax: MAGNETIC_MAX_PARTICLES * MAGNETIC_TRAIL_STEPS },
  lifecycle: { init: "build one seed buffer (160 000 vertices x 4 floats, deterministic from the seed) and one program on first use", update: "particle and trail positions are analytic functions of seed, time and audio evaluated in the vertex shader; only the draw range changes with density and quality", dispose: "buffer and program released with the renderer; there is no simulation state to clear" },
  pack: (p, c) => [Math.max(0.5, Math.min(2.2, Math.sqrt(6000 / Math.max(1, c.particleCount)))), p.dotSize, p.attract, p.repulse, p.turb, p.field, p.orbit, p.cohesion, p.trail, p.orbitCam, p.bloom, p.colourEvo, p.bassMove, p.midMove, p.trebleMove, p.beatMove, p.onsetMove, p.lumResp, 0, p.fieldScale],
  limitations: ["Particle motion is analytic (no inter-particle simulation): attraction, repulsion and fields shape orbits rather than integrating forces, which keeps it stateless and recoverable.", "Trails are 8 earlier samples of the same path, not a frame-feedback buffer.", "Additive blending is applied in display space and is alpha-compensated for particle count."],
  variations: [
    V("factory.magnetic-universe", "magnetic-ribbons", "Magnetic Ribbons", 0, { cohesion: 0.88, trail: 0.7, field: 3 }, "purple-pink", "balanced", "medium-high"),
    V("factory.magnetic-universe", "orbital-universe", "Orbital Universe", 1, { orbit: 1.0, cohesion: 0.9, trail: 0.4, field: 2, particles: 0.3 }, "cool-blue", "bassDriven", "medium-high"),
    V("factory.magnetic-universe", "solar-storm", "Solar Storm", 2, { turb: 1.0, repulse: 0.8, bassMove: 1.0, cohesion: 0.5, trail: 0.6, flow: 0.5 }, "sunset", "highEnergy", "medium-high"),
    V("factory.magnetic-universe", "electric-fields", "Electric Fields", 3, { field: 4, trail: 0.6, turb: 0.6, cohesion: 0.6, particles: 0.4 }, "neon", "beatDriven", "medium-high"),
    V("factory.magnetic-universe", "cosmic-web", "Cosmic Web", 4, { field: 5, particles: 0.5, trail: 0.3, cohesion: 0.5, dotSize: 1.6 }, "sunset", "gentle", "medium-high"),
  ],
};

const liqParams = [
  P("flow", "Flow speed", 0, 1.2, 0.6), P("distort", "Distortion", 0, 2.4, 1.6), P("turb", "Turbulence", 0, 2, 1), P("complexity", "Fluid complexity", 1, 4, 4, 1),
  P("streamWidth", "Stream width", 0.1, 0.6, 0.35, 0.01, "Streams"), P("streams", "Stream count", 2, 12, 8, 1, "Streams"), P("smear", "Flow smear (persistence)", 1, 4, 3, 1, "Streams"), P("blend", "Colour blending", 0, 1, 0.6, 0.01, "Streams"),
  P("symmetry", "Symmetry", 1, 6, 1, 1, "Look"), P("bloom", "Glow", 0, 1.5, 1, 0.01, "Look"), P("colourEvo", "Colour evolution", 0, 2, 1, 0.01, "Look"),
  ...audioParams(1, 1, 1, 1, 0.8),
  // Fluid dynamics (CV2B.4): defaults are the Liquid Rainbow look
  P("visc", "Viscosity (thin to thick)", 0, 1, 0.2, 0.01, FLG), P("flowDir", "Flow direction (degrees)", -180, 180, 20, 1, FLG), P("dirDrift", "Direction drift (slowly turns the flow)", 0, 1, 0.6, 0.01, FLG),
  P("ripples", "Musical ripples (beat and treble)", 0, 2, 0.6, 0.01, FLG), P("waves", "Musical waves (bass)", 0, 2, 0.5, 0.01, FLG), P("colSep", "Colour separation", 0, 1, 0.9, 0.01, FLG),
  ...sfbParams(1, 0.55, 0.6),
];
const liquid: PresetDef = {
  ...common, id: "factory.liquid-light", name: "Liquid Light", category: "Classic Visualizers", program: "liquid", thumbnail: "thumbnails/factory.liquid-light.png",
  description: "Flowing streams of luminous colour: a procedural flow field that bass swells, mids steer, treble sharpens and onsets push.",
  params: liqParams, defaultParams: defaults(liqParams), defaultPaletteId: "rainbow", defaultReactivityId: "balanced", supportedTargets: ["scale", "rotation", "speed", "distortion"],
  renderCost: "medium", motion: "high", safety: safetyFor("factory.liquid-light"), resources: { programs: 1, geometries: 1, particlesMax: 0 },
  lifecycle: { init: "compile one fragment program on first use", update: "octave count follows complexity, treble and the quality level", dispose: "program released with the renderer" },
  pack: (p) => [0, p.distort, p.turb, p.complexity, p.streamWidth, p.streams, p.smear, p.blend, p.symmetry, p.bloom, p.colourEvo, p.bassMove, p.midMove, p.trebleMove, p.beatMove, p.onsetMove, p.lumResp, p.visc, (p.flowDir * Math.PI) / 180, p.dirDrift, p.ripples, p.waves, p.colSep, 0],
  limitations: ["Flow smear iterates the warp (up to six passes) to give long streaks; the trails themselves are genuine frame feedback (CV2B.4, group Feedback and trails) and are cleared on blackout, restart, variation change and renderer recovery.", "Colour always comes from a continuous gradient lookup: there is no colour inversion or hard colour cut."],
  variations: [
    V("factory.liquid-light", "liquid-rainbow", "Liquid Rainbow", 0, {}, "rainbow", "balanced", "medium"),
    V("factory.liquid-light", "electric-ink", "Electric Ink", 1, { streams: 12, streamWidth: 0.22, distort: 1.6, turb: 1, colourEvo: 1.5, flow: 0.6, colSep: 0.5, ripples: 1, waves: 0.3, visc: 0, flowDir: 35, dirDrift: 0.9, fbPersist: 0.35, fbDist: 0.8, bloom: 1.2 }, "neon", "highEnergy", "medium"),
    V("factory.liquid-light", "molten-light", "Molten Light", 2, { distort: 1.4, streams: 5, streamWidth: 0.6, flow: 0.35, turb: 0.7, colSep: 0.6, ripples: 0.3, waves: 1.2, visc: 0.85, flowDir: -70, dirDrift: 0.2, fbPersist: 0.75, fbDist: 0.5 }, "fire", "bassDriven", "medium"),
    V("factory.liquid-light", "ocean-currents", "Ocean Currents", 3, { flow: 0.6, distort: 1.2, turb: 0.6, streams: 10, colSep: 0.55, ripples: 0.8, waves: 1.5, visc: 0.35, flowDir: 0, dirDrift: 0, fbPersist: 0.6, fbDist: 0.35 }, "ocean", "gentle", "medium"),
    V("factory.liquid-light", "aurora-fluid", "Aurora Fluid", 4, { flow: 0.5, distort: 1.4, turb: 0.5, streams: 7, symmetry: 1, colSep: 0.7, ripples: 0.3, waves: 0.6, visc: 0.5, flowDir: 90, dirDrift: 0, fbPersist: 0.7, fbDist: 0.3, bloom: 1.3 }, "cool-blue", "gentle", "medium"),
  ],
};

export const RIBBON_MAX = 24;
export const RIBBON_SEGMENTS = 96;
const ribParams = [
  P("ribbons", "Ribbon count", 1, 12, 10, 1), P("width", "Ribbon width", 0.4, 2.2, 1.8), P("length", "Ribbon length / trail", 0.2, 2, 1), P("flow", "Movement speed", 0, 1.2, 0.6),
  P("sway", "Movement amplitude", 0, 2, 1.2, 0.01, "Shape"), P("curvature", "Curvature", 0, 2, 1, 0.01, "Shape"), P("twistAmt", "Twist", 0, 2, 0.8, 0.01, "Shape"), P("spin", "Rotation", 0, 2, 0.8, 0.01, "Shape"),
  P("separation", "Frequency separation", 0, 1, 0.7, 0.01, "Shape"), P("orbitCam", "Camera movement", 0, 2, 0.6, 0.01, "Look"), P("bloom", "Glow", 0, 1.5, 1, 0.01, "Look"), P("colourEvo", "Colour progression", 0, 2, 1, 0.01, "Look"),
  ...audioParams(1, 1, 1, 1, 0.8),
  // CV2B.4: ribbon structure, depth and travelling energy (defaults are the Harmonic Flow look)
  P("indep", "Independent ribbon movement", 0, 1, 0.5, 0.01, RSG), P("deform", "Musical deformation", 0, 2, 0.7, 0.01, RSG), P("shade", "Three-dimensional shading (turning, lit ribbons)", 0, 1, 0.7, 0.01, RSG),
  P("depthMix", "Depth layering and parallax", 0, 1, 0.5, 0.01, RDG), P("pulse", "Travelling energy pulses", 0, 1.5, 0.5, 0.01, RDG), P("pulseSpd", "Pulse speed", 0, 3, 1, 0.01, RDG), P("pulseW", "Pulse width", 0, 1, 0.4, 0.01, RDG),
  ...sfbParams(1, 0.5, 0.3),
];
const ribbons: PresetDef = {
  ...common, id: "factory.harmonic-ribbons", name: "Harmonic Ribbons", category: "Classic Visualizers", program: "ribbons", thumbnail: "thumbnails/factory.harmonic-ribbons.png",
  description: "Flowing silk-like ribbons, each following its own part of the spectrum: bass sweeps the large shapes, mids bend them, treble ripples the edges.",
  params: ribParams, defaultParams: defaults(ribParams), defaultPaletteId: "neon", defaultReactivityId: "balanced", supportedTargets: ["scale", "rotation", "speed", "cameraMovement"],
  renderCost: "medium", motion: "high", safety: safetyFor("factory.harmonic-ribbons"), resources: { programs: 1, geometries: 1, particlesMax: 0 },
  lifecycle: { init: "build one indexed ribbon mesh (24 ribbons x 97 segments, fixed) and one program on first use", update: "ribbon geometry is computed in the vertex shader; only the draw range changes with the ribbon count", dispose: "geometry and program released with the renderer" },
  pack: (p) => [p.ribbons, p.width, p.length, p.sway, p.curvature, p.twistAmt, p.spin, p.separation, p.colourEvo, p.orbitCam, p.bloom, p.bassMove, p.midMove, p.trebleMove, p.beatMove, p.onsetMove, p.lumResp, p.indep, p.depthMix, p.deform, p.pulse, p.pulseSpd, p.shade, p.pulseW],
  limitations: ["Ribbons are the recent trajectory of a moving head point, so their shape follows the music with a delay equal to the ribbon length.", "Ribbon width has a taper to zero at both ends and is never thinner than the edge falloff (no hairline aliasing flicker)."],
  variations: [
    V("factory.harmonic-ribbons", "harmonic-flow", "Harmonic Flow", 0, {}, "neon", "balanced", "medium"),
    V("factory.harmonic-ribbons", "electric-silk", "Electric Silk", 1, { ribbons: 12, width: 1.1, flow: 0.6, curvature: 1, deform: 1.3, pulse: 1, pulseSpd: 2, pulseW: 0.2, shade: 0.4, indep: 0.8, fbPersist: 0.4, fbDist: 0.5 }, "purple-pink", "highEnergy", "medium"),
    V("factory.harmonic-ribbons", "frequency-weave", "Frequency Weave", 2, { ribbons: 12, separation: 1, width: 1.6, length: 1.4, depthMix: 0.6, indep: 0.15, deform: 1, pulse: 0.7, pulseSpd: 1.6, pulseW: 0.3, shade: 0.9, spin: 0.8, curvature: 1, fbPersist: 0.5, fbDist: 0.3 }, "rainbow", "trebleDetail", "medium"),
    V("factory.harmonic-ribbons", "cosmic-ribbons", "Cosmic Ribbons", 3, { ribbons: 8, width: 2.2, length: 1.5, sway: 1.2, depthMix: 1, indep: 0.6, shade: 1, pulse: 0.4, fbPersist: 0.6, fbRot: 0.3, fbZoom: 0.15 }, "sunset", "bassDriven", "medium"),
    V("factory.harmonic-ribbons", "aurora-threads", "Aurora Threads", 4, { ribbons: 12, width: 1, flow: 0.45, length: 1.6, depthMix: 0.7, indep: 0.4, deform: 0.5, pulse: 0.3, shade: 0.5, fbPersist: 0.7, fbDist: 0.3 }, "cool-blue", "gentle", "medium"),
  ],
};

// ───────── 10. Infinite Feedback (CV2A) ─────────
// Genuine persistent frame feedback (engine/feedbackChain.ts): the previous rendered frame is transformed (rotate / zoom / drift / swirl / flow warp), decayed,
// colour-shifted and re-injected with a procedural source pattern. Movement ranges are wide (0..3) with a default envelope of 85 % and the full range in the
// opt-in session-only unassessed range; the safety is a GPU luminance-slew limiter on the displayed frame plus the existing governor, brightness cap and blackout.
const FBG = "Feedback and trails", MVG = "Movement and distortion", APG = "Appearance", EVG = "Evolution", ADV = "Advanced";
const fbAudio = (bass: number, mid: number, treb: number, beat: number, onset: number): ParamSpec[] => [
  P("resp", "Overall musical responsiveness", 0, 3, 1, 0.01, AUD), P("bassMove", "Bass impact (expansion, displacement)", 0, 3, bass, 0.01, AUD), P("midMove", "Mid-range movement (rotation, warp)", 0, 3, mid, 0.01, AUD),
  P("trebleMove", "Treble detail", 0, 3, treb, 0.01, AUD), P("beatMove", "Beat movement", 0, 3, beat, 0.01, AUD), P("onsetMove", "Onset movement (direction changes)", 0, 3, onset, 0.01, AUD), P("lumResp", "Brightness response", 0, 1, 0.3, 0.01, AUD),
];
const fbParams: ParamSpec[] = [
  ...fbAudio(1, 1, 1, 1, 0.8),
  P("fbAmount", "Feedback amount", 0, 1.5, 1), P("persist", "Trail persistence", 0, 1, 0.6), P("rot", "Rotation speed", -2, 2, 0.5), P("zoom", "Zoom (out / in)", -1, 1, 0.25), P("distort", "Distortion", 0, 3, 1), P("moveAmt", "Movement intensity", 0, 3, 1),
  P("drift", "Directional movement", 0, 2, 0.4, 0.01, MVG), P("driftAng", "Movement direction (turns)", 0, 1, 0.1, 0.01, MVG), P("swirl", "Swirl (twist with distance)", -2, 2, 0.5, 0.01, MVG), P("turb", "Turbulence", 0, 3, 0.8, 0.01, MVG),
  P("softness", "Trail diffusion (softness)", 0, 1, 0.3, 0.01, FBG), P("colShift", "Trail colour shift", -2, 2, 0.3, 0.01, FBG),
  P("scale", "Source-pattern scale", 0.4, 2.5, 1, 0.01, APG), P("complexity", "Pattern complexity", 1, 8, 4, 1, APG), P("symmetry", "Symmetry", 1, 12, 1, 1, APG), P("colourEvo", "Colour progression", 0, 2, 1, 0.01, APG),
  P("bloom", "Glow intensity", 0, 1.5, 0.7, 0.01, APG), P("glowRad", "Glow radius", 0.2, 3, 1, 0.01, APG), P("bloomThr", "Bloom threshold", 0, 1, 0.3, 0.01, APG),
  P("evoOn", "Evolution enabled", 0, 1, 0, 1, EVG), P("evoSpeed", "Evolution speed", 0, 3, 1, 0.01, EVG), P("evoAmt", "Evolution amount", 0, 1.5, 0.8, 0.01, EVG), P("evoMusic", "Musical influence on evolution", 0, 2, 1, 0.01, EVG),
  P("evoSeed", "Evolution seed", 0, 999, 7, 1, EVG), P("evoRun", "Restart counter", 0, 9999, 0, 1, EVG),
  P("patSpiral", "Spiral source", 0, 1, 0.7, 0.01, ADV), P("patBlobs", "Orbiting-blob source", 0, 1, 0.4, 0.01, ADV), P("patRings", "Ring source", 0, 1, 0.3, 0.01, ADV), P("patLines", "Flowing-line source", 0, 1, 0.2, 0.01, ADV),
];
export const FEEDBACK_PACK_LENGTH = 28;
const feedback: PresetDef = {
  ...common, id: "factory.infinite-feedback", name: "Infinite Feedback", category: "Classic Visualizers", program: "feedback", thumbnail: "thumbnails/factory.infinite-feedback.png",
  description: "Recursive, evolving structures from genuine frame feedback: every frame is the previous frame rotated, zoomed, warped and re-lit by a procedural pattern, so trails persist and formations grow, spiral and dissolve with the music.",
  params: fbParams, defaultParams: defaults(fbParams), defaultPaletteId: "purple-pink", defaultReactivityId: "balanced", supportedTargets: ["scale", "rotation", "speed", "distortion", "cameraMovement"],
  renderCost: "medium-high", motion: "high", safety: safetyFor("factory.infinite-feedback"), resources: { programs: 4, geometries: 1, particlesMax: 0 },
  lifecycle: { init: "compile four small programs and allocate two ping-pong targets (plus two half/quarter-resolution glow targets when Glow > 0) on the first frame", update: "one feedback pass per frame; one bright-pass/blur pair when glow is on; one composite pass", dispose: "targets are released on blackout, any other scene, resize/quality change that alters their size, context loss and dispose; they are cleared on restart, variation or seed change" },
  pack: (p) => [p.fbAmount, p.persist, p.rot, p.zoom, p.drift, p.driftAng, p.swirl, p.distort, p.turb, p.scale, p.complexity, p.symmetry, p.colourEvo, p.bloom, p.glowRad, p.bloomThr, p.softness, p.colShift, p.evoOn > 0.5 ? p.evoAmt : 0, 0, p.bassMove, p.midMove, p.trebleMove, p.beatMove, p.onsetMove, p.lumResp, p.moveAmt, 0],
  limitations: ["Persistent trails mean the picture depends on the last few seconds; blackout, a scene change, a variation change, a seed restart and renderer recovery all start from an empty frame.", "Final-output limiter: each displayed pixel's linear luminance may change by at most the active profile's luminance-slew limit per second, so very fast, high-contrast motion is softened by design (stricter profiles soften more).", "Feedback buffers are half-float where the GPU supports it and 8-bit otherwise (trails then fade with a small floor)."],
  variations: [
    V("factory.infinite-feedback", "infinite-spiral", "Infinite Spiral", 0, { rot: 0.8, zoom: 0.35, swirl: 0.9, persist: 0.62, distort: 0.7, turb: 0.4, drift: 0.1, complexity: 3, patSpiral: 1, patBlobs: 0.25, patRings: 0.2, patLines: 0, bloom: 0.8, colShift: 0.35, bassMove: 1.4, evoOn: 1, evoAmt: 0.6, evoSeed: 11 }, "purple-pink", "bassDriven", "medium-high"),
    V("factory.infinite-feedback", "liquid-echo", "Liquid Echo", 1, { rot: 0.15, zoom: 0.1, swirl: 0.2, distort: 1.8, turb: 1.6, drift: 0.7, driftAng: 0.15, persist: 0.7, softness: 0.6, patSpiral: 0.1, patBlobs: 1, patRings: 0, patLines: 0.6, midMove: 1.5, bloom: 0.7, colShift: 0.5, evoOn: 1, evoAmt: 0.7, evoSeed: 23 }, "ocean", "balanced", "medium-high"),
    V("factory.infinite-feedback", "dream-tunnel", "Dream Tunnel", 2, { zoom: 0.9, rot: 0.25, swirl: 0.35, distort: 0.5, turb: 0.3, drift: 0.05, persist: 0.55, patSpiral: 0, patBlobs: 0.2, patRings: 1, patLines: 0.3, symmetry: 6, complexity: 5, bassMove: 1.6, beatMove: 1.2, bloom: 0.9, colShift: 0.1, evoOn: 1, evoAmt: 0.5, evoSeed: 37 }, "cool-blue", "bassDriven", "medium-high"),
    V("factory.infinite-feedback", "colour-memory", "Colour Memory", 3, { persist: 0.95, fbAmount: 1.3, rot: 0.1, zoom: 0.05, distort: 1.2, turb: 0.9, softness: 0.7, patBlobs: 1, patSpiral: 0.3, patRings: 0, patLines: 0, colShift: 0.6, colourEvo: 1.5, bloom: 0.6, evoOn: 1, evoAmt: 0.8, evoSeed: 53 }, "donkeybillabong", "gentle", "medium-high"),
    V("factory.infinite-feedback", "recursive-flow", "Recursive Flow", 4, { rot: 0.35, zoom: 0.2, distort: 2, turb: 1.3, drift: 1, driftAng: 0.6, persist: 0.5, patLines: 1, patSpiral: 0.4, patRings: 0.2, patBlobs: 0, onsetMove: 1.5, midMove: 1.3, trebleMove: 1.3, complexity: 6, scale: 0.8, evoOn: 1, evoAmt: 0.9, evoSeed: 71 }, "neon", "highEnergy", "medium-high"),
  ],
};

// ───────── 11. Electric Organism (CV2B.2) ─────────
// A living structure of luminous filaments: recursive branching evaluated as a fold-based tree distance field inside the shared feedback chain (so trails, glow, the
// area limiter and the presentation low-pass all apply unchanged). Branch hierarchy (levels), length ratio, angle, curvature, twist, growth and breathing are
// parameters; nothing is rebuilt per frame and the cost is bounded (<= 8 levels, one optional second depth layer, ring links).
const BRG = "Branching", GRW = "Growth and shape", NNG = "Neural nodes and energy", ORS = "Organic structure";
export const ORGANISM_PACK_LENGTH = 38;
const orgParams: ParamSpec[] = [
  ...fbAudio(1, 1, 1, 1, 0.8),
  P("fbAmount", "Trail strength", 0, 1.5, 1), P("persist", "Trail persistence", 0, 1, 0.6), P("rot", "Rotation speed", -2, 2, 0.15), P("zoom", "Zoom (out / in)", -1, 1, 0.1), P("distort", "Organic distortion", 0, 3, 1), P("moveAmt", "Movement intensity", 0, 3, 1),
  P("symmetry", "Branch count (arms)", 1, 10, 5, 1, BRG), P("complexity", "Branch complexity (levels)", 2, 8, 6, 1, BRG), P("branchLen", "Branch length ratio", 0.5, 0.9, 0.7, 0.01, BRG), P("brAngle", "Branch angle", 0.15, 1.4, 0.6, 0.01, BRG),
  P("tendril", "Tendril thickness", 0.004, 0.04, 0.014, 0.001, BRG), P("links", "Network links", 0, 1, 0, 0.01, BRG),
  P("grow", "Growth amount", 0.15, 1, 0.9, 0.01, GRW), P("growSpeed", "Growth speed", 0, 3, 1, 0.01, GRW), P("curvature", "Curvature", 0, 2, 0.6, 0.01, GRW), P("twistAmt", "Twist", 0, 2, 0.4, 0.01, GRW),
  P("breathe", "Breathing", 0, 1.5, 0.7, 0.01, GRW), P("scale", "Organism size", 0.5, 2, 1, 0.01, GRW), P("depthLayer", "Depth layer", 0, 1, 0, 1, GRW), P("asym", "Branch independence (each branch bends and grows differently)", 0, 1, 0, 0.01, GRW), P("stagger", "Independent growth timing", 0, 1, 0, 0.01, GRW),
  P("drift", "Directional movement", 0, 2, 0.2, 0.01, MVG), P("swirl", "Swirl (twist with distance)", -2, 2, 0.2, 0.01, MVG), P("turb", "Turbulence", 0, 3, 0.4, 0.01, MVG),
  P("softness", "Trail diffusion (softness)", 0, 1, 0.3, 0.01, FBG), P("colShift", "Trail colour shift", -2, 2, 0.3, 0.01, FBG),
  P("colourEvo", "Colour evolution", 0, 2, 1, 0.01, APG), P("bloom", "Glow intensity", 0, 1.5, 0.8, 0.01, APG), P("glowRad", "Glow radius", 0.2, 3, 1, 0.01, APG), P("bloomThr", "Bloom threshold", 0, 1, 0.25, 0.01, APG),
  P("evoOn", "Evolution enabled", 0, 1, 1, 1, EVG), P("evoSpeed", "Evolution speed", 0, 3, 1, 0.01, EVG), P("evoAmt", "Evolution amount", 0, 1.5, 0.8, 0.01, EVG), P("evoMusic", "Musical influence on evolution", 0, 2, 1, 0.01, EVG),
  P("evoSeed", "Evolution seed", 0, 999, 5, 1, EVG), P("evoRun", "Restart counter", 0, 9999, 0, 1, EVG),
  ...evoParams(7).filter((x) => x.id !== "evoSeed" && x.id !== "evoRun"),
  // Neural nodes and energy (CR1): CPU-side values delivered to the shader through the uCen block (uCen[31..54]); defaults keep every earlier factory look unchanged.
  P("nodeOn", "Neural nodes", 0, 1, 0, 1, NNG), P("nodePlace", "Node placement", 0, 4, 0, 1, NNG), P("nodeSize", "Node size", 0.4, 3, 1, 0.01, NNG), P("nodeDensity", "Node density", 0, 1, 0.5, 0.01, NNG), P("nodeGlow", "Node glow", 0, 1.5, 0.8, 0.01, NNG),
  P("nodeBreathe", "Node breathing", 0, 1.5, 0.6, 0.01, NNG), P("nodeVar", "Node size variation", 0, 1, 0.5, 0.01, NNG), P("nodeMusic", "Node expansion with the music", 0, 2, 1, 0.01, NNG),
  P("pulseOn", "Energy pulses travel along the branches", 0, 1, 0, 1, NNG), P("pulseDir", "Pulse direction", 0, 3, 0, 1, NNG), P("pulseSpeed", "Pulse speed", 0.2, 3, 1, 0.01, NNG), P("pulseLen", "Pulse length", 0.1, 1.5, 0.5, 0.01, NNG),
  P("pulseFreq", "Pulse frequency", 0.1, 3, 1, 0.01, NNG), P("pulseStr", "Pulse strength", 0, 1.5, 0.8, 0.01, NNG), P("pulseMusic", "Pulse musical influence", 0, 2, 1, 0.01, NNG),
  P("flowAmt", "Internal flow through the tentacles", 0, 1, 0, 0.01, NNG), P("flowSpeed", "Flow speed", 0.2, 3, 1, 0.01, NNG), P("bandLen", "Energy band length", 0.3, 3, 1.2, 0.01, NNG), P("flowMusic", "Flow musical influence", 0, 2, 1, 0.01, NNG),
  P("coreThick", "Core thickness", 0.05, 1, 0.26, 0.01, NNG), P("coreVis", "Core visibility", 0, 1.2, 0.75, 0.01, NNG),
  P("thickVar", "Thickness variation (each branch differs)", 0, 1, 0, 0.01, ORS), P("tipTaper", "Tip taper", 0, 1, 0.8, 0.01, ORS), P("thickMusic", "Musical thickness response", 0, 2, 0, 0.01, ORS),
  ...cameraParams(0, 0),   // cinematic workstream WP3: shared camera (viewport / plane-tilt camera with two-layer parallax); default Static so the factory composition is unchanged until a mode is chosen
];
const organism: PresetDef = {
  ...common, id: "factory.electric-organism", name: "Electric Organism", category: "Classic Visualizers", program: "organism", thumbnail: "thumbnails/factory.electric-organism.png",
  description: "A living structure of luminous filaments that grows, branches, breathes and twists with the music: bass expands it, mid-range bends and twists the branches, treble thins and sharpens the filaments, beats and onsets add movement accents.",
  params: orgParams, defaultParams: defaults(orgParams), defaultPaletteId: "neon", defaultReactivityId: "balanced", supportedTargets: ["scale", "rotation", "speed", "distortion", "cameraMovement"],
  renderCost: "medium-high", motion: "high", safety: safetyFor("factory.electric-organism"), resources: { programs: 4, geometries: 1, particlesMax: 0 },
  lifecycle: { init: "shares the feedback chain: compile the programs and allocate the ping-pong, presentation and protection-grid targets on the first frame", update: "one feedback pass (branch hierarchy evaluated per pixel), low-pass, grid limiter, optional bloom, composite", dispose: "same as Infinite Feedback: targets released on blackout, scene change, resize that alters their size, context loss and dispose" },
  pack: (p) => [p.fbAmount, p.persist, p.rot, p.zoom, p.drift, 0.1, p.swirl, p.distort, p.turb, p.scale, p.complexity, p.symmetry, p.colourEvo, p.bloom, p.glowRad, p.bloomThr, p.softness, p.colShift, p.evoOn > 0.5 ? p.evoAmt : 0, p.breathe, p.bassMove, p.midMove, p.trebleMove, p.beatMove, p.onsetMove, p.lumResp, p.moveAmt, p.brAngle, p.branchLen, p.tendril, p.grow, p.growSpeed, p.curvature, p.twistAmt, p.links, p.depthLayer, p.asym, p.stagger],
  limitations: ["Branches are a procedural fold-based hierarchy (up to 8 levels) rather than separately simulated geometry; every arm is a copy of the same tree.", "Same trail/limiter behaviour as Infinite Feedback: blackout, scene or variation change, seed restart and renderer recovery start from an empty frame, and very fast high-contrast detail is smoothed by the presentation low-pass.", "Network links are rings joining the arms; they are not a physical graph."],
  variations: [
    V("factory.electric-organism", "electric-life", "Electric Life", 0, { asym: 0.25, stagger: 0.3, symmetry: 5, complexity: 6, branchLen: 0.72, brAngle: 0.62, tendril: 0.012, curvature: 0.8, twistAmt: 0.35, breathe: 0.9, persist: 0.38, softness: 0.15, distort: 0.6, turb: 0.2, rot: 0.08, zoom: 0.05, bloom: 0.9, bassMove: 1.4, beatMove: 1.3, evoSeed: 11 }, "neon", "bassDriven", "medium-high"),
    V("factory.electric-organism", "neural-network", "Neural Network", 1, { symmetry: 7, complexity: 7, branchLen: 0.66, brAngle: 0.5, tendril: 0.006, links: 0.9, curvature: 0.2, twistAmt: 0.1, breathe: 0.3, turb: 0.1, distort: 0.2, persist: 0.3, softness: 0.1, bloom: 1, trebleMove: 1.8, rot: 0.04, zoom: 0, evoSeed: 23 }, "cool-blue", "balanced", "medium-high"),
    V("factory.electric-organism", "living-plasma", "Living Plasma", 2, { asym: 0.5, stagger: 0.5, symmetry: 3, complexity: 5, branchLen: 0.78, brAngle: 0.9, tendril: 0.012, curvature: 1.3, twistAmt: 1, distort: 0.9, turb: 0.45, swirl: 0.5, persist: 0.3, softness: 0.18, fbAmount: 0.8, bloom: 0.8, colourEvo: 1.4, colShift: 0.2, midMove: 1.6, rot: 0.1, zoom: 0.05, evoSeed: 37 }, "sunset", "balanced", "medium-high"),
    V("factory.electric-organism", "deep-sea-organism", "Deep Sea Organism", 3, { asym: 0.35, stagger: 0.4, symmetry: 4, complexity: 5, branchLen: 0.82, brAngle: 0.38, tendril: 0.01, curvature: 1, twistAmt: 0.6, breathe: 1.2, depthLayer: 1, drift: 0.3, zoom: -0.05, rot: 0.05, persist: 0.55, softness: 0.35, distort: 0.5, turb: 0.2, bloom: 1.1, evoSpeed: 0.6, evoSeed: 53 }, "ocean", "gentle", "medium-high"),
    V("factory.electric-organism", "cosmic-roots", "Cosmic Roots", 4, { asym: 0.3, stagger: 0.2, symmetry: 6, complexity: 8, branchLen: 0.68, brAngle: 0.75, tendril: 0.01, grow: 1, growSpeed: 1.6, zoom: 0.2, rot: 0.06, persist: 0.4, softness: 0.15, distort: 0.4, turb: 0.2, bassMove: 1.8, beatMove: 1.4, scale: 0.9, evoSeed: 71 }, "gold", "bassDriven", "medium-high"),
  ],
};

// ───────── 12. Cosmic Drift (CV2B.3A) ─────────
// Travelling through a continuously evolving 3D universe. Particles are ANALYTIC and stateless (no simulation buffers): the shader evaluates, per pixel, the world-fixed
// depth planes in front of the camera with a perspective projection (so near and far layers genuinely parallax when the viewpoint moves), warps each plane by bounded
// attraction / repulsion / orbital fields, and draws the stars that fall in each cell. Procedural nebulae are three layers of domain-warped noise. Everything is rendered
// inside the shared feedback chain, so genuine trails, glow, the area limiter and the presentation low-pass apply unchanged.
const PFG = "Particles and formations", NBG = "Nebula and atmosphere", MOV = "Movement";
export const COSMIC_PACK_LENGTH = 48;
const cosParams: ParamSpec[] = [
  ...fbAudio(1, 1, 1, 1, 0.8),
  P("fbAmount", "Trail strength", 0, 1.5, 1), P("persist", "Trail persistence", 0, 1, 0.55, 0.01, APG), P("moveAmt", "Movement amount", 0, 3, 1, 0.01, MOV),
  P("pDens", "Particle density", 0.1, 1.5, 0.6, 0.01, PFG), P("pSize", "Particle size", 0.3, 3, 1, 0.01, PFG), P("scale", "Cloud size", 0.5, 2.5, 1, 0.01, PFG), P("cloudDepth", "Cloud depth (layer spacing)", 0.5, 2, 1, 0.01, PFG),
  P("complexity", "Depth layers", 4, 12, 8, 1, PFG), P("distribution", "Distribution (even to clustered)", 0, 1, 0.5, 0.01, PFG), P("symmetry", "Formation complexity (attraction centres)", 1, 4, 3, 1, PFG),
  P("attract", "Attraction", 0, 2, 0.8, 0.01, PFG), P("repulse", "Repulsion", 0, 2, 0.5, 0.01, PFG), P("orbit", "Orbital movement", 0, 2, 1, 0.01, PFG), P("orbInc", "Orbit inclination (tilted orbits)", 0, 1.2, 0.35, 0.01, PFG), P("fieldR", "Field radius", 0.3, 2, 1, 0.01, PFG),
  P("nebDensity", "Nebula density", 0, 1.5, 0.7, 0.01, NBG), P("cloudMove", "Cloud movement", 0, 3, 1, 0.01, NBG), P("nebDetail", "Atmospheric detail", 0, 3, 1, 0.01, NBG), P("colourDist", "Colour distribution", 0, 2, 1, 0.01, NBG), P("turb", "Turbulence", 0, 3, 0.8, 0.01, NBG),
  P("flow", "Movement speed (travel)", 0, 2, 0.6, 0.01, MOV), P("expand", "Spatial expansion", 0, 3, 1, 0.01, MOV), P("dirMove", "Directional movement", 0, 2, 1, 0.01, MOV), P("sway", "Camera sway (parallax)", 0, 2, 1, 0.01, MOV),
  P("softness", "Trail diffusion (softness)", 0, 1, 0.25, 0.01, FBG),
  P("colourEvo", "Colour progression", 0, 2, 1, 0.01, APG), P("bloom", "Glow intensity", 0, 1.5, 0.8, 0.01, APG), P("glowRad", "Glow radius", 0.2, 3, 1, 0.01, APG), P("bloomThr", "Bloom threshold", 0, 1, 0.3, 0.01, APG),
  P("evoOn", "Evolution enabled", 0, 1, 1, 1, EVG), P("evoSpeed", "Evolution speed", 0, 3, 1, 0.01, EVG), P("evoAmt", "Evolution amount", 0, 1.5, 0.8, 0.01, EVG), P("evoMusic", "Musical influence on evolution", 0, 2, 1, 0.01, EVG),
  P("evoSeed", "Formation seed", 0, 999, 7, 1, EVG), P("evoRun", "Restart counter", 0, 9999, 0, 1, EVG),
  // WP6 spatial musical evolution (all opt-in: the defaults reproduce the previous look exactly)
  P("formation", "Formation shape", 0, 6, 0, 1, FEG), P("formAuto", "Formation change mode (Manual / Musical / Continuous)", 0, 2, 0, 1, FEG), P("formMorph", "Morph time (seconds)", 1, 12, 5, 0.1, FEG),
  P("formAmt", "Formation strength", 0, 1, 0.85, 0.01, FEG), P("formCopies", "Triangle copies (1–3 scales)", 1, 3, 1, 1, FEG), P("formSecs", "Seconds per formation (Continuous)", 5, 120, 20, 1, FEG), P("formBeats", "Beats per formation (Musical)", 8, 64, 32, 1, FEG),
  P("formLock", "Hold this formation", 0, 1, 0, 1, FEG), P("formNext", "Next formation counter", 0, 9999, 0, 1, FEG),
  P("waveOn", "Shockwaves on strong beats", 0, 1, 0, 1, SWG), P("waveType", "Accent type", 0, 2, 0, 1, SWG), P("waveSrc", "Accent trigger (Beat / Onset / Energy peak)", 0, 2, 0, 1, SWG), P("waveAmt", "Shockwave strength (subtle → dramatic)", 0, 2, 0.6, 0.01, SWG), P("waveSpeed", "Shockwave speed", 0.4, 2.5, 1, 0.01, SWG),
  P("waveAtk", "Accent attack (seconds)", 0.02, 1, 0.3, 0.01, SWG), P("waveDec", "Accent decay (seconds)", 0.1, 4, 1.2, 0.01, SWG), P("waveDur", "Accent duration (seconds)", 0.5, 6, 2.6, 0.1, SWG), P("waveCool", "Accent cooldown (seconds)", 0.3, 6, 1, 0.1, SWG), P("waveMusic", "Musical influence on accents", 0, 2, 1, 0.01, SWG),
  P("colMode", "Colour evolution mode", 0, 5, 0, 1, CEG), P("colSpeed", "Colour speed", 0, 3, 1, 0.01, CEG), P("colAmt", "Colour amount", 0, 2, 1, 0.01, CEG), P("colMusic", "Musical influence on colour", 0, 2, 1, 0.01, CEG), P("colLock", "Lock current colours", 0, 1, 0, 1, CEG), P("colSeed", "Colour seed", 0, 999, 11, 1, CEG),
  // Space travel and star trails (CR2): CPU-side values (uTrail / uTrailB uniforms and the travel speed); defaults leave the earlier look unchanged.
  P("trailOn", "Star streaks", 0, 1, 0, 1, STG), P("trailLen", "Trail length", 0, 1.5, 0.6, 0.01, STG), P("trailThick", "Trail thickness", 0.3, 3, 1, 0.01, STG), P("trailTaper", "Trail taper", 0, 1, 0.7, 0.01, STG), P("trailInt", "Streak intensity", 0, 1.5, 0.9, 0.01, STG),
  P("trailDepth", "Depth influence (near stars stream longer)", 0, 1, 0.6, 0.01, STG), P("trailCam", "Streaks from camera travel", 0, 1.5, 1, 0.01, STG), P("trailMusic", "Streaks from the music", 0, 2, 0.3, 0.01, STG),
  P("warpOn", "Warp travel", 0, 1, 0, 1, STG), P("warpAmt", "Warp intensity", 0, 2, 1, 0.01, STG), P("warpMusic", "Warp musical influence", 0, 2, 1, 0.01, STG), P("warpBeat", "Beat-triggered warp pulses", 0, 1, 1, 1, STG),
  P("warpAcc", "Warp acceleration", 0.2, 3, 1, 0.01, STG), P("warpDec", "Warp deceleration", 0.2, 3, 0.8, 0.01, STG), P("warpDur", "Warp pulse duration (s)", 0.5, 6, 2, 0.1, STG), P("warpCool", "Warp cooldown (s)", 0.5, 20, 4, 0.1, STG),
  ...cameraParams(2),
];
const cosmic: PresetDef = {
  ...common, id: "factory.cosmic-drift", name: "Cosmic Drift", category: "Classic Visualizers", program: "cosmic", thumbnail: "thumbnails/factory.cosmic-drift.png",
  description: "Travel through a continuously evolving three-dimensional universe: layered star clouds with real perspective and parallax, procedural nebulae, attraction and repulsion fields and orbital swirls. Bass expands space, mid-range stirs the flow and the orbits, treble adds fine shimmer, beats pulse the fields and onsets nudge the direction.",
  params: cosParams, defaultParams: defaults(cosParams), defaultPaletteId: "purple-pink", defaultReactivityId: "balanced", supportedTargets: ["scale", "rotation", "speed", "distortion", "cameraMovement"],
  renderCost: "medium-high", motion: "high", safety: safetyFor("factory.cosmic-drift"), resources: { programs: 5, geometries: 1, particlesMax: 0 },
  lifecycle: { init: "shares the feedback chain: compiles the Cosmic Drift step program and allocates the ping-pong, presentation and protection-grid targets on the first frame", update: "one feedback pass (up to 12 depth planes and 3 nebula layers evaluated per pixel; layer count falls with quality), low-pass, grid limiter, optional bloom, composite", dispose: "same as Infinite Feedback: targets are released on blackout, scene change, resize that alters their size, context loss and dispose; there are no particle buffers or simulation state to clear" },
  pack: (p) => [p.fbAmount, p.persist, 0, 0, 0, 0.1, 0, 0, 0, p.scale, p.complexity, p.symmetry, p.colourEvo, p.bloom, p.glowRad, p.bloomThr, p.softness, 0.1, p.evoOn > 0.5 ? p.evoAmt : 0, p.sway, p.bassMove, p.midMove, p.trebleMove, p.beatMove, p.onsetMove, p.lumResp, p.moveAmt, p.pDens, p.pSize, p.cloudDepth, p.distribution, p.attract, p.repulse, p.orbit, p.fieldR, p.nebDensity, p.cloudMove, p.nebDetail, p.colourDist, p.flow, p.expand, p.dirMove, p.turb, p.orbInc, 0, 0, 0, 0],
  limitations: ["Particles are analytic, not a simulated particle system: attraction, repulsion and orbital swirl bend the sampling field (bounded), so there are no particle collisions or persistent velocities and the scene is stateless and recoverable.", "Depth is real perspective over up to 12 world-fixed layers; the default camera is a slow drift (the shared camera modes arrive in CV2B.3B).", "Orbital movement is a bounded oscillating swirl plus slow rotation of the whole view rather than unbounded orbiting, which would wind the field into a fine spiral.", "Same trail/limiter behaviour as Infinite Feedback: blackout, scene or variation change, seed restart and renderer recovery start from an empty frame."],
  variations: [
    V("factory.cosmic-drift", "nebula", "Nebula", 0, { nebDensity: 1.5, pDens: 0.4, complexity: 6, scale: 1.5, nebDetail: 1.4, cloudMove: 1.4, turb: 0.9, attract: 0.4, repulse: 0.2, orbit: 0.6, flow: 0.3, sway: 0.8, persist: 0.5, bloom: 1, colourDist: 1.5, symmetry: 2, bassMove: 1.4, midMove: 1.4, trebleMove: 1.3, evoSeed: 11 }, "sunset", "balanced", "medium-high"),
    V("factory.cosmic-drift", "deep-space", "Deep Space", 1, { nebDensity: 0.22, pDens: 0.3, complexity: 10, cloudDepth: 1.7, scale: 1.2, distribution: 0.9, flow: 0.18, sway: 1.6, dirMove: 1.3, attract: 0.5, repulse: 0.2, orbit: 0.4, pSize: 0.9, persist: 0.35, symmetry: 2, bloom: 0.5, midMove: 1.3, evoSeed: 23 }, "cool-blue", "gentle", "medium-high"),
    V("factory.cosmic-drift", "cosmic-dust", "Cosmic Dust", 2, { pDens: 0.7, pSize: 1.3, complexity: 9, nebDensity: 0.2, turb: 1.3, distribution: 0.3, flow: 0.38, persist: 0.7, attract: 0.3, repulse: 0.2, orbit: 0.5, cloudDepth: 0.8, scale: 0.7, onsetMove: 0.6, trebleMove: 0.8, bassMove: 0.7, expand: 0.6, symmetry: 2, evoSeed: 37 }, "gold", "balanced", "medium-high"),
    V("factory.cosmic-drift", "stellar-nursery", "Stellar Nursery", 3, { symmetry: 4, attract: 1.4, repulse: 0.9, fieldR: 1.3, nebDensity: 0.8, pDens: 0.7, distribution: 0.85, orbit: 1.4, complexity: 8, bloom: 1.1, scale: 1.1, bassMove: 1.5, midMove: 1.5, flow: 0.35, evoSeed: 53 }, "purple-pink", "bassDriven", "medium-high"),
    V("factory.cosmic-drift", "interstellar-drift", "Interstellar Drift", 4, { flow: 1.0, complexity: 10, cloudDepth: 0.7, pDens: 0.55, nebDensity: 0.5, sway: 1.2, dirMove: 1.6, persist: 0.5, pSize: 0.8, distribution: 0.5, symmetry: 2, attract: 0.5, repulse: 0.3, evoSeed: 71 }, "neon", "highEnergy", "medium-high"),
  ],
};

export const FACTORY_PRESETS: readonly PresetDef[] = Object.freeze([bars, circular, tunnel, galaxy, plasma, geometric, magnetic, liquid, ribbons, feedback, organism, cosmic]);
export const presetById = (id: string): PresetDef | undefined => FACTORY_PRESETS.find((p) => p.id === id);
export const variationById = (id: string): Variation | undefined => { for (const p of FACTORY_PRESETS) { const v = p.variations.find((x) => x.id === id); if (v) return v; } return undefined; };
export const isFactoryPresetId = (id: string) => FACTORY_PRESETS.some((p) => p.id === id);
/**
 * Combined-parameter envelope (VD1D safety remediation). The VD1C assessment found that pushing EVERY dynamic parameter to its maximum at
 * once, under the synthetic worst-case audio, exceeded the VDJ profile flash-rate limit in 13 configurations. Individual maxima were each
 * tested only in that all-maximum corner, so the conservative remedy is a combined cap: every "dynamic" parameter (anything that
 * adds motion, brightness-modulating detail or audio gain) may use at most ENVELOPE_FRACTION of its range (never below its own default). Structural parameters
 * (counts, widths, spacing, smoothing, ...) are not capped. Enforced here, so the runtime, the engine, restored settings and the UI
 * all see the same effective values.
 */
export const ENVELOPE_FRACTION = 0.7;
/** Tighter per-preset fractions where the assessment showed the default fraction was not enough. */
export const PRESET_ENVELOPE: Readonly<Record<string, number>> = Object.freeze({ "factory.circular-spectrum": 0.5, "factory.magnetic-universe": 0.3, "factory.liquid-light": 0.3, "factory.harmonic-ribbons": 0.3, "factory.infinite-feedback": 0.85, "factory.electric-organism": 0.85, "factory.cosmic-drift": 0.85 });
/** The envelope ids of the six original presets (their recorded assessment fingerprints cover exactly this list). */
export const LEGACY_DYNAMIC_PARAM_IDS: ReadonlySet<string> = new Set(["speed", "rotation", "twist", "camera", "reactivity", "amplitude", "glow", "size", "density", "spread", "warp", "beatPulse", "bassGain", "midGain", "trebleGain", "segments", "rings", "layers", "lineWidth", "thickness", "depth"]);
/** Classic Visualizers (CV1): every motion / response quantity shares the same combined envelope. */
const CV1_CLASSIC_IDS: readonly string[] = Object.freeze(["flow", "resp", "bassMove", "midMove", "trebleMove", "beatMove", "onsetMove", "distort", "turb", "sway", "curvature", "twistAmt", "spin", "attract", "repulse", "orbit", "orbitCam"]);
/** CV2 additions: Infinite Feedback movement quantities (overall movement intensity and directional drift). */
const CV2_CLASSIC_IDS: readonly string[] = Object.freeze(["moveAmt", "drift", "expand", "sway", "cloudMove", "dirMove"]);
export const CLASSIC_DYNAMIC_PARAM_IDS: ReadonlySet<string> = new Set([...CV1_CLASSIC_IDS, ...CV2_CLASSIC_IDS]);
/** The CV1 envelope ids (Magnetic/Liquid/Ribbons assessment fingerprints cover exactly this list; do not grow it). */
export const CV1_DYNAMIC_PARAM_IDS: ReadonlySet<string> = new Set([...LEGACY_DYNAMIC_PARAM_IDS, ...CV1_CLASSIC_IDS]);
export const DYNAMIC_PARAM_IDS: ReadonlySet<string> = new Set([...LEGACY_DYNAMIC_PARAM_IDS, ...CLASSIC_DYNAMIC_PARAM_IDS]);
/** Tighter envelope for the gentlest profiles (the assessment showed envelope-maximum parameters were not enough under Ambient). */
export const PROFILE_ENVELOPE_CAP: Readonly<Record<string, number>> = Object.freeze({ ambient: 0.5 });
/** Controls that may exceed 1 (boost). */
export const BOOSTABLE_PARAM_IDS: ReadonlySet<string> = new Set(["gSpeed", "gReactivity", "gBeat", "gMove"]);
/**
 * Boost and the scene-parameter envelope share headroom: the response boost (max of Audio reactivity / Beat response, 1..2) removes
 * room from the dynamic scene parameters linearly, so a boost of 2 leaves them at their defaults. The assessment showed that the
 * envelope-maximum corner has no room left for any extra boost, so the two cannot both be at their maxima.
 */
export const boostHeadroom = (boost: number): number => Math.max(0, Math.min(1, 2 - Math.max(1, Number.isFinite(boost) ? boost : 1)));
/** Highest boost per safety profile, set from the assessment of the boosted corners (docs/testing/VDJ_FACTORY_PRESET_ASSESSMENT.md). */
export const BOOST_CEILING: Readonly<Record<string, number>> = Object.freeze({ standard: 2, family: 1.5, reducedMotion: 1, ambient: 1, performance: 4, custom: 1 });
/** Highest Speed boost per profile (the profile's own motion cap still multiplies it). */
export const SPEED_CEILING: Readonly<Record<string, number>> = Object.freeze({ standard: 2, family: 1.5, reducedMotion: 1, ambient: 1, performance: 3, custom: 1 });
/** Levels the assessment sweeps (reactivity/beat boost x speed boost). */
export const BOOST_LEVELS: readonly number[] = Object.freeze([1, 1.5, 2, 3, 4]);
export const SPEED_LEVELS: readonly number[] = Object.freeze([1, 1.5, 2, 3]);
/** Highest value a parameter may take inside the assessed operating envelope (never below the parameter's own default). */
export function effectiveMax(spec: ParamSpec, presetId?: string, profile?: string, boost = 1, extended = false): number {
  if (BOOSTABLE_PARAM_IDS.has(spec.id)) return profile === undefined ? spec.max : Math.min(spec.max, (spec.id === "gSpeed" ? SPEED_CEILING : BOOST_CEILING)[profile] ?? 1);
  if (!DYNAMIC_PARAM_IDS.has(spec.id)) return spec.max;
  // Opt-in "unassessed range" (every visual): the scene-specific response sliders use their full schema range. Runtime protection is unchanged.
  if (extended) return spec.max;
  let frac = (presetId && PRESET_ENVELOPE[presetId]) || ENVELOPE_FRACTION;
  if (profile !== undefined && PROFILE_ENVELOPE_CAP[profile] !== undefined) frac = Math.min(frac, PROFILE_ENVELOPE_CAP[profile]);
  const cap = Math.max(spec.def, spec.min + (spec.max - spec.min) * frac);
  const shared = Math.max(spec.def, spec.def + (cap - spec.def) * boostHeadroom(boost));
  return spec.step >= 1 ? Math.floor(shared + 1e-9) : shared;
}

/**
 * Global operator controls, available for every preset. 1 = the default assessed behaviour. Bass/mid/treble/speed only reduce (0..1).
 * Audio reactivity and Beat response may BOOST up to 2x, but only up to a per-profile ceiling that the assessment supports
 * (BOOST_CEILING); luminance still passes through the flash governor and the profile caps, so a boost mostly increases motion/geometry response.
 */
export const GLOBAL_PARAM_SPECS: readonly ParamSpec[] = Object.freeze([
  P("gSpeed", "Speed", 0, 3, 1), P("gReactivity", "Audio reactivity", 0, 4, 1), P("gBass", "Bass response", 0, 1, 1), P("gMid", "Mid response", 0, 1, 1), P("gTreble", "Treble response", 0, 1, 1), P("gBeat", "Beat response", 0, 4, 1), P("gMove", "Movement amount", 0, 4, 1),
]);
/** Global controls plus the CV2B.5 musical-response parameters (stored in their own "response" section). Every code path that validates, stores or resolves parameters uses this list. */
export const ALL_GLOBAL_SPECS: readonly ParamSpec[] = Object.freeze([...GLOBAL_PARAM_SPECS, ...RESPONSE_PARAM_SPECS]);
/** Preset parameters already covered by a global control (hidden from the scene-specific list in the UI). */
export const GLOBAL_COVERED_PARAM_IDS: ReadonlySet<string> = new Set(["speed", "reactivity", "bassGain", "midGain", "trebleGain", "beatPulse"]);

/** Parameters of a variation resolved over the preset defaults, clamped to the schema AND the combined envelope. */
export function resolveParams(p: PresetDef, overrides: ParamValues = {}, extended = false): ParamValues {
  const out: ParamValues = { ...p.defaultParams };
  for (const g of ALL_GLOBAL_SPECS) { const v = overrides[g.id]; out[g.id] = typeof v === "number" && Number.isFinite(v) ? Math.max(g.min, Math.min(g.max, v)) : g.def; }
  for (const spec of p.params) { const v = overrides[spec.id]; if (typeof v === "number" && Number.isFinite(v)) out[spec.id] = Math.max(spec.min, Math.min(effectiveMax(spec, p.id, undefined, 1, extended), v)); }
  return out;
}
