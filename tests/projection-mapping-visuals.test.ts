import { describe, expect, it } from "vitest";
import { VdjStudio, type StudioDeps } from "../src/vdj/studio/VdjStudio";
import { defaultSource, makeSurface, sanitiseProject, newProject, rectPoints } from "../src/mapping/model";

function studio(store: { value: string | null }) {
  const deps: StudioDeps = {
    audio: { start: () => {}, stop: () => {}, setSource: () => {}, on: () => () => {}, latest: () => null, stats: () => ({ updateHz: 0 }) },
    audioHealth: () => null, store: { get: () => store.value, set: (v) => { store.value = v; } },
    createRenderer: async () => ({ init() {}, resize() {}, render() {}, dispose() {} }),
    now: () => 1000, raf: () => 1, caf: () => {}, log: () => {}, session: "t",
  };
  return new VdjStudio(deps);
}

describe("VDJ visuals in mapping shapes", () => {
  it("offers factory looks and saved presets without touching the Program", async () => {
    const store = { value: null as string | null };
    const s = studio(store);
    const factory = s.visualChoices().factory[0]!.items[0]!;
    const look = s.lookFor(factory.id);
    expect(look.ok).toBe(true);
    await s.attach({} as HTMLCanvasElement);
    expect(s.saveCurrentAsVariant("My look").ok).toBe(true);
    s.detach();
    const saved = s.visualChoices().saved;
    expect(saved.map((v) => v.name)).toEqual(["My look"]);
    const before = store.value;
    expect(s.lookFor(saved[0]!.id).ok).toBe(true);
    expect(store.value).toBe(before);
    expect(s.lookFor("user.999").ok).toBe(false);
  });

  it("keeps the chosen visual when a project is saved and loaded", () => {
    const p = newProject();
    const source = { ...defaultSource("vdj"), visual: "user.1" };
    const bad = { ...defaultSource("vdj"), visual: "not <ok>" };
    p.surfaces = [makeSurface("rect", rectPoints(0, 0, 0.5, 0.5), "A", source), makeSurface("rect", rectPoints(0.5, 0, 0.5, 0.5), "B", bad)];
    const back = sanitiseProject(JSON.parse(JSON.stringify(p)))!;
    expect(back.surfaces.map((x) => x.source.visual)).toEqual(["user.1", undefined]);
  });
});
