import { Emitter } from "../../core/events";
import type { LightingService } from "../LightingService";
import { findDef, modeOf, type ChannelType } from "../fixtures";
import { stageTemplate } from "./templates";
import type { IntelligentLighting } from "../intelligence/IntelligentLighting";
import { DEFAULT_LISTEN, listenLook, sanitiseListen, type StageListenSettings } from "./listen";
import type { StageEnvironmentPreset, StageFixture, StageFixtureKind, StageMode, StageMount, StageObject, StageObjectType, StagePoint, StageRenderFixture, StageTestLook, StageView, VenueLayout } from "./types";

const KEY = "dbdj.virtual-stage.v1";
const LISTEN_KEY = "dbdj.virtual-stage.listen.v1";
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const bounded = (n: unknown, fallback: number, lo: number, hi: number) => typeof n === "number" && Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
const defaultTest = (): StageTestLook => ({ enabled: false, intensity: 1, colour: "#ffffff", pan: .5, tilt: .5, strobe: 0, gobo: 0, zoom: .45 });
const kindOf = (category: string): StageFixtureKind => /spider|multi/i.test(category) ? "multibeam" : /moving/i.test(category) ? "moving-head" : /bar/i.test(category) ? "bar" : /strobe/i.test(category) ? "strobe" : /laser/i.test(category) ? "laser" : /wash/i.test(category) ? "wash" : /spot/i.test(category) ? "spot" : /par/i.test(category) ? "par" : "other";

function migrateLayout(raw: any): VenueLayout | null {
  if (!raw || !Array.isArray(raw.fixtures) || !raw.room) return null;
  const layout = clone(raw) as VenueLayout;
  layout.version = 2;
  layout.fixtures = raw.fixtures.map((f: any) => ({
    ...f,
    kind: f.kind ?? kindOf(f.category ?? "other"), mount: f.mount ?? "custom",
    mountedToId: f.mountedToId ?? null, group: f.group ?? "", visible: f.visible !== false,
    target: f.target ?? { x: 0, y: 0, z: .2 }, beamAngle: bounded(f.beamAngle, 24, 4, 100),
    beamCount: Math.round(bounded(f.beamCount, /spider|multi/i.test(f.category ?? "") ? 8 : 1, 1, 16)), colourMixing: f.colourMixing ?? "rgb",
  }));
  layout.objects = (raw.objects ?? []).map((o: any) => ({ ...o, visible: o.visible !== false, aimable: o.aimable !== false }));
  layout.environmentPreset = raw.environmentPreset ?? "design"; layout.houseLights = raw.houseLights !== false;
  layout.beamVisibility = bounded(raw.beamVisibility, 1, 0, 2); layout.gridVisible = raw.gridVisible !== false;
  return layout;
}

export class VirtualStage extends Emitter<{ change: void }> {
  private layouts: VenueLayout[] = [];
  private activeId = "";
  private undoStack: VenueLayout[] = [];
  private redoStack: VenueLayout[] = [];
  private tests = new Map<string, StageTestLook>();
  mode: StageMode = "design";
  view: StageView = "perspective";
  quality: "low" | "medium" | "high" = "medium";
  /** Music analysis shared with Lighting → Performance (set by the app); Listen mode is unavailable without it. */
  intel: IntelligentLighting | null = null;
  private listenSettings: StageListenSettings = this.loadListen();

  constructor(private lighting: LightingService) {
    super();
    this.load();
    if (!this.layouts.length) this.layouts = [stageTemplate("Mobile DJ booth")];
    if (!this.layouts.some((layout) => layout.id === this.activeId)) this.activeId = this.layouts[0].id;
  }

  private loadListen(): StageListenSettings {
    try { return sanitiseListen(JSON.parse(localStorage.getItem(LISTEN_KEY) ?? "null")); } catch { return { ...DEFAULT_LISTEN }; }
  }
  get listen(): StageListenSettings { return { ...this.listenSettings }; }
  /** Listen mode (virtual fixtures react to the music). Previs only: never writes DMX or arms output. */
  setListen(patch: Partial<StageListenSettings>): void {
    this.listenSettings = sanitiseListenKeepOn({ ...this.listenSettings, ...patch });
    try { localStorage.setItem(LISTEN_KEY, JSON.stringify(this.listenSettings)); } catch { /* storage unavailable */ }
    this.changed(false);
  }

