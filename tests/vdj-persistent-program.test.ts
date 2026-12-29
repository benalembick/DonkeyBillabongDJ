import { describe, expect, it } from "vitest";
import { VdjStudio, type StudioDeps } from "../src/vdj/studio/VdjStudio";
import type { SceneRenderer } from "../src/vdj/engine/engine";

class FakeRenderer implements SceneRenderer {
  inits = 0; disposes = 0;
  init() { this.inits++; }
  resize() { /* no-op */ }
  render() { /* no-op */ }
  dispose() { this.disposes++; }
}
function make() {
  const clock = { t: 1000 }; const r = { cb: null as null | (() => void), h: 0 }; const renderers: FakeRenderer[] = []; let stops = 0;
  const deps: StudioDeps = {
    audio: { start: () => { /* */ }, stop: () => { stops++; }, setSource: () => { /* */ }, on: () => () => { /* */ }, latest: () => null, stats: () => ({ updateHz: 0 }) } as never,
    audioHealth: () => null, store: { get: () => null, set: () => { /* */ } },
    createRenderer: async () => { const x = new FakeRenderer(); renderers.push(x); return x; },
    now: () => clock.t, raf: (cb) => { r.cb = cb; return ++r.h; }, caf: () => { r.cb = null; }, log: () => { /* */ }, session: "t",
  };
  const studio = new VdjStudio(deps);
  return { studio, renderers, raf: r, stops: () => stops, canvas: () => ({}) as HTMLCanvasElement };
}

describe("persistent Program (IHA-01)", () => {
  it("without a retainer, closing the workspace releases everything (unchanged)", async () => {
    const m = make(); await m.studio.attach(m.canvas()); m.studio.detach();
    expect(m.studio.getState().lifecycle).toBe("closed"); expect(m.raf.cb).toBeNull(); expect(m.stops()).toBe(1);
  });
  it("a retainer keeps the same engine rendering after close, and re-opening does not restart it", async () => {
    const m = make(); await m.studio.attach(m.canvas()); const eng = (m.studio as never as { engine: unknown }).engine;
    m.studio.retain("unified-sync"); m.studio.detach();
    const s = m.studio.getState(); expect(s.background).toBe(true); expect(s.lifecycle).toBe("running"); expect(s.retainedBy).toEqual(["unified-sync"]);
    expect(m.raf.cb).not.toBeNull(); expect(m.stops()).toBe(0);
    expect(await m.studio.attach(m.canvas())).toBe(true);
    expect((m.studio as never as { engine: unknown }).engine).toBe(eng); expect(m.studio.getState().background).toBe(false);
    expect(m.studio.getState().lifecycle).toBe("running");
  });
  it("releasing the last retainer while the workspace is closed tears everything down", async () => {
    const m = make(); await m.studio.attach(m.canvas()); const a = m.studio.retain("a"); m.studio.retain("b"); m.studio.detach();
    a(); expect(m.studio.getState().background).toBe(true);
    m.studio.release("b"); expect(m.studio.getState().lifecycle).toBe("closed"); expect(m.raf.cb).toBeNull(); expect(m.stops()).toBe(1);
    expect(m.renderers.every((x) => x.disposes >= 1)).toBe(true);
  });
  it("releasing a retainer while the workspace is open does not stop anything", async () => {
    const m = make(); await m.studio.attach(m.canvas()); m.studio.retain("a"); m.studio.release("a");
    expect(m.studio.getState().lifecycle).toBe("running");
  });
  it("starts in the background without a workspace and is retained by id", async () => {
    const g = globalThis as { document?: unknown }; const had = g.document; g.document = { createElement: () => ({}) };
    try { const m = make(); m.studio.retain("virtual-stage"); expect(await m.studio.startBackground()).toBe(true); expect(m.studio.getState().background).toBe(true); m.studio.release("virtual-stage"); expect(m.studio.getState().lifecycle).toBe("closed"); }
    finally { g.document = had; }
  });
});
