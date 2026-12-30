/** Demonstration shows: music-reactive effects, mixed content, saved scenes and automatic visuals. */
import { addScene, captureScene } from "./scenes";
import { bend, defaultSource, makeSurface, newProject, rectPoints, toMesh, type MappingProject, type Pt, type ReactBand, type ReactTarget, type Surface, type SurfaceKind, type SurfaceSource } from "./model";

const P = (...v: number[]): Pt[] => Array.from({ length: v.length / 2 }, (_, i) => ({ x: v[i * 2]! / 1920, y: v[i * 2 + 1]! / 1080 }));
const R = (x: number, y: number, w: number, h: number): Pt[] => rectPoints(x / 1920, y / 1080, w / 1920, h / 1080);
const fx = (effect: string, palette = "custom", color = "#2d8cff", color2 = "#ff5fd2", extra: Partial<SurfaceSource> = {}): SurfaceSource => ({ ...defaultSource("effect", color, color2), effect, palette, ...extra });
function add(p: MappingProject, name: string, kind: SurfaceKind, points: Pt[], source: SurfaceSource, extra: Partial<Surface> = {}): Surface {
  const s = { ...makeSurface(kind, points, name, source), ...extra }; p.surfaces.push(s); return s;
}
const react = (band: ReactBand, target: ReactTarget, amount = 0.7) => ({ react: { band, target, amount } });
/** Capture a scene in which each surface shows what `look` says, then leave the project as it was. */
function scene(p: MappingProject, name: string, look: (s: Surface, i: number) => Partial<Surface>): MappingProject {
  const variant = { ...p, surfaces: p.surfaces.map((s, i) => ({ ...s, ...look(s, i) })) };
  return addScene(p, captureScene(variant, name));
}
const all = (p: MappingProject, name: string, effects: string[], palette: string) => scene(p, name, (s, i) => (s.source.type === "effect" && !s.source.effect.includes("edge") ? { source: fx(effects[i % effects.length]!, palette) } : {}));

