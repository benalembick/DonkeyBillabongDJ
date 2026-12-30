import { describe, expect, it } from "vitest";
import { LayerStudio } from "../src/vdj/layers/LayerStudio";
import { NO_FX, adjustCss, isDefaultFx, needsFxPass, sanitiseFx } from "../src/vdj/layers/fx";
import { emptyComposition, makeLayer, validateComposition } from "../src/vdj/layers/types";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };

describe("layer fx", () => {
  it("defaults to no effect and clamps hostile values (brightness never above 1.2)", () => {
    expect(isDefaultFx(sanitiseFx(undefined))).toBe(true);
    const f = sanitiseFx({ brightness: 9, contrast: -4, saturation: 99, blur: 5, tint: "red", tintAmount: 3, vignette: 2, mask: { shape: "star", radius: 9, feather: 9 } });
    expect(f).toMatchObject({ brightness: 1.2, contrast: 0.5, saturation: 2, blur: 0.05, tint: NO_FX.tint, tintAmount: 1, vignette: 1, mask: { shape: "none", radius: 0.5, feather: 0.3 } });
  });
  it("only tint, vignette and masks need the scratch pass; adjustments are plain filter text", () => {
    expect(needsFxPass(NO_FX)).toBe(false); expect(needsFxPass({ ...NO_FX, brightness: 0.8, blur: 0.02 })).toBe(false);
    expect(needsFxPass({ ...NO_FX, vignette: 0.3 })).toBe(true); expect(needsFxPass({ ...NO_FX, mask: { shape: "ellipse", radius: 0, feather: 0 } })).toBe(true);
    expect(adjustCss({ ...NO_FX, brightness: 0.8, blur: 0.02 }, 100)).toBe("brightness(0.800) blur(2.00px)");
  });
  it("round-trips through composition validation; old layers get defaults", () => {
    const c = JSON.parse(JSON.stringify(emptyComposition())); c.layers.push({ ...makeLayer("solid"), fx: { ...NO_FX, vignette: 0.4, mask: { shape: "rect", radius: 0.2, feather: 0.1 } } }); delete c.layers[0].fx;
    const v = validateComposition(c); expect(v.ok).toBe(true); if (!v.ok) return;
    expect(isDefaultFx(v.comp.layers[0].fx)).toBe(true); expect(v.comp.layers[1].fx.mask).toEqual({ shape: "rect", radius: 0.2, feather: 0.1 });
  });
});

describe("editing helpers", () => {
  const mk = () => { const s = new LayerStudio({ frameHook: null } as never, mem()); return s; };
  it("copy/paste creates a new layer; paste style copies look and fx only", () => {
    const s = mk(); const a = s.addLayer("solid")!; s.update(a, { opacity: 0.4, fx: { ...NO_FX, vignette: 0.5 } } as never);
    s.copyLayer(a); const b = s.pasteLayer()!; expect(b).not.toBe(a); expect(s.getState().comp.layers.find((l) => l.id === b)?.opacity).toBe(0.4);
    const c = s.addLayer("solid")!; s.copyStyle(a); s.pasteStyle(c); const lc = s.getState().comp.layers.find((l) => l.id === c)!; expect(lc.opacity).toBe(0.4); expect(lc.fx.vignette).toBe(0.5);
  });
  it("aligns a scaled layer's box to the frame edges and snaps to centre", () => {
    const s = mk(); const a = s.addLayer("solid", { transform: { x: 0.3, y: 0.6, scale: 0.4, rotation: 0, anchor: "center" } })!;
    const t = () => s.getState().comp.layers.find((l) => l.id === a)!.transform;
    s.alignLayer(a, "left"); expect(t().x).toBeCloseTo(0.2); s.alignLayer(a, "right"); expect(t().x).toBeCloseTo(0.8); s.alignLayer(a, "hcenter"); expect(t().x).toBeCloseTo(0.5);
    s.alignLayer(a, "bottom"); expect(t().y).toBeCloseTo(0.8); s.nudge(a, 0.012, 0); s.snapLayer(a); expect(t().x).toBe(0.5);
    s.resetTransform(a); expect(t()).toMatchObject({ x: 0.5, y: 0.5, scale: 1 });
  });
});
