/** Track Tracer — pure bar/snap/section logic and document validation (synthetic data only). */
import { describe, expect, it } from "vitest";
import { addSection, alignmentWarnings, barAt, barBeatLabel, barLength, dbToGain, jumpTarget, mergeWithNext, moveBoundary, newSection, sectionAt, snapTime, splitSection, tempoMatch, timeOfBar, updateSection } from "../src/tracer/timing";
import { TRACER_SCHEMA, docIdFor, migrateReference, type ReferenceGrid, type ReferenceSection } from "../src/tracer/types";

const grid: ReferenceGrid = { bpm: 120, firstBeat: 1, beatsPerBar: 4, source: "manual", confidence: 1 }; // bar = 2 s, bar 1 at t = 1
const sec = (id: string, start: number, end: number, extra: Partial<ReferenceSection> = {}): ReferenceSection => ({ ...newSection(start, end, "custom", id), id, ...extra });

describe("bars, beats and snapping", () => {
  it("counts bars from the first downbeat", () => {
    expect(barLength(grid)).toBe(2);
    expect(barAt(grid, 1)).toBe(1); expect(barAt(grid, 3)).toBe(2); expect(timeOfBar(grid, 9)).toBe(17);
    expect(barBeatLabel(grid, 1.5)).toBe("1.2"); expect(barBeatLabel(grid, 3)).toBe("2.1");
  });
  it("snaps to beats, bars and phrases, anchored at the first downbeat", () => {
    expect(snapTime(grid, "beat", 1.3)).toBeCloseTo(1.5); expect(snapTime(grid, "bar", 2.4)).toBeCloseTo(3);
    expect(snapTime(grid, "8", 9.9)).toBeCloseTo(17); // 8 bars = 16 s: the lines are at 1 and 17
    expect(snapTime(grid, "4", 7.2)).toBeCloseTo(9);
  });
  it("does not snap when off, when Shift is held, or when there is no grid", () => {
    expect(snapTime(grid, "off", 1.234)).toBe(1.234); expect(snapTime(grid, "bar", 1.234, true)).toBe(1.234);
    expect(snapTime({ ...grid, bpm: 0 }, "bar", 1.234)).toBe(1.234);
  });
  it("never snaps to a negative time", () => { expect(snapTime(grid, "bar", -3)).toBe(0); });
});

describe("section editing", () => {
  it("adds a section by trimming the ones it overlaps", () => {
    const out = addSection([sec("a", 0, 16), sec("b", 16, 32)], sec("n", 8, 20), 64);
    expect(out.map((s) => [s.id, s.start, s.end])).toEqual([["a", 0, 8], ["n", 8, 20], [expect.any(String), 20, 32]]);
    expect(out[2].name).toBe("b");
  });
  it("keeps sections inside the track and ignores empty ones", () => {
    expect(addSection([], sec("n", 50, 80), 60)[0]).toMatchObject({ start: 50, end: 60 });
    expect(addSection([], sec("n", 5, 5.01), 60)).toEqual([]);
  });
  it("splits at a time inside the section only", () => {
    const out = splitSection([sec("a", 0, 16)], "a", 6); expect(out.map((s) => [s.start, s.end])).toEqual([[0, 6], [6, 16]]);
    expect(splitSection([sec("a", 0, 16)], "a", 0.01)).toHaveLength(1);
  });
  it("merges with the next section and absorbs any gap", () => {
    const out = mergeWithNext([sec("a", 0, 8, { notes: "x" }), sec("b", 10, 16, { notes: "y" })], "a");
    expect(out).toHaveLength(1); expect(out[0]).toMatchObject({ id: "a", start: 0, end: 16, notes: "x\ny" });
    expect(mergeWithNext([sec("a", 0, 8)], "a")).toHaveLength(1);
  });
  it("moves a shared boundary of two touching sections together and clamps at the neighbour", () => {
    const list = [sec("a", 0, 8), sec("b", 8, 16), sec("c", 16, 24)];
    let out = moveBoundary(list, "b", "start", 6, 24); expect(out.find((s) => s.id === "a")!.end).toBe(6); expect(out.find((s) => s.id === "b")!.start).toBe(6);
    out = moveBoundary(list, "b", "end", 99, 24); expect(out.find((s) => s.id === "b")!.end).toBeLessThan(24); expect(out.find((s) => s.id === "c")!.start).toBe(out.find((s) => s.id === "b")!.end);
    out = moveBoundary([sec("a", 0, 8), sec("b", 10, 16)], "b", "start", 4, 24); expect(out.find((s) => s.id === "b")!.start).toBe(8); // not touching: stops at the neighbour's end
  });
  it("edits fields without changing the id and keeps order", () => {
    const out = updateSection([sec("b", 8, 16), sec("a", 0, 8)], "b", { start: -1 as never, name: "Drop" }); expect(out[0].id).toBe("b"); expect(out[0].name).toBe("Drop");
  });
  it("finds the section at a time, ignoring rejected suggestions", () => {
    const list = [sec("a", 0, 8), sec("b", 8, 16, { review: "rejected" })];
    expect(sectionAt(list, 4)?.id).toBe("a"); expect(sectionAt(list, 10)).toBeNull();
  });
});

