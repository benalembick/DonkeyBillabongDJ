import { describe, expect, it } from "vitest";
import { alignDeltas, aabb, distributeDeltas, handlePoint, hitLayer, layerBox, marqueeLayers, pickLayer, resizeLayer, rotateTo, snapBox, transformMany, unionBox, type Box } from "../src/vdj/layers/geometry";
import { makeLayer, type Layer } from "../src/vdj/layers/types";

const A = 16 / 9;
const shape = (o: Record<string, unknown> = {}) => makeLayer("shape", { shape: "rect", w: 0.25, h: 0.25, ...o }) as Layer;

describe("canvas geometry", () => {
  it("places a centred shape at its anchor", () => {
    const b = layerBox(shape({ transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, anchor: "center" } }), A);
    expect(b.cx).toBeCloseTo(A / 2, 6); expect(b.cy).toBeCloseTo(0.5, 6); expect(b.w).toBeCloseTo(0.25 * A, 6); expect(b.h).toBeCloseTo(0.25, 6);
  });
  it("respects a top-left anchor with rotation", () => {
    const l = shape({ transform: { x: 0.1, y: 0.1, scale: 0.5, rotation: 90, anchor: "top-left" } });
    const b = layerBox(l, A);   // box 0.5A × 0.5; centre offset (0.25A, 0.25) rotated 90° = (-0.25, 0.25A)
    expect(b.cx).toBeCloseTo(0.1 * A - 0.25, 6); expect(b.cy).toBeCloseTo(0.1 + 0.25 * A, 6);
  });
  it("hit-tests in the rotated frame and picks the top-most layer", () => {
    const bottom = shape({ id: "a" }), top = shape({ id: "b", transform: { x: 0.5, y: 0.5, scale: 1, rotation: 45, anchor: "center" } });
    const p = { x: A / 2, y: 0.5 }; expect(hitLayer(bottom, A, p)).toBe(true);
    expect(pickLayer([bottom, top], A, p)?.id).toBe("b");
    expect(hitLayer(top, A, { x: A / 2 + 0.17, y: 0.5 + 0.17 })).toBe(false);   // outside a rotated square's corner region
    expect(pickLayer([makeLayer("visualiser")], A, p)).toBeNull();               // backdrops are not click-selectable
  });
  it("corner resize keeps the opposite corner fixed and scales uniformly", () => {
    const l = shape(); const b = layerBox(l, A); const opp = handlePoint(b, "nw"); const se = handlePoint(b, "se");
    const r = resizeLayer(l, A, "se", { x: opp.x + (se.x - opp.x) * 2, y: opp.y + (se.y - opp.y) * 2 }, { lockAspect: true, fromCentre: false });
    const nl = { ...l, transform: r.transform } as Layer; const nb = layerBox(nl, A); const nopp = handlePoint(nb, "nw");
    expect(r.transform.scale).toBeCloseTo(2, 4); expect(nopp.x).toBeCloseTo(opp.x, 4); expect(nopp.y).toBeCloseTo(opp.y, 4);
  });
  it("edge resize stretches one axis; from-centre keeps the centre", () => {
    const l = shape(); const b = layerBox(l, A); const e = handlePoint(b, "e");
    const r = resizeLayer(l, A, "e", { x: e.x + b.w, y: e.y }, { lockAspect: false, fromCentre: false });
    expect(r.transform.sx).toBeCloseTo(2, 3); expect(r.transform.sy).toBeUndefined();
    const c = resizeLayer(l, A, "e", { x: e.x + b.w / 2, y: e.y }, { lockAspect: false, fromCentre: true });
    const cb = layerBox({ ...l, transform: c.transform } as Layer, A); expect(cb.cx).toBeCloseTo(b.cx, 4);
  });
  it("text resizes through its font size", () => {
    const t = makeLayer("text", { text: "Hello world", size: 0.1 }) as Layer; const b = layerBox(t, A); const se = handlePoint(b, "se"); const nw = handlePoint(b, "nw");
    const r = resizeLayer(t, A, "se", { x: nw.x + (se.x - nw.x) * 1.5, y: nw.y + (se.y - nw.y) * 1.5 }, { lockAspect: true, fromCentre: false });
    expect(r.size).toBeCloseTo(0.15, 3); expect(r.transform.scale).toBe(1);
  });
  it("rotation follows the pointer and snaps to 15°", () => {
    const l = shape(); const b = layerBox(l, A);
    expect(rotateTo(l, A, { x: b.cx + 1, y: b.cy }, false).rotation).toBeCloseTo(90, 4);
    expect(rotateTo(l, A, { x: b.cx + 1, y: b.cy - 0.2 }, true).rotation % 15).toBeCloseTo(0, 6);
  });
  it("align, distribute, marquee and snapping", () => {
    const l1 = shape({ id: "1", transform: { x: 0.2, y: 0.3, scale: 1, rotation: 0, anchor: "center" } }), l2 = shape({ id: "2", transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, anchor: "center" } }), l3 = shape({ id: "3", transform: { x: 0.9, y: 0.7, scale: 1, rotation: 0, anchor: "center" } });
    const boxes = new Map<string, Box>([["1", layerBox(l1, A)], ["2", layerBox(l2, A)], ["3", layerBox(l3, A)]]);
    const left = alignDeltas(boxes, A, "left", "selection"); for (const [id, d] of left) expect(aabb(boxes.get(id)!).x0 + d.x).toBeCloseTo(aabb(boxes.get("1")!).x0, 6);
    const cv = alignDeltas(boxes, A, "hcenter", "canvas"); expect(aabb(boxes.get("2")!).x0 + (aabb(boxes.get("2")!).x1 - aabb(boxes.get("2")!).x0) / 2 + cv.get("2")!.x).toBeCloseTo(A / 2, 6);
    const dist = distributeDeltas(boxes, "h"); const g = (id: string) => aabb(boxes.get(id)!); const x0 = (id: string) => g(id).x0 + dist.get(id)!.x, x1 = (id: string) => g(id).x1 + dist.get(id)!.x;
    expect(x0("2") - x1("1")).toBeCloseTo(x0("3") - x1("2"), 6);
    expect(marqueeLayers([l1, l2, l3], A, { x0: 0, y0: 0, x1: 0.8, y1: 0.6 }).sort()).toEqual(["1", "2"]);
    const s = snapBox(layerBox(shape({ transform: { x: 0.503, y: 0.5, scale: 1, rotation: 0, anchor: "center" } }), A), A, [], { threshold: 0.02, edges: true, centres: true, layers: false, grid: null });
    expect(s.dx).toBeCloseTo(A / 2 - (0.503 * A), 6); expect(s.guides.some((q) => q.axis === "x")).toBe(true);
  });
  it("multi-selection scales and rotates about the shared centre", () => {
    const a = shape({ id: "a", transform: { x: 0.3, y: 0.5, scale: 1, rotation: 0, anchor: "center" } }), b = shape({ id: "b", transform: { x: 0.7, y: 0.5, scale: 1, rotation: 0, anchor: "center" } });
    const u = unionBox([layerBox(a, A), layerBox(b, A)])!; const m = transformMany([a, b], A, { x: u.cx, y: u.cy }, 2, 0);
    const xa = m.get("a")!.transform, xb = m.get("b")!.transform; expect(xa.scale).toBeCloseTo(2, 6); expect((xb.x - xa.x)).toBeCloseTo(0.8, 5);
    const r = transformMany([a, b], A, { x: u.cx, y: u.cy }, 1, 90); expect(r.get("a")!.transform.rotation).toBe(90);
  });
});
