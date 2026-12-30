import { describe, expect, it } from "vitest";
import { analyseReference } from "../src/tracer/analysis/analyse";
import { adaptPlan, planFromReference, planFromTemplate, planSeconds, setDropCount, totalBars } from "../src/tracer/arrangement/plan";
import { generate, generatedSummary, grooveNotes } from "../src/tracer/arrangement/generate";
import { applyGenerated, defaultApplyOptions } from "../src/tracer/arrangement/apply";
import { compareWithProduction, productionSections, roleOfTrack } from "../src/tracer/arrangement/compare";
import { STARTER_TEMPLATES, duplicateTemplate, exportTemplate, importTemplate, migrateTemplate, searchTemplates, templateFromPlan } from "../src/tracer/arrangement/templates";
import { noAdapt, type ArrangementPlan } from "../src/tracer/arrangement/types";
import { blankProject, instrumentTrack, migrateProject, type MidiClip } from "../src/production/types";
import { docIdFor, migrateReference, type ReferenceDoc } from "../src/tracer/types";
import { BAR, BPM, RATE, synth } from "./tracer-fixtures";

const grid = { bpm: BPM, firstBeat: 0, beatsPerBar: 4 };
let cached: { s: ReturnType<typeof synth>; r: Awaited<ReturnType<typeof analyseReference>> } | null = null; // the analysis is slow; run it once for the whole file
async function referenceDoc(withAnalysis = true): Promise<ReferenceDoc> {
  if (!cached) { const s = synth(); cached = { s, r: await analyseReference(s.mono, RATE, grid) }; } const { s, r } = cached;
  const base = migrateReference({ id: docIdFor("fx"), hash: "fx", ref: "/fx.wav", title: "Fixture", duration: s.duration, grid: { ...grid, source: "manual", confidence: 1 }, sections: r.sections.map((x) => ({ ...x, review: "confirmed" })), analysis: withAnalysis ? r.analysis : null, offset: 0 });
  return base;
}
const plain = (): ArrangementPlan => ({ title: "T", genre: "House", bpm: 128, beatsPerBar: 4, origin: { kind: "template", id: "x", title: "T" }, warnings: [], sections: [
  { id: "a", type: "intro", name: "Intro", bars: 16, energy: .2, roles: ["percussion"], notes: [], tasks: [] }, { id: "b", type: "build-up", name: "Build", bars: 8, energy: .6, roles: ["drums", "fx"], notes: ["n"], tasks: ["t"] },
  { id: "c", type: "drop", name: "Drop 1", bars: 32, energy: 1, roles: ["drums", "bass", "lead"], notes: [], tasks: ["t"] }, { id: "d", type: "breakdown", name: "Breakdown", bars: 16, energy: .3, roles: ["chords", "vocal"], notes: [], tasks: [] },
  { id: "e", type: "drop", name: "Drop 2", bars: 32, energy: 1, roles: ["drums", "bass", "lead"], notes: [], tasks: ["t"] }, { id: "f", type: "outro", name: "Outro", bars: 16, energy: .2, roles: ["drums"], notes: [], tasks: [] }] });