function neonArchitecture(): MappingProject {
  let p = newProject("Demo – Neon architecture");
  add(p, "Wall", "rect", R(160, 120, 1600, 840), fx("wash", "cool-blue"), { opacity: 0.35, ...react("level", "brightness") });
  [0, 1, 2].forEach((i) => {
    add(p, `Arch ${i + 1}`, "polygon", P(300 + i * 500, 960, 300 + i * 500, 480, 500 + i * 500, 280, 700 + i * 500, 480, 700 + i * 500, 960), fx("columns", "neon"), { group: "arches", ...react("bass", "brightness") });
    add(p, `Arch ${i + 1} outline`, "polygon", P(300 + i * 500, 960, 300 + i * 500, 480, 500 + i * 500, 280, 700 + i * 500, 480, 700 + i * 500, 960), fx("neon-edge", "neon"), { group: "outlines" });
  });
  add(p, "Cornice", "rect", R(160, 120, 1600, 90), fx("edge-chase", "custom", "#ffffff", "#2d8cff"));
  p = all(p, "Columns", ["columns"], "neon");
  p = all(p, "Brickwork", ["bricks"], "sunset");
  p = all(p, "Windows", ["window-scan"], "fire");
  return { ...p, show: { ...p.show, auto: { ...p.show.auto, theme: "architecture" } } };
}
function clubBooth(): MappingProject {
  let p = newProject("Demo – Club booth live");
  add(p, "Back wall", "rect", R(120, 60, 1680, 520), fx("vdj-tunnel", "neon"), react("bass", "zoom", 0.5));
  add(p, "Booth front", "quad", P(560, 640, 1360, 640, 1300, 1000, 620, 1000), fx("liquid", "donkeybillabong"), react("beat", "brightness", 0.4));
  add(p, "Left wing", "quad", P(180, 700, 540, 645, 600, 1000, 230, 940), fx("hex-pulse", "purple-pink"), { group: "wings", ...react("mid", "brightness") });
  add(p, "Right wing", "quad", P(1380, 645, 1740, 700, 1690, 940, 1320, 1000), fx("hex-pulse", "purple-pink"), { group: "wings", ...react("treble", "brightness") });
  add(p, "Booth edge", "quad", P(560, 640, 1360, 640, 1300, 1000, 620, 1000), fx("neon-edge", "donkeybillabong"));
  p = scene(p, "Warm up", (s) => (s.kind === "rect" ? { source: fx("aurora", "ocean") } : {}));
  p = scene(p, "Build", (s) => (s.kind === "rect" ? { source: fx("kaleido", "purple-pink") } : s.group === "wings" ? { source: fx("sparks", "neon") } : {}));
  p = scene(p, "Drop", (s) => (s.kind === "rect" ? { source: fx("square-tunnel", "neon") } : s.group === "wings" ? { source: fx("waves", "fire") } : s.name === "Booth front" ? { source: fx("vdj-bars", "neon") } : {}));
  return p;
}
function triptych(): MappingProject {
  let p = newProject("Demo – Festival triptych");
  add(p, "Left screen", "quad", P(100, 200, 610, 290, 610, 830, 100, 940), fx("liquid", "sunset"), react("bass", "brightness"));
  add(p, "Centre screen", "rect", R(660, 230, 600, 640), defaultSource("vdj"));
  add(p, "Right screen", "quad", P(1310, 290, 1820, 200, 1820, 940, 1310, 830), fx("liquid", "sunset", undefined, undefined, { flipX: true }), react("treble", "brightness"));
  add(p, "Crown", "triangle", P(960, 30, 1200, 200, 720, 200), fx("vdj-circular", "rainbow"), react("beat", "zoom"));
  add(p, "Floor", "quad", P(300, 920, 1620, 920, 1800, 1050, 120, 1050), fx("waves", "cool-blue"), react("mid", "visibility"));
  p = scene(p, "Liquid", () => ({}));
  p = scene(p, "All program", (s) => (s.name.includes("screen") ? { source: defaultSource("vdj") } : {}));
  p = scene(p, "Kaleidoscope", (s) => (s.name.includes("screen") ? { source: fx("kaleido", "rainbow") } : {}));
  return { ...p, show: { ...p.show, transition: "wipe" } };
}
function tunnelRoom(): MappingProject {
  let p = newProject("Demo – Tunnel room");
  add(p, "Ceiling", "quad", P(0, 0, 1920, 0, 1380, 300, 540, 300), fx("waves", "cool-blue"), react("treble", "brightness"));
  add(p, "Floor", "quad", P(540, 780, 1380, 780, 1920, 1080, 0, 1080), fx("hex-pulse", "cool-blue"), react("bass", "brightness"));
  add(p, "Left wall", "quad", P(0, 0, 540, 300, 540, 780, 0, 1080), fx("sparks", "neon"), react("mid", "brightness"));
  add(p, "Right wall", "quad", P(1380, 300, 1920, 0, 1920, 1080, 1380, 780), fx("sparks", "neon"), react("mid", "brightness"));
  add(p, "Far end", "rect", R(540, 300, 840, 480), fx("square-tunnel", "neon"), react("beat", "zoom"));
  add(p, "Far frame", "rect", R(540, 300, 840, 480), fx("edge-chase", "neon"));
  p = all(p, "Flight", ["square-tunnel", "starfield"], "neon");
  p = all(p, "Deep", ["starfield"], "ocean");
  p = all(p, "Pulse", ["squares", "vdj-geometric"], "purple-pink");
  return { ...p, show: { ...p.show, transition: "dip", quantise: "phrase" } };
}
function gallery(): MappingProject {
  let p = newProject("Demo – Gallery mixed media");
  add(p, "Backdrop", "rect", rectPoints(0, 0, 1, 1), fx("flow", "pastel"), { opacity: 0.45 });
  add(p, "Canvas one", "quad", P(150, 200, 620, 240, 620, 800, 150, 860), defaultSource("media"));
  add(p, "Canvas two", "quad", P(1300, 240, 1770, 200, 1770, 860, 1300, 800), defaultSource("media"));
  const base = makeSurface("rect", R(720, 220, 480, 480), "Sculpture", fx("vdj-liquid", "pastel"));
  p.surfaces.push({ ...bend(toMesh(base, 4, 4), "dome", 0.25), mask: { shape: "custom", feather: 0.02, invert: false, points: [{ x: 0.5, y: 0 }, { x: 1, y: 0.3 }, { x: 0.85, y: 1 }, { x: 0.15, y: 1 }, { x: 0, y: 0.3 }] }, ...react("level", "hue") });
  add(p, "Plinth", "quad", P(720, 760, 1200, 760, 1260, 1040, 660, 1040), fx("wash", "sunset"), { colour: { brightness: 0.8, contrast: 1.1, saturation: 0.8, hue: 0, gamma: 1 } });
  p = scene(p, "Quiet", () => ({}));
  p = scene(p, "Opening", (s) => (s.name === "Sculpture" ? { source: fx("kaleido", "sunset") } : s.name === "Backdrop" ? { source: fx("aurora", "sunset"), opacity: 0.7 } : {}));
  return { ...p, show: { ...p.show, seconds: 3, quantise: "off", auto: { ...p.show.auto, theme: "chill", bars: 16 } } };
}
function autoShow(): MappingProject {
  const p = newProject("Demo – Auto show");
  add(p, "Sky", "rect", R(0, 0, 1920, 560), fx("aurora", "neon"), react("level", "brightness"));
  [0, 1, 2, 3, 4].forEach((i) => add(p, `Pillar ${i + 1}`, "quad", P(180 + i * 340, 590, 380 + i * 340, 590, 400 + i * 340, 1040, 160 + i * 340, 1040), fx("columns", "neon"), { group: "pillars", ...react(i % 2 ? "mid" : "bass", "brightness") }));
  add(p, "Portal", "rect", R(760, 120, 400, 400), fx("vdj-geometric", "neon"), { mask: { shape: "ellipse", feather: 0.02, invert: false, points: [] }, ...react("beat", "zoom", 0.5) });
  add(p, "Horizon", "rect", R(40, 548, 1840, 30), fx("edge-chase", "neon"));
  return { ...p, show: { ...p.show, auto: { theme: "everything", content: "effects", bars: 4, intensity: 0.8, holdBars: 8 } } };
}

export const liveDemos: { id: string; name: string; hint: string; build: () => MappingProject }[] = [
  { id: "neon-arches", name: "Neon architecture", hint: "Outlines, columns and three scenes", build: neonArchitecture },
  { id: "club-live", name: "Club booth live", hint: "Reactive booth with Warm up, Build and Drop", build: clubBooth },
  { id: "triptych", name: "Festival triptych", hint: "VDJ Program beside library effects, wipes", build: triptych },
  { id: "tunnel-room", name: "Tunnel room", hint: "Perspective room, phrase-timed scenes", build: tunnelRoom },
  { id: "gallery", name: "Gallery mixed media", hint: "Your pictures, a masked warp grid, slow fades", build: gallery },
  { id: "auto-show", name: "Auto show", hint: "Open Live and turn auto on", build: autoShow },
];
