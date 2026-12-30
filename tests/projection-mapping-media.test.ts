import { describe, expect, it } from "vitest";
import { DEMOS } from "../src/mapping/demos";
import {
  bend, bounds, corners, defaultPoints, fitFactors, fromMesh, homography, makeSurface, meshPoint, outline, pinPoints, project2d, rectPoints,
  sanitiseProject, selfIntersects, surfaceMesh, toMesh, MAX_MESH,
} from "../src/mapping/model";
import { playbackKind, signature } from "../src/mapping/media";
import { MappingStore } from "../src/mapping/store";
import { ProgramFeed } from "../src/unified/programFeed";

const rect = () => makeSurface("rect", rectPoints(0.2, 0.2, 0.4, 0.4), "r");
const store = () => { const m = new Map<string, string>(); const s = new MappingStore({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }); s.newProject(); return s; };

describe("warp grids", () => {
  it("keeps the shape when a surface becomes a grid, changes density, and goes back", () => {
    const g = toMesh(rect(), 3, 2);
    expect(g.points).toHaveLength(12);
    expect(bounds(g.points)).toEqual(bounds(rect().points));
    expect(corners(g)).toEqual(rect().points);
    const denser = toMesh(g, 6, 5);
    expect(denser.points).toHaveLength(42);
    expect(bounds(denser.points).w).toBeCloseTo(0.4);
    expect(fromMesh(denser).points).toEqual(corners(denser));
    expect(toMesh(rect(), 99, 0).mesh).toMatchObject({ cols: MAX_MESH, rows: 1 });
  });
  it("starts from the perspective of the four corners", () => {
    const quad = { ...rect(), points: [{ x: 0.4, y: 0.2 }, { x: 0.6, y: 0.2 }, { x: 0.9, y: 0.8 }, { x: 0.1, y: 0.8 }] };
    const g = toMesh(quad, 2, 2);
    expect(g.points[4]!.x).toBeCloseTo(0.5); // the centre sits where the diagonals cross, not halfway down
    expect(g.points[4]!.y).toBeCloseTo(0.32);
    const h = homography(quad.points);
    expect(project2d(h, 1, 1).x).toBeCloseTo(0.9);
    expect(project2d(h, 0, 1).y).toBeCloseTo(0.8);
  });
  it("passes a smooth curve through its control points and bends the outline", () => {
    const g = bend(toMesh(rect(), 4, 4), "bulge-y", 0.4);
    expect(g.points[2]!.y).toBeLessThan(0.2);
    for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) {
      const p = meshPoint(g.points, g.mesh!, i / 4, j / 4);
      expect(p.x).toBeCloseTo(g.points[j * 5 + i]!.x);
      expect(p.y).toBeCloseTo(g.points[j * 5 + i]!.y);
    }
    expect(Math.min(...outline(g).map((p) => p.y))).toBeLessThan(0.2);
    const mesh = surfaceMesh(g);
    expect(mesh.indices.length).toBe(32 * 32 * 6);
    expect(Math.max(...mesh.indices)).toBeLessThan(mesh.vertices.length);
  });
});

describe("picture placement", () => {
  it("fills, fits and zooms by aspect ratio", () => {
    expect(fitFactors(16 / 9, 1, "stretch", 1)).toEqual([1, 1]);
    const [fx, fy] = fitFactors(2, 1, "fill", 1);
    expect([fx, fy]).toEqual([0.5, 1]); // a wide picture in a square: half its width shows
    expect(fitFactors(2, 1, "fit", 1)).toEqual([1, 2]); // letterboxed
    expect(fitFactors(1, 1, "fill", 2)).toEqual([0.5, 0.5]);
  });
  it("pins triangle corners so moving one stretches the picture", () => {
    const points = defaultPoints("triangle");
    const s = { ...makeSurface("triangle", points, "t"), pins: pinPoints(points) };
    const moved = { ...s, points: [{ x: 0.9, y: 0.1 }, points[1]!, points[2]!] };
    expect(surfaceMesh(moved).vertices[0]).toMatchObject({ x: 0.9, y: 0.1, u: 0.5, v: 0 });
    expect(selfIntersects([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 0 }, { x: 0, y: 1 }])).toBe(true);
    expect(selfIntersects(rect().points)).toBe(false);
  });
  it("loads a PM1-P project, turning its crop into an input region", () => {
    const old = { v: 1, id: "p", name: "old", output: { width: 1920, height: 1080 }, brightness: 1, surfaces: [{ id: "a", name: "a", kind: "rect", points: rectPoints(0, 0, 1, 1), source: { type: "grid", crop: { x: 0.5, y: 0, w: 0.5, h: 1 } } }] };
    const p = sanitiseProject(old)!;
    expect(p.surfaces[0]!.source.input).toEqual(rectPoints(0.5, 0, 0.5, 1));
    expect(p.surfaces[0]).toMatchObject({ mesh: null, pins: null, group: null });
    expect(p.reference).toBeNull();
  });
  it("discards inconsistent grids and unsafe media references", () => {
    const p = sanitiseProject({ v: 1, surfaces: [{ points: defaultPoints("rect"), mesh: { cols: 5, rows: 5 }, source: { type: "media", assetId: "../../secret" } }], reference: { assetId: "a/b" } })!;
    expect(p.surfaces[0]!.mesh).toBeNull();
    expect(p.surfaces[0]!.source.assetId).toBeNull();
    expect(p.reference).toBeNull();
  });
  it("round-trips every demonstration, including grids, groups and pins", () => {
    expect(DEMOS.map((d) => d.id)).toEqual(expect.arrayContaining(["geometric", "curved", "windows", "mixed", "facade", "cubes"]));
    for (const d of DEMOS) { const p = d.build(); expect(sanitiseProject(JSON.parse(JSON.stringify(p)))).toEqual(p); }
  });
});

