import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { VirtualStage } from "../src/lighting/stage/VirtualStage";
import { stageTemplate } from "../src/lighting/stage/templates";
import { projectStagePoint, unprojectStagePoint } from "../src/lighting/stage/projection";
import { PixelStudio } from "../src/lighting/pixel/PixelStudio";
import { LightingAcademy } from "../src/lighting/training/LightingAcademy";
import { importAnnotations, validateMusicalEvents } from "../src/lighting/validation/MusicalEventValidator";
import { MasterRecorder } from "../src/recording/MasterRecorder";
import type { MixRecordingBridge, MixRecordingEntry } from "../src/recording/types";
import type { WebAudioEngine } from "../src/audio/WebAudioEngine";

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}

beforeEach(() => Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true }));

describe("L6 virtual stage", () => {
  let rig: LightingRig;
  beforeEach(async () => { rig = await createLightingRig(); });
  it("keeps virtual placement separate from the physical fixture patch and supports undo/import", () => {
    const stage = new VirtualStage(rig.svc); const before = JSON.stringify(rig.svc.getConfig().fixtures);
    const f = stage.addFixture("par1"); stage.updateFixture(f.id, { position: { x: 1.1, y: 2.2, z: 2 } });
    expect(stage.active().fixtures.find((fixture) => fixture.id === f.id)?.position.x).toBe(1);
    stage.undo(); expect(stage.active().fixtures.find((fixture) => fixture.id === f.id)?.position.x).toBe(0);
    const imported = stage.importLayout(stage.exportLayout());
    expect(imported.id).not.toBe(stage.list()[0].id);
    expect(JSON.stringify(rig.svc.getConfig().fixtures)).toBe(before);
    expect(rig.svc.isArmed()).toBe(false);
  });
  it("visualises the existing logical DMX state without claiming physical feedback", () => {
    const stage = new VirtualStage(rig.svc); const fixture = stage.addFixture("par1");
    rig.svc.engine.setChannel("desk", 1, 1, 255); rig.svc.engine.setChannel("desk", 1, 4, 255);
    expect(stage.renderState().find((value) => value.id === fixture.id)).toMatchObject({ colour: "#ff0000", brightness: 1, status: "logical" });
  });
  it("creates a stage from rig fixtures and adds more to a running stage without touching the patch", () => {
    const stage = new VirtualStage(rig.svc); const patch = JSON.stringify(rig.svc.getConfig().fixtures);
    const made = stage.createFromPatched(["par1", "nope"], "Rig demo");
    expect(made?.name).toBe("Rig demo"); expect(stage.active().id).toBe(made!.id);
    expect(stage.active().fixtures.map((f) => f.fixtureId)).toEqual(["par1"]);
    expect(stage.addPatchedToActive(["par1"])).toBe(0);
    expect(stage.createFromPatched(["nope"])).toBeNull();
    expect(JSON.stringify(rig.svc.getConfig().fixtures)).toBe(patch); expect(rig.svc.isArmed()).toBe(false);
  });
  it("keeps virtual beam testing completely outside DMX and output arming", () => {
    const stage = new VirtualStage(rig.svc); const fixture = stage.addFixture("par1");
    const before = Array.from(rig.svc.engine.compute(1)); const patch = JSON.stringify(rig.svc.getConfig().fixtures);
    stage.setTestLook(fixture.id, { enabled: true, intensity: .83, colour: "#ff31c8", pan: .7, tilt: .2 });
    expect(stage.renderState().find((value) => value.id === fixture.id)).toMatchObject({ status: "test", brightness: .83, colour: "#ff31c8" });
    expect(Array.from(rig.svc.engine.compute(1))).toEqual(before); expect(JSON.stringify(rig.svc.getConfig().fixtures)).toBe(patch); expect(rig.svc.isArmed()).toBe(false);
  });
  it("migrates v1 layouts with safe beam and aim defaults", () => {
    const old = stageTemplate("Small party") as any; old.version = 1;
    old.fixtures.forEach((fixture: any) => { delete fixture.kind; delete fixture.mount; delete fixture.target; delete fixture.beamAngle; delete fixture.beamCount; delete fixture.colourMixing; });
    const imported = new VirtualStage(rig.svc).importLayout(JSON.stringify(old));
    expect(imported.version).toBe(2); expect(imported.fixtures[0]).toMatchObject({ kind: "par", mount: "custom", target: { x: 0, y: 0, z: .2 }, beamCount: 1 });
  });
  it("venue templates contain visibly different scenery and virtual fixture rigs", () => {
    const bedroom = stageTemplate("Bedroom DJ setup"); const festival = stageTemplate("Festival stage"); const empty = stageTemplate("Empty custom venue");
    expect(bedroom.fixtures).toHaveLength(2); expect(festival.fixtures).toHaveLength(16); expect(empty.fixtures).toHaveLength(0);
    expect(festival.stage).not.toEqual(bedroom.stage); expect(festival.objects.length).toBeGreaterThan(bedroom.objects.length);
    expect(festival.fixtures.every((fixture) => fixture.fixtureId === null)).toBe(true);
  });
  it("adds editable scene objects and keeps named fixture targets attached while objects move", () => {
    const stage = new VirtualStage(rig.svc); const singer = stage.addObject("singer", "Lead singer"); const fixture = stage.addFixture(null, "Follow spot", "spot", { kind: "moving-head" });
    stage.updateFixture(fixture.id, { targetObjectId: singer.id, target: singer.position });
    stage.updateObject(singer.id, { position: { x: 2, y: 1, z: 1.5 } });
    expect(stage.renderState().find((x) => x.id === fixture.id)?.target).toEqual({ x: 2, y: 1, z: 1.5 });
    expect(stage.active().objects.find((x) => x.id === singer.id)).toMatchObject({ type: "singer", aimable: true, visible: true });
  });
  it("places newly added scene objects above raised stages where they are immediately visible", () => {
    const stage = new VirtualStage(rig.svc); stage.create("Festival stage");
    const layout = stage.active();
    const singer = stage.addObject("singer", "New singer");
    const table = stage.addObject("table", "New table");
    const screen = stage.addObject("screen", "New screen");
    const truss = stage.addObject("truss", "New truss");
    const singerScale = singer.size.z / 1.8;
    expect(singer.position.z - .7 * singerScale).toBeCloseTo(layout.stage.height, 5);
    expect(table.position.z - table.size.z / 2).toBeCloseTo(layout.stage.height, 5);
    expect(screen.position.z - screen.size.z / 2).toBeCloseTo(layout.stage.height, 5);
    expect(truss.position.z).toBeGreaterThan(layout.stage.height);
    expect(stage.active().objects).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: singer.id, visible: true }),
      expect.objectContaining({ id: table.id, visible: true }),
    ]));
  });
  it("adds a floor-standing vertical truss and persists bounded object rotations", () => {
    const stage = new VirtualStage(rig.svc); stage.create("Festival stage"); const layout = stage.active();
    const truss = stage.addObject("vertical-truss", "Stage-left tower");
    expect(truss.size).toEqual({ x: .35, y: .35, z: 4 });
    expect(truss.position.z - truss.size.z / 2).toBeCloseTo(layout.stage.height, 5);
    stage.updateObject(truss.id, { rotation: { x: 15, y: 90, z: 720 } });
    expect(stage.active().objects.find((object) => object.id === truss.id)?.rotation).toEqual({ x: 15, y: 90, z: 360 });
    stage.undo();
    expect(stage.active().objects.find((object) => object.id === truss.id)?.rotation).toEqual({ x: 0, y: 0, z: 0 });
  });
  it("drops floating fixtures and objects onto the venue floor without changing their X/Y position", () => {
    const stage = new VirtualStage(rig.svc); const singer = stage.addObject("singer", "Floating singer"); const fixture = stage.addFixture(null, "Floating light");
    stage.updateObject(singer.id, { position: { x: 2, y: -1, z: 4 } }); stage.updateFixture(fixture.id, { position: { x: -2, y: 1, z: 4 } });
    stage.dropObjectToFloor(singer.id); stage.dropFixtureToFloor(fixture.id);
    const droppedSinger = stage.active().objects.find((object) => object.id === singer.id); const droppedFixture = stage.active().fixtures.find((value) => value.id === fixture.id);
    expect(droppedSinger?.position).toEqual({ x: 2, y: -1, z: .7 });
    expect(droppedFixture?.position).toEqual({ x: -2, y: 1, z: .65 });
  });
  it("drops onto the highest overlapping stage or scene object instead of passing through it", () => {
    const stage = new VirtualStage(rig.svc); stage.create("Festival stage"); const layout = stage.active(); const stageY = layout.room.depth * .27;
    const singer = stage.addObject("singer", "Singer above stage"); stage.updateObject(singer.id, { position: { x: 6, y: stageY, z: 8 } }); stage.dropObjectToFloor(singer.id);
    expect(stage.active().objects.find((object) => object.id === singer.id)?.position.z).toBeCloseTo(layout.stage.height + .7, 5);
    const table = stage.addObject("table", "Table on stage"); stage.updateObject(table.id, { position: { x: -6, y: stageY, z: 7 } }); stage.dropObjectToFloor(table.id);
    const speaker = stage.addObject("speaker", "Speaker above table"); stage.updateObject(speaker.id, { position: { x: -6, y: stageY, z: 9 } }); stage.dropObjectToFloor(speaker.id);
    const droppedTable = stage.active().objects.find((object) => object.id === table.id)!; const droppedSpeaker = stage.active().objects.find((object) => object.id === speaker.id)!;
    expect(droppedTable.position.z - droppedTable.size.z / 2).toBeCloseTo(layout.stage.height, 5);
    expect(droppedSpeaker.position.z - droppedSpeaker.size.z / 2).toBeCloseTo(droppedTable.position.z + droppedTable.size.z / 2, 5);
  });
  it("applies virtual environment presets without changing patching or output arming", () => {
    const stage = new VirtualStage(rig.svc); const patch = JSON.stringify(rig.svc.getConfig().fixtures);
    stage.applyEnvironmentPreset("performance");
    expect(stage.active()).toMatchObject({ environmentPreset: "performance", houseLights: false, gridVisible: false, beamVisibility: 1.55 });
    expect(JSON.stringify(rig.svc.getConfig().fixtures)).toBe(patch); expect(rig.svc.isArmed()).toBe(false);
  });
  it("maps pointer movement back into stage coordinates for every view", () => {
    const layout = stageTemplate("Small party"); const original = { x: 2, y: 1, z: 2 };
    for (const view of ["top", "front", "side", "perspective"] as const) {
      const screen = projectStagePoint(view, original, layout); const moved = unprojectStagePoint(view, screen.left / 100, screen.top / 100, original, layout);
      expect(moved.x).toBeCloseTo(original.x, 5); expect(moved.y).toBeCloseTo(original.y, 5); expect(moved.z).toBeCloseTo(original.z, 5);
    }
  });
});

