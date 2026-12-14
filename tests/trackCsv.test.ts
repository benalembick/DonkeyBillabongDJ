import { describe, expect, it } from "vitest";
import type { TrackInfo } from "../src/core/engine/types";
import type { IntelligencePersistence, IntelligenceSnapshot, TagRow, TrackIntelligenceRow } from "../src/platform";
import { TrackIntelligenceStore } from "../src/library/TrackIntelligenceStore";
import { applyImport, buildCsv, CSV_COLUMNS, parseCsv, planImport, splitTags, toCsvText } from "../src/library/csv/trackCsv";

class MemIntel implements IntelligencePersistence {
  rows = new Map<string, TrackIntelligenceRow>(); tags = new Map<string, TagRow>();
  async load(): Promise<IntelligenceSnapshot> { return { records: [...this.rows.values()], tags: [...this.tags.values()], trackTags: [...this.rows.values()].flatMap((r) => r.tag_ids.map((t) => ({ ref: r.ref, tag_id: t }))) } as IntelligenceSnapshot; }
  async saveRecords(rows: TrackIntelligenceRow[]) { for (const r of rows) this.rows.set(r.ref, r); }
  async saveTag(t: TagRow) { this.tags.set(t.id, t); }
  async removeTag(id: string) { this.tags.delete(id); }
  async mergeTags() { /* not needed */ }
}
const track = (n: number, o: Partial<TrackInfo> = {}): TrackInfo => ({ ref: `C:\\Music\\t${n}.mp3`, title: `Song ${n}`, artist: `Artist ${n}`, album: "", source: "local", bpm: 120, key: null, ...o } as TrackInfo);
async function rig(tracks: TrackInfo[]) { const persist = new MemIntel(), intel = new TrackIntelligenceStore(persist); await intel.load(); return { intel, persist, tracks }; }
const col = (id: string) => CSV_COLUMNS.findIndex((c) => c.id === id);