describe("editing several surfaces", () => {
  const three = () => {
    const s = store();
    for (const [x, y] of [[0.1, 0.1], [0.3, 0.3], [0.7, 0.5]] as const) s.add(makeSurface("rect", rectPoints(x, y, 0.1, 0.1), `s${x}`));
    s.select(s.getState().project.surfaces.map((v) => v.id));
    return s;
  };
  const xs = (s: MappingStore) => s.getState().project.surfaces.map((v) => +bounds(v.points).x.toFixed(4));
  it("aligns and spaces in one undo step", () => {
    const s = three();
    s.align("left"); expect(xs(s)).toEqual([0.1, 0.1, 0.1]);
    s.undo(); expect(xs(s)).toEqual([0.1, 0.3, 0.7]);
    s.align("spread-x"); expect(xs(s)).toEqual([0.1, 0.4, 0.7]);
  });
  it("groups, moves a group as one when aligning, and gives pasted copies their own group", () => {
    const s = three(); const [a, b, c] = s.getState().project.surfaces;
    s.select([a!.id, b!.id]); s.group();
    expect(s.groupOf(a!.id)).toEqual([a!.id, b!.id]);
    s.select([a!.id, b!.id, c!.id]); s.align("right");
    expect(xs(s)).toEqual([0.5, 0.7, 0.7]); // the pair keeps its spacing
    s.select([a!.id, b!.id]); s.copy(); s.paste();
    const all = s.getState().project.surfaces;
    expect(all).toHaveLength(5);
    expect(all[3]!.group).toBe(all[4]!.group);
    expect(all[3]!.group).not.toBe(all[0]!.group);
    s.select([a!.id]); s.ungroup(); expect(s.groupOf(a!.id)).toEqual([a!.id]);
  });
});

describe("media and VDJ plumbing", () => {
  it("shares a decoder only when playback settings match", () => {
    const base = rect().source;
    expect(signature(base)).toBe(signature({ ...base, input: rectPoints(0, 0, 0.5, 0.5), flipX: true }));
    expect(signature(base)).not.toBe(signature({ ...base, speed: 2 }));
    expect(playbackKind({ kind: "image", ext: ".gif" })).toBe("gif");
    expect(playbackKind({ kind: "image", ext: ".png" })).toBe("image");
    expect(playbackKind({ kind: "video", ext: ".mp4" })).toBe("video");
  });
  it("raises the Program feed quality only while asked", () => {
    let now = 0; const drawn: number[] = [];
    const feed = new ProgramFeed(15, 480, () => now);
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (_i: unknown, _x: number, _y: number, w: number) => drawn.push(w) }) };
    Object.assign(feed, { canvas });
    let frame: ((f: unknown) => void) | null = null;
    feed.attach((fn) => { frame = fn as (f: unknown) => void; return () => { /* nothing */ }; });
    const plain = feed.retain(), sharp = feed.retain({ maxW: 960, maxFps: 30 });
    now = 100; frame!({ width: 1280, height: 720 });
    now = 140; frame!({ width: 1280, height: 720 }); // 40 ms later: allowed at 30 fps only
    sharp(); now = 180; frame!({ width: 1280, height: 720 }); now = 300; frame!({ width: 1280, height: 720 });
    plain();
    expect(drawn).toEqual([960, 960, 480]);
  });
});
