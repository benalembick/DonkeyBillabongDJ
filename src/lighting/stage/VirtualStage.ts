import { Emitter } from "../../core/events";
import { sanitiseScreen } from "./screen";
import type { LightingConfig } from "../LightingService";
import type { FixtureDef } from "../fixtures";
import { findDef, modeOf, type ChannelType } from "../fixtures";
import { colourFromName } from "../performance/parameters";
import { stageTemplate } from "./templates";
import type { IntelligentLighting } from "../intelligence/IntelligentLighting";
import { DEFAULT_LISTEN, listenLook, sanitiseListen, type StageListenSettings } from "./listen";
import { distributeFixtures, generateCapturedObjects, makeRig, placeRig, type DistributionOptions } from "./capture";
import { migrateLegacyStageImage } from "./assets";
import { applyRegeneration, generatePlanObjects, planRegeneration, type RegenerationPlan } from "./floorPlan";
import { PRIMARY_REFERENCE_ID, referencePhotos } from "./multiPhoto";
import { DEFAULT_SNAP, mirrorSelection, snapPosition, type MirrorAxis, type MirrorResult } from "./tools";
import { builtinProfile } from "../../laser/pes";
import { decodeLaserDmx, SCAN_HALF_ANGLE_DEG } from "../../laser/stageState";
import type { SavedStageRig, StageCaptureData, StageEnvironmentPreset, StageFixture, StageFixtureKind, StageFloorPlan, StageLibraryItem, StageMode, StageModelRef, StageMount, StageObject, StageObjectType, StagePhotoMatch, StagePoint, StageReferencePhoto, StageRenderFixture, StageSceneMeasurement, StageSnapSettings, StageSurfaceMaterial, StageTestLook, StageView, VenueLayout } from "./types";

const KEY = "dbdj.virtual-stage.v1";
const LISTEN_KEY = "dbdj.virtual-stage.listen.v1";
const RIGS_KEY = "dbdj.virtual-stage.rigs.v1";
const LIBRARY_KEY = "dbdj.virtual-stage.library.v1";

/**
 * The little the stage needs from the lighting system: the patch (to link fixtures), the fixture library and each universe's
 * current DMX values. The master passes its LightingService; a Desktop Remote passes a read-only mirror (no output, no arming).
 */
export interface StageLightingSource {
  getConfig(): Pick<LightingConfig, "fixtures" | "master" | "universes">;
  readonly defs: FixtureDef[];
  readonly engine: { compute(universe: number): Uint8Array; isBlackout(): boolean };
}
const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const isSurroundings = (o: StageObject) => !!o.model && (o.model.usage === "complete-venue" || o.model.usage === "environment");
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
  if (raw.capture?.schemaVersion === 1) layout.capture = raw.capture;
  return layout;
}

export class VirtualStage extends Emitter<{ change: void }> {
  private layouts: VenueLayout[] = [];
  private activeId = "";
  private undoStack: VenueLayout[] = [];
  private redoStack: VenueLayout[] = [];
  private tests = new Map<string, StageTestLook>();
  private rigs: SavedStageRig[] = [];
  private library: StageLibraryItem[] = [];
  /** Set when the browser store refuses a save, so the UI can say the work is not yet persisted. */
  storageError: string | null = null;
  /** Temporarily suspends snapping (toolbar toggle or holding Alt while dragging). */
  snapSuspended = false;
  private coalescing = false;
  mode: StageMode = "design";
  view: StageView = "perspective";
  quality: "low" | "medium" | "high" = "medium";
  /** Music analysis shared with Lighting → Live Performance (set by the app); Listen mode is unavailable without it. */
  intel: IntelligentLighting | null = null;
  private listenSettings: StageListenSettings;
  private readonly keys: { layouts: string; listen: string; rigs: string; library: string };

  /** `prefix` keeps a Desktop Remote's copy of the venues apart from this computer's own standalone venues. */
  constructor(private lighting: StageLightingSource, opts: { prefix?: string } = {}) {
    super();
    const pre = opts.prefix ?? "";
    this.keys = { layouts: pre + KEY, listen: pre + LISTEN_KEY, rigs: pre + RIGS_KEY, library: pre + LIBRARY_KEY };
    this.listenSettings = this.loadListen();
    this.load();
    this.loadRigs();
    this.loadLibrary();
    if (!this.layouts.length) this.layouts = [stageTemplate("Mobile DJ booth")];
    if (!this.layouts.some((layout) => layout.id === this.activeId)) this.activeId = this.layouts[0].id;
    void this.migrateCaptureAssets();
  }

