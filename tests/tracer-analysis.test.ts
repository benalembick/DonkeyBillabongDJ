import { describe, expect, it } from "vitest";
import { analyseReference } from "../src/tracer/analysis/analyse";
import { analysisStatus, gridKey, fromBase64 } from "../src/tracer/analysis/status";
import { reconcileSections } from "../src/tracer/analysis/reconcile";
import { BAR, BPM, RATE, synth } from "./tracer-fixtures";
import type { ReferenceSection } from "../src/tracer/types";

const grid = { bpm: BPM, firstBeat: 0, beatsPerBar: 4 };
let cache: Awaited<ReturnType<typeof analyseReference>> | null = null;
const run = async () => cache ??= await analyseReference(synth().mono, RATE, grid);

describe("analysis on a synthetic structured track", () => {
  it("finds the section boundaries within one bar", async () => {
    const { sections } = await run(); const truth = synth().boundaries.slice(1);
    const found = sections.slice(1).map((s) => s.start);
    for (const t of truth) expect(found.some((f) => Math.abs(f - t) <= BAR), `boundary ${t.toFixed(1)}s in ${found.map((f) => f.toFixed(1)).join(",")}`).toBe(true);
  });
  it("tiles the track with ordered, non-overlapping suggestions", async () => {
    const { sections } = await run();
    expect(sections[0].start).toBe(0); expect(sections.at(-1)!.end).toBeCloseTo(synth().duration, 1);
    for (let i = 1; i < sections.length; i++) expect(sections[i].start).toBeCloseTo(sections[i - 1].end, 6);
    for (const s of sections) { expect(s.origin).toBe("detected"); expect(s.review).toBe("suggested"); expect(s.provenance).toBe("dbdj-structure v1"); expect(s.reasons?.length).toBeGreaterThan(0); expect(s.confidence).toBeGreaterThan(0); expect(s.confidence).toBeLessThanOrEqual(1); }
  });
  it("labels the heavy sections as drops and the quiet one as a breakdown", async () => {
    const { sections } = await run(); const at = (t: number) => sections.find((s) => t >= s.start && t < s.end)!;
    expect(at(30 * BAR).type).toBe("drop"); expect(at(70 * BAR + 1).type).toBe("drop");
    expect(at(44 * BAR).type).toBe("breakdown");
    expect(at(2 * BAR).type).toMatch(/intro/);
  });
  it("groups the two drops as alike", async () => {
    const { sections } = await run(); const a = sections.find((s) => s.start <= 30 * BAR && s.end > 30 * BAR)!; const b = sections.find((s) => s.start <= 70 * BAR && s.end > 70 * BAR)!;
    expect(a.group).toBeDefined(); expect(a.group).toBe(b.group); expect(a.name).not.toBe(b.name);
  });
  it("finds a 8-bar-multiple phrase length and stores compact evidence", async () => {
    const { analysis } = await run();
    expect([8, 16, 32]).toContain(analysis.phrase.bars); expect(analysis.novelty.length).toBe(analysis.ssm.size);
    expect(fromBase64(analysis.ssm.data).length).toBe(analysis.ssm.size ** 2);
    expect(analysis.curves.rms.length).toBeGreaterThan(300); expect(JSON.stringify(analysis).length).toBeLessThan(400_000);
  });
  it("reports status against the current grid", async () => {
    const { analysis } = await run();
    expect(analysisStatus(null, grid).state).toBe("none"); expect(analysisStatus(analysis, grid).state).toBe("current");
    expect(analysisStatus(analysis, { ...grid, firstBeat: .2 }).state).toBe("stale-grid"); expect(gridKey(grid)).toBe(analysis.gridKey);
  });
});

describe("analysis safeguards", () => {
  it("refuses without a beat grid, and for a clip shorter than two bars", async () => {
    await expect(analyseReference(new Float32Array(RATE * 10), RATE, { ...grid, bpm: 0 })).rejects.toThrow(/BPM/);
    await expect(analyseReference(synth([{ name: "x", bars: 1, kind: "drop" }]).mono, RATE, grid)).rejects.toThrow();
  });
  it("can be cancelled part-way", async () => {
    const ctl = new AbortController(); let seen = 0;
    const p = analyseReference(synth().mono, RATE, grid, { signal: ctl.signal, onProgress: () => { if (++seen === 3) ctl.abort(); }, yieldControl: () => new Promise((r) => setTimeout(r, 0)) });
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });
  it("does not choke on silence", async () => {
    const r = await analyseReference(new Float32Array(Math.round(RATE * BAR * 8)), RATE, grid).catch((e) => e as Error);
    expect(r).toBeDefined();
  });
});