  /** All venues as JSON (to move them between installs / origins). */
  exportVenues(): string { return JSON.stringify({ app: "dbdj-virtual-stage", version: 2, layouts: this.layouts }, null, 1); }
  /** Adds venues from exportVenues() text under fresh ids — never overwrites. Returns how many were added. */
  importVenues(text: string): number {
    let raw: { layouts?: unknown[] } | null = null;
    try { raw = JSON.parse(text); } catch { return 0; }
    const found = (Array.isArray(raw?.layouts) ? raw!.layouts : []).map(migrateLayout).filter((x): x is VenueLayout => !!x);
    for (const v of found) { v.id = `venue-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`; this.layouts.push(v); }
    if (found.length) { this.activeId = found[found.length - 1].id; this.undoStack = []; this.redoStack = []; this.save(); this.changed(false); }
    return found.length;
  }

  /** Floating "demo" window (Performance → Rig → virtual stage). Lives here so any Lighting tab can open it. */
  demoOpen = false;
  setDemoOpen(open: boolean): void { this.demoOpen = open; this.changed(false); }

  /** A spread of rig positions across the stage so a demo reads at a glance. */
  private rigSlot(l: VenueLayout, i: number, n: number): { position: StagePoint; target: StagePoint } {
    const x = n <= 1 ? 0 : -l.stage.width * .45 + i * (l.stage.width * .9) / (n - 1);
    return { position: { x, y: l.stage.depth / 2, z: Math.max(1.8, l.room.height - .4) }, target: { x: x * .35, y: 0, z: .2 } };
  }

