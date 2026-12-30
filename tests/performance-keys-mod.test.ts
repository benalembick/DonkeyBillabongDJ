import { describe, expect, it } from "vitest";
import { DEST_SCALE, MAX_ROUTES, sanitiseMod, staticOffset } from "../src/performance-keys/audio/mod";
import { validatePreset } from "../src/performance-keys/audio/library";
import { factoryPresets } from "../src/performance-keys/audio/presets";

describe("modulation matrix", () => {
  it("sanitises: bad sources/destinations dropped, amounts and rates clamped, route cap enforced, always two LFOs", () => {
    const m = sanitiseMod({ lfos: [{ wave: "wobble", rate: 999 }], routes: [{ src: "lfo1", dst: "cutoff", amount: 5 }, { src: "nope", dst: "pan", amount: 1 }, { src: "velocity", dst: "bad", amount: 1 }, ...Array.from({ length: 20 }, () => ({ src: "lfo2", dst: "pitch", amount: -0.5 }))] })!;
    expect(m.lfos).toHaveLength(2); expect(m.lfos[0]).toEqual({ wave: "sine", rate: 20 }); expect(m.routes[0]!.amount).toBe(1); expect(m.routes).toHaveLength(MAX_ROUTES);
    expect(m.routes.every((r) => r.src !== ("nope" as never))).toBe(true);
  });
  it("is absent when not given", () => { expect(sanitiseMod(undefined)).toBeUndefined(); expect(sanitiseMod("x")).toBeUndefined(); });
  it("static sources: velocity is centred, key is relative to middle C, both scaled to the destination range", () => {
    const r = (src: "velocity" | "key", dst: "cutoff" | "pitch", amount: number) => ({ id: "a", src, dst, amount });
    expect(staticOffset(r("velocity", "cutoff", 1), 1, 60)).toBe(DEST_SCALE.cutoff); expect(staticOffset(r("velocity", "cutoff", 1), 0.5, 60)).toBe(0); expect(staticOffset(r("velocity", "cutoff", -1), 1, 60)).toBe(-DEST_SCALE.cutoff);
    expect(staticOffset(r("key", "pitch", 1), 0.5, 84)).toBe(DEST_SCALE.pitch); expect(staticOffset(r("key", "pitch", 1), 0.5, 60)).toBe(0);
    expect(staticOffset({ id: "a", src: "lfo1", dst: "cutoff", amount: 1 }, 1, 60)).toBe(0);
  });
  it("a preset keeps its modulation through validation, and factory presets without any stay unmodulated", () => {
    const base = factoryPresets()[0]!; const mod = { lfos: [{ wave: "square", rate: 2 }, { wave: "sine", rate: 1 }], routes: [{ id: "x", src: "lfo1", dst: "amp", amount: 0.4 }] };
    const v = validatePreset({ ...base, id: "user.t", mod }); expect(v.ok && v.preset.mod?.routes[0]).toMatchObject({ src: "lfo1", dst: "amp", amount: 0.4 });
    const plain = validatePreset({ ...base, id: "user.u" }); expect(plain.ok && plain.preset.mod).toBeUndefined();
  });
});
