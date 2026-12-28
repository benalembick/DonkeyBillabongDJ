import { describe, expect, it } from "vitest";
import { LayerStudio } from "../src/vdj/layers/LayerStudio";
import {
  LAUNCHER_KEY, SLOTS_PER_BANK, MAX_BANKS, addBank, duplicateSlot, emptyLauncher, makeSlot, moveSlot, sanitiseLauncher, setSlotAt, slotLayerId,
} from "../src/vdj/layers/launcher";
import { emptyComposition, validateComposition, MAX_PINS, findLayer } from "../src/vdj/layers/types";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
function studio(storage = mem()) {
  const s = new LayerStudio({ frameHook: null } as never, storage);
  const lib = s.media as unknown as { byId: (id: string) => unknown };
  const assets: Record<string, unknown> = {
    v1: { id: "v1", kind: "video", name: "Clip", missing: false, duration: 2 },
    i1: { id: "i1", kind: "image", name: "Logo", missing: false, duration: null },
    gone: { id: "gone", kind: "image", name: "Gone", missing: true, duration: null },
  };
  lib.byId = (id: string) => assets[id] ?? null;
  return { s, storage };
}

describe("launcher model", () => {
  it("has 32 slots per bank and up to 4 banks", () => {
    let d = emptyLauncher(); expect(d.banks[0].slots).toHaveLength(SLOTS_PER_BANK);
    for (let i = 0; i < 6; i++) d = addBank(d); expect(d.banks).toHaveLength(MAX_BANKS);
  });
  it("sanitises hostile documents and duplicate ids", () => {
    const a = makeSlot("video", "v1", "A"); let d = setSlotAt(emptyLauncher(), 0, 0, a); d = setSlotAt(d, 0, 1, { ...a });
    const bad = JSON.parse(JSON.stringify(d)); bad.banks[0].slots[2] = { id: "../x", kind: "video", ref: "v1" }; bad.banks[0].slots[3] = { id: "z", kind: "scene", ref: "s", mode: "loop", color: "red" };
    const s = sanitiseLauncher(bad);
    expect(s.banks[0].slots[0]?.id).toBe(a.id); expect(s.banks[0].slots[1]).toBeNull(); expect(s.banks[0].slots[2]).toBeNull();
    expect(s.banks[0].slots[3]).toMatchObject({ mode: "prepare" });
    expect(sanitiseLauncher("junk").banks).toHaveLength(1);
  });
  it("moves (swaps) and duplicates", () => {
    let d = setSlotAt(emptyLauncher(), 0, 0, makeSlot("image", "i1", "L")); d = moveSlot(d, 0, 0, 5);
    expect(d.banks[0].slots[0]).toBeNull(); expect(d.banks[0].slots[5]?.name).toBe("L");
    d = duplicateSlot(d, 0, 5); expect(d.banks[0].slots[6]?.name).toBe("L 2"); expect(d.banks[0].slots[6]?.id).not.toBe(d.banks[0].slots[5]?.id);
  });
});

describe("composition performance fields", () => {
  it("clamps master, grade and pins", () => {
    const c = JSON.parse(JSON.stringify(emptyComposition())); c.master = 7; c.grade = { id: "bogus", amount: 9 }; c.pins = Array.from({ length: 30 }, () => ({ layerId: c.layers[0].id, control: "opacity" })).concat([{ layerId: "bad id!", control: "visible" }, { layerId: "x", control: "evil" }]);
    const v = validateComposition(c); expect(v.ok).toBe(true); if (!v.ok) return;
    expect(v.comp.master).toBe(1); expect(v.comp.grade).toEqual({ id: "none", amount: 1 }); expect(v.comp.pins.length).toBeLessThanOrEqual(MAX_PINS);
    expect(v.comp.pins.every((p) => p.control === "opacity")).toBe(true);
  });
  it("old documents without the fields load with defaults", () => {
    const c = JSON.parse(JSON.stringify(emptyComposition())); delete c.master; delete c.grade; delete c.pins;
    const v = validateComposition(c); expect(v.ok && v.comp.master === 1 && v.comp.pins.length === 0).toBe(true);
  });
});