describe("L6 pixel studio and ownership", () => {
  it("edits, transforms, persists and restores the normal display explicitly", () => {
    const sent: { frame: string[] | null; owner: string }[] = []; const pixels = new PixelStudio((frame, owner) => sent.push({ frame, owner }));
    pixels.setOwner("editor"); pixels.setPixel(0, "#ff0000"); pixels.transform("right");
    expect(pixels.snapshot().frame[1]).toBe("#ff0000"); pixels.undoEdit(); expect(pixels.snapshot().frame[0]).toBe("#ff0000");
    const art = pixels.saveArtwork("Logo"); expect(art.pixels).toHaveLength(64); expect(new PixelStudio().snapshot().artwork[0].name).toBe("Logo");
    pixels.setOwner("off"); expect(sent.at(-1)).toEqual({ frame: null, owner: "off" });
  });
  it("bounds animation frames and produces shared-analysis reactive frames", () => {
    const pixels = new PixelStudio(); const a = pixels.createAnimation("Long"); a.frames = Array.from({ length: 300 }, () => ({ pixels: Array(64).fill("#ffffff"), durationMs: 1, brightness: 2, transition: "cut" as const })); pixels.updateAnimation(a);
    expect(pixels.snapshot().animations[0].frames).toHaveLength(256);
    pixels.reactive("spectrum", [1, .5, 0, 0, 0, 0, 0, 0]); expect(pixels.snapshot().frame.filter((x) => x !== "#000000").length).toBe(12);
  });
});

