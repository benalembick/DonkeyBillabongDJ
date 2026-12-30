/** Demonstration projects. Each call builds a fresh, editable copy. */
import { liveDemos } from "./liveDemos";
import { bend, defaultSource, makeSurface, newProject, pinPoints, rectPoints, toMesh, type MappingProject, type Pt, type SourceType, type Surface, type SurfaceKind } from "./model";

const P = (...v: number[]): Pt[] => Array.from({ length: v.length / 2 }, (_, i) => ({ x: v[i * 2]! / 1920, y: v[i * 2 + 1]! / 1080 }));
function add(p: MappingProject, name: string, kind: SurfaceKind, points: Pt[], type: SourceType, color?: string, color2?: string, extra: Partial<Surface> = {}): Surface {
  const s = { ...makeSurface(kind, points, name, defaultSource(type, color, color2)), ...extra };
  p.surfaces.push(s); return s;
}

function djBooth(): MappingProject {
  const p = newProject("Demo – DJ booth front");
  add(p, "Back wall", "rect", rectPoints(0.06, 0.05, 0.88, 0.5), "gradient", "#151a4a", "#5b1a6e");
  add(p, "Booth front", "quad", P(560, 640, 1360, 640, 1300, 1000, 620, 1000), "plasma", "#00d0ff", "#ff2fa8");
  add(p, "Left wing", "quad", P(180, 700, 540, 645, 600, 1000, 230, 940), "sweep", "#ffb020", "#1a1020");
  add(p, "Right wing", "quad", P(1380, 645, 1740, 700, 1690, 940, 1320, 1000), "sweep", "#ffb020", "#1a1020", { source: { ...defaultSource("sweep", "#ffb020", "#1a1020"), flipX: true } });
  add(p, "Logo disc", "rect", P(820, 700, 1100, 700, 1100, 940, 820, 940), "rings", "#ffffff", "#2d8cff", { mask: { shape: "ellipse", feather: 0.02, invert: false, points: [] }, blend: "screen" });
  add(p, "Star", "rect", P(840, 150, 1080, 150, 1080, 390, 840, 390), "beat", "#ffe066", "#ff6a00", { mask: { shape: "star", feather: 0, invert: false, points: [] } });
  return p;
}
function threePanels(): MappingProject {
  const p = newProject("Demo – Three-panel stage");
  add(p, "Left panel", "quad", P(120, 220, 600, 300, 600, 820, 120, 930), "vdj");
  add(p, "Centre panel", "rect", P(660, 240, 1260, 240, 1260, 860, 660, 860), "vdj");
  add(p, "Right panel", "quad", P(1320, 300, 1800, 220, 1800, 930, 1320, 820), "vdj");
  add(p, "Header triangle", "triangle", P(960, 30, 1180, 200, 740, 200), "beat", "#ff2fa8", "#2d8cff");
  add(p, "Floor strip", "quad", P(300, 920, 1620, 920, 1800, 1050, 120, 1050), "sweep", "#2d8cff", "#05060a");
  return p;
}
function cubes(): MappingProject {
  const p = newProject("Demo – Stacked boxes");
  const cube = (n: number, x: number, y: number, a: number, c: string) => {
    const h = a * 0.5;
    add(p, `Cube ${n} top`, "quad", P(x, y - a, x + a, y - h, x, y, x - a, y - h), "gradient", c, "#ffffff");
    add(p, `Cube ${n} left`, "quad", P(x - a, y - h, x, y, x, y + a, x - a, y + h), "plasma", c, "#08102a");
    add(p, `Cube ${n} right`, "quad", P(x, y, x + a, y - h, x + a, y + h, x, y + a), "checker", c, "#0a0a12");
  };
  cube(1, 660, 700, 260, "#2d8cff"); cube(2, 1260, 700, 260, "#ff2fa8"); cube(3, 960, 320, 230, "#3ddc97");
  return p;
}
function pyramid(): MappingProject {
  const p = newProject("Demo – Pyramid");
  add(p, "Sky", "rect", rectPoints(0, 0, 1, 1), "gradient", "#05060f", "#24104a");
  add(p, "Left face", "triangle", P(960, 140, 960, 960, 300, 820), "plasma", "#ffb020", "#3a0d00");
  add(p, "Right face", "triangle", P(960, 140, 1620, 820, 960, 960), "rings", "#ffd166", "#5a2a00");
  add(p, "Capstone glow", "polygon", P(960, 40, 1040, 140, 960, 230, 880, 140), "beat", "#ffffff", "#ffb020", { blend: "add" });
  return p;
}
function facade(): MappingProject {
  const p = newProject("Demo – House facade");
  add(p, "Wall", "polygon", P(260, 1040, 260, 450, 960, 110, 1660, 450, 1660, 1040), "gradient", "#0b3d2e", "#7a1020");
  add(p, "Roof trim", "polygon", P(220, 450, 960, 80, 1700, 450, 1660, 490, 960, 150, 260, 490), "sweep", "#ffffff", "#c8102e");
  const win = (name: string, x: number, y: number) => {
    add(p, `${name} cut-out`, "rect", P(x, y, x + 260, y, x + 260, y + 220, x, y + 220), "cutout");
    add(p, `${name} glow`, "rect", P(x + 24, y + 22, x + 236, y + 22, x + 236, y + 198, x + 24, y + 198), "beat", "#ffd166", "#ff7a00", { mask: { shape: "rounded", feather: 0.06, invert: false, points: [] } });
  };
  win("Left window", 420, 560); win("Right window", 1240, 560);
  add(p, "Door", "rect", P(860, 700, 1060, 700, 1060, 1040, 860, 1040), "checker", "#c8102e", "#f4f4f4");
  add(p, "Gable star", "rect", P(860, 230, 1060, 230, 1060, 430, 860, 430), "rings", "#ffe066", "#ff9f1c", { mask: { shape: "star", feather: 0, invert: false, points: [] } });
  return p;
}
function calibration(): MappingProject {
  const p = newProject("Demo – Calibration");
  add(p, "Full grid", "rect", rectPoints(0, 0, 1, 1), "grid", "#ffffff", "#000000");
  add(p, "Warp me", "quad", P(520, 260, 1400, 200, 1480, 860, 440, 800), "number", "#ffb020", "#10131a");
  return p;
}
function geometricStage(): MappingProject {
  const p = newProject("Demo – Geometric stage");
  const tri = (name: string, pts: Pt[], type: SourceType, a: string, b: string) => add(p, name, "triangle", pts, type, a, b, { pins: pinPoints(pts) });
  add(p, "Centre hexagon", "polygon", P(960, 250, 1190, 385, 1190, 650, 960, 785, 730, 650, 730, 385), "vdj");
  tri("Top left", P(730, 385, 960, 250, 700, 90), "plasma", "#2d8cff", "#a06bff");
  tri("Top right", P(960, 250, 1190, 385, 1220, 90), "plasma", "#ff2fa8", "#a06bff");
  tri("Left point", P(730, 385, 730, 650, 330, 520), "rings", "#00d0ff", "#2d8cff");
  tri("Right point", P(1190, 385, 1590, 520, 1190, 650), "rings", "#ff2fa8", "#ffb020");
  tri("Bottom left", P(730, 650, 960, 785, 700, 990), "beat", "#3ddc97", "#05331f");
  tri("Bottom right", P(960, 785, 1190, 650, 1220, 990), "beat", "#ffb020", "#3a0d00");
  add(p, "Left pillar", "quad", P(100, 120, 250, 170, 250, 940, 100, 1000), "sweep", "#2d8cff", "#05060a");
  add(p, "Right pillar", "quad", P(1670, 170, 1820, 120, 1820, 1000, 1670, 940), "sweep", "#ff2fa8", "#05060a");
  return p;
}
function curved(): MappingProject {
  const p = newProject("Demo – Curved surfaces");
  const curve = (name: string, x: number, y: number, w: number, h: number, type: SourceType, how: "bulge-x" | "bulge-y" | "dome" | "wave", amount: number, a?: string, b?: string) => {
    const base = makeSurface("rect", rectPoints(x / 1920, y / 1080, w / 1920, h / 1080), name, defaultSource(type, a, b));
    p.surfaces.push(bend(toMesh(base, 4, 4), how, amount));
  };
  curve("Curved screen", 260, 180, 1400, 430, "vdj", "bulge-y", 0.35);
  curve("Column", 180, 680, 300, 340, "checker", "bulge-y", -0.3, "#ffb020", "#10131a");
  curve("Dome", 790, 690, 340, 320, "grid", "dome", 0.35, "#ffffff", "#000000");
  curve("Ribbon", 1340, 700, 480, 240, "gradient", "wave", 0.5, "#00d0ff", "#ff2fa8");
  return p;
}
function windows(): MappingProject {
  const p = newProject("Demo – Window mapping");
  add(p, "Brickwork", "rect", rectPoints(0.04, 0.06, 0.92, 0.88), "gradient", "#2a1208", "#12060a");
  const types: SourceType[] = ["beat", "plasma", "rings", "sweep", "vdj", "gradient"];
  for (let n = 0; n < 6; n++) {
    const x = 250 + (n % 3) * 540, y = 190 + Math.floor(n / 3) * 420;
    add(p, `Window ${n + 1}`, "rect", P(x, y, x + 340, y, x + 340, y + 300, x, y + 300), types[n]!, "#ffd166", "#ff2fa8", { group: "windows" });
    add(p, `Window ${n + 1} frame`, "rect", P(x + 162, y, x + 178, y, x + 178, y + 300, x + 162, y + 300), "cutout", undefined, undefined, { group: "windows" });
    add(p, `Window ${n + 1} sill`, "rect", P(x - 20, y + 305, x + 360, y + 305, x + 360, y + 330, x - 20, y + 330), "solid", "#e8ebf1", undefined, { group: "windows" });
  }
  return p;
}
function mixedMedia(): MappingProject {
  const p = newProject("Demo – Mixed-media installation");
  add(p, "Backdrop", "rect", rectPoints(0, 0, 1, 1), "plasma", "#14204a", "#3a0f3f", { opacity: 0.55 });
  add(p, "Poster left", "quad", P(150, 200, 620, 250, 620, 780, 150, 860), "media");
  add(p, "Poster right", "quad", P(1300, 250, 1770, 200, 1770, 860, 1300, 780), "media");
  add(p, "Main screen", "rect", P(700, 180, 1220, 180, 1220, 620, 700, 620), "vdj");
  add(p, "Media disc", "rect", P(820, 660, 1100, 660, 1100, 940, 820, 940), "media", undefined, undefined, { mask: { shape: "ellipse", feather: 0.02, invert: false, points: [] } });
  add(p, "Ticker", "quad", P(150, 920, 760, 890, 760, 990, 150, 1030), "sweep", "#ffb020", "#10131a");
  add(p, "Ticker right", "quad", P(1160, 890, 1770, 920, 1770, 1030, 1160, 990), "sweep", "#00d0ff", "#10131a");
  return p;
}
export const DEMOS: { id: string; name: string; hint: string; build: () => MappingProject }[] = [
  ...liveDemos,
  { id: "booth", name: "DJ booth front", hint: "Perspective panels, masks and a beat pulse", build: djBooth },
  { id: "panels", name: "Three-panel stage", hint: "VDJ Program on three warped screens", build: threePanels },
  { id: "cubes", name: "Stacked boxes", hint: "Nine faces mapped as cubes", build: cubes },
  { id: "pyramid", name: "Pyramid", hint: "Triangles and a polygon", build: pyramid },
  { id: "geometric", name: "Geometric stage", hint: "Pinned triangles around a hexagon", build: geometricStage },
  { id: "curved", name: "Curved surfaces", hint: "Warp grids: arch, column, dome and wave", build: curved },
  { id: "windows", name: "Window mapping", hint: "Six grouped windows with frames and sills", build: windows },
  { id: "mixed", name: "Mixed-media installation", hint: "Drop your pictures and videos onto the posters", build: mixedMedia },
  { id: "facade", name: "House facade", hint: "Window cut-outs and roof trim", build: facade },
  { id: "calibration", name: "Calibration", hint: "Grid and one surface to practise warping", build: calibration },
];
