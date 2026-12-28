import { describe, expect, it } from "vitest";
import { EventVisuals, sanitiseMap, type PlanView } from "../src/vdj/layers/eventVisuals";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
const plan: PlanView = { id: "plan1", eventName: "Party", version: 1, status: "confirmed", stages: [{ stageId: "s1", name: "Arrival", order: 0 }, { stageId: "s2", name: "Dancing", order: 1 }] };
function rig() {
  const calls: string[] = []; const scenes = new Set(["sc1"]); const lists = new Set(["pl1"]);
  const ev = new EventVisuals({ prepareScene: (i) => calls.push(`ps:${i}`), preparePlaylist: (i) => calls.push(`pp:${i}`), takePrepared: () => calls.push("take"), sceneExists: (i) => scenes.has(i), playlistExists: (i) => lists.has(i) }, () => [plan], mem());
  ev.selectPlan("plan1"); return { ev, calls, scenes };
}
describe("event visuals", () => {
  it("prepares without taking; take only on request", () => {
    const { ev, calls } = rig(); ev.assign("plan1", "s1", { kind: "scene", ref: "sc1" }); ev.assign("plan1", "s2", { kind: "playlist", ref: "pl1" });
    expect(ev.activate("s1", "prepare")).toBe(true); expect(calls).toEqual(["ps:sc1"]);
    ev.step(1); expect(calls).toEqual(["ps:sc1", "pp:pl1"]); expect(ev.getState().stageIndex).toBe(1);
    ev.activate("s2", "take"); expect(calls.at(-1)).toBe("take");
  });
  it("manual override blocks stage visuals until returning to automation", () => {
    const { ev, calls } = rig(); ev.assign("plan1", "s1", { kind: "scene", ref: "sc1" }); ev.setOverride(true);
    expect(ev.activate("s1", "take")).toBe(false); expect(calls).toEqual([]); expect(ev.getState().message).toMatch(/override/i);
    ev.returnToAutomation(); expect(calls).toEqual(["ps:sc1"]); expect(ev.getState().override).toBe(false);
  });
  it("missing or unassigned visuals do nothing and say why", () => {
    const { ev, calls, scenes } = rig(); expect(ev.activate("s1", "prepare")).toBe(false); expect(ev.getState().message).toMatch(/No visual/);
    ev.assign("plan1", "s1", { kind: "scene", ref: "sc1" }); scenes.clear(); expect(ev.check(ev.assignment("plan1", "s1"))).toMatch(/no longer exists/); expect(ev.activate("s1", "take")).toBe(false); expect(calls).toEqual([]);
  });
  it("persists assignments and rejects hostile maps", () => {
    const st = mem(); const a = new EventVisuals({ prepareScene() {}, preparePlaylist() {}, takePrepared() {}, sceneExists: () => true, playlistExists: () => true }, () => [plan], st); a.assign("plan1", "s1", { kind: "scene", ref: "sc1" });
    expect(new EventVisuals({ prepareScene() {}, preparePlaylist() {}, takePrepared() {}, sceneExists: () => true, playlistExists: () => true }, () => [plan], st).assignment("plan1", "s1")).toEqual({ kind: "scene", ref: "sc1" });
    expect(sanitiseMap({ "bad id": { s: { kind: "scene", ref: "x" } }, p: { s: { kind: "evil", ref: "x" }, t: { kind: "scene", ref: "../x" }, u: { kind: "playlist", ref: "ok" } } })).toEqual({ p: { u: { kind: "playlist", ref: "ok" } } });
  });
});

describe("event visuals follow the stage clock (WP9)", () => {
  const evPlan: PlanView = { ...plan, eventId: "evt1" };
  function frig(blackout = false) {
    const calls: string[] = []; let bo = blackout;
    const ev = new EventVisuals({ prepareScene: (i) => calls.push(`ps:${i}`), preparePlaylist: () => {}, takePrepared: () => calls.push("take"), sceneExists: () => true, playlistExists: () => true, blackoutActive: () => bo }, () => [evPlan], mem());
    ev.assign("plan1", "s1", { kind: "scene", ref: "a" }); ev.assign("plan1", "s2", { kind: "scene", ref: "b" }); return { ev, calls, setBo: (v: boolean) => { bo = v; } };
  }
  it("does nothing while following is off (the default)", () => { const { ev, calls } = frig(); expect(ev.onStageClock("evt1", "s1")).toBe(false); expect(calls).toEqual([]); });
  it("prepare mode prepares the new stage's visual once per stage change and never takes", () => {
    const { ev, calls } = frig(); ev.setFollow("prepare");
    ev.onStageClock("evt1", "s1"); ev.onStageClock("evt1", "s1"); ev.onStageClock("evt1", "s2");
    expect(calls).toEqual(["ps:a", "ps:b"]);
  });
  it("take mode takes on a stage change, but never under blackout", () => {
    const { ev, calls, setBo } = frig(); ev.setFollow("take"); ev.onStageClock("evt1", "s1"); expect(calls).toEqual(["ps:a", "take"]);
    setBo(true); ev.onStageClock("evt1", "s2"); expect(calls).toEqual(["ps:a", "take", "ps:b"]); expect(ev.getState().message).toMatch(/blackout/i);
  });
  it("manual override always wins and the stage is not retried", () => {
    const { ev, calls } = frig(); ev.setFollow("take"); ev.setOverride(true); ev.onStageClock("evt1", "s1"); expect(calls).toEqual([]);
  });
  it("ignores unknown events and stages", () => { const { ev, calls } = frig(); ev.setFollow("take"); expect(ev.onStageClock("other", "s1")).toBe(false); expect(ev.onStageClock("evt1", "nope")).toBe(false); expect(calls).toEqual([]); });
});