  /** A new venue holding only the chosen patched fixtures (the template's scenery is kept), made active. */
  createFromPatched(ids: string[], name = "Rig demo"): VenueLayout | null {
    const known = ids.filter((id) => this.lighting.getConfig().fixtures.some((f) => f.id === id));
    if (!known.length) return null;
    const l = stageTemplate("Small party");
    l.fixtures = []; l.name = name; l.id = `venue-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    this.layouts.push(l); this.activeId = l.id; this.undoStack = []; this.redoStack = [];
    known.forEach((id, i) => this.addFixture(id, "Fixture", "other", this.rigSlot(l, i, known.length)));
    this.undoStack = []; this.redoStack = [];
    this.save(); this.changed(false); return this.active();
  }

  /** Adds patched fixtures that aren't already on the active stage (also works while the stage is running). Returns how many were added. */
  addPatchedToActive(ids: string[]): number {
    const l = this.active();
    const have = new Set(l.fixtures.map((f) => f.fixtureId).filter(Boolean));
    const fresh = [...new Set(ids)].filter((id) => !have.has(id) && this.lighting.getConfig().fixtures.some((f) => f.id === id));
    fresh.forEach((id, i) => {
      const slot = this.rigSlot(l, i, fresh.length);
      // Nudge in depth when the row is shared with fixtures already placed, so new lights don't sit on top of old ones.
      slot.position.y -= .6 * (l.fixtures.length % 3);
      this.addFixture(id, "Fixture", "other", slot);
    });
    return fresh.length;
  }

  list(): VenueLayout[] { return this.layouts.map(clone); }
  active(): VenueLayout { return clone(this.layouts.find((x) => x.id === this.activeId) ?? this.layouts[0]); }
  select(id: string): void { if (this.layouts.some((x) => x.id === id)) { this.activeId = id; this.undoStack = []; this.redoStack = []; this.changed(); } }
  setMode(mode: StageMode): void { this.mode = mode; this.changed(false); }
  setView(view: StageView): void { this.view = view; this.changed(false); }

  create(template: string): VenueLayout { const l = stageTemplate(template); this.layouts.push(l); this.activeId = l.id; this.save(); this.changed(false); return clone(l); }
  rename(name: string): void { this.edit((l) => { l.name = name.trim().slice(0, 80) || l.name; }); }
  remove(id: string): boolean {
    if (this.layouts.length <= 1) return false;
    this.layouts = this.layouts.filter((x) => x.id !== id);
    if (this.activeId === id) this.activeId = this.layouts[0].id;
    this.save(); this.changed(false); return true;
  }

  addFixture(fixtureId: string | null, name = "Virtual fixture", category = "other", options: { kind?: StageFixtureKind; mount?: StageMount; position?: StagePoint; target?: StagePoint } = {}): StageFixture {
    const l = this.active();
    const patched = fixtureId ? this.lighting.getConfig().fixtures.find((x) => x.id === fixtureId) : null;
    const def = patched ? findDef(this.lighting.defs, patched.defId) : null;
    const resolvedCategory = def?.category ?? category;
    const kind = options.kind ?? kindOf(resolvedCategory);
    const f: StageFixture = { id: `vf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, fixtureId, name: patched?.name ?? name, category: resolvedCategory, kind, mount: options.mount ?? "truss", mountedToId: null, group: "", visible: true, position: options.position ?? { x: 0, y: l.stage.depth / 2, z: l.room.height - .4 }, rotation: { x: 0, y: 0, z: 0 }, target: options.target ?? { x: 0, y: 0, z: .2 }, targetObjectId: null, beamAngle: kind === "wash" ? 42 : kind === "laser" ? 5 : 22, beamCount: kind === "multibeam" ? 8 : 1, colourMixing: "rgb", approximatePanRange: 540, approximateTiltRange: 270 };
    this.edit((x) => x.fixtures.push(f)); return clone(f);
  }
  updateFixture(id: string, patch: Partial<Pick<StageFixture, "position" | "rotation" | "target" | "targetObjectId" | "fixtureId" | "name" | "kind" | "mount" | "mountedToId" | "group" | "visible" | "beamAngle" | "beamCount">>): void {
    this.edit((l) => { const f = l.fixtures.find((x) => x.id === id); if (!f) return; if (patch.position) f.position = this.snapPoint(patch.position, l); if (patch.target) { f.target = this.snapPoint(patch.target, l); if (patch.targetObjectId === undefined) f.targetObjectId = null; } if (patch.targetObjectId !== undefined) f.targetObjectId = patch.targetObjectId; if (patch.rotation) f.rotation = { x: bounded(patch.rotation.x, f.rotation.x, -360, 360), y: bounded(patch.rotation.y, f.rotation.y, -360, 360), z: bounded(patch.rotation.z, f.rotation.z, -360, 360) }; if (patch.fixtureId !== undefined) f.fixtureId = patch.fixtureId; if (patch.name !== undefined) f.name = patch.name.slice(0, 80); if (patch.kind) f.kind = patch.kind; if (patch.mount) f.mount = patch.mount; if (patch.mountedToId !== undefined) f.mountedToId = patch.mountedToId; if (patch.group !== undefined) f.group = patch.group.slice(0, 40); if (patch.visible !== undefined) f.visible = patch.visible; if (patch.beamAngle !== undefined) f.beamAngle = bounded(patch.beamAngle, f.beamAngle, 4, 100); if (patch.beamCount !== undefined) f.beamCount = Math.round(bounded(patch.beamCount, f.beamCount, 1, 16)); });
  }
  updateFixtures(ids: string[], patch: Partial<StageFixture>): void { this.edit((l) => { l.fixtures.filter((f) => ids.includes(f.id)).forEach((f) => Object.assign(f, clone(patch))); }); }
  duplicateFixture(id: string): void { this.edit((l) => { const f = l.fixtures.find((x) => x.id === id); if (f) l.fixtures.push({ ...clone(f), id: `vf-${Date.now().toString(36)}`, name: `${f.name} copy`, position: this.snapPoint({ ...f.position, x: f.position.x + l.grid }, l) }); }); }
  removeFixture(id: string): void { this.edit((l) => { l.fixtures = l.fixtures.filter((x) => x.id !== id); }); }
  dropFixtureToFloor(id: string): void { this.edit((l) => { const f = l.fixtures.find((x) => x.id === id); if (!f) return; const bounds = fixtureBounds(f); const surface = highestDropSurface(l, bounds, { fixtureId: id }); f.position.z = bounded(surface - bounds.relative.minZ, f.position.z, 0, l.room.height); }); }
  addObject(type: StageObjectType, name: string = type): StageObject {
    const l = this.active();
    const size = defaultObjectSize(type);
    const object: StageObject = {
      id: `so-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      name,
      position: defaultObjectPosition(type, size, l),
      size,
      rotation: { x: 0, y: 0, z: 0 },
      visible: true,
      aimable: true,
    };
    this.edit((x) => x.objects.push(object));
    return clone(object);
  }
  updateObject(id: string, patch: Partial<Pick<StageObject, "name" | "position" | "rotation" | "size" | "visible" | "aimable">>): void { this.edit((l) => { const o = l.objects.find((x) => x.id === id); if (!o) return; if (patch.name !== undefined) o.name = patch.name.slice(0, 80); if (patch.position) o.position = this.snapPoint(patch.position, l); if (patch.rotation) o.rotation = { x: bounded(patch.rotation.x, o.rotation.x, -360, 360), y: bounded(patch.rotation.y, o.rotation.y, -360, 360), z: bounded(patch.rotation.z, o.rotation.z, -360, 360) }; if (patch.size) o.size = { x: bounded(patch.size.x, o.size.x, .05, l.room.width), y: bounded(patch.size.y, o.size.y, .05, l.room.depth), z: bounded(patch.size.z, o.size.z, .05, l.room.height) }; if (patch.visible !== undefined) o.visible = patch.visible; if (patch.aimable !== undefined) o.aimable = patch.aimable; l.fixtures.filter((f) => f.targetObjectId === id).forEach((f) => { f.target = clone(o.position); }); }); }
  duplicateObject(id: string): void { this.edit((l) => { const o = l.objects.find((x) => x.id === id); if (o) l.objects.push({ ...clone(o), id: `so-${Date.now().toString(36)}`, name: `${o.name} copy`, position: this.snapPoint({ ...o.position, x: o.position.x + l.grid }, l) }); }); }
  removeObject(id: string): void { this.edit((l) => { l.objects = l.objects.filter((o) => o.id !== id); l.fixtures.filter((f) => f.targetObjectId === id).forEach((f) => { f.targetObjectId = null; }); }); }
  dropObjectToFloor(id: string): void { this.edit((l) => { const o = l.objects.find((x) => x.id === id); if (!o) return; const bounds = objectBounds(o); const surface = highestDropSurface(l, bounds, { objectId: id }); o.position.z = bounded(surface - bounds.relative.minZ, o.position.z, 0, l.room.height); l.fixtures.filter((f) => f.targetObjectId === id).forEach((f) => { f.target = clone(o.position); }); }); }
  setEnvironment(patch: Partial<Pick<VenueLayout, "background" | "haze" | "ambient" | "houseLights" | "beamVisibility" | "gridVisible" | "environmentPreset">>): void { this.edit((l) => Object.assign(l, patch)); }
  applyEnvironmentPreset(preset: StageEnvironmentPreset): void { const values = preset === "design" ? { ambient: .28, haze: .12, houseLights: true, beamVisibility: .75, gridVisible: true } : preset === "rehearsal" ? { ambient: .12, haze: .3, houseLights: false, beamVisibility: 1.2, gridVisible: true } : preset === "performance" ? { ambient: .035, haze: .48, houseLights: false, beamVisibility: 1.55, gridVisible: false } : {}; this.setEnvironment({ ...values, environmentPreset: preset }); }
  align(ids: string[], axis: "x" | "y" | "z"): void { this.edit((l) => { const fs = l.fixtures.filter((x) => ids.includes(x.id)); if (fs.length < 2) return; const v = fs.reduce((s, f) => s + f.position[axis], 0) / fs.length; fs.forEach((f) => { f.position[axis] = v; }); }); }
  undo(): void { const before = this.undoStack.pop(); if (!before) return; const current = this.active(); this.redoStack.push(current); this.replace(before); }
  redo(): void { const next = this.redoStack.pop(); if (!next) return; this.undoStack.push(this.active()); this.replace(next); }
  canUndo(): boolean { return !!this.undoStack.length; }
  canRedo(): boolean { return !!this.redoStack.length; }

  renderState(): StageRenderFixture[] {
    const cfg = this.lighting.getConfig();
    const layout = this.active();
    const frame = this.listenSettings.on ? this.intel?.analysis.frame ?? null : null;
    const shown = layout.fixtures.filter((f) => f.visible !== false);
    return shown.map((f, slot) => {
      const tracked = f.targetObjectId ? layout.objects.find((o) => o.id === f.targetObjectId) : null;
      const resolved = tracked ? { ...f, target: clone(tracked.position) } : f;
      const patched = f.fixtureId ? cfg.fixtures.find((x) => x.id === f.fixtureId) : null;
      const test = this.tests.get(f.id);
      if (test?.enabled) return { ...resolved, brightness: test.intensity, colour: test.colour, pan: test.pan, tilt: test.tilt, strobe: test.strobe, gobo: test.gobo, zoom: test.zoom, status: "test" };
      if (!patched) {
        const gain = this.liveGain();
        const base = stagePreviewLevel(this.mode);
        const moves = f.kind === "moving-head" || f.kind === "multibeam";
        const look = listenLook(this.listenSettings, frame, f.id, slot, shown.length, moves, base, performance.now());
        // Blackout and the grand master still win over the reaction in live monitor.
        return { ...resolved, brightness: (look?.brightness ?? base) * gain, colour: look?.colour ?? previewColour(f), pan: look?.pan ?? .5, tilt: look?.tilt ?? .5, strobe: 0, gobo: look?.gobo ?? 0, zoom: .45, status: "virtual" };
      }
      const mode = modeOf(this.lighting.defs, patched);
      const values = this.lighting.engine.compute(patched.universe);
      const index = (type: ChannelType) => mode?.channels.findIndex((x) => x.type === type) ?? -1;
      const value = (type: ChannelType) => { const i = index(type); return i < 0 ? 0 : (values[patched.address - 1 + i] ?? 0) / 255; };
      const brightness = index("intensity") >= 0 ? value("intensity") : Math.max(value("red"), value("green"), value("blue"));
      const hex = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0");
      const rgb = [value("red"), value("green"), value("blue")];
      let colour = Math.max(...rgb) > 0 ? `#${hex(rgb[0])}${hex(rgb[1])}${hex(rgb[2])}` : "#ffffff";
      if (Math.max(...rgb) <= 0) {
        // Colour-wheel fixtures: use the slot colour from the definition when it has one.
        const wi = index("colorWheel");
        if (wi >= 0) { const raw = values[patched.address - 1 + wi] ?? 0; const slot = mode?.channels[wi]?.capabilities?.find((c) => raw >= c.min && raw <= c.max)?.colour; if (slot) colour = slot; }
      }
      // Strobe channel: flash at roughly the commanded rate (1–12 Hz) so the stage shows it.
      const strobeValue = value("strobe");
      const flashOn = strobeValue <= .04 || (performance.now() / 1000 * (1 + strobeValue * 11)) % 1 < .5;
      return { ...resolved, brightness: flashOn ? brightness : 0, colour, pan: value("pan"), tilt: value("tilt"), strobe: value("strobe"), gobo: value("gobo"), zoom: value("zoom") || .45, status: "logical" };
    });
  }

  /** Live monitor: virtual (unpatched) fixtures follow the grand master and blackout like patched ones do. */
  private liveGain(): number { return this.mode === "live" ? (this.lighting.engine.isBlackout() ? 0 : this.lighting.getConfig().master) : 1; }

  testLook(id: string): StageTestLook { return clone(this.tests.get(id) ?? defaultTest()); }
  setTestLook(id: string, patch: Partial<StageTestLook>): void { const next = { ...(this.tests.get(id) ?? defaultTest()), ...patch }; this.tests.set(id, next); this.changed(false); }
  clearTestLook(id: string): void { this.tests.delete(id); this.changed(false); }

  exportLayout(): string { return JSON.stringify(this.active(), null, 2); }
  importLayout(raw: string): VenueLayout {
    const r = JSON.parse(raw) as Partial<VenueLayout>;
    const migrated = migrateLayout(r);
    if (!migrated) throw new Error("Unsupported or invalid virtual-stage layout");
    const l = migrated; l.id = `stage-${Date.now().toString(36)}`; l.name = `${l.name || "Imported venue"} (imported)`; l.updatedAt = Date.now();
    // Fixture ids remain references only; an import never creates or changes the physical patch.
    const physical = new Set(this.lighting.getConfig().fixtures.map((x) => x.id)); l.fixtures.forEach((f) => { if (f.fixtureId && !physical.has(f.fixtureId)) f.fixtureId = null; });
    this.layouts.push(l); this.activeId = l.id; this.save(); this.changed(false); return clone(l);
  }

  private snapPoint(p: StagePoint, l: VenueLayout): StagePoint { const g = Math.max(.05, l.grid); const snap = (n: number) => Math.round(n / g) * g; return { x: bounded(snap(p.x), 0, -l.room.width / 2, l.room.width / 2), y: bounded(snap(p.y), 0, -l.room.depth / 2, l.room.depth / 2), z: bounded(snap(p.z), 0, 0, l.room.height) }; }
  private edit(fn: (l: VenueLayout) => void): void { const before = this.active(); const after = clone(before); fn(after); after.updatedAt = Date.now(); this.undoStack.push(before); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack = []; this.replace(after); }
  private replace(l: VenueLayout): void { this.layouts = this.layouts.map((x) => x.id === l.id ? clone(l) : x); this.save(); this.changed(false); }
  private changed(save = true): void { if (save) this.save(); this.emit("change", undefined); }
  private save(): void { try { localStorage.setItem(KEY, JSON.stringify({ version: 2, layouts: this.layouts, activeId: this.activeId })); } catch { /* storage is optional */ } }
  private load(): void { try { const r = JSON.parse(localStorage.getItem(KEY) ?? "null") as { version?: number; layouts?: unknown[]; activeId?: string } | null; if (Array.isArray(r?.layouts)) { this.layouts = r.layouts.map(migrateLayout).filter((x): x is VenueLayout => !!x); this.activeId = r.activeId ?? ""; } } catch { /* retain defaults */ } }
}

