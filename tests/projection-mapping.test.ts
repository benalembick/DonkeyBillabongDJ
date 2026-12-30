import { describe, expect, it } from "vitest";
import { DEMOS } from "../src/mapping/demos";
import { bounds, defaultPoints, fitTo, hitTest, isConvex, makeSurface, rectPoints, rotate, sanitiseProject, surfaceMesh, triangulate, MAX_SURFACES } from "../src/mapping/model";
import { DRAFT_KEY, MappingStore, PROJECTS_KEY } from "../src/mapping/store";

const memory = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
const area = (pts: { x: number; y: number }[], idx: number[]) => {
  let a = 0;
  for (let i = 0; i < idx.length; i += 3) { const p = pts[idx[i]!]!, q = pts[idx[i + 1]!]!, r = pts[idx[i + 2]!]!; a += Math.abs((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)) / 2; }
  return a;
};

describe("projection mapping geometry", () => {
  it("triangulates concave outlines of either winding without covering the notch", () => {
    const l = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.5, y: 1 }, { x: 0, y: 1 }];
    expect(area(l, triangulate(l))).toBeCloseTo(0.75);
    const r = [...l].reverse();
    expect(area(r, triangulate(r))).toBeCloseTo(0.75);
    expect(isConvex(l)).toBe(false);
  });
  it("terminates on a self-intersecting outline", () => {
    expect(() => triangulate([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 0.2, y: 0.5 }])).not.toThrow();
  });
  it("gives a trapezoid perspective weights and a rectangle none", () => {
    const rect = surfaceMesh({ points: rectPoints(0.1, 0.1, 0.5, 0.5) });
    expect(rect.perspective).toBe(true);
    for (const v of rect.vertices) expect(v.q).toBeCloseTo(2);
    const trap = surfaceMesh({ points: [{ x: 0.4, y: 0.2 }, { x: 0.6, y: 0.2 }, { x: 0.9, y: 0.8 }, { x: 0.1, y: 0.8 }] });
    expect(trap.vertices[3]!.q).toBeGreaterThan(trap.vertices[0]!.q); // the wider, "nearer" edge carries more weight
    expect(trap.vertices[2]!.u / trap.vertices[2]!.q).toBeCloseTo(1);
    expect(trap.vertices[2]!.v / trap.vertices[2]!.q).toBeCloseTo(1);
  });
  it("maps other shapes across their bounding box", () => {
    const m = surfaceMesh({ points: defaultPoints("triangle") });
    expect(m.perspective).toBe(false);
    expect(m.indices).toHaveLength(3);
    expect(m.vertices[0]!.u).toBeCloseTo(0.5);
  });
  it("resizes, rotates and hit-tests", () => {
    const p = rectPoints(0.25, 0.25, 0.25, 0.25);
    expect(bounds(fitTo(p, { x: 0, y: 0, w: 0.5, h: 1 }))).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    const out = { width: 1920, height: 1080 };
    const turned = bounds(rotate(p, Math.PI / 2, out));
    expect(turned.w * out.width).toBeCloseTo(0.25 * out.height); // pixel size is preserved, not normalised size
    expect(turned.h * out.height).toBeCloseTo(0.25 * out.width);
    const a = makeSurface("rect", p, "below"), b = makeSurface("rect", p, "above");
    expect(hitTest({ x: 0.3, y: 0.3 }, [a, b])?.name).toBe("above");
    expect(hitTest({ x: 0.3, y: 0.3 }, [a, { ...b, visible: false }])?.name).toBe("below");
    expect(hitTest({ x: 0.9, y: 0.9 }, [a, b])).toBeNull();
  });
});

