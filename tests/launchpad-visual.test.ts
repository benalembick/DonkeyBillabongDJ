import { describe, expect, it, vi } from "vitest";
import { PadActionRegistry } from "../src/controllers/launchpad/registry";
import { registerVisualActions, type VisualControl } from "../src/controllers/launchpad/visualActions";
import { PROFILE_IDS, factoryProfile } from "../src/controllers/launchpad/profiles";

function fake() {
  const calls: string[] = [];
  const slots: Record<string, { id: string; name: string; color: string; mode: string }> = { "0:0": { id: "a", name: "Clip A", color: "#3b82f6", mode: "hold" } };
  const st: Record<string, string> = { a: "available" }; let bo = false; let look = "none"; let master = 1; let next = false;
  const v: VisualControl = {
    bankCount: () => 4, slot: (b, i) => slots[`${b}:${i}`] ?? null, slotState: (id) => (st[id] ?? "empty") as never,
    launch: (id, p) => calls.push(`launch:${id}:${p}`), hasNext: () => next, take: () => calls.push("take"), clearNext: () => calls.push("clear"),
    transition: () => ({ kind: "fade", ms: 800 }), setTransition: (p) => calls.push(`tr:${JSON.stringify(p)}`),
    look: () => look, setLook: (l) => { look = l; calls.push(`look:${l}`); }, master: () => master, setMaster: (m) => { master = m; calls.push(`m:${m}`); },
    layer: (n) => (n <= 2 ? { name: `L${n}`, visible: n === 1 } : null), toggleLayer: (n) => calls.push(`layer:${n}`),
    blackout: () => bo, setBlackout: (on) => { bo = on; calls.push(`bo:${on}`); return null; }, on: () => () => undefined,
  };
  return { v, calls, st, setNext: (x: boolean) => { next = x; } };
}
const ctx = (v: VisualControl | null, params: Record<string, number | string> = {}) => ({ host: { visuals: v } as never, nav: {} as never, params, colours: {} as never, colour: null });

describe("Launchpad VDJ visual actions", () => {
  const reg = new PadActionRegistry(); registerVisualActions(reg);
  const act = (id: string) => reg.get(id)!;
  it("slot press/release reach the launcher (Hold needs both) and LED follows slot state", () => {
    const f = fake(); const c = ctx(f.v, { bank: 1, slot: 1 });
    act("visual.slot").press(c); act("visual.slot").release!(c);
    expect(f.calls).toEqual(["launch:a:down", "launch:a:up"]);
    expect(act("visual.slot").feedback(c).mode).toBe("static");
    f.st.a = "prepared"; expect(act("visual.slot").feedback(c).mode).toBe("flash");
    f.st.a = "unavailable"; expect(act("visual.slot").availability(c)).toMatch(/unavailable/);
    expect(act("visual.slot").availability(ctx(f.v, { bank: 1, slot: 2 }))).toMatch(/Empty/);
    act("visual.slot").press(ctx(f.v, { bank: 1, slot: 2 })); expect(f.calls).toHaveLength(2);
  });
  it("TAKE needs a prepared scene; blackout toggles; look toggles off", () => {
    const f = fake(); const c = ctx(f.v);
    expect(act("visual.take").availability(c)).toMatch(/Nothing/); f.setNext(true); expect(act("visual.take").availability(c)).toBeNull();
    act("visual.take").press(c); act("visual.blackout").press(c); act("visual.blackout").press(c);
    act("visual.look").press(ctx(f.v, { look: "pop" })); act("visual.look").press(ctx(f.v, { look: "pop" })); act("visual.master").press(ctx(f.v, { level: 45 })); act("visual.layer").press(ctx(f.v, { layer: 2 }));
    expect(f.calls).toEqual(["take", "bo:true", "bo:false", "look:pop", "look:none", "m:0.45", "layer:2"]);
  });
  it("is inert and unavailable without the visual service", () => {
    const c = ctx(null, { bank: 1, slot: 1 });
    for (const id of ["visual.slot", "visual.take", "visual.blackout", "visual.master"]) { expect(act(id).availability(c)).toMatch(/aren't available/); expect(() => act(id).press(c)).not.toThrow(); }
  });
  it("the factory profile has 4 banks, 32 launcher pads, and only registered visual actions", () => {
    const p = factoryProfile(PROFILE_IDS.vdjPerformance)!;
    expect(p.banks).toHaveLength(4); expect(p.studio).toBe("dj");
    for (const b of p.banks) { expect(b.pads.slice(0, 32).every((x) => x?.action === "visual.slot")).toBe(true); for (const x of [...b.pads, ...b.side]) if (x) expect(reg.get(x.action)).toBeTruthy(); }
    expect(p.banks[2].pads[5]).toMatchObject({ params: { bank: 3, slot: 6 } });
    expect(p.banks[0].pads[63]?.action).toBe("visual.blackout");
  });
});
vi.restoreAllMocks();