const stagePreviewLevel = (mode: StageMode) => mode === "design" ? .18 : mode === "preview" ? .62 : .34;
const previewColour = (fixture: StageFixture) => {
  const palette = fixture.kind === "moving-head" || fixture.kind === "multibeam" ? ["#ff4fc8", "#855cff", "#41d9ff"] : fixture.kind === "wash" ? ["#3c8cff", "#33e0c1", "#a85cff"] : ["#58b9ff", "#ffb347", "#64e572", "#f75a8a"];
  let hash = 0; for (const char of fixture.name) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return palette[Math.abs(hash) % palette.length];
};

const performerObjectTypes: StageObjectType[] = ["performer", "singer", "guitarist", "bassist"];
const objectFloorOrigin = (object: Pick<StageObject, "type" | "size">): number => performerObjectTypes.includes(object.type) ? .7 * (object.size.z / 1.8) : object.size.z / 2;

interface DropBounds {
  minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number;
  relative: { minZ: number; maxZ: number };
}

const rotatedPoint = (point: StagePoint, rotation: StagePoint): StagePoint => {
  // Match StageViewport3D: stage X/Y/Z maps to world X/-Z/Y and uses Euler XYZ.
  const ax = rotation.x * Math.PI / 180; const ay = rotation.z * Math.PI / 180; const az = -rotation.y * Math.PI / 180;
  const cx = Math.cos(ax); const sx = Math.sin(ax); const cy = Math.cos(ay); const sy = Math.sin(ay); const cz = Math.cos(az); const sz = Math.sin(az);
  const wx = point.x; const wy = point.z; const wz = -point.y;
  const zx = wx * cz - wy * sz; const zy = wx * sz + wy * cz;
  const yx = zx * cy + wz * sy; const yz = -zx * sy + wz * cy;
  const xy = zy * cx - yz * sx; const xz = zy * sx + yz * cx;
  return { x: yx, y: -xz, z: xy };
};

