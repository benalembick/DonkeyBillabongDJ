import { describe, expect, it } from "vitest";
import { DEFAULT_QUALITY_CONFIG, LEVEL_ORDER, QUALITY_LEVELS, QualityController, type AudioHealthReport } from "../src/vdj/engine/quality";
import type { QualityLevelId } from "../src/vdj/contracts/render";

const OK: AudioHealthReport = { state: "healthy", newUnderruns: 0, newUnderrunMs: 0, newStalls: 0, newStallMs: 0, basis: "direct", epochChanged: false };
const BAD: AudioHealthReport = { ...OK, state: "degraded", newUnderruns: 1 };
type Cost = Record<QualityLevelId, number>;   // ms of frame time per level for a workload (simulated, deterministic)
/** One 1-second window as the Studio measures it: frames achieved at a 60 Hz cadence, p95 frame ms. */
function window(level: QualityLevelId, cost: Cost, hitch = false) {
  const c = cost[level]; const fps = Math.min(60, 1000 / c); const p95 = Math.max(1000 / 60, c) * (c > 16.7 ? 1 : 1) + (hitch ? 400 : 0);
  return { fpsAchieved: fps, p95FrameMs: p95, droppedFrames: 0 };
}
const HEAVY: Cost = { minimal: 6, low: 9, standard: 13, high: 22 };      // Cosmic Drift on the development machine: High ~45 fps, Standard fine
const LIGHT: Cost = { minimal: 3, low: 4, standard: 6, high: 9 };
const OVERLOAD: Cost = { minimal: 20, low: 70, standard: 90, high: 120 };
function session(cfg: Partial<typeof DEFAULT_QUALITY_CONFIG>, plan: (t: number) => { key: string; cost: Cost; audio?: AudioHealthReport; hitch?: boolean }, seconds: number) {
  const qc = new QualityController({ ...DEFAULT_QUALITY_CONFIG, ...cfg }); let t = 0; const levels: QualityLevelId[] = [];
  for (let s = 0; s < seconds; s++) { t = s * 1000; const p = plan(s); qc.notifyWorkload(t, p.key); qc.evaluate(t, window(qc.level, p.cost, p.hitch), p.audio ?? OK); levels.push(qc.level); }
  return { qc, levels };
}