describe("LayerStudio launcher", () => {
  const add = (s: LayerStudio, slot: ReturnType<typeof makeSlot>) => s.editLauncher((d) => setSlotAt(d, 0, 0, slot));
  it("toggle adds then removes a clip layer, and reports state", () => {
    const { s } = studio(); const slot = makeSlot("video", "v1", "Clip", undefined, "toggle"); add(s, slot);
    expect(s.getState().slotStates[slot.id]).toBe("available");
    s.launch(slot.id); expect(findLayer(s.getState().comp, slotLayerId(slot))?.kind).toBe("video"); expect(s.getState().slotStates[slot.id]).toBe("active");
    s.launch(slot.id); expect(findLayer(s.getState().comp, slotLayerId(slot))).toBeNull();
  });
  it("prepare changes only the next scene, never the program", () => {
    const { s } = studio(); const slot = makeSlot("image", "i1", "Logo", undefined, "prepare"); add(s, slot);
    const before = JSON.stringify(s.getState().comp); s.launch(slot.id);
    expect(JSON.stringify(s.getState().comp)).toBe(before); expect(s.getState().next?.name).toBe("Logo"); expect(s.getState().slotStates[slot.id]).toBe("prepared");
    s.take(); expect(findLayer(s.getState().comp, slotLayerId(slot))).toBeTruthy(); expect(s.getState().next).toBeNull();
  });
  it("hold shows while pressed and removes on release", () => {
    const { s } = studio(); const slot = makeSlot("image", "i1", "Logo", undefined, "hold"); add(s, slot);
    s.launch(slot.id, "down"); expect(findLayer(s.getState().comp, slotLayerId(slot))).toBeTruthy();
    s.launch(slot.id, "up"); expect(findLayer(s.getState().comp, slotLayerId(slot))).toBeNull();
  });
  it("missing media is unavailable and does nothing", () => {
    const { s } = studio(); const slot = makeSlot("image", "gone", "Gone", undefined, "take"); add(s, slot);
    expect(s.getState().slotStates[slot.id]).toBe("unavailable"); s.launch(slot.id); expect(s.getState().comp.layers).toHaveLength(1); expect(s.getState().message).toMatch(/missing/);
    const ghost = makeSlot("scene", "nope", "Ghost"); add(s, ghost); expect(s.getState().slotStates[ghost.id]).toBe("unavailable");
  });
  it("look slots set and clear the grade; one-shot removes itself", () => {
    const { s } = studio(); const fx = makeSlot("effect", "noir", "Noir", undefined, "toggle"); add(s, fx);
    s.launch(fx.id); expect(s.getState().comp.grade.id).toBe("noir"); expect(s.getState().slotStates[fx.id]).toBe("active"); s.launch(fx.id); expect(s.getState().comp.grade.id).toBe("none");
  });
  it("persists the launcher and pins, and master is clamped", () => {
    const st = mem(); const a = studio(st).s; const slot = makeSlot("image", "i1", "Logo"); a.editLauncher((d) => setSlotAt(d, 0, 3, slot));
    expect(JSON.parse(st.getItem(LAUNCHER_KEY)!).banks[0].slots[3].id).toBe(slot.id);
    expect(studio(st).s.getState().launcher.banks[0].slots[3]?.id).toBe(slot.id);
    a.setMaster(-3); expect(a.getState().comp.master).toBe(0);
    const id = a.getState().comp.layers[0].id; a.togglePin(id, "opacity"); expect(a.isPinned(id, "opacity")).toBe(true); a.togglePin(id, "opacity"); expect(a.isPinned(id, "opacity")).toBe(false);
  });
});