const boundsFromBox = (position: StagePoint, size: StagePoint, rotation: StagePoint, localMinZ = -size.z / 2): DropBounds => {
  const points: StagePoint[] = [];
  for (const x of [-size.x / 2, size.x / 2]) for (const y of [-size.y / 2, size.y / 2]) for (const z of [localMinZ, localMinZ + size.z]) points.push(rotatedPoint({ x, y, z }, rotation));
  const xs = points.map((p) => p.x); const ys = points.map((p) => p.y); const zs = points.map((p) => p.z);
  const relative = { minZ: Math.min(...zs), maxZ: Math.max(...zs) };
  return { minX: position.x + Math.min(...xs), maxX: position.x + Math.max(...xs), minY: position.y + Math.min(...ys), maxY: position.y + Math.max(...ys), minZ: position.z + relative.minZ, maxZ: position.z + relative.maxZ, relative };
};

const objectBounds = (object: StageObject): DropBounds => boundsFromBox(object.position, object.size, object.rotation, performerObjectTypes.includes(object.type) ? -objectFloorOrigin(object) : -object.size.z / 2);
const fixtureBounds = (fixture: StageFixture): DropBounds => boundsFromBox(fixture.position, { x: .6, y: .6, z: .5 }, { x: 0, y: 0, z: 0 });
const overlapsFootprint = (a: DropBounds, b: DropBounds): boolean => Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) > .001 && Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) > .001;

