/**
 * Built-in lighting show templates (Phase L4D). Every template is generic: tracks carry a logical ROLE
 * ("Front wash", "Left moving heads"…) and NO fixtures or groups — nothing is invented about the rig. After creating
 * a show from a template, map its roles to your fixture groups (Show Library → Remap); until then it drives nothing.
 *
 * Conservative defaults: show intensity 80 %, slow effects, gentle fades, no strobe and no laser — the grand
 * master, safety limits and the no-rapid-flashing guard still apply on top. Templates are ordinary shows once
 * created: fully editable. Bars are 4 beats (4/4).
 */
import { newAutoLane, newClip, newShow, newShowId, newTrack, target } from "./model";
import { patternTemplate } from "./patterns";
import type { ClipData, LightingClip, LightingPattern, LightingShow, LightingTrack, ShowMarker } from "./types";

export interface ShowTemplate {
  id: string;
  name: string;
  description: string;
  /** What it demonstrates (shown in the library). */
  shows: string[];
  build(): { show: LightingShow; patterns: LightingPattern[] };
}

const BAR = 4;
const track = (i: number, name: string, role: string | null, kind: LightingTrack["kind"], clips: LightingClip[] = [], over: Partial<LightingTrack> = {}) => newTrack(i, { name, role, kind, target: target(), clips, priority: i, ...over });
const colour = (start: number, len: number, hex: string, fadeInMs = 0, name = "Colour") => newClip("colour", start, len, { name, colour: hex, data: { kind: "colour", colour: hex, paletteId: null }, fadeInMs, end: "release" });
const level = (start: number, len: number, from: number, to: number, curve: "linear" | "smooth" | "easeIn" | "hold" = "smooth") => newClip("brightness", start, len, { name: "Level", colour: "#ffd060", data: { kind: "brightness", from, to, curve }, end: "release" });
const effect = (start: number, len: number, type: NonNullable<Extract<ClipData, { kind: "effect" }>["type"]>, speedBeats: number, intensity = 0.7) =>
  newClip("effect", start, len, { name: type, colour: "#c060ff", data: { kind: "effect", type, presetId: null, settings: { speed: { unit: "beats", value: speedBeats }, intensity } }, fadeInMs: 500, fadeOutMs: 1000, end: "fadeOut" });
const pattern = (start: number, len: number, patternId: string, intensity = 0.8) => newClip("pattern", start, len, { name: "Pattern", colour: "#ff9030", data: { kind: "pattern", patternId, intensity, speed: 1 }, end: "release" });
/** `style`: a built-in Lighting Director style (src/lighting/intelligence/styles.ts — stored as "builtin:<id>"). */
const director = (start: number, len: number, style: string, energyBias: number | null = null) => newClip("director", start, len, { name: `Director: ${style}`, colour: "#00e0ff", data: { kind: "director", style: `builtin:${style}`, mode: null, energyBias }, end: "release" });
const markers = (labels: [number, string, ShowMarker["section"]][]): ShowMarker[] => labels.map(([bar, label, section]) => ({ id: newShowId("mk"), t: bar * BAR, label, section, source: "show" }));
/** Clips that need a mapping chosen show the "choose a mapping" warning until you pick one (nothing is guessed). */
const reactive = (start: number, len: number, depth: number) => newClip("reactive", start, len, { name: "Reactive (choose a mapping)", colour: "#ff6080", data: { kind: "reactive", mappingId: null, enable: true, depth }, end: "release" });

const sections = () => markers([
  [0, "Intro", "intro"],
  [8, "Build", "build"],
  [16, "Drop", "drop"],
  [24, "Breakdown", "breakdown"],
]);

const base = (name: string, description: string, tracks: LightingTrack[], extra: Partial<LightingShow> = {}): LightingShow =>
  newShow({ name, description, category: "standalone", mode: "standalone", tempo: { source: "master", bpm: 124 }, duration: 32 * BAR, intensity: 0.8, tracks, markers: sections(), ...extra }, 0);

/** A copy of a built-in step pattern for a template (its lanes have no fixtures until remapped). */
function tplPattern(id: string, name?: string): LightingPattern {
  const p = patternTemplate(id)!.build();
  return { ...p, id: newShowId("pat"), name: name ?? p.name, slot: null };
}

