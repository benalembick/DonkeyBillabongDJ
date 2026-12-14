import { describe, expect, it } from "vitest";
import { auditGrid, currentCheck, gridSummary } from "../src/preparation/gridAudit";
import { gridMatches, gridRank, passesFilters, EMPTY_FILTERS } from "../src/library/collectionFilters";
import { FIELD_BY_ID } from "../src/library/query/fields";
import { GRID_FIT_VERSION } from "../src/analysis/gridFit";
import type { TrackInfo } from "../src/core/engine/types";

const FPS = 150;
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
/** Cached-style bands for a constant-tempo track with a kick on every beat. */
function bands(bpm: number, first: number, seconds = 200) {
  const n = Math.round(seconds * FPS), low = new Float32Array(n), mid = new Float32Array(n), r = rng(7);
  for (let i = 0; i < n; i++) { low[i] = 0.02 + 0.03 * r(); mid[i] = 0.02 + 0.03 * r(); }
  const T = 60 / bpm;
  for (let t = first; t < seconds; t += T) { const f = Math.round(t * FPS); for (let j = 0; j < 24 && f + j < n; j++) low[f + j] = Math.max(low[f + j], (0.9 + 0.1 * r()) * Math.exp(-j / 4)); }
  return { low, mid };
}

describe("grid audit", () => {
  it("says a correct grid holds", () => {
    const { low, mid } = bands(124, 0.3);
    const c = auditGrid({ low, mid, fps: FPS, grid: { bpm: 124, firstBeat: 0.3, manual: true }, analysed: { bpm: 124, firstBeat: 0.3 } });
    expect(c.state).toBe("ok");
    expect(c.fix).toBeUndefined();
  });

  it("flags a hand grid that doesn't fit the audio and offers the analysed grid", () => {
    const { low, mid } = bands(120, 0);
    const c = auditGrid({ low, mid, fps: FPS, grid: { bpm: 120, firstBeat: 0.2, manual: true }, analysed: { bpm: 120, firstBeat: 0 } });
    expect(c.state).toBe("mismatch");
    expect(c.fix).toBe("analysed");
    expect(c.fixBpm).toBe(120);
  });

  it("flags a hand grid with the wrong tempo", () => {
    const { low, mid } = bands(128, 0.1);
    const c = auditGrid({ low, mid, fps: FPS, grid: { bpm: 132, firstBeat: 0.1, manual: true }, analysed: { bpm: 128, firstBeat: 0.1 } });
    expect(c.state).toBe("mismatch");
  });

  it("never second-guesses an analysed grid as a 'mismatch' (it is the analysed grid)", () => {
    const { low, mid } = bands(128, 0.1);
    const c = auditGrid({ low, mid, fps: FPS, grid: { bpm: 132, firstBeat: 0.1, manual: false }, analysed: { bpm: 132, firstBeat: 0.1 } });
    expect(c.state).not.toBe("mismatch");
  });

  it("suggests ×2 for an unusually slow grid whose double-time holds, and ÷2 for an unusually fast one", () => {
    const slow = bands(140, 0.2);
    const a = auditGrid({ ...slow, fps: FPS, grid: { bpm: 70, firstBeat: 0.2, manual: false }, analysed: { bpm: 70, firstBeat: 0.2 } });
    expect(a.state).toBe("octave"); expect(a.fix).toBe("double"); expect(a.fixBpm).toBe(140);
    const fast = bands(90, 0.2);
    const b = auditGrid({ ...fast, fps: FPS, grid: { bpm: 180, firstBeat: 0.2, manual: false }, analysed: { bpm: 180, firstBeat: 0.2 } });
    expect(b.state).toBe("octave"); expect(b.fix).toBe("halve"); expect(b.fixBpm).toBe(90);
  });

  it("leaves tempos inside the normal range alone, even though their octave would also fit", () => {
    const { low, mid } = bands(87, 0.2);
    const c = auditGrid({ low, mid, fps: FPS, grid: { bpm: 87, firstBeat: 0.2, manual: false }, analysed: { bpm: 87, firstBeat: 0.2 } });
    expect(c.state).toBe("ok");
  });

  it("says so when there is no steady beat to judge", () => {
    const n = 200 * FPS, low = new Float32Array(n).fill(0.02), mid = new Float32Array(n).fill(0.02);
    const c = auditGrid({ low, mid, fps: FPS, grid: { bpm: 120, firstBeat: 0, manual: true }, analysed: null });
    expect(c.state).toBe("unchecked");
  });

  it("a stored check only counts while it describes the live grid", () => {
    const c = { v: GRID_FIT_VERSION, bpm: 120, firstBeat: 0.2, manual: true, state: "ok" as const, note: "" };
    expect(currentCheck(c, { bpm: 120, firstBeat: 0.2, manual: true })).toBe(c);
    expect(currentCheck(c, { bpm: 121, firstBeat: 0.2, manual: true })).toBeNull();
    expect(currentCheck(c, { bpm: 120, firstBeat: 0.25, manual: true })).toBeNull();
    expect(currentCheck(c, { bpm: 120, firstBeat: 0.2, manual: false })).toBeNull();
    expect(currentCheck({ ...c, v: GRID_FIT_VERSION - 1 }, { bpm: 120, firstBeat: 0.2, manual: true })).toBeNull();
  });
});