describe("plan from a reference", () => {
  it("counts sections in whole bars on the grid and uses only confirmed sections by default", async () => {
    const doc = await referenceDoc(); doc.sections[1] = { ...doc.sections[1], review: "suggested" }; const p = planFromReference(doc);
    expect(p.sections).toHaveLength(doc.sections.length - 1); expect(p.bpm).toBe(BPM);
    for (const s of p.sections) expect(Number.isInteger(s.bars)).toBe(true);
    expect(totalBars(planFromReference(doc, { includeSuggested: true }))).toBeGreaterThan(totalBars(p));
  });
  it("never uses rejected sections and says so when there is nothing to use", async () => {
    const doc = await referenceDoc(); doc.sections = doc.sections.map((s) => ({ ...s, review: "rejected" as const })); const p = planFromReference(doc);
    expect(p.sections).toHaveLength(0); expect(p.warnings.join(" ")).toMatch(/No confirmed sections/);
  });
  it("derives energy and layer roles from the analysis, and falls back to generic defaults without one", async () => {
    const doc = await referenceDoc(true); const p = planFromReference(doc); const drop = p.sections.find((s) => s.name === "Drop 1")!; const brk = p.sections.find((s) => s.name === "Breakdown")!;
    expect(drop.energy).toBeGreaterThan(brk.energy); expect(drop.roles).toContain("bass"); expect(brk.roles).not.toContain("bass");
    const bare = planFromReference(await referenceDoc(false)); expect(bare.warnings.join(" ")).toMatch(/No current analysis/);
  });
  it("refuses to count bars without a beat grid", async () => { const doc = await referenceDoc(); doc.grid = { ...doc.grid, bpm: 0 }; expect(planFromReference(doc).sections).toHaveLength(0); });
  it("does not carry any reference audio or analysis arrays into the plan", async () => {
    const p = planFromReference(await referenceDoc()); const json = JSON.stringify(p); expect(json.length).toBeLessThan(8000); expect(json).not.toMatch(/curves|ssm|peaks/);
  });
});

describe("adapting a plan", () => {
  it("adds and removes whole break/build/drop blocks to reach the requested number of drops", () => {
    const p = plain(); const one = setDropCount(p.sections, 1).sections; expect(one.filter((s) => s.type === "drop")).toHaveLength(1); expect(one.map((s) => s.name)).toEqual(["Intro", "Build", "Drop 1", "Outro"]);
    const three = setDropCount(p.sections, 3).sections; expect(three.filter((s) => s.type === "drop")).toHaveLength(3); expect(three.at(-1)!.type).toBe("outro");
    expect(new Set(three.map((s) => s.id)).size).toBe(three.length);
  });
  it("applies section lengths and a target duration", () => {
    const r = adaptPlan(plain(), { ...noAdapt(), introBars: 8, outroBars: 8, targetSeconds: 180 });
    expect(r.plan.sections.find((s) => s.type === "intro")!.bars).toBe(8); expect(r.plan.sections.find((s) => s.type === "outro")!.bars).toBe(8);
    expect(Math.abs(planSeconds(r.plan) - 180)).toBeLessThan(180 * .06);
  });
  it("radio edit, extended mix and short edit land near their target lengths", () => {
    for (const [preset, secs] of [["radio", 180], ["extended", 390], ["short", 90]] as const) {
      const r = adaptPlan(plain(), { ...noAdapt(), preset }); expect(Math.abs(planSeconds(r.plan) - secs)).toBeLessThan(secs * .12);
    }
    expect(adaptPlan(plain(), { ...noAdapt(), preset: "short" }).plan.sections.filter((s) => s.type === "drop")).toHaveLength(1);
  });
  it("re-times to another tempo without changing bar counts", () => {
    const r = adaptPlan(plain(), { ...noAdapt(), bpm: 140 }); expect(r.plan.bpm).toBe(140); expect(totalBars(r.plan)).toBe(totalBars(plain())); expect(planSeconds(r.plan)).toBeLessThan(planSeconds(plain()));
  });
  it("does not change the plan it is given", () => { const p = plain(); adaptPlan(p, { ...noAdapt(), drops: 1, targetSeconds: 100 }); expect(totalBars(p)).toBe(120); });
  it("says so when there is no drop to adjust", () => { const p = plain(); p.sections = p.sections.filter((s) => s.type !== "drop"); expect(adaptPlan(p, { ...noAdapt(), drops: 2 }).notes.join(" ")).toMatch(/no drop/); });
});

