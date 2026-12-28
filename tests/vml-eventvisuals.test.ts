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