describe("L6 training and real-music validation tooling", () => {
  it("tracks virtual lesson attempts and completion locally", () => {
    const academy = new LightingAcademy(); academy.begin("dmx"); academy.complete("dmx");
    expect(academy.snapshot()).toMatchObject({ completed: ["dmx"], attempts: { dmx: 1 } });
    expect(academy.lessons().every((x) => x.virtualOnly)).toBe(true);
  });
  it("imports manual annotations and reports precision, recall and timing error", () => {
    const annotations = importAnnotations('[{"type":"build","at":10,"genre":"house"},{"type":"drop","at":20}]');
    const report = validateMusicalEvents(annotations, [{ type: "build", at: 11, confidence: .8 }, { type: "drop", at: 30, confidence: .9 }, { type: "recovery", at: 40, confidence: .5 }], 3);
    expect(report).toMatchObject({ truePositives: 1, falsePositives: 2, missed: 1, precision: 1 / 3, recall: .5, meanTimingError: 1 });
  });
});

describe("L6 master recording", () => {
  it("streams PCM asynchronously and exposes a sample-clock mapping for combined sessions", async () => {
    let capture: ((data: Float32Array, firstFrame: number) => void) | null = null; let now = 100;
    const audio = { getStatus: () => ({ sampleRate: 48000 }), startMasterCapture: (cb: typeof capture) => { capture = cb; }, pauseMasterCapture: vi.fn(), resumeMasterCapture: vi.fn(), stopMasterCapture: vi.fn(async () => undefined) } as unknown as WebAudioEngine;
    const chunks: { frames: number; data: ArrayBuffer }[] = [];
    const entry: MixRecordingEntry = { id: "mix-1", name: "Test", path: "C:/Test.wav", createdAt: 1, durationMs: 10, sampleRate: 48000, channels: 2, format: "wav", bytes: 48, peak: .5, droppedSamples: 0 };
    const bridge: MixRecordingBridge = { start: vi.fn(async () => ({ id: "mix-1", path: "partial", destination: "Recordings", availableBytes: 1e9 })), chunk: (_id, data, frames) => chunks.push({ data, frames }), status: vi.fn(async () => ({ bufferedBytes: 0, droppedSamples: 0, error: null, availableBytes: 1e9 })), stop: vi.fn(async () => entry), list: vi.fn(async () => []), remove: vi.fn(async () => true), reveal: vi.fn(async () => undefined) };
    const recorder = new MasterRecorder(audio, bridge, () => now); expect(await recorder.start("Test")).toBeNull();
    capture!(new Float32Array([.5, -.5, 1, -1]), 9600); expect(recorder.audioClock()).toEqual({ recordingId: "mix-1", fileFrame: 2, contextFrame: 9602, sampleRate: 48000 });
    expect(chunks[0].frames).toBe(2); expect(new Int16Array(chunks[0].data)).toEqual(new Int16Array([16384, -16384, 32767, -32768]));
    now = 110; expect(await recorder.stop()).toMatchObject({ id: "mix-1" });
  });
});