describe("generation modes", () => {
  it("A — structure only: markers, nothing else", () => { const g = generate(plain(), "structure"); expect(g.markers).toHaveLength(6); expect(g.tracks).toHaveLength(0); expect(g.plan).toHaveLength(0); expect(g.markers[2].startBar).toBe(24); });
  it("B — lanes: tracks for the roles used, no clips", () => { const g = generate(plain(), "lanes"); expect(g.tracks.map((t) => t.role).sort()).toEqual(["bass", "chords", "drums", "fx", "lead", "percussion", "vocal"].sort()); expect(g.tracks.every((t) => t.clips.length === 0)).toBe(true); });
  it("C — guided: empty MIDI clips only where a role plays, notes and tasks, none on audio roles", () => {
    const g = generate(plain(), "guided"); const bass = g.tracks.find((t) => t.role === "bass")!; expect(bass.clips.map((c) => c.name)).toEqual(["Drop 1 · Bass", "Drop 2 · Bass"]); expect(bass.clips.every((c) => c.notes.length === 0)).toBe(true);
    expect(g.tracks.find((t) => t.role === "vocal")!.clips).toHaveLength(0); expect(g.plan).toHaveLength(6); expect(generatedSummary(g).notes).toBe(0);
  });
  it("D — starter groove: generic drum notes only in the Drums clips; every other clip stays empty", () => {
    const g = generate(plain(), "groove"); const drums = g.tracks.find((t) => t.role === "drums")!; expect(drums.clips.some((c) => c.notes.length > 0)).toBe(true);
    for (const t of g.tracks.filter((x) => x.role !== "drums")) for (const c of t.clips) expect(c.notes).toHaveLength(0);
    for (const c of drums.clips) for (const n of c.notes) { expect(n.start).toBeGreaterThanOrEqual(0); expect(n.start).toBeLessThan(c.bars * 4); expect(n.velocity).toBeGreaterThan(0); expect(n.velocity).toBeLessThanOrEqual(127); }
  });
  it("the groove is the generic four-on-the-floor pattern, thinner in a breakdown and busier into a drop", () => {
    const drop = grooveNotes("drop", 1, 1); expect(drop.filter((n) => n.pitch === 36).map((n) => n.start)).toEqual([0, 1, 2, 3]); expect(drop.filter((n) => n.pitch === 39).map((n) => n.start)).toEqual([1, 3]);
    expect(grooveNotes("breakdown", 4, .25)).toHaveLength(0); expect(grooveNotes("drop", 4, 1).length).toBeGreaterThan(grooveNotes("intro", 4, .3).length);
    const roll = grooveNotes("build-up", 4, .6).filter((n) => n.pitch === 38); const first = roll.filter((n) => n.start < 4).length, last = roll.filter((n) => n.start >= 12).length; expect(last).toBeGreaterThan(first);
  });
});

