import { describe, expect, it } from "vitest";
import { CompactPlanningIndex, type PlanningTrack } from "../../src/library/events/planningIndexCore";

const row = (i: number): PlanningTrack => ({ ref: `t${i}`, contentId: `${i}`, artist: `Artist ${i % 1000}`, genre: i % 3 ? "Pop" : "Disco", energy: i % 17 === 0 ? null : (i % 10) + 1, bpm: 80 + i % 100, key: `${i % 12 + 1}A`, durationMs: 180000, available: i % 101 !== 0, family: i % 5 ? "approved" : "unreviewed", content: i % 7 ? "clean" : "unverified", revision: 1 });
const timed = <T>(fn: () => T) => { const at = performance.now(), value = fn(); return { value, ms: performance.now() - at }; };

describe("Phase 7B compact planning index performance", () => {
  it("builds, queries and incrementally updates a 100k-track projection", () => {
    const rows = Array.from({ length: 100_000 }, (_, i) => row(i)), index = new CompactPlanningIndex();
    const build = timed(() => index.build(rows, 1));
    const query = timed(() => index.query({ genres: ["Pop"], energyMin: 7, energyMax: 10, available: true, limit: 1000 }));
    const updates = Array.from({ length: 1000 }, (_, i) => ({ ...row(i), energy: 9, revision: 2 }));
    const update = timed(() => index.update(updates, Array.from({ length: 1000 }, (_, i) => `t${99_000 + i}`), 2));
    console.info(`[7B compact index] n=100000 build=${build.ms.toFixed(1)}ms query=${query.ms.toFixed(1)}ms update1000/remove1000=${update.ms.toFixed(1)}ms heapMB=${(process.memoryUsage().heapUsed / 1048576).toFixed(0)}`);
    expect(index.size).toBe(99_000); expect(query.value.refs.length).toBeGreaterThan(0); expect(query.value.revision).toBe(1);
    expect(build.ms).toBeLessThan(5_000); expect(query.ms).toBeLessThan(500); expect(update.ms).toBeLessThan(500);
  }, 30_000);
});