describe("projection mapping documents", () => {
  it("builds every demonstration as a valid, independent project", () => {
    expect(DEMOS.length).toBeGreaterThanOrEqual(5);
    for (const d of DEMOS) {
      const p = d.build();
      expect(p.surfaces.length).toBeGreaterThan(1);
      expect(new Set(p.surfaces.map((s) => s.id)).size).toBe(p.surfaces.length);
      expect(sanitiseProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
      for (const s of p.surfaces) expect(surfaceMesh(s).indices.length).toBeGreaterThanOrEqual(3);
      expect(d.build().id).not.toBe(p.id);
    }
  });
  it("rejects nonsense and limits hostile input", () => {
    expect(sanitiseProject(null)).toBeNull();
    expect(sanitiseProject({ v: 2, surfaces: [] })).toBeNull();
    const bad = sanitiseProject({ v: 1, output: { width: 1e9 }, surfaces: [{ points: [{ x: 0, y: 0 }] }, ...Array(200).fill({ points: defaultPoints("rect"), source: { type: "exe", color: "url(x)", speed: 99 } })] })!;
    expect(bad.output.width).toBe(3840);
    expect(bad.surfaces.length).toBeLessThanOrEqual(MAX_SURFACES);
    expect(bad.surfaces[0]!.source).toMatchObject({ type: "grid", color: "#2d8cff", speed: 4 });
  });
});

describe("projection mapping store", () => {
  const surface = (name = "a") => makeSurface("rect", defaultPoints("rect"), name);
  const fresh = () => { const kv = memory(); const s = new MappingStore(kv); s.newProject(); return { kv, s }; };

  it("undoes and redoes, treating a drag as one step", () => {
    const { s } = fresh();
    s.add(surface());
    const before = s.getState().project.surfaces[0]!.points;
    s.begin(); for (let i = 0; i < 20; i++) s.nudge(1, 0); s.end();
    expect(s.getState().project.surfaces[0]!.points).not.toEqual(before);
    s.undo();
    expect(s.getState().project.surfaces[0]!.points).toEqual(before);
    s.redo();
    expect(s.getState().project.surfaces[0]!.points[0]!.x).toBeCloseTo(before[0]!.x + 20 / 1920);
  });
  it("leaves locked surfaces alone, reorders and duplicates", () => {
    const { s } = fresh();
    s.add(surface("a")); s.add(surface("b"));
    const [a, b] = s.getState().project.surfaces;
    s.update([a!.id], (v) => ({ ...v, locked: true }));
    s.select([a!.id, b!.id]);
    s.remove();
    expect(s.getState().project.surfaces.map((x) => x.name)).toEqual(["a"]);
    s.add(surface("c")); s.reorder(a!.id, 1);
    expect(s.getState().project.surfaces.map((x) => x.name)).toEqual(["c", "a"]);
    s.select([a!.id]); s.duplicate();
    expect(s.getState().project.surfaces.at(-1)).toMatchObject({ name: "a copy", locked: false });
  });
  it("saves, reloads, and recovers the draft", () => {
    const { kv, s } = fresh();
    s.add(surface("kept")); s.rename("Venue"); expect(s.save()).toBe(true);
    expect(s.getState().dirty).toBe(false);
    s.newProject();
    s.open(JSON.parse(kv.m.get(PROJECTS_KEY)!)[0].id);
    expect(s.getState().project.surfaces[0]!.name).toBe("kept");
    s.add(surface("unsaved")); s.flush();
    expect(kv.m.has(DRAFT_KEY)).toBe(true);
    const again = new MappingStore(kv);
    expect(again.getState().project.surfaces.map((x) => x.name)).toEqual(["kept", "unsaved"]);
    expect(again.getState()).toMatchObject({ dirty: true, blackout: false, frozen: false });
  });
  it("can undo opening a demo, and imports what it exports", () => {
    const { s } = fresh();
    s.add(surface("mine"));
    s.openDemo(DEMOS[1]!.id);
    s.undo();
    expect(s.getState().project.surfaces.map((x) => x.name)).toEqual(["mine"]);
    const json = s.exportJson();
    expect(s.importJson("{nope")).toBe(false);
    expect(s.importJson(json)).toBe(true);
    expect(s.getState().project.surfaces).toHaveLength(1);
  });
});