describe("applying to a project", () => {
  it("adds markers, tracks and clips at the right times without touching existing clips or tracks", () => {
    const project = blankProject(); const track = instrumentTrack("Mine", "synth"); const clip: MidiClip = { type: "midi", id: "mine", name: "Mine", start: 5, duration: 2, gain: 1, muted: false, notes: [], patternBars: 1, swing: 0 }; track.clips.push(clip); project.tracks.push(track);
    const before = structuredClone(project); const { project: p, report } = applyGenerated(project, generate(plain(), "guided"), { ...defaultApplyOptions(), setBpm: 128 });
    expect(project).toEqual(before); // the input is never modified
    for (const t of before.tracks.filter((x) => x.clips.length)) expect(p.tracks.find((x) => x.id === t.id)!.clips).toEqual(t.clips); // existing clips unchanged
    const bar = 4 * 60 / 128; const names = p.markers.map((m) => m.label); expect(names).toEqual(["INTRO", "BUILD", "DROP 1", "BREAKDOWN", "DROP 2", "OUTRO"]); expect(p.markers.find((m) => m.label === "DROP 1")!.time).toBeCloseTo(24 * bar, 6);
    expect(p.bpm).toBe(128); expect(report.clips).toBeGreaterThan(0); expect(p.plan?.sections).toHaveLength(6); expect(report.untouched.join(" ")).toMatch(/existing clips stay/);
    const bass = p.tracks.find((t) => t.name === "Bass")!; expect(bass.clips[0]).toMatchObject({ type: "midi", patternBars: 32 }); expect((bass.clips[0] as MidiClip).notes).toHaveLength(0);
  });
  it("replaces only the untouched default INTRO marker and keeps the user's own markers unless told to replace them", () => {
    const project = blankProject(); project.markers.push({ id: "m", time: 10, label: "MY IDEA" });
    const kept = applyGenerated(project, generate(plain(), "structure"), defaultApplyOptions()).project; expect(kept.markers.some((m) => m.label === "MY IDEA")).toBe(true); expect(kept.markers.filter((m) => m.label === "INTRO")).toHaveLength(1);
    const replaced = applyGenerated(project, generate(plain(), "structure"), { ...defaultApplyOptions(), replaceMarkers: true }).project; expect(replaced.markers.some((m) => m.label === "MY IDEA")).toBe(false);
  });
  it("reuses a same-named empty track, but adds a new one when the clips would land on existing material", () => {
    const project = blankProject(); const drums = project.tracks.find((t) => t.name === "Drums")!;
    const free = applyGenerated(project, generate(plain(), "guided"), defaultApplyOptions()); expect(free.project.tracks.filter((t) => t.name === "Drums")).toHaveLength(1); expect(free.report.tracksReused).toBeGreaterThan(0);
    drums.clips.push({ type: "midi", id: "x", name: "x", start: 0, duration: 60, gain: 1, muted: false, notes: [], patternBars: 1, swing: 0 });
    const busy = applyGenerated(project, generate(plain(), "guided"), defaultApplyOptions()); expect(busy.project.tracks.filter((t) => t.name.startsWith("Drums"))).toHaveLength(2); expect(busy.project.tracks.find((t) => t.name === "Drums")!.clips).toHaveLength(1);
  });
  it("keeps an existing plan (and its ticked tasks) unless replacement is chosen", () => {
    const first = applyGenerated(blankProject(), generate(plain(), "guided"), defaultApplyOptions()).project; first.plan!.sections[1].tasks[0] = { ...first.plan!.sections[1].tasks[0], done: true };
    const again = applyGenerated(first, generate(plain(), "guided"), defaultApplyOptions()); expect(again.report.planKept).toBe(true); expect(again.project.plan!.sections[1].tasks[0].done).toBe(true); expect(again.report.conflicts.join(" ")).toMatch(/ticked task/);
    expect(applyGenerated(first, generate(plain(), "guided"), { ...defaultApplyOptions(), replacePlan: true }).project.plan!.sections[1].tasks[0].done).toBe(false);
  });
  it("contains no audio clips: generated content is markers, tracks, empty/pattern MIDI clips and text", () => {
    const p = applyGenerated(blankProject(), generate(plain(), "groove"), defaultApplyOptions()).project; expect(p.tracks.flatMap((t) => t.clips).every((c) => c.type === "midi")).toBe(true); expect(JSON.stringify(p)).not.toMatch(/sha256|\.wav|\.mp3|production-source/);
  });
  it("round-trips through project migration with the plan intact", () => { const p = applyGenerated(blankProject(), generate(plain(), "guided"), defaultApplyOptions()).project; expect(migrateProject(JSON.parse(JSON.stringify(p)))!.plan?.sections).toHaveLength(6); });
  it("leaves older projects without a plan working", () => { expect(migrateProject(blankProject())!.plan).toBeUndefined(); });
});

