import type { StageFixture, StageFixtureKind, StageObject, VenueLayout } from "./types";

const id = () => `stage-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const object = (type: StageObject["type"], name: string, x: number, y: number, z: number, sx: number, sy: number, sz: number): StageObject => ({ id: id(), type, name, position: { x, y, z }, size: { x: sx, y: sy, z: sz }, rotation: { x: 0, y: 0, z: 0 }, visible: true, aimable: true });
const fixtureKind = (category: string): StageFixtureKind => /spider|multi/i.test(category) ? "multibeam" : /moving/i.test(category) ? "moving-head" : /bar/i.test(category) ? "bar" : /strobe/i.test(category) ? "strobe" : /laser/i.test(category) ? "laser" : /wash/i.test(category) ? "wash" : "par";
const placeholder = (name: string, category: string, x: number, y: number, z: number): StageFixture => ({ id: id(), fixtureId: null, name, category, kind: fixtureKind(category), mount: "truss", mountedToId: null, group: "", visible: true, position: { x, y, z }, rotation: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: .2 }, targetObjectId: null, beamAngle: /wash/i.test(category) ? 42 : 22, beamCount: /spider|multi/i.test(category) ? 8 : 1, colourMixing: /theatre/i.test(category) ? "white" : "rgb", approximatePanRange: 540, approximateTiltRange: 270 });

const base = (name: string, width: number, depth: number, height: number): VenueLayout => ({
  version: 2, id: id(), name, room: { width, depth, height },
  stage: { width: width * .62, depth: depth * .3, height: .6 }, fixtures: [],
  objects: [{ id: id(), type: "booth", name: "DJ booth", position: { x: 0, y: depth * .31, z: 1 }, size: { x: 2.4, y: .8, z: 1 }, rotation: { x: 0, y: 0, z: 0 } }],
  cameras: [{ id: id(), name: "Front of house", position: { x: 0, y: -depth * .35, z: 2.2 }, target: { x: 0, y: depth * .25, z: 1.4 } }],
  background: "#080a10", haze: .24, ambient: .12, grid: .5, environmentPreset: "design", houseLights: true, beamVisibility: 1, gridVisible: true, updatedAt: Date.now(),
});

export const VENUE_TEMPLATES = [
  ["Small mobile DJ setup", 8, 6, 3], ["DJ booth with two lighting stands", 10, 8, 3.5], ["DJ booth with overhead truss", 12, 9, 4],
  ["Wedding or function room", 16, 12, 4], ["Small pub or bar stage", 14, 10, 4], ["Small live band stage", 20, 15, 8],
  ["Medium concert stage", 28, 20, 10], ["Club DJ booth", 18, 14, 5], ["Empty rectangular room", 10, 10, 4], ["Outdoor performance stage", 30, 22, 12],
  ["Bedroom DJ setup", 4, 4, 2.5], ["Mobile DJ booth", 8, 6, 3], ["Small party", 12, 10, 3.5],
  ["Small nightclub", 18, 14, 5], ["Club stage", 24, 18, 7], ["Festival stage", 42, 30, 14],
  ["Theatre stage", 28, 22, 12], ["Live band stage", 20, 15, 8], ["Empty custom venue", 10, 10, 4],
] as const;

const ALIASES: Record<string, string> = { "Small mobile DJ setup": "Mobile DJ booth", "DJ booth with two lighting stands": "Mobile DJ booth", "DJ booth with overhead truss": "Small party", "Wedding or function room": "Small party", "Small pub or bar stage": "Live band stage", "Small live band stage": "Live band stage", "Medium concert stage": "Club stage", "Club DJ booth": "Small nightclub", "Empty rectangular room": "Empty custom venue", "Outdoor performance stage": "Festival stage" };

export function stageTemplate(name: string): VenueLayout {
  const requestedName = name; const canonical = ALIASES[name] ?? name;
  const t = VENUE_TEMPLATES.find((x) => x[0] === canonical) ?? VENUE_TEMPLATES.find((x) => x[0] === "Empty custom venue")!;
  const layout = base(t[0], t[1], t[2], t[3]);
  const { width, depth, height } = layout.room;
  const front = depth * .27;
  const across = (count: number, category = "RGB PAR") => Array.from({ length: count }, (_, i) => placeholder(`${category} ${i + 1}`, category, count === 1 ? 0 : -layout.stage.width * .45 + i * layout.stage.width * .9 / (count - 1), front, Math.max(1.8, height - .45)));

  switch (layout.name) {
    case "Bedroom DJ setup":
      layout.background = "#10101a"; layout.stage = { width: 3.2, depth: 1.3, height: .15 };
      layout.objects.push(object("wall", "Back wall", 0, depth * .42, height / 2, width, .12, height));
      layout.fixtures = across(2, "LED wash");
      break;
    case "Mobile DJ booth":
      layout.background = "#07131a"; layout.stage = { width: 5.5, depth: 2.1, height: .4 };
      layout.objects.push(object("truss", "T-bar", 0, front, height - .5, width * .65, .18, .18));
      layout.objects.push(object("speaker", "Speaker L", -3, front, 1.1, .65, .55, 1.8), object("speaker", "Speaker R", 3, front, 1.1, .65, .55, 1.8));
      layout.fixtures = across(4);
      break;
    case "Small party":
      layout.background = "#0c0b18"; layout.stage = { width: 7.5, depth: 3, height: .45 };
      layout.objects.push(object("truss", "Party truss", 0, front, height - .55, width * .72, .2, .2));
      layout.objects.push(object("platform", "Dance floor", 0, -depth * .12, .03, width * .55, depth * .35, .06));
      layout.objects.push(object("speaker", "PA L", -4.3, front, 1.2, .75, .7, 2.1), object("speaker", "PA R", 4.3, front, 1.2, .75, .7, 2.1));
      layout.fixtures = across(6);
      break;
    case "Small nightclub":
      layout.background = "#080b16"; layout.stage = { width: 11, depth: 4.5, height: .7 };
      layout.objects.push(object("truss", "Front truss", 0, front, height - .65, width * .75, .25, .25), object("truss", "Room truss", 0, -depth * .12, height - .8, width * .65, .25, .25));
      layout.objects.push(object("screen", "LED wall", 0, depth * .43, height * .52, width * .55, .15, height * .48));
      layout.fixtures = [...across(6), placeholder("Moving head L", "Moving head", -4, 0, height - .7), placeholder("Moving head R", "Moving head", 4, 0, height - .7)];
      break;
    case "Club stage":
      layout.background = "#090714"; layout.stage = { width: 16, depth: 6.5, height: 1 };
      layout.objects.push(object("truss", "Upstage truss", 0, front, height - .8, 18, .3, .3), object("truss", "Downstage truss", 0, 0, height - 1, 16, .3, .3));
      layout.objects.push(object("screen", "Video wall", 0, depth * .43, 3.6, 11, .15, 5), object("speaker", "Line array L", -9, front, 3, 1, 1, 5), object("speaker", "Line array R", 9, front, 3, 1, 1, 5));
      layout.fixtures = [...across(8), ...across(4, "Moving head").map((f, i) => ({ ...f, position: { ...f.position, y: i % 2 ? 0 : front } }))];
      break;
    case "Festival stage":
      layout.background = "#07111b"; layout.stage = { width: 30, depth: 12, height: 1.8 };
      layout.objects.push(object("truss", "Roof truss", 0, front, height - 1, 34, .5, .5), object("truss", "Audience truss", 0, -depth * .12, height - 2, 28, .5, .5), object("platform", "Stage thrust", 0, 1, .8, 10, 7, 1.6));
      layout.objects.push(object("screen", "Festival LED wall", 0, depth * .43, 7, 24, .3, 10), object("speaker", "Array L", -17, front, 6, 1.4, 1.4, 10), object("speaker", "Array R", 17, front, 6, 1.4, 1.4, 10));
      layout.fixtures = [...across(12), ...across(4, "Moving head").map((f) => ({ ...f, position: { ...f.position, y: -depth * .1, z: height - 1.8 } }))];
      break;
    case "Theatre stage":
      layout.background = "#160909"; layout.stage = { width: 20, depth: 10, height: 1 };
      layout.objects.push(object("wall", "Proscenium L", -12, front, height / 2, 2, 1, height), object("wall", "Proscenium R", 12, front, height / 2, 2, 1, height), object("truss", "Lighting bar", 0, 0, height - 1.2, 22, .3, .3));
      layout.fixtures = across(10, "Theatre wash");
      break;
    case "Live band stage":
      layout.background = "#08120d"; layout.stage = { width: 14, depth: 6, height: .9 };
      layout.objects = layout.objects.filter((x) => x.type !== "booth");
      layout.objects.push(object("platform", "Drum riser", 0, front + 1, 1.2, 3, 2.5, .6), object("truss", "Band truss", 0, front, height - .8, 16, .3, .3));
      layout.fixtures = across(10, "Band wash");
      break;
    case "Empty custom venue":
      layout.objects = []; layout.fixtures = []; layout.background = "#080a10"; layout.stage = { width: 6, depth: 3, height: .4 };
      break;
  }
  if (requestedName !== canonical) layout.name = requestedName;
  return layout;
}