const highestDropSurface = (layout: VenueLayout, falling: DropBounds, exclude: { objectId?: string; fixtureId?: string }): number => {
  let surface = 0;
  const consider = (candidate: DropBounds) => { if (candidate.maxZ <= falling.maxZ + .001 && overlapsFootprint(falling, candidate)) surface = Math.max(surface, candidate.maxZ); };
  const stageCentreY = layout.room.depth * .27;
  const stageBounds: DropBounds = { minX: -layout.stage.width / 2, maxX: layout.stage.width / 2, minY: stageCentreY - layout.stage.depth / 2, maxY: stageCentreY + layout.stage.depth / 2, minZ: 0, maxZ: layout.stage.height, relative: { minZ: 0, maxZ: layout.stage.height } };
  consider(stageBounds);
  layout.objects.filter((object) => object.id !== exclude.objectId && object.visible !== false && object.type !== "marker").forEach((object) => consider(objectBounds(object)));
  layout.fixtures.filter((fixture) => fixture.id !== exclude.fixtureId && fixture.visible !== false).forEach((fixture) => consider(fixtureBounds(fixture)));
  return surface;
};

const defaultObjectPosition = (type: StageObjectType, size: StagePoint, layout: VenueLayout): StagePoint => {
  if (type === "truss") return { x: 0, y: layout.room.depth * .27, z: Math.max(layout.stage.height + size.z / 2, layout.room.height - .6) };
  if (type === "vertical-truss") return { x: -layout.stage.width * .42, y: layout.room.depth * .27, z: layout.stage.height + size.z / 2 };

  // Props use centred box geometry. Performers are modelled from their feet upward,
  // with the model origin 70 cm above the feet at the default 1.8 m scale.
  const restingHeight = performerObjectTypes.includes(type)
    ? layout.stage.height + .7 * (size.z / 1.8)
    : layout.stage.height + size.z / 2;
  const maximumVisibleHeight = Math.max(size.z / 2, layout.room.height - size.z / 2 - .05);
  return {
    x: 0,
    y: type === "screen" ? layout.room.depth * .38 : layout.room.depth * .2,
    z: Math.min(restingHeight, maximumVisibleHeight),
  };
};

const defaultObjectSize = (type: StageObjectType): StagePoint => type === "truss" ? { x: 8, y: .35, z: .35 } : type === "vertical-truss" ? { x: .35, y: .35, z: 4 } : type === "screen" ? { x: 6, y: .15, z: 3.5 } : type === "platform" ? { x: 4, y: 3, z: .5 } : type === "speaker" ? { x: .7, y: .65, z: 1.8 } : type === "piano" ? { x: 2, y: 1.4, z: 1.1 } : type === "drums" ? { x: 2.2, y: 1.8, z: 1.4 } : type === "table" ? { x: 1.8, y: .8, z: .8 } : type === "keyboard" ? { x: 1.35, y: .45, z: 1.05 } : type === "booth" ? { x: 2.4, y: .8, z: 1.05 } : type === "lectern" ? { x: .65, y: .5, z: 1.2 } : type === "chair" ? { x: .55, y: .55, z: .9 } : type === "stand" ? { x: 1.5, y: 1.2, z: 2.4 } : type === "marker" ? { x: .7, y: .7, z: .08 } : { x: .7, y: .7, z: 1.8 };

const sanitiseListenKeepOn = (v: StageListenSettings): StageListenSettings => ({ ...sanitiseListen(v), on: !!v.on });