describe("comparing with your own arrangement", () => {
  it("measures your sections from the markers and lists the layers that are missing or extra", () => {
    const project = applyGenerated(blankProject(), generate(plain(), "guided"), { ...defaultApplyOptions(), setBpm: 128 }).project;
    const rows = compareWithProduction(plain(), project); expect(rows.every((r) => r.diffBars === 0)).toBe(true);
    expect(rows.find((r) => r.ref.name === "Drop 1")!.missing).toEqual([]); // every role the plan has was generated
    const bassTrack = project.tracks.find((t) => t.name === "Bass")!; bassTrack.clips = []; const again = compareWithProduction(plain(), project);
    expect(again.find((r) => r.ref.name === "Drop 1")!.missing).toContain("bass");
  });
  it("guesses a role from the track's name and type, and reads sections from the markers", () => {
    expect(roleOfTrack(instrumentTrack("Sub Bass", "synth"))).toBe("bass"); expect(roleOfTrack(instrumentTrack("Kit", "drums"))).toBe("drums"); expect(roleOfTrack({ ...instrumentTrack("Vox", "synth"), name: "Vocal Lead" })).toBe("vocal");
    const p = blankProject(); p.markers = [{ id: "a", time: 0, label: "A" }, { id: "b", time: BAR * 8, label: "B" }]; p.bpm = BPM; const s = productionSections(p); expect(s[0].bars).toBeCloseTo(8, 5);
  });
});

describe("templates", () => {
  it("builds a template from a plan with structure only", async () => {
    const t = templateFromPlan(plain(), { name: "Mine", genre: "House", tags: ["club"] }); expect(t.sections).toHaveLength(6); expect(t.provenance).toBeNull(); expect(migrateTemplate(JSON.parse(JSON.stringify(t)))).toEqual(t);
    const doc = await referenceDoc(); expect(JSON.stringify(templateFromPlan(planFromReference(doc), { name: "x" }))).not.toMatch(/fx\.wav|curves|peaks|ssm/);
  });
  it("only records the source track when asked", () => { const t = templateFromPlan(plain(), { name: "x", includeProvenance: true, provenance: { title: "Song", artist: "A" } }); expect(t.provenance).toEqual({ title: "Song", artist: "A" }); });
  it("exports and imports with a NEW id so an import can never overwrite one of yours", () => {
    const t = templateFromPlan(plain(), { name: "Mine" }); const back = importTemplate(exportTemplate(t)); expect(back.id).not.toBe(t.id); expect(back.sections).toEqual(t.sections); expect(back.name).toBe("Mine");
    expect(() => importTemplate("{not json")).toThrow(/valid JSON/); expect(() => importTemplate(JSON.stringify({ format: "other" }))).toThrow(/not a DonkeyBillabongDJ/);
  });
  it("rejects unusable data and clamps odd values", () => {
    expect(() => migrateTemplate({ id: "nope", sections: [{ type: "drop", bars: 8 }] })).toThrow(/valid id/); expect(() => migrateTemplate({ id: "tracertpl_a", sections: [] })).toThrow(/no sections/); expect(() => migrateTemplate({ id: "tracertpl_a", schemaVersion: 9, sections: [{}] })).toThrow(/newer/);
    const t = migrateTemplate({ id: "tracertpl_a", sections: [{ type: "weird", bars: 9999, energy: 4, roles: ["bass", "nonsense"] }], bpmMin: 5, bpmMax: 9999 }); expect(t.sections[0]).toMatchObject({ type: "custom", bars: 256, energy: 1, roles: ["bass"] }); expect(t.bpmMin).toBe(40); expect(t.bpmMax).toBe(240);
  });
  it("duplicates built-in starters into editable copies and searches / filters", () => {
    const d = duplicateTemplate(STARTER_TEMPLATES[0]); expect(d.builtin).toBeUndefined(); expect(d.id).not.toBe(STARTER_TEMPLATES[0].id); expect(d.name).toMatch(/copy/);
    expect(searchTemplates(STARTER_TEMPLATES, "techno").map((t) => t.genre)).toEqual(["Techno"]); expect(searchTemplates(STARTER_TEMPLATES, "", { favourites: true })).toHaveLength(0); expect(searchTemplates([{ ...d, archived: true }], "", { archived: true })).toHaveLength(1);
  });
  it("ships original starters whose plans generate cleanly", () => {
    for (const t of STARTER_TEMPLATES) { expect(t.builtin).toBe(true); const p = planFromTemplate(t); expect(totalBars(p)).toBeGreaterThan(32); expect(generate(p, "groove").markers).toHaveLength(t.sections.length); }
  });
});