describe("adaptive quality stability (WP4)", () => {
  it("stable sustainable workload: one recovery step, then no change at all", () => {
    const { qc } = session({}, () => ({ key: "a", cost: LIGHT }), 600);
    expect(qc.history.map((h) => h.reason)).toEqual(["recovered"]);
    expect(qc.level).toBe("high"); expect(qc.state).toBe("stable");
  });
  it("a workload that cannot sustain High: far fewer transitions than the previous controller, and it ends at the sustainable level", () => {
    const legacy = session({ legacy: true }, () => ({ key: "a", cost: HEAVY }), 600).qc;
    const stable = session({}, () => ({ key: "a", cost: HEAVY }), 600).qc;
    expect(legacy.history.length).toBeGreaterThanOrEqual(30);   // the oscillation seen in the 30-minute run (39 changes in 29 minutes)
    expect(stable.history.length).toBeLessThanOrEqual(legacy.history.length / 3);
    expect(stable.level === "standard" || stable.level === "high").toBe(true);
    expect(stable.sustainable(600000)).toBe("standard");
    // every failed probe of High is followed by a longer wait than the previous one
    const ups = stable.history.filter((h) => h.reason === "recovered").map((h) => h.atMs);
    for (let i = 2; i < ups.length; i++) expect(ups[i] - ups[i - 1]).toBeGreaterThan(ups[i - 1] - ups[i - 2]);
    // it never sits below the sustainable level once settled, so achieved quality is not sacrificed for stability
    const { levels } = session({}, () => ({ key: "a", cost: HEAVY }), 600); const atStandardOrHigh = levels.filter((l) => l === "standard" || l === "high").length / levels.length; expect(atStandardOrHigh).toBeGreaterThan(0.95);
  });
  it("sustained pressure degrades stepwise to the floor without cycling, and recovery after pressure is removed is stepwise and delayed", () => {
    const { qc } = session({}, (s) => ({ key: "a", cost: s < 90 ? OVERLOAD : LIGHT }), 400);
    const drops = qc.history.filter((h) => h.reason === "frame-rate"); expect(drops.slice(0, 2).map((d) => d.to)).toEqual(["low", "minimal"]); expect(drops.length).toBeLessThanOrEqual(3);   // at most one failed upward probe while the pressure lasts (then it backs off)
    const lastDrop = drops[drops.length - 1].atMs; const ups = qc.history.filter((h) => h.reason === "recovered" && h.atMs > lastDrop); expect(ups.length).toBeGreaterThanOrEqual(2);
    expect(ups[0].atMs - lastDrop).toBeGreaterThanOrEqual(DEFAULT_QUALITY_CONFIG.upCooldownMs);
    for (const u of qc.history.filter((h) => h.reason === "recovered")) expect(LEVEL_ORDER.indexOf(u.to) - LEVEL_ORDER.indexOf(u.from)).toBe(1);   // one step at a time
    expect(qc.level).toBe("high");
  });
  it("level changes respect the minimum dwell time", () => {
    const { qc } = session({}, (s) => ({ key: "a", cost: s % 40 < 20 ? OVERLOAD : LIGHT }), 600);
    for (let i = 1; i < qc.history.length; i++) if (qc.history[i].reason !== "audio-health") expect(qc.history[i].atMs - qc.history[i - 1].atMs).toBeGreaterThanOrEqual(DEFAULT_QUALITY_CONFIG.minDwellMs!);
  });
  it("start-up and switch hitches (shader compilation, resize) are not sustained load", () => {
    const { qc } = session({}, (s) => ({ key: s < 20 ? "a" : "b", cost: LIGHT, hitch: s === 0 || s === 1 || s === 20 || s === 21 || s === 22 }), 60);
    expect(qc.history.filter((h) => h.reason === "frame-rate")).toHaveLength(0);
    const legacy = session({ legacy: true }, (s) => ({ key: s < 20 ? "a" : "b", cost: LIGHT, hitch: s === 0 || s === 1 || s === 2 || s === 20 || s === 21 || s === 22 }), 60).qc;
    expect(legacy.history.filter((h) => h.reason === "frame-rate").length).toBeGreaterThan(0);   // the old controller dropped quality on those hitches
  });
  it("genuine audio-health degradation drops immediately, ignoring grace and dwell, and recovery is slow", () => {
    const { qc } = session({}, (s) => ({ key: "a", cost: LIGHT, audio: s === 70 ? BAD : OK }), 200);
    const h = qc.history.find((x) => x.reason === "audio-health")!; expect(h.atMs).toBe(70000);
    const up = qc.history.find((x) => x.reason === "recovered" && x.atMs > 70000)!; expect(up.atMs - 70000).toBeGreaterThanOrEqual(DEFAULT_QUALITY_CONFIG.upCooldownMs);
    const g = new QualityController(); g.notifyWorkload(0, "a"); expect(g.evaluate(500, window("standard", LIGHT), BAD).reason).toBe("audio-health");   // inside the grace period
  });
  it("cycling between a heavy and a light visual: the remembered limit replaces rediscovering it by failing", () => {
    const plan = (s: number) => ({ key: Math.floor(s / 60) % 2 === 0 ? "heavy" : "light", cost: Math.floor(s / 60) % 2 === 0 ? HEAVY : LIGHT });
    const legacy = session({ legacy: true }, plan, 1800).qc, stable = session({}, plan, 1800).qc;
    expect(stable.history.length).toBeLessThan(legacy.history.length);
    expect(stable.history.filter((h) => h.reason === "frame-rate").length).toBeLessThanOrEqual(legacy.history.filter((h) => h.reason === "frame-rate").length / 2);
    expect(stable.history.some((h) => h.reason === "workload-limit")).toBe(true);
  });
  it("every transition records its reason, workload and the measurements that caused it", () => {
    const { qc } = session({}, () => ({ key: "a", cost: HEAVY }), 300);
    for (const h of qc.history) { expect(h.reason.length).toBeGreaterThan(0); expect(h.workload).toBe("a"); expect(typeof h.fps).toBe("number"); }
    const d = qc.history.find((h) => h.reason === "frame-rate")!; expect(d.fps!).toBeLessThan(QUALITY_LEVELS[d.from].fps * 0.8);
  });
  it("the requested ceiling is never exceeded and the operator choice does not bypass it", () => {
    const { qc } = session({ maxLevel: "standard" }, () => ({ key: "a", cost: LIGHT }), 300); expect(qc.level).toBe("standard"); expect(qc.requestedCeiling).toBe("standard");
  });
  it("failure memory is forgiven after a long stable period", () => {
    const qc = new QualityController(); qc.notifyWorkload(0, "a");
    let t = 0; const step = (cost: Cost) => qc.evaluate((t += 1000), window(qc.level, cost), OK);
    for (let i = 0; i < 40; i++) step(LIGHT); expect(qc.level).toBe("high");
    for (let i = 0; i < 30; i++) step(HEAVY); expect(qc.level).toBe("standard"); const blockedUntil = qc.sustainable(t);
    expect(blockedUntil).toBe("standard");
    for (let i = 0; i < 400; i++) step(LIGHT);   // the machine became less loaded: High is allowed again after the backoff
    expect(qc.level).toBe("high");
  });
});