describe("CSV text", () => {
  it("round-trips quotes, commas, line breaks and a byte-order mark", () => {
    const rows = [["a", "b,c", 'say "hi"', "line1\nline2", " pad "], ["", "ü é 音", "x", "y", "z"]];
    expect(parseCsv(toCsvText(rows))).toEqual(rows);
    expect(toCsvText(rows).charCodeAt(0)).toBe(0xfeff);
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("splits tag cells on semicolons without duplicating", () => {
    expect(splitTags("Happy; happy ;Chill|Dark;;")).toEqual(["Happy", "Chill", "Dark"]);
  });
});

describe("export", () => {
  it("writes every column, shows what is missing and respects the missing-only filter", async () => {
    const { intel } = await rig([]);
    const full = track(1, { genre: "Pop", year: 2001 }), bare = track(2);
    await intel.update(full.ref, { energy: 7, familiarity: 5, singalong: 5, contentStatus: "clean" });
    const all = parseCsv(buildCsv([full, bare], intel).text);
    expect(all[0]).toEqual(CSV_COLUMNS.map((c) => c.label));
    expect(all).toHaveLength(3);
    expect(all[1]![col("genre")]).toBe("Pop");
    expect(all[2]![col("missing")]).toContain("genre");
    const only = buildCsv([full, bare], intel, { onlyMissing: true });
    expect(only.rows).toBe(2); // full still lacks mood/audience/etc.
  });
  it("never copies the audio energy estimate into the editable energy column", async () => {
    const { intel } = await rig([]);
    const t = track(1, { energy: 6 }), r = parseCsv(buildCsv([t], intel).text)[1]!;
    expect(r[col("energy_audio_estimate")]).toBe("6"); expect(r[col("energy")]).toBe("");
  });
});

describe("import", () => {
  const sheet = (header: string[], ...rows: string[][]) => toCsvText([header, ...rows]);
  it("an untouched download produces no changes", async () => {
    const { intel } = await rig([]);
    const ts = [track(1, { genre: "Hip Hop", year: 2010 }), track(2)];
    await intel.update(ts[1]!.ref, { energy: 4 });
    const plan = planImport(buildCsv(ts, intel).text, ts, intel);
    expect(plan.rows).toHaveLength(0); expect(plan.unchanged).toBe(2); expect(plan.fatal).toBeNull();
  });
  it("applies edited cells with provenance, creates tags, replaces within a column and leaves blanks alone", async () => {
    const { intel, persist } = await rig([]);
    const ts = [track(1), track(2)];
    const mood = await intel.createTag("mood", "Happy"); await intel.update(ts[0]!.ref, { addTagIds: [mood.id], energy: 3 });
    const h = CSV_COLUMNS.map((c) => c.label), row = (t: TrackInfo, o: Record<string, string>) => h.map((c) => (c === "ref" ? t.ref : o[c] ?? ""));
    const text = sheet(h, row(ts[0]!, { genre: "hip hop", year: "1999", energy: "", mood: "Chill; Dark", audience: "Adults" }), row(ts[1]!, { energy: "9", content_status: "clean", singalong: "7" }));
    const plan = planImport(text, ts, intel);
    expect(plan.rows).toHaveLength(2); expect(plan.newTags.map((t) => t.name).sort()).toEqual(["Adults", "Chill", "Dark"]);
    const r = await applyImport(plan, { intel });
    expect(r).toEqual({ updated: 2, tagsCreated: 3 });
    const a = intel.get(ts[0]!.ref), names = (ids: string[]) => ids.map((id) => intel.getState().tags.find((t) => t.id === id)!.name).sort();
    expect(a.genre).toBe("Hip-Hop"); expect(a.year).toBe(1999); expect(a.energy).toBe(3); // blank energy untouched
    expect(names(a.tagIds)).toEqual(["Adults", "Chill", "Dark"]); // Happy removed: the mood cell lists all moods
    expect(a.provenance.genre?.source).toBe("user-assigned");
    const b = intel.get(ts[1]!.ref); expect([b.energy, b.contentStatus, b.singalong]).toEqual([9, "clean", 7]);
    expect(persist.rows.get(ts[1]!.ref)?.energy).toBe(9);
  });
  it("rejects bad cells but still applies the rest of the row", async () => {
    const { intel } = await rig([]);
    const ts = [track(1)], h = CSV_COLUMNS.map((c) => c.label);
    const plan = planImport(toCsvText([h, h.map((c) => (c === "ref" ? ts[0]!.ref : c === "energy" ? "11" : c === "year" ? "1850" : c === "content_status" ? "maybe" : c === "familiarity" ? "6" : ""))]), ts, intel);
    expect(plan.rejected.map((x) => x.column).sort()).toEqual(["content_status", "energy", "year"]);
    expect(plan.rows[0]?.fields).toEqual({ familiarity: 6 });
  });
  it("matches by artist and title when the ref column is absent, and reports unknown rows", async () => {
    const { intel } = await rig([]);
    const ts = [track(1)];
    const plan = planImport(toCsvText([["artist", "title", "energy"], ["Artist 1", "Song 1", "8"], ["Nobody", "Nothing", "5"]]), ts, intel);
    expect(plan.rows[0]?.ref).toBe(ts[0]!.ref); expect(plan.unmatched).toHaveLength(1);
  });
  it("explains unusable files", async () => {
    const { intel } = await rig([]);
    expect(planImport("", [], intel).fatal).toMatch(/empty/);
    expect(planImport("foo,bar\n1,2\n", [], intel).fatal).toMatch(/ref/);
    expect(planImport("ref,colour\nx,red\n", [], intel).fatal).toMatch(/None of the columns/);
  });
  it("accepts friendly header spellings", async () => {
    const { intel } = await rig([]);
    const ts = [track(1)], plan = planImport(toCsvText([["Ref", "Sing-Along", "Set Suitability"], [ts[0]!.ref, "4", "Peak Time"]]), ts, intel);
    expect(plan.rows[0]?.fields).toEqual({ singalong: 4 }); expect(plan.newTags[0]).toEqual({ category: "set", name: "Peak Time" });
  });
});
