import { describe, expect, it } from "vitest";
import { liveWorld, deck } from "../helpers/liveWorld";
import { relatedTracks, defaultRelatedOptions } from "../../src/library/live/related";

// Engine-only (Node, no renderer, no audio, no IPC). These say nothing about React rendering, scrolling or playback.
const ms = (f: () => void) => { const t = performance.now(); f(); return performance.now() - t; };
describe("Phase 6 live engine scaling", () => {
  for (const [n, budget] of [[1_000, 300], [10_000, 800], [50_000, 4_000], [100_000, 8_000]] as const) {
    it(`${n.toLocaleString()} tracks`, () => {
      const w = liveWorld(n); const e = w.events.create("Scouts", "scouts-xmas");
      w.events.update(e.id, (x) => ({ ...x, restrictions: { ...x.restrictions, familyApprovedOnly: true, cleanOnly: true } }));
      w.events.addPool(e.id, null, { label: "All", role: "candidate", source: { kind: "tracks", refs: w.tracks().map((t) => t.ref) }, mode: "dynamic" });
      w.events.activate(e.id); w.live.start(); w.setDecks([deck(0, "t4", { bpm: 124, key: "5A" })]);
      const first = ms(() => w.events.stageResults(e.id));                                   // Phase 5 readiness path (cold)
      const nStages = w.events.get(e.id)!.stages.length;
      const c0 = w.events.stageEvaluations;
      const stageEdit = ms(() => { w.events.patchStage(e.id, w.events.get(e.id)!.stages[2]!.id, { energy: { min: 3, target: 5, max: 7 } }); w.events.stageResults(e.id); });
      const stagesReeval = w.events.stageEvaluations - c0;
      const meta = ms(() => { w.setIntel({ t2: { energy: 9 } }); w.events.stageResults(e.id); });
      const times: Record<string, number> = {};
      for (const scope of ["stage", "event", "library"] as const) { w.live.setPrefs({ scope: { kind: scope } }); for (const a of ["raise", "floor", "mixable", "surprise", "requests"] as const) { const t = ms(() => { w.live.run(a); }); times[`${scope}:${a}`] = t; } }
      w.live.setPrefs({ scope: { kind: "event" } });
      const worst = Math.max(...Object.values(times)), libRaise = times["library:raise"]!;
      const rel = ms(() => { relatedTracks(w.deps.byRef("t4")!, w.events.env(), () => undefined, { ...defaultRelatedOptions(), relations: ["energy", "bpm", "key"], event: e }); });
      const clone = ms(() => { structuredClone(w.tracks().map((t) => ({ ref: t.ref, bpm: t.bpm, key: t.key, genre: t.genre, year: t.year, energy: t.energy, title: t.title, artist: t.artist }))); });
      const heap = process.memoryUsage().heapUsed / 1048576;
      console.info(`[live perf] n=${n} stageResultsCold=${first.toFixed(0)}ms stageEdit=${stageEdit.toFixed(0)}ms(stagesReEvaluated=${stagesReeval}/${nStages}) metadataChange=${meta.toFixed(0)}ms related=${rel.toFixed(0)}ms libRaise=${libRaise.toFixed(0)}ms worstAction=${worst.toFixed(0)}ms structuredCloneOfSlimTracks=${clone.toFixed(0)}ms heapMB=${heap.toFixed(0)}\n  ${Object.entries(times).map(([k, v]) => `${k}=${v.toFixed(0)}`).join(" ")}`);
      expect(stagesReeval).toBe(1);
      expect(worst).toBeLessThan(budget);
    }, 300_000);
  }
});