describe("grid summary and library filters", () => {
  const grid = (o: { confidence?: number; manual?: boolean } = {}) => ({ bpm: 120, firstBeat: 0.2, confidence: o.confidence ?? 1.8, manuallyAdjusted: o.manual ?? false });
  it("classifies the grid", () => {
    expect(gridSummary(null, undefined).status).toBe("none");
    expect(gridSummary(grid(), undefined).status).toBe("analysed");
    expect(gridSummary(grid({ confidence: 0.6 }), undefined).status).toBe("unreliable");
    expect(gridSummary(grid({ manual: true, confidence: 0.1 }), undefined).status).toBe("manual");
  });
  it("shows the audit's warning and fix only while it is current", () => {
    const check = { v: GRID_FIT_VERSION, bpm: 120, firstBeat: 0.2, manual: true, state: "mismatch" as const, fix: "analysed" as const, fixBpm: 118, note: "Doesn't line up." };
    const s = gridSummary(grid({ manual: true }), check);
    expect(s).toMatchObject({ status: "manual", warning: "mismatch", fix: "analysed", note: "Doesn't line up." });
    expect(gridSummary({ ...grid({ manual: true }), bpm: 119 }, check).warning).toBeUndefined();
  });
  it("filters, ranks and exposes the smart-crate fields", () => {
    const t = (gridStatus: TrackInfo["gridStatus"], gridWarning?: TrackInfo["gridWarning"]) => ({ ref: "r", title: "t", artist: "a", album: "", source: "local", bpm: 120, key: null, gridStatus, gridWarning }) as TrackInfo;
    expect(gridMatches(t("analysed"), "trusted")).toBe(true);
    expect(gridMatches(t("manual", "mismatch"), "check")).toBe(true);
    expect(gridMatches(t("manual", "mismatch"), "attention")).toBe(true);
    expect(gridMatches(t("unreliable"), "attention")).toBe(true);
    expect(gridMatches(t("analysed"), "attention")).toBe(false);
    expect(gridMatches(t(undefined), "none")).toBe(true);
    expect(passesFilters(t("analysed"), undefined, { ...EMPTY_FILTERS, grid: "manual" })).toBe(false);
    expect([t("analysed"), t("manual"), t("none"), t("unreliable"), t("manual", "octave")].map(gridRank)).toEqual([4, 3, 2, 1, 0]);
    expect(FIELD_BY_ID.get("gridStatus")!.get!({ t: t("manual"), rec: undefined })).toBe("manual");
    expect(FIELD_BY_ID.get("gridWarning")!.get!({ t: t("manual", "octave"), rec: undefined })).toBe("octave");
    expect(FIELD_BY_ID.get("gridWarning")!.get!({ t: t("manual"), rec: undefined })).toBe("none");
  });
});

// ── End to end: audit a stored hand grid, show it in the library row, apply the suggestion ──
import { vi } from "vitest";
import { PreparationStore } from "../src/preparation/PreparationStore";
import { BeatGridService } from "../src/preparation/BeatGridService";
import { GridAuditService } from "../src/preparation/GridAuditService";
import { packWaveform, type PreparationPersistence, type TrackPreparation, type WaveformRecord } from "../src/preparation/types";
import { synth } from "./setstudio-helpers";

describe("grid audit service", () => {
  const rec = (): TrackPreparation => ({ schemaVersion: 1, trackId: "hand", refs: ["hand.wav"], fileSize: 1, title: "hand", artist: "", album: "", isrc: null, duration: 120, bpm: 131, key: null, keyConfidence: 0, energy: null, energyConfidence: 0,
    sections: [], recommendedCues: [], gain: null, analysisVersion: 1, analysedAt: 1, updatedAt: 1,
    beatGrid: { bpm: 131, firstBeat: 0, confidence: 1.8, offset: 0, beatPositions: [], manuallyAdjusted: true, source: "analysis" },
    cuePoint: 0, cues: [], savedLoops: [], lastLoop: null });
  async function setup() {
    const waves = new Map<string, WaveformRecord>([["hand", packWaveform("hand", { ...synth({ seconds: 120, kickEvery: 60 / 128, bpm: 128 }), firstBeat: 0 }, 111)]]);
    const persistence: PreparationPersistence = { list: async () => [rec()], save: async () => undefined, loadWaveform: async (id) => waves.get(id) ?? null, saveWaveform: async (r) => void waves.set(r.trackId, r) };
    const store = new PreparationStore(persistence);
    await store.ready;
    return store;
  }
  const info = { ref: "hand.wav", title: "hand", artist: "", album: "", source: "local", bpm: 131, key: null } as TrackInfo;

  it("audits a hand grid, shows the note on the library row, and applies the suggested grid on request", async () => {
    const store = await setup();
    expect(store.needingGridCheck()).toEqual(["hand"]);
    const audit = new GridAuditService(store);
    expect(await audit.auditTrack("hand")).toBe(true);
    expect(store.needingGridCheck()).toEqual([]);
    const row = store.decorate(info);
    expect(row).toMatchObject({ gridStatus: "manual", gridWarning: "mismatch", gridFix: "analysed" });
    expect(row.gridNote).toContain("128");

    const engine = { refreshPreparation: vi.fn() };
    const svc = new BeatGridService({ preparation: store, engine });
    expect((await svc.applySuggestion("hand")).ok).toBe(true);
    expect(store.get("hand")!.beatGrid).toMatchObject({ bpm: 128, manuallyAdjusted: false });
    expect(engine.refreshPreparation).toHaveBeenCalled();
    // The grid changed, so the old audit is stale: the row shows no warning until it is re-audited, and a stale suggestion is refused.
    expect(store.decorate(info).gridWarning).toBeUndefined();
    expect(store.needingGridCheck()).toEqual(["hand"]);
    expect((await svc.applySuggestion("hand")).ok).toBe(false);
    await audit.auditTrack("hand");
    expect(store.decorate(info)).toMatchObject({ gridStatus: "analysed", gridWarning: undefined });
  });
});