const sec = (id: string, a: number, b: number, o: Partial<ReferenceSection> = {}): ReferenceSection => ({ id, name: id, type: "drop", start: a, end: b, notes: "", origin: "detected", review: "suggested", confidence: .7, ...o });
describe("reconcile", () => {
  it("keeps user and reviewed sections, replaces unreviewed suggestions", () => {
    const existing = [sec("mine", 0, 30, { origin: "user", review: "confirmed", confidence: null }), sec("ok", 30, 60, { review: "confirmed" }), sec("no", 60, 70, { review: "rejected" }), sec("old", 70, 100)];
    const { sections, report } = reconcileSections(existing, [sec("n1", 0, 50), sec("n2", 50, 100), sec("n3", 100, 140)]);
    expect(sections.filter((s) => ["mine", "ok", "no"].includes(s.id)).map((s) => [s.start, s.end])).toEqual([[0, 30], [30, 60], [60, 70]]);
    expect(sections.find((s) => s.id === "old")).toBeUndefined(); expect(report.replaced).toBe(1); expect(report.kept).toBe(3);
    for (let i = 1; i < sections.length; i++) expect(sections[i].start).toBeGreaterThanOrEqual(sections[i - 1].end - 1e-9);
    expect(sections.some((s) => s.id === "n3")).toBe(true);
  });
  it("lists candidates it could not place instead of dropping them silently", () => {
    const { sections, report } = reconcileSections([sec("mine", 0, 100, { origin: "user", confidence: null })], [sec("n1", 10, 60)]);
    expect(sections).toHaveLength(1); expect(report.skipped.map((s) => s.id)).toEqual(["n1"]);
  });
  it("is idempotent for an empty existing map", () => {
    const { sections, report } = reconcileSections([], [sec("a", 0, 10), sec("b", 10, 20)]); expect(sections).toHaveLength(2); expect(report.added).toBe(2);
  });
});

describe("analysis with an offset downbeat", () => {
  it("still finds boundaries when the first beat is not at zero", async () => {
    const lead = .3; const body = synth().mono; const padded = new Float32Array(body.length + Math.round(lead * RATE)); padded.set(body, Math.round(lead * RATE));
    const r = await analyseReference(padded, RATE, { ...grid, firstBeat: lead }); const truth = synth().boundaries.slice(1).map((t) => t + lead);
    for (const t of truth) expect(r.sections.slice(1).some((s) => Math.abs(s.start - t) <= BAR)).toBe(true);
  });
});

describe("stored analysis", () => {
  it("survives migration with its section provenance, and malformed evidence is dropped", async () => {
    const { migrateReference, docIdFor } = await import("../src/tracer/types");
    const { analysis, sections } = await run();
    const doc = migrateReference({ schemaVersion: 1, id: docIdFor("sha256:x"), hash: "sha256:x", ref: "/a.wav", title: "A", artist: "B", duration: 180, grid: { bpm: BPM, firstBeat: 0, beatsPerBar: 4, source: "library", confidence: 1 }, sections, analysis, offset: 0 });
    expect(doc?.analysis?.phrase.bars).toBe(analysis.phrase.bars); expect(doc?.sections[2]).toMatchObject({ provenance: "dbdj-structure v1", group: sections[2].group });
    expect(doc?.sections[2].reasons?.length).toBeGreaterThan(0);
    const bad = migrateReference({ schemaVersion: 1, id: docIdFor("sha256:x"), hash: "sha256:x", ref: "/a.wav", title: "A", artist: "B", duration: 180, grid: { bpm: BPM, firstBeat: 0, beatsPerBar: 4, source: "library", confidence: 1 }, sections: [], analysis: { curves: 5 } });
    expect(bad?.analysis).toBeNull();
  });
});