export const SHOW_TEMPLATES: readonly ShowTemplate[] = [
  {
    id: "ambient-warmup",
    name: "Ambient warm-up",
    description: "Warm washes that slowly brighten, a slow colour fade behind, the Director on its Warm Up style.",
    shows: ["clips", "automation", "Director configuration"],
    build: () => {
      const front = track(0, "Front wash", "Front wash", "colour", [colour(0, 16 * BAR, "#ff9040", 2000, "Amber"), colour(16 * BAR, 16 * BAR, "#ff6070", 4000, "Rose")], {
        lanes: [newAutoLane("dimmer", [{ t: 0, v: 0.3, interp: "smooth" }, { t: 16 * BAR, v: 0.6, interp: "smooth" }, { t: 32 * BAR, v: 0.4, interp: "smooth" }])],
      });
      const back = track(1, "Background", "Background fixtures", "effect", [effect(0, 32 * BAR, "colourFade", 32, 0.6)]);
      const dir = track(2, "Director", null, "director", [director(0, 32 * BAR, "warmup", -0.4)]);
      return { show: base("Ambient warm-up", "Slow, warm and gentle.", [front, back, dir]), patterns: [] };
    },
  },
  {
    id: "club",
    name: "Club performance",
    description: "Four-on-the-floor pattern, section colour changes, a pulse on the drop, Director on Club.",
    shows: ["patterns", "clips", "scene-style transitions", "Director configuration"],
    build: () => {
      const p = tplPattern("four-floor", "Club four-floor");
      const front = track(0, "Front wash", "Front wash", "colour", [colour(0, 8 * BAR, "#3060ff", 1000, "Blue"), colour(8 * BAR, 8 * BAR, "#a040ff", 1000, "Purple"), colour(16 * BAR, 8 * BAR, "#ff2060", 0, "Magenta"), colour(24 * BAR, 8 * BAR, "#3060ff", 2000, "Blue")]);
      const rear = track(1, "Rear wash", "Rear wash", "pattern", [pattern(8 * BAR, 16 * BAR, p.id, 0.8)]);
      const accent = track(2, "Accent", "Accent fixtures", "effect", [effect(16 * BAR, 8 * BAR, "pulse", 1, 0.8)]);
      const dir = track(3, "Director", null, "director", [director(0, 32 * BAR, "club")]);
      return { show: base("Club performance", "Beat-locked, section-aware club show.", [front, rear, accent, dir]), patterns: [p] };
    },
  },
  {
    id: "dnb",
    name: "Drum and Bass performance",
    description: "Cold palette, a four-lane chase pattern, a chase effect at double time on the drop.",
    shows: ["patterns", "clips", "automation"],
    build: () => {
      const p = tplPattern("chase-4", "DnB chase");
      const front = track(0, "Front wash", "Front wash", "colour", [colour(0, 16 * BAR, "#00c0ff", 1000, "Cyan"), colour(16 * BAR, 16 * BAR, "#ffffff", 0, "White")]);
      const rear = track(1, "Rear wash", "Rear wash", "pattern", [pattern(8 * BAR, 24 * BAR, p.id, 0.8)]);
      const accent = track(2, "Accent", "Accent fixtures", "effect", [effect(16 * BAR, 8 * BAR, "chase", 1, 0.8)], {
        lanes: [newAutoLane("dimmer", [{ t: 8 * BAR, v: 0.2, interp: "easeIn" }, { t: 16 * BAR, v: 0.9, interp: "hold" }, { t: 24 * BAR, v: 0.4, interp: "hold" }])],
      });
      const dir = track(3, "Director", null, "director", [director(0, 32 * BAR, "dnb")]);
      return { show: base("Drum and Bass performance", "Cold and fast — chases, never strobes.", [front, rear, accent, dir], { tempo: { source: "master", bpm: 174 } }), patterns: [p] };
    },
  },
  {
    id: "house",
    name: "House performance",
    description: "Warm to bright: four-on-the-floor, a slow sine behind, warm whites on the drop.",
    shows: ["patterns", "clips", "Director configuration"],
    build: () => {
      const p = tplPattern("four-floor", "House four-floor");
      const front = track(0, "Front wash", "Front wash", "colour", [colour(0, 16 * BAR, "#ff8030", 1500, "Orange"), colour(16 * BAR, 16 * BAR, "#fff0d0", 500, "Warm white")]);
      const rear = track(1, "Rear wash", "Rear wash", "effect", [effect(0, 32 * BAR, "sine", 4, 0.6)]);
      const accent = track(2, "Accent", "Accent fixtures", "pattern", [pattern(16 * BAR, 8 * BAR, p.id)]);
      const dir = track(3, "Director", null, "director", [director(0, 32 * BAR, "house")]);
      return { show: base("House performance", "Warm, steady, four-to-the-floor.", [front, rear, accent, dir]), patterns: [p] };
    },
  },
  {
    id: "festival",
    name: "Festival-style performance",
    description: "Big saturated colour waves, gentle moving-head circles (calibrated heads only), a brightness build into the drop.",
    shows: ["clips", "automation", "movement", "Director configuration"],
    build: () => {
      const front = track(0, "Front wash", "Front wash", "effect", [effect(0, 32 * BAR, "colourWave", 8, 0.7)], {
        lanes: [newAutoLane("dimmer", [{ t: 0, v: 0.4, interp: "easeIn" }, { t: 16 * BAR, v: 0.9, interp: "smooth" }, { t: 32 * BAR, v: 0.6, interp: "smooth" }])],
      });
      const mv = (i: number, name: string) => track(i, name, name, "movement", [newClip("movement", 8 * BAR, 24 * BAR, { name: "Circle", colour: "#40e0a0", data: { kind: "movement", positionPresetId: null, effect: "circle", size: 0.25 }, end: "release" })]);
      const dir = track(3, "Director", null, "director", [director(0, 32 * BAR, "festival")]);
      return { show: base("Festival-style performance", "Saturated and wide — movement stays inside each head's calibrated envelope.", [front, mv(1, "Left moving heads"), mv(2, "Right moving heads"), dir]), patterns: [] };
    },
  },
  {
    id: "vocal",
    name: "Vocal performance",
    description: "Soft, steady front light for a singer with slow colour transitions behind.",
    shows: ["clips", "transitions", "automation"],
    build: () => {
      const front = track(0, "Front wash", "Front wash", "colour", [colour(0, 32 * BAR, "#fff0d0", 3000, "Warm white")], { lanes: [newAutoLane("dimmer", [{ t: 0, v: 0.7, interp: "hold" }])] });
      const back = track(1, "Background", "Background fixtures", "colour", [colour(0, 8 * BAR, "#4060ff", 4000, "Blue"), colour(8 * BAR, 8 * BAR, "#8040ff", 4000, "Violet"), colour(16 * BAR, 8 * BAR, "#ff4080", 4000, "Pink"), colour(24 * BAR, 8 * BAR, "#4060ff", 4000, "Blue")]);
      return { show: base("Vocal performance", "Steady, flattering front light; nothing fast.", [front, back]), patterns: [] };
    },
  },
  {
    id: "stage-wash",
    name: "Simple stage wash",
    description: "A static warm front wash and a blue rear wash — the simplest useful show.",
    shows: ["clips"],
    build: () => {
      const front = track(0, "Front wash", "Front wash", "colour", [colour(0, 32 * BAR, "#fff0d0", 1000, "Warm white")], { lanes: [newAutoLane("dimmer", [{ t: 0, v: 0.7, interp: "hold" }])] });
      const rear = track(1, "Rear wash", "Rear wash", "colour", [colour(0, 32 * BAR, "#3050ff", 1000, "Blue")]);
      return { show: base("Simple stage wash", "Front and rear washes.", [front, rear], { markers: [] }), patterns: [] };
    },
  },
  {
    id: "reactive",
    name: "Music-reactive performance",
    description: "Reactive mapping clips (choose your mappings) with the Director following the music, and a brightness floor.",
    shows: ["reactive mappings", "Director configuration", "automation"],
    build: () => {
      const front = track(0, "Front wash", "Front wash", "brightness", [level(0, 32 * BAR, 0.3, 0.3, "hold")]);
      const rx = track(1, "Reactive", null, "reactive", [reactive(0, 16 * BAR, 0.5), reactive(16 * BAR, 16 * BAR, 0.8)], {
        lanes: [newAutoLane("rx.depth", [{ t: 0, v: 0.4, interp: "smooth" }, { t: 16 * BAR, v: 0.8, interp: "smooth" }])],
      });
      const dir = track(2, "Director", null, "director", [director(0, 32 * BAR, "club")]);
      return { show: base("Music-reactive performance", "The music drives it — pick the reactive mappings for your rig.", [front, rx, dir]), patterns: [] };
    },
  },
  {
    id: "blank-8",
    name: "Eight-track blank show",
    description: "Eight empty tracks named by common rig roles — a starting point for your own show.",
    shows: ["tracks"],
    build: () => {
      const roles = ["Front wash", "Rear wash", "Left moving heads", "Right moving heads", "Background fixtures", "Accent fixtures", "Effects", "Director"];
      const tracks = roles.map((r, i) => track(i, r, r === "Effects" || r === "Director" ? null : r, r === "Director" ? "director" : r === "Effects" ? "effect" : "group"));
      return { show: base("Eight-track blank show", "", tracks, { markers: [] }), patterns: [] };
    },
  },
];

export const showTemplate = (id: string): ShowTemplate | undefined => SHOW_TEMPLATES.find((t) => t.id === id);