describe("jumping and warnings", () => {
  const list = [sec("a", 0, 8), sec("b", 8, 16), sec("c", 16, 24)];
  it("jumps between section starts", () => {
    expect(jumpTarget(list, grid, 3, 1, "section")).toBe(8); expect(jumpTarget(list, grid, 9, -1, "section")).toBe(8); expect(jumpTarget(list, grid, 8.5, -1, "section")).toBe(8); expect(jumpTarget(list, grid, 8.1, -1, "section")).toBe(0); // just after a start, "previous" goes back a section
    expect(jumpTarget(list, grid, 20, 1, "section")).toBeNull();
  });
  it("jumps by 8-bar phrases from the first downbeat", () => {
    expect(jumpTarget([], grid, 5, 1, "phrase")).toBeCloseTo(17); expect(jumpTarget([], grid, 20, -1, "phrase")).toBeCloseTo(17); expect(jumpTarget([], grid, 17, -1, "phrase")).toBeCloseTo(1);
  });
  it("warns about a missing grid, an untrusted grid, a late downbeat and tempo changes", () => {
    expect(alignmentWarnings({ ...grid, bpm: 0 }).join(" ")).toMatch(/No beat grid/);
    expect(alignmentWarnings({ ...grid, source: "library", confidence: 1 }).join(" ")).toMatch(/not trusted/);
    expect(alignmentWarnings({ ...grid, firstBeat: 6 }).join(" ")).toMatch(/lead-in/);
    expect(alignmentWarnings(grid).join(" ")).toMatch(/Tempo changes are not detected/);
    expect(alignmentWarnings({ ...grid, source: "library-manual", confidence: .2 }).join(" ")).not.toMatch(/not trusted/); // a hand-set library grid is trusted
  });
  it("compares tempo without changing it", () => { expect(tempoMatch(120, grid)).toBe("match"); expect(tempoMatch(128, grid)).toBe("different"); expect(tempoMatch(120, { ...grid, bpm: 0 })).toBe("unknown"); });
  it("defaults the reference level to -8 dB", () => { expect(dbToGain(-8)).toBeCloseTo(.398, 3); expect(dbToGain(0)).toBe(1); });
});

describe("document validation", () => {
  const valid = { schemaVersion: TRACER_SCHEMA, id: docIdFor("sha256:ABC123"), hash: "sha256:ABC123", ref: "/x.wav", title: "T", artist: "A", duration: 60, grid: { bpm: 126, firstBeat: .2, beatsPerBar: 4, source: "library", confidence: 2 }, sections: [{ id: "s1", name: "Drop", type: "drop", start: 30, end: 10 }, { id: "s0", name: "Intro", type: "intro", start: 0, end: 10 }, { id: "bad", start: "x", end: 3 }], offset: 0 };
  it("makes storable ids", () => { expect(docIdFor("sha256:ABC123")).toBe("tracerref_sha256abc123"); expect(docIdFor("")).toBe("tracerref_unknown"); });
  it("keeps good sections in order, drops malformed or empty ones and fills defaults", () => {
    const doc = migrateReference(valid); expect(doc.sections.map((s) => s.id)).toEqual(["s0"]); expect(doc.sections[0]).toMatchObject({ origin: "user", review: "confirmed", notes: "" });
    expect(doc.grid).toMatchObject({ bpm: 126, source: "library" });
  });
  it("treats detected sections as suggestions to confirm and unknown types as custom", () => {
    const doc = migrateReference({ ...valid, sections: [{ id: "d", type: "weird", start: 0, end: 8, origin: "detected", review: "suggested", confidence: .6 }] });
    expect(doc.sections[0]).toMatchObject({ type: "custom", origin: "detected", review: "suggested", confidence: .6 });
  });
  it("refuses documents it cannot trust", () => {
    expect(() => migrateReference(null)).toThrow(); expect(() => migrateReference({ ...valid, id: "oops" })).toThrow(); expect(() => migrateReference({ ...valid, schemaVersion: TRACER_SCHEMA + 1 })).toThrow(/newer/);
  });
});