  private loadListen(): StageListenSettings {
    try { return sanitiseListen(JSON.parse(localStorage.getItem(this.keys.listen) ?? "null")); } catch { return { ...DEFAULT_LISTEN }; }
  }
  get listen(): StageListenSettings { return { ...this.listenSettings }; }
  /** Listen mode (virtual fixtures react to the music). Previs only: never writes DMX or arms output. */
  setListen(patch: Partial<StageListenSettings>): void {
    this.listenSettings = sanitiseListenKeepOn({ ...this.listenSettings, ...patch });
    try { localStorage.setItem(this.keys.listen, JSON.stringify(this.listenSettings)); } catch { /* storage unavailable */ }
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
  /** Patched fixture id currently hovered in Performance → Rig (highlighted in the demo window). */
  hoverFixtureId: string | null = null;
  setHover(id: string | null): void { if (this.hoverFixtureId !== id) { this.hoverFixtureId = id; this.emit("change", undefined); } }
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
  createCaptured(capture: StageCaptureData, name = "Photo Stage"): VenueLayout {
    const l = stageTemplate("Empty custom venue");
    l.id = `photo-stage-${Date.now().toString(36)}`; l.name = name;
    l.room.width = bounded(capture.dimensions.roomWidth, l.room.width, 2, 200);
    l.room.depth = bounded(capture.dimensions.roomDepth, l.room.depth, 2, 200);
    l.room.height = bounded(capture.dimensions.ceilingHeight, l.room.height, 2, 50);
    l.stage.width = bounded(capture.dimensions.stageWidth, l.stage.width, .5, l.room.width);
    l.stage.depth = bounded(capture.dimensions.stageDepth, l.stage.depth, .5, l.room.depth);
    l.stage.height = bounded(capture.dimensions.stageHeight, l.stage.height, 0, Math.max(0, l.room.height - .1));
    l.capture = clone(capture);
    const generated = generateCapturedObjects(capture, l); l.objects.push(...generated.objects.map((o) => ({ ...o, provenance: "photo" as const, dimensionSource: capture.measurements.length ? "calibrated" as const : "estimated" as const })));
    l.objects.push(...clone(capture.draftObjects ?? [])); l.fixtures.push(...clone(capture.draftFixtures ?? []).map((f) => ({ ...f, fixtureId: null })));
    l.capture.unresolvedIssues = [...new Set([...capture.unresolvedIssues, ...generated.unresolved])]; l.capture.generatedAt = Date.now();
    if (capture.photoMatch) l.cameras.push({ id: `photo-match-${Date.now().toString(36)}`, name: "Photo Match", position: clone(capture.photoMatch.position), target: clone(capture.photoMatch.target), fieldOfView: capture.photoMatch.fieldOfView });
    this.layouts.push(l); this.activeId = l.id; this.undoStack = []; this.redoStack = []; this.save(); this.changed(false); return clone(l);
  }
  updateCapture(capture: StageCaptureData): void { this.edit((l) => { l.capture = clone(capture); }); }
  updatePhotoMatchCamera(state: { position: StagePoint; target: StagePoint; fieldOfView?: number }): void {
    const l = this.active(); if (!l.capture?.photoMatch) return; const next = clone(l); const match = next.capture!.photoMatch!;
    // Orbit controls report an unchanged pose after a plain click; that is not an adjustment.
    if (samePose(match, state)) return;
    match.position = clone(state.position); match.target = clone(state.target); match.cameraHeight = state.position.z; if (state.fieldOfView) match.fieldOfView = state.fieldOfView; match.approximate = true; const camera = next.cameras.find((c) => c.name === "Photo Match"); if (camera) Object.assign(camera, { position: clone(state.position), target: clone(state.target), fieldOfView: match.fieldOfView }); next.updatedAt = Date.now(); this.replace(next);
  }

  // --- Reference photographs --------------------------------------------------
  addReference(reference: StageReferencePhoto): void { this.edit((l) => { (l.references ??= []).push(clone(reference)); l.activeReferenceId = reference.id; }); }
  /** The primary reference is the Phase 2A capture photo, so its edits are written back there. */
  updateReference(id: string, patch: Partial<Omit<StageReferencePhoto, "id">>): void {
    this.edit((l) => {
      if (id === PRIMARY_REFERENCE_ID) {
        const c = l.capture; if (!c) return;
        if (patch.photo) c.sourcePhoto = clone(patch.photo);
        if (patch.camera) { c.photoMatch = clone(patch.camera); const camera = l.cameras.find((x) => x.name === "Photo Match"); if (camera) Object.assign(camera, { position: clone(patch.camera.position), target: clone(patch.camera.target), fieldOfView: patch.camera.fieldOfView }); }
        if (patch.measurements) c.measurements = clone(patch.measurements);
        return;
      }
      const r = l.references?.find((x) => x.id === id); if (r) Object.assign(r, clone(patch));
    });
  }
  /** Camera nudges from the viewport persist without adding an undo step. */
  updateReferenceCamera(id: string, state: { position: StagePoint; target: StagePoint; fieldOfView?: number }): void {
    const next = this.active(); const reference = referencePhotos(next).find((r) => r.id === id);
    if (!reference || samePose(reference.camera, state)) return;
    const camera: StagePhotoMatch = { ...reference.camera, position: clone(state.position), target: clone(state.target), cameraHeight: state.position.z, fieldOfView: state.fieldOfView ?? reference.camera.fieldOfView, approximate: true };
    if (id === PRIMARY_REFERENCE_ID) { this.updatePhotoMatchCamera(camera); return; }
    const target = next.references!.find((x) => x.id === id)!; target.camera = camera; target.calibration = "manual"; delete target.solveError; next.updatedAt = Date.now(); this.replace(next);
  }
  selectReference(id: string): void { const next = this.active(); next.activeReferenceId = id; this.replace(next); }
  removeReference(id: string): void {
    if (id === PRIMARY_REFERENCE_ID) { this.edit((l) => { if (l.capture) delete l.capture.sourcePhoto; }); return; }
    this.edit((l) => { l.references = (l.references ?? []).filter((r) => r.id !== id); if (l.activeReferenceId === id) delete l.activeReferenceId; });
  }
  /** Objects whose surface texture comes from a given photo (used to warn before removing it). */
  texturedBy(photoAssetId: string): StageObject[] { return this.active().objects.filter((o) => o.material?.sourceImageId === photoAssetId); }
  setSurfaceMaterial(objectId: string, material: StageSurfaceMaterial | undefined): void { this.edit((l) => { const o = l.objects.find((x) => x.id === objectId); if (!o) return; if (material) o.material = clone(material); else delete o.material; }); }

  // --- Imported models ----------------------------------------------------------
  /** Place an imported model. `size` is its real-world bounding size; the room grows to contain it. */
  addModel(model: StageModelRef, name: string, size: StagePoint, options: { position?: StagePoint; heading?: number; dimensionSource?: StageObject["dimensionSource"] } = {}): StageObject {
    const surroundings = model.usage === "complete-venue" || model.usage === "environment";
    const object: StageObject = {
      id: uid("model"), type: "model", name: name.slice(0, 80), size: clone(size),
      position: options.position ?? { x: 0, y: 0, z: size.z / 2 }, rotation: { x: 0, y: 0, z: options.heading ?? 0 },
      visible: true, aimable: !surroundings && !model.scan, provenance: "model", model: clone(model), dimensionSource: options.dimensionSource ?? "source-file",
    };
    this.edit((l) => {
      if (surroundings) {
        l.room = { width: bounded(Math.max(l.room.width, size.x), l.room.width, 2, 200), depth: bounded(Math.max(l.room.depth, size.y), l.room.depth, 2, 200), height: bounded(Math.max(l.room.height, size.z), l.room.height, 2, 50) };
        l.shell = { walls: false, stage: false };
      }
      l.objects.push(object);
    });
    return clone(object);
  }
  /** Simplified editable stand-in over a scan: used for mounting, aiming and lighting. */
  addProxy(type: StageObjectType, name: string): StageObject {
    const object = this.addObject(type, name);
    this.edit((l) => { const o = l.objects.find((x) => x.id === object.id)!; o.proxy = true; });
    return { ...object, proxy: true };
  }
  /** Set the stage's performance area (used by fixture distribution and rig placement). */
  setPerformanceArea(area: { width: number; depth: number; height: number }): void { this.edit((l) => { l.stage = { width: bounded(area.width, l.stage.width, .5, l.room.width), depth: bounded(area.depth, l.stage.depth, .5, l.room.depth), height: bounded(area.height, l.stage.height, 0, Math.max(0, l.room.height - .1)) }; }); }
  listLibrary(): StageLibraryItem[] { return this.library.map(clone); }
  saveToLibrary(objectId: string, name: string): StageLibraryItem | null {
    const o = this.active().objects.find((x) => x.id === objectId);
    if (!o?.model) return null;
    const item: StageLibraryItem = { id: uid("library"), name: name.trim().slice(0, 80) || o.name, schemaVersion: 1, size: clone(o.size), model: clone(o.model), createdAt: Date.now() };
    this.library.push(item); this.saveLibrary(); this.changed(false); return clone(item);
  }
  removeLibraryItem(id: string): void { this.library = this.library.filter((x) => x.id !== id); this.saveLibrary(); this.changed(false); }
  insertLibraryItem(id: string): StageObject | null { const item = this.library.find((x) => x.id === id); return item ? this.addModel(item.model, item.name, item.size) : null; }

  // --- Floor plan ---------------------------------------------------------------
  previewFloorPlan(plan: StageFloorPlan): RegenerationPlan { return planRegeneration(this.active().objects, generatePlanObjects(plan).objects, this.active().floorPlan?.generatedIds); }
  /** Build a new venue from a plan. */
  createFromFloorPlan(plan: StageFloorPlan, name = "Floor plan venue"): VenueLayout {
    const l = stageTemplate("Empty custom venue"); l.id = uid("plan-stage"); l.name = name; l.shell = { walls: false, stage: false };
    this.layouts.push(l); this.activeId = l.id; this.undoStack = []; this.redoStack = [];
    this.applyFloorPlan(plan, true);
    this.undoStack = []; return this.active();
  }
  /** Add or regenerate plan geometry. Hand-edited and hand-deleted objects are preserved unless `overwriteEdited`. */
  applyFloorPlan(plan: StageFloorPlan, overwriteEdited = false): void {
    const geometry = generatePlanObjects(plan);
    this.edit((l) => {
      const empty = !l.objects.some((o) => o.provenance !== "floor-plan") && !l.fixtures.length;
      l.objects = applyRegeneration(l.objects, geometry.objects, l.floorPlan?.generatedIds ?? [], overwriteEdited);
      l.floorPlan = { ...clone(plan), generatedIds: geometry.objects.map((o) => o.id) };
      // A hybrid venue only ever grows, so existing content is never clipped.
      l.room = empty ? clone(geometry.room) : { width: Math.max(l.room.width, geometry.room.width), depth: Math.max(l.room.depth, geometry.room.depth), height: Math.max(l.room.height, geometry.room.height) };
      if (geometry.stage) l.stage = { ...geometry.stage };
    });
  }
  removeFloorPlan(removeGeometry: boolean): void { this.edit((l) => { delete l.floorPlan; if (removeGeometry) l.objects = l.objects.filter((o) => !o.planElementId); else l.objects.forEach((o) => { delete o.planElementId; delete o.generatedSignature; }); }); }

  // --- Hybrid tools -------------------------------------------------------------
  /** Add a template's scenery and virtual fixtures to the current stage without replacing anything. */
  addTemplate(name: string): void {
    const template = stageTemplate(name);
    this.edit((l) => { l.objects.push(...template.objects.map((o) => ({ ...o, provenance: "template" as const }))); l.fixtures.push(...template.fixtures); l.room = { width: Math.max(l.room.width, template.room.width), depth: Math.max(l.room.depth, template.room.depth), height: Math.max(l.room.height, template.room.height) }; });
  }
  previewMirror(fixtureIds: string[], objectIds: string[], axis: MirrorAxis): MirrorResult { return mirrorSelection(this.active(), fixtureIds, objectIds, axis); }
  applyMirror(result: MirrorResult): void { this.edit((l) => { l.objects.push(...clone(result.objects)); l.fixtures.push(...clone(result.fixtures).map((f) => ({ ...f, fixtureId: null }))); }); }
  addMeasurement(measurement: Omit<StageSceneMeasurement, "id">): void { this.edit((l) => { (l.measurements ??= []).push({ ...clone(measurement), id: uid("measure") }); }); }
  updateMeasurement(id: string, patch: Partial<Pick<StageSceneMeasurement, "label" | "visible">>): void { this.edit((l) => { const m = l.measurements?.find((x) => x.id === id); if (m) Object.assign(m, patch); }); }
  removeMeasurement(id: string): void { this.edit((l) => { l.measurements = (l.measurements ?? []).filter((m) => m.id !== id); }); }
  setSnap(patch: Partial<StageSnapSettings>): void { this.edit((l) => { l.snap = { ...(l.snap ?? DEFAULT_SNAP), ...patch }; }); }
  /** Grid snap step in metres; null turns grid snapping off and leaves the other snap targets alone. */
  setGrid(step: number | null): void { this.edit((l) => { if (step !== null) l.grid = bounded(step, l.grid, .01, 5); l.snap = { ...(l.snap ?? DEFAULT_SNAP), grid: step !== null }; }); }
  /** Keyboard move by an exact offset in metres. A held key (`repeat`) stays within the same undo step. */
  nudge(kind: "fixture" | "object", id: string, delta: StagePoint, repeat = false): void {
    const item = (kind === "fixture" ? this.active().fixtures : this.active().objects).find((x) => x.id === id); if (!item) return;
    const add = (a: number, b: number) => Math.round((a + b) * 1000) / 1000;
    const position = { x: add(item.position.x, delta.x), y: add(item.position.y, delta.y), z: add(item.position.z, delta.z) };
    this.coalescing = repeat;
    try { this.exactly(() => (kind === "fixture" ? this.updateFixture(id, { position }) : this.updateObject(id, { position }))); } finally { this.coalescing = false; }
  }
  /** Run an edit with snapping off, for values the user typed. */
  exactly(apply: () => void): void { const was = this.snapSuspended; this.snapSuspended = true; try { apply(); } finally { this.snapSuspended = was; } }
  setDisplay(patch: Partial<Pick<VenueLayout, "units" | "statusBadges" | "shell">>): void { this.edit((l) => Object.assign(l, patch)); }
  setHidden(ids: string[], hidden: boolean): void { this.edit((l) => { l.objects.filter((o) => ids.includes(o.id)).forEach((o) => { o.visible = !hidden; }); }); }
  removeObjects(ids: string[]): void { this.edit((l) => { l.objects = l.objects.filter((o) => !ids.includes(o.id)); l.fixtures.forEach((f) => { if (f.targetObjectId && ids.includes(f.targetObjectId)) f.targetObjectId = null; }); }); }
  removeRigInstance(instanceId: string): void { this.edit((l) => { l.objects = l.objects.filter((o) => o.rigInstance?.id !== instanceId); l.fixtures = l.fixtures.filter((f) => f.rigInstance?.id !== instanceId); }); }
  renameCamera(id: string, name: string): void { this.edit((l) => { const c = l.cameras.find((x) => x.id === id); if (c && c.name !== "Photo Match") c.name = name.slice(0, 80); }); }
  removeCamera(id: string): void { this.edit((l) => { l.cameras = l.cameras.filter((c) => c.id !== id || c.name === "Photo Match"); }); }
  /** Add a validated package scene as a new venue. Existing venues and the DMX patch are untouched. */
  importPackage(layout: VenueLayout, rigs: SavedStageRig[]): VenueLayout {
    const added = this.importLayout(JSON.stringify(layout));
    const known = new Set(this.rigs.map((r) => r.id));
    const fresh = rigs.filter((r) => r?.schemaVersion === 1 && Array.isArray(r.objects) && Array.isArray(r.fixtures) && !known.has(r.id)).map((r) => ({ ...clone(r), fixtures: r.fixtures.map((f) => ({ ...f, fixtureId: null })) }));
    if (fresh.length) { this.rigs.push(...fresh); this.saveRigs(); this.changed(false); }
    return added;
  }
  resetPhotoMatchCamera(): void { const l = this.active(); const match = l.capture?.photoMatch; if (!match?.original) return; this.updatePhotoMatchCamera({ position: match.original.position, target: match.original.target, fieldOfView: match.original.fieldOfView }); this.edit((next) => { if (next.capture?.photoMatch) { next.capture.photoMatch.cameraHeight = match.original!.cameraHeight; next.capture.photoMatch.approximate = false; } }); }
  addDistribution(options: DistributionOptions): StageFixture[] { const fixtures = distributeFixtures(options); this.edit((l) => l.fixtures.push(...fixtures)); return clone(fixtures); }

  listRigs(): SavedStageRig[] { return this.rigs.map(clone); }
  saveRig(name: string, objectIds: string[], fixtureIds: string[]): SavedStageRig | null {
    const l = this.active(); const objects = l.objects.filter((o) => objectIds.includes(o.id)); const fixtures = l.fixtures.filter((f) => fixtureIds.includes(f.id));
    if (!objects.length && !fixtures.length) return null;
    const rig = makeRig(name, objects, fixtures); this.rigs.push(rig); this.saveRigs(); this.changed(false); return clone(rig);
  }
  removeRig(id: string): boolean { const before = this.rigs.length; this.rigs = this.rigs.filter((r) => r.id !== id); if (this.rigs.length === before) return false; this.saveRigs(); this.changed(false); return true; }
  insertRig(id: string, at: StagePoint = { x: 0, y: 0, z: 0 }, rotation = 0): boolean {
    const rig = this.rigs.find((r) => r.id === id); if (!rig) return false; const placed = placeRig(rig, at, rotation);
    const rigInstance = { id: uid("rig-instance"), rigId: rig.id, name: rig.name };
    this.edit((l) => { l.objects.push(...placed.objects.map((o) => ({ ...o, provenance: "rig" as const, rigInstance }))); l.fixtures.push(...placed.fixtures.map((f) => ({ ...f, rigInstance }))); }); return true;
  }
  // ── Desktop Remote sync (docs/architecture/DESKTOP_REMOTE_WP7_IMPLEMENTATION.md) ──

  /** One venue exactly as stored (no clone), for revisioning and transfer. */
  layoutJson(id: string): string | null { const l = this.layouts.find((x) => x.id === id); return l ? JSON.stringify(l) : null; }
  layoutIds(): string[] { return this.layouts.map((l) => l.id); }
  /**
   * Take a venue from the other side of a sync (validated and migrated like any stored venue). Replaces the venue with the
   * same id or adds it. Does not touch the active venue, the undo history, view, mode or camera (those are personal).
   */
  ingestLayout(raw: unknown): VenueLayout | null {
    const l = migrateLayout(raw);
    if (!l || typeof l.id !== "string" || !l.id || l.id.length > 80) return null;
    l.name = String(l.name ?? "Venue").slice(0, 80);
    const i = this.layouts.findIndex((x) => x.id === l.id);
    if (i >= 0) this.layouts[i] = l; else this.layouts.push(l);
    if (!this.layouts.some((x) => x.id === this.activeId)) this.activeId = this.layouts[0].id;
    this.undoStack = this.undoStack.filter((u) => u.id !== l.id); this.redoStack = this.redoStack.filter((u) => u.id !== l.id);
    this.save(); this.changed(false); return clone(l);
  }
  rename(name: string): void { this.edit((l) => { l.name = name.trim().slice(0, 80) || l.name; }); }
  remove(id: string): boolean {
    if (this.layouts.length <= 1) return false;
    this.layouts = this.layouts.filter((x) => x.id !== id);
    if (this.activeId === id) this.activeId = this.layouts[0].id;
    this.save(); this.changed(false); return true;
  }

  addFixture(fixtureId: string | null, name = "Virtual fixture", category = "other", options: { kind?: StageFixtureKind; mount?: StageMount; position?: StagePoint; target?: StagePoint; unassigned?: boolean } = {}): StageFixture {
    const l = this.active();
    const patched = fixtureId ? this.lighting.getConfig().fixtures.find((x) => x.id === fixtureId) : null;
    const def = patched ? findDef(this.lighting.defs, patched.defId) : null;
    const resolvedCategory = def?.category ?? category;
    const kind = options.kind ?? kindOf(resolvedCategory);
    const f: StageFixture = { id: `vf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, fixtureId, name: patched?.name ?? name, category: resolvedCategory, kind, mount: options.mount ?? "truss", mountedToId: null, group: "", visible: true, position: options.position ?? { x: 0, y: l.stage.depth / 2, z: l.room.height - .4 }, rotation: { x: 0, y: 0, z: 0 }, target: options.target ?? { x: 0, y: 0, z: .2 }, targetObjectId: null, beamAngle: kind === "wash" ? 42 : kind === "laser" ? 5 : 22, beamCount: kind === "multibeam" ? 8 : 1, colourMixing: "rgb", approximatePanRange: 540, approximateTiltRange: 270, ...(options.unassigned && !fixtureId ? { unassigned: true } : {}) };
    this.edit((x) => x.fixtures.push(f)); return clone(f);
  }
  updateFixture(id: string, patch: Partial<Pick<StageFixture, "position" | "rotation" | "target" | "targetObjectId" | "fixtureId" | "name" | "kind" | "mount" | "mountedToId" | "group" | "visible" | "beamAngle" | "beamCount" | "unassigned">>): void {
    this.edit((l) => { const f = l.fixtures.find((x) => x.id === id); if (!f) return; if (patch.position) f.position = this.place(patch.position, FIXTURE_SIZE, l, f.id, f.position); if (patch.target) { f.target = this.snapPoint(patch.target, l, f.target); if (patch.targetObjectId === undefined) f.targetObjectId = null; } if (patch.targetObjectId !== undefined) f.targetObjectId = patch.targetObjectId; if (patch.rotation) f.rotation = { x: bounded(patch.rotation.x, f.rotation.x, -360, 360), y: bounded(patch.rotation.y, f.rotation.y, -360, 360), z: bounded(patch.rotation.z, f.rotation.z, -360, 360) }; if (patch.fixtureId !== undefined) { f.fixtureId = patch.fixtureId; delete f.unassigned; delete f.unresolvedPatch; } if (patch.unassigned !== undefined) f.unassigned = patch.unassigned; if (patch.name !== undefined) f.name = patch.name.slice(0, 80); if (patch.kind) f.kind = patch.kind; if (patch.mount) f.mount = patch.mount; if (patch.mountedToId !== undefined) f.mountedToId = patch.mountedToId; if (patch.group !== undefined) f.group = patch.group.slice(0, 40); if (patch.visible !== undefined) f.visible = patch.visible; if (patch.beamAngle !== undefined) f.beamAngle = bounded(patch.beamAngle, f.beamAngle, 4, 100); if (patch.beamCount !== undefined) f.beamCount = Math.round(bounded(patch.beamCount, f.beamCount, 1, 16)); });
  }
  updateFixtures(ids: string[], patch: Partial<StageFixture>): void { this.edit((l) => { l.fixtures.filter((f) => ids.includes(f.id)).forEach((f) => Object.assign(f, clone(patch))); }); }
  duplicateFixture(id: string): void { this.edit((l) => { const f = l.fixtures.find((x) => x.id === id); if (f) l.fixtures.push({ ...clone(f), id: `vf-${Date.now().toString(36)}`, name: `${f.name} copy`, position: this.snapPoint({ ...f.position, x: f.position.x + Math.max(.5, l.grid) }, l) }); }); }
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
      provenance: "manual",
    };
    this.edit((x) => x.objects.push(object));
    return clone(object);
  }
  updateObject(id: string, patch: Partial<Pick<StageObject, "name" | "position" | "rotation" | "size" | "visible" | "aimable" | "screen">>): void { this.edit((l) => { const o = l.objects.find((x) => x.id === id); if (!o) return; if (patch.screen !== undefined) o.screen = o.type === "screen" ? sanitiseScreen(patch.screen) : undefined; if (patch.name !== undefined) o.name = patch.name.slice(0, 80); if (patch.position) o.position = this.place(patch.position, o.size, l, o.id, o.position); if (patch.rotation) o.rotation = { x: bounded(patch.rotation.x, o.rotation.x, -360, 360), y: bounded(patch.rotation.y, o.rotation.y, -360, 360), z: bounded(patch.rotation.z, o.rotation.z, -360, 360) }; if (patch.size) { o.size = o.model ? { x: bounded(patch.size.x, o.size.x, .02, 200), y: bounded(patch.size.y, o.size.y, .02, 200), z: bounded(patch.size.z, o.size.z, .02, 50) } : { x: bounded(patch.size.x, o.size.x, .05, l.room.width), y: bounded(patch.size.y, o.size.y, .05, l.room.depth), z: bounded(patch.size.z, o.size.z, .05, l.room.height) }; o.dimensionSource = "user"; } if (patch.visible !== undefined) o.visible = patch.visible; if (patch.aimable !== undefined) o.aimable = patch.aimable; l.fixtures.filter((f) => f.targetObjectId === id).forEach((f) => { f.target = clone(o.position); }); }); }
  duplicateObject(id: string): void { this.edit((l) => { const o = l.objects.find((x) => x.id === id); if (o) l.objects.push({ ...clone(o), id: `so-${Date.now().toString(36)}`, name: `${o.name} copy`, position: this.snapPoint({ ...o.position, x: o.position.x + Math.max(.5, l.grid) }, l) }); }); }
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
    // Read-only access: cloning the whole venue (photo previews included) every frame is wasteful.
    const layout = this.layouts.find((x) => x.id === this.activeId) ?? this.layouts[0];
    const frame = this.listenSettings.on ? this.intel?.analysis.frame ?? null : null;
    const shown = layout.fixtures.filter((f) => f.visible !== false);
    return shown.map((f, slot) => {
      const tracked = f.targetObjectId ? layout.objects.find((o) => o.id === f.targetObjectId) : null;
      const resolved = { ...f, position: { ...f.position }, target: { ...(tracked ? tracked.position : f.target) } };
      const patched = f.fixtureId ? cfg.fixtures.find((x) => x.id === f.fixtureId) : null;
      const test = this.tests.get(f.id);
      if (test?.enabled) {
        const shape = test.laserShape && f.kind === "laser" ? { paths: test.laserShape.paths, shapeKnown: true, emitting: test.intensity > 0.015, scanDeg: SCAN_HALF_ANGLE_DEG, rotationDeg: 0, size: test.laserShape.size, source: "preview" as const } : undefined;
        return { ...resolved, brightness: test.intensity, colour: test.colour, pan: test.pan, tilt: test.tilt, strobe: test.strobe, gobo: test.gobo, zoom: test.zoom, status: "test", ...(shape ? { laser: shape } : {}) };
      }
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
      // LS5: a patched laser is drawn from its real DMX values (it has no intensity or RGB channel to read).
      const laserProfile = f.kind === "laser" ? builtinProfile(patched.defId) : undefined;
      if (laserProfile) {
        const d = decodeLaserDmx(laserProfile, values, patched.address);
        return { ...resolved, brightness: this.lighting.engine.isBlackout() ? 0 : d.brightness, colour: d.colour, pan: d.pan, tilt: d.tilt, strobe: 0, gobo: 0, zoom: d.zoom, status: "logical", laser: d.laser };
      }
      const index = (type: ChannelType) => mode?.channels.findIndex((x) => x.type === type) ?? -1;
      const value = (type: ChannelType) => { const i = index(type); return i < 0 ? 0 : (values[patched.address - 1 + i] ?? 0) / 255; };
      const brightness = index("intensity") >= 0 ? value("intensity") : Math.max(value("red"), value("green"), value("blue"));
      const hex = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0");
      const rgb = [value("red"), value("green"), value("blue")];
      let colour = Math.max(...rgb) > 0 ? `#${hex(rgb[0])}${hex(rgb[1])}${hex(rgb[2])}` : "#ffffff";
      if (Math.max(...rgb) <= 0) {
        // Colour-wheel fixtures: use the slot colour from the definition when it has one.
        const wi = index("colorWheel");
        if (wi >= 0) { const raw = values[patched.address - 1 + wi] ?? 0; const cap = mode?.channels[wi]?.capabilities?.find((c) => raw >= c.min && raw <= c.max); const slot = cap?.colour ?? (cap ? colourFromName(cap.name) : undefined); if (slot) colour = slot; }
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
    const physical = new Set(this.lighting.getConfig().fixtures.map((x) => x.id)); l.fixtures.forEach((f) => { if (f.fixtureId && !physical.has(f.fixtureId)) { f.fixtureId = null; f.unresolvedPatch = true; } });
    this.layouts.push(l); this.activeId = l.id; this.save(); this.changed(false); return clone(l);
  }

  private snapPoint(p: StagePoint, l: VenueLayout, previous?: StagePoint): StagePoint { const g = Math.max(.01, l.grid); const free = this.snapSuspended || !(l.snap ?? DEFAULT_SNAP).grid; const snap = (n: number, was = NaN) => free || Math.abs(n - was) <= .001 ? n : Math.round(n / g) * g; return { x: bounded(snap(p.x, previous?.x), 0, -l.room.width / 2, l.room.width / 2), y: bounded(snap(p.y, previous?.y), 0, -l.room.depth / 2, l.room.depth / 2), z: bounded(snap(p.z, previous?.z), 0, 0, l.room.height) }; }
  private edit(fn: (l: VenueLayout) => void): void { const before = this.active(); const after = clone(before); fn(after); after.updatedAt = Date.now(); if (!this.coalescing) this.undoStack.push(before); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack = []; this.replace(after); }
  private replace(l: VenueLayout): void { this.layouts = this.layouts.map((x) => x.id === l.id ? clone(l) : x); this.save(); this.changed(false); }
  private changed(save = true): void { if (save) this.save(); this.emit("change", undefined); }
  private place(p: StagePoint, size: StagePoint, l: VenueLayout, excludeId: string, previous?: StagePoint): StagePoint {
    if (this.snapSuspended) return { x: bounded(p.x, 0, -l.room.width / 2, l.room.width / 2), y: bounded(p.y, 0, -l.room.depth / 2, l.room.depth / 2), z: bounded(p.z, 0, 0, l.room.height) };
    return snapPosition(p, size, l, excludeId, undefined, previous).point;
  }
  private save(): void {
    try { localStorage.setItem(this.keys.layouts, JSON.stringify({ version: 2, layouts: this.layouts, activeId: this.activeId })); this.storageError = null; }
    catch { this.storageError = "This venue could not be saved: local storage is full. Export a stage package, then remove unused venues or reference photos."; }
  }
  private loadLibrary(): void { try { const value = JSON.parse(localStorage.getItem(this.keys.library) ?? "null") as { items?: StageLibraryItem[] } | null; this.library = Array.isArray(value?.items) ? value!.items.filter((i) => i?.schemaVersion === 1 && i.model?.assetId) : []; } catch { this.library = []; } }
  private saveLibrary(): void { try { localStorage.setItem(this.keys.library, JSON.stringify({ version: 1, items: this.library })); } catch { /* storage is optional */ } }
  private load(): void { try { const r = JSON.parse(localStorage.getItem(this.keys.layouts) ?? "null") as { version?: number; layouts?: unknown[]; activeId?: string } | null; if (Array.isArray(r?.layouts)) { this.layouts = r.layouts.map(migrateLayout).filter((x): x is VenueLayout => !!x); this.activeId = r.activeId ?? ""; } } catch { /* retain defaults */ } }
  private saveRigs(): void { try { localStorage.setItem(this.keys.rigs, JSON.stringify({ version: 1, rigs: this.rigs })); } catch { /* storage is optional */ } }
  private loadRigs(): void { try { const value = JSON.parse(localStorage.getItem(this.keys.rigs) ?? "null") as { rigs?: SavedStageRig[] } | null; this.rigs = Array.isArray(value?.rigs) ? value!.rigs.filter((r) => r?.schemaVersion === 1 && Array.isArray(r.objects) && Array.isArray(r.fixtures)) : []; } catch { this.rigs = []; } }
  private async migrateCaptureAssets(): Promise<void> { let changed = false; for (const layout of this.layouts) { const photo = layout.capture?.sourcePhoto; if (photo?.dataUrl && !photo.assetId) { const migrated = await migrateLegacyStageImage(photo); if (migrated.assetId) { layout.capture!.sourcePhoto = migrated; changed = true; } } } if (changed) { this.save(); this.changed(false); } }
}

const FIXTURE_SIZE: StagePoint = { x: .5, y: .5, z: .4 };
const samePose = (a: { position: StagePoint; target: StagePoint; fieldOfView?: number }, b: { position: StagePoint; target: StagePoint; fieldOfView?: number }) =>
  [a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z, a.target.x - b.target.x, a.target.y - b.target.y, a.target.z - b.target.z, (a.fieldOfView ?? 0) - (b.fieldOfView ?? a.fieldOfView ?? 0)].every((d) => Math.abs(d) < 1e-4);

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
  if (layout.shell?.stage !== false) consider(stageBounds);
  layout.objects.filter((object) => object.id !== exclude.objectId && object.visible !== false && object.type !== "marker" && object.type !== "zone" && object.type !== "ceiling" && !isSurroundings(object)).forEach((object) => consider(objectBounds(object)));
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

const defaultObjectSize = (type: StageObjectType): StagePoint => type === "truss" ? { x: 8, y: .35, z: .35 } : type === "vertical-truss" ? { x: .35, y: .35, z: 4 } : type === "screen" ? { x: 6, y: .15, z: 3.5 } : type === "platform" ? { x: 4, y: 3, z: .5 } : type === "speaker" ? { x: .7, y: .65, z: 1.8 } : type === "piano" ? { x: 2, y: 1.4, z: 1.1 } : type === "drums" ? { x: 2.2, y: 1.8, z: 1.4 } : type === "table" ? { x: 1.8, y: .8, z: .8 } : type === "keyboard" ? { x: 1.35, y: .45, z: 1.05 } : type === "booth" ? { x: 2.4, y: .8, z: 1.05 } : type === "lectern" ? { x: .65, y: .5, z: 1.2 } : type === "chair" ? { x: .55, y: .55, z: .9 } : type === "stand" ? { x: 1.5, y: 1.2, z: 2.4 } : type === "marker" ? { x: .7, y: .7, z: .08 } : type === "wall" ? { x: 4, y: .15, z: 3 } : type === "ceiling" ? { x: 6, y: 6, z: .05 } : type === "door" ? { x: .9, y: .1, z: 2.1 } : type === "window" ? { x: 1.2, y: .1, z: 1.2 } : type === "column" ? { x: .35, y: .35, z: 3 } : type === "zone" ? { x: 4, y: 3, z: .02 } : { x: .7, y: .7, z: 1.8 };

const sanitiseListenKeepOn = (v: StageListenSettings): StageListenSettings => ({ ...sanitiseListen(v), on: !!v.on });
