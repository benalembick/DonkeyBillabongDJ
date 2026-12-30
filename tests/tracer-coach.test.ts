import { describe, expect, it, vi } from "vitest";
import { CoachService, type AiPort } from "../src/tracer/coach/CoachService";
import { coachSuggestions, sectionSignature, typeOfLabel } from "../src/tracer/coach/rules";
import { GUIDE_STEPS, currentStep, overallProgress, stepProgress } from "../src/tracer/coach/workflow";
import { defaultGuide, migrateGuide, migrateReferenceSet } from "../src/tracer/coach/types";
import { compareSummaries, dashboard, summarise } from "../src/tracer/coach/dashboard";
import { buildAiPayload } from "../src/tracer/coach/ai";
import { GLOSSARY } from "../src/tracer/coach/glossary";
import { compositePlan, planFromSet, referenceMetrics, setRole } from "../src/tracer/refs/refset";
import { applyGenerated, defaultApplyOptions } from "../src/tracer/arrangement/apply";
import { generate } from "../src/tracer/arrangement/generate";
import { planFromReference, totalBars } from "../src/tracer/arrangement/plan";
import { STARTER_TEMPLATES, exportTemplates, importTemplates, searchTemplates, templateFromPlan } from "../src/tracer/arrangement/templates";
import { blankProject, type ProductionProject } from "../src/production/types";
import { docIdFor, makeTracerId, migrateReference, type ReferenceDoc, type SectionType } from "../src/tracer/types";
import type { StudioPort, TrackTracer } from "../src/tracer/TrackTracer";

const BPM = 128, BAR = 4 * 60 / BPM;
/** A reference with confirmed sections laid out bar after bar (no audio, no analysis). */
function refDoc(title: string, layout: [SectionType, number][], extra: Partial<ReferenceDoc> = {}): ReferenceDoc {
  let bar = 0; const sections = layout.map(([type, bars], i) => { const s = { id: `s${i}`, name: type === "drop" ? `Drop ${layout.slice(0, i + 1).filter((l) => l[0] === "drop").length}` : type[0].toUpperCase() + type.slice(1), type, start: bar * BAR, end: (bar + bars) * BAR, notes: "", origin: "user", review: "confirmed", confidence: null }; bar += bars; return s; });
  return migrateReference({ id: docIdFor(title), hash: title, ref: `/music/${title}.wav`, title, artist: "Artist", duration: bar * BAR, grid: { bpm: BPM, firstBeat: 0, beatsPerBar: 4, source: "manual", confidence: 1 }, sections, analysis: null, offset: 0, ...extra });
}
const CLUB: [SectionType, number][] = [["intro", 16], ["build-up", 8], ["drop", 32], ["breakdown", 16], ["build-up", 8], ["drop", 32], ["outro", 16]];
const generated = (doc: ReferenceDoc, mode: "guided" | "groove" = "guided"): ProductionProject => applyGenerated(blankProject(), generate(planFromReference(doc), mode), { ...defaultApplyOptions(), setBpm: BPM }).project;

describe("guide state", () => {
  it("validates stored data and falls back to defaults for garbage", () => {
    expect(migrateGuide(null)).toEqual(defaultGuide()); expect(migrateGuide("x").level).toBe("beginner"); expect(migrateGuide({ level: "wizard" }).level).toBe("beginner");
    const g = migrateGuide({ level: "advanced", steps: { map: { status: "done", items: { markers: true, junk: "yes" } }, bogus: { status: "done" } }, notes: [{ text: "hello", at: 1 }, { nope: 1 }], dismissed: ["a", 3], milestones: [{ name: "m", summary: { bpm: 120, tracks: [{ name: "Bass", role: "bass", clips: 2 }, { role: "weird" }], sections: [] } }] });
    expect(g.level).toBe("advanced"); expect(g.steps.map).toEqual({ status: "done", items: { markers: true } }); expect(Object.keys(g.steps)).toEqual(["map"]); expect(g.notes).toHaveLength(1); expect(g.dismissed).toEqual(["a"]); expect(g.milestones[0].summary.tracks[1].role).toBeNull();
  });
  it("limits sizes", () => { expect(migrateGuide({ notes: Array.from({ length: 500 }, () => ({ text: "x" })) }).notes).toHaveLength(200); });
  it("keeps a reference set clean: unique, valid roles, capped", () => {
    const s = migrateReferenceSet({ items: [{ docId: "a", title: "A", role: "primary" }, { docId: "a", title: "dup" }, { docId: "b", role: "nonsense" }, ...Array.from({ length: 20 }, (_, i) => ({ docId: `c${i}` }))] })!;
    expect(s.items[0].role).toBe("primary"); expect(s.items.filter((i) => i.docId === "a")).toHaveLength(1); expect(s.items[1].role).toBe("other"); expect(s.items.length).toBe(8); expect(migrateReferenceSet({})).toBeUndefined();
  });
});

describe("guided workflow", () => {
  it("has the seven steps with unique item ids", () => {
    expect(GUIDE_STEPS.map((s) => s.id)).toEqual(["reference", "map", "skeleton", "drop", "arrangement", "mix", "finish"]);
    for (const s of GUIDE_STEPS) expect(new Set(s.items.map((i) => i.id)).size).toBe(s.items.length);
  });
  it("counts only what you tick, and lets you skip, finish and reset steps", () => {
    const g = defaultGuide(); const step = GUIDE_STEPS[0]; expect(stepProgress(g, step)).toMatchObject({ done: 0, status: "todo" }); expect(currentStep(g).id).toBe("reference");
    g.steps.reference = { status: "todo", items: { select: true, analyse: true } }; expect(stepProgress(g, step).done).toBe(2);
    g.steps.reference.status = "done"; expect(stepProgress(g, step).done).toBe(step.items.length); expect(currentStep(g).id).toBe("map");
    g.steps.map = { status: "skipped", items: {} }; expect(overallProgress(g).total).toBe(GUIDE_STEPS.reduce((n, s) => n + s.items.length, 0) - GUIDE_STEPS[1].items.length); expect(currentStep(g).id).toBe("skeleton");
  });
  it("shows what the app can see but never counts it as progress", () => {
    const g = defaultGuide(); const doc = refDoc("A", CLUB); const project = generated(doc); const ctx = { doc, project, guide: g };
    expect(GUIDE_STEPS[0].items.find((i) => i.id === "select")!.detect!(ctx)).toBe(true); expect(GUIDE_STEPS[1].items.find((i) => i.id === "framework")!.detect!(ctx)).toBe(true);
    expect(overallProgress(g).done).toBe(0);
  });
});

describe("coach suggestions", () => {
  const filled = (p: ProductionProject): ProductionProject => { for (const t of p.tracks) for (const c of t.clips) if (c.type === "midi" && !c.notes.length) c.notes = [{ id: "n0", pitch: 36, start: 0, duration: .25, velocity: 100, channel: 0 }]; return p; };
  const doc = refDoc("Ref", CLUB); const suggestions = (project: ProductionProject, level: "beginner" | "intermediate" | "advanced" = "advanced", d: ReferenceDoc | null = doc) => coachSuggestions({ level, doc: d, plan: d ? planFromReference(d, { includeSuggested: true }) : null, project });
  const fill = (project: ProductionProject, trackName: string, sectionLabel: string, notes: { pitch: number; start: number }[] = [{ pitch: 36, start: 0 }]) => { const m = project.markers.find((x) => x.label === sectionLabel)!; const next = project.markers.filter((x) => x.time > m.time).sort((a, b) => a.time - b.time)[0]; const t = project.tracks.find((x) => x.name === trackName)!; t.clips.push({ type: "midi", id: makeTracerId("c"), name: "x", start: m.time, duration: (next?.time ?? m.time + 8 * BAR) - m.time, gain: 1, muted: false, notes: notes.map((n, i) => ({ id: `n${i}`, pitch: n.pitch, start: n.start, duration: .25, velocity: 100, channel: 0 })), patternBars: 4, swing: 0 }); };
  it("flags sections that are still empty", () => { const s = suggestions(generated(doc)); expect(s.some((x) => x.rule === "empty-section" && x.section === "DROP 1")).toBe(true); });
  it("says what the reference has that your section lacks, with evidence", () => {
    const p = generated(doc); const drop1 = p.tracks.find((t) => t.name === "Drums")!; for (const c of drop1.clips) (c as { notes: unknown[] }).notes = [{ id: "n", pitch: 36, start: 0, duration: .25, velocity: 100, channel: 0 }];
    for (const t of p.tracks) if (t.name !== "Drums") t.clips = []; // only drums exist
    const s = suggestions(p).filter((x) => x.rule === "missing-roles" && x.section === "DROP 1"); expect(s.length).toBe(1); expect(s[0].evidence).toMatch(/Reference:.*Bass/); expect(s[0].title).toMatch(/Bass/);
  });
  it("tells you to thin a breakdown that keeps the drums and bass the reference removes", () => {
    const p = filled(generated(doc)); const s = suggestions(p); expect(s.some((x) => x.rule === "breakdown-low")).toBe(false); // generated breakdown follows the reference
    const bass = p.tracks.find((t) => t.name === "Bass")!; const m = p.markers.find((x) => x.label === "BREAKDOWN")!; bass.clips.push({ ...structuredClone(bass.clips[0]), id: "extra", start: m.time, duration: 16 * BAR });
    const again = suggestions(p).find((x) => x.rule === "breakdown-low"); expect(again?.section).toBe("BREAKDOWN"); expect(again?.text).toMatch(/drop|bass/i);
  });
  it("notices a missing build-up, and a build-up with no FX/riser", () => {
    const p = filled(generated(doc)); p.markers = p.markers.filter((m) => !/BUILD/.test(m.label)); expect(suggestions(p).some((x) => x.rule === "missing-section")).toBe(true);
    const q = filled(generated(doc)); for (const t of q.tracks) if (t.name === "FX") t.clips = []; expect(suggestions(q).some((x) => x.rule === "build-tension" && /riser|snare/i.test(x.text))).toBe(true);
  });
  it("spots two identical drops, and stops when they differ", () => {
    const p = generated(doc); const a = [{ pitch: 36, start: 0 }, { pitch: 36, start: 1 }, { pitch: 38, start: 2 }, { pitch: 36, start: 3 }];
    fill(p, "Drums", "DROP 1", a); const d2 = p.markers.filter((m) => /DROP/.test(m.label))[1]; fill(p, "Drums", d2.label, a); for (const t of p.tracks) { t.clips = t.clips.filter((c) => c.name === "x" || !/Drop/.test(c.name)); }
    expect(suggestions(p).some((x) => x.rule === "identical-drops" && x.section === d2.label)).toBe(true);
    const q = structuredClone(p); const dr = q.tracks.find((t) => t.name === "Drums")!; const last = dr.clips.filter((c) => c.name === "x").at(-1)!; (last as { notes: { pitch: number }[] }).notes[2].pitch = 39; expect(suggestions(q).some((x) => x.rule === "identical-drops")).toBe(false);
  });
  it("shows more checks at higher levels, never more than the evidence supports", () => {
    const p = filled(generated(doc)); p.bpm = 100; const b = suggestions(p, "beginner"), i = suggestions(p, "intermediate"), a = suggestions(p, "advanced");
    expect(b.length).toBeLessThanOrEqual(i.length); expect(i.length).toBeLessThanOrEqual(a.length); expect(b.some((x) => x.rule === "tempo")).toBe(false); expect(i.some((x) => x.rule === "tempo")).toBe(true);
    for (const x of a) { expect(x.evidence.length).toBeGreaterThan(0); expect(x.text.length).toBeGreaterThan(10); expect(x.id).toBeTruthy(); }
  });
  it("gives stable ids, never changes the project, and copes with no reference or an empty project", () => {
    const p = generated(doc); const before = JSON.stringify(p); expect(suggestions(p).map((x) => x.id)).toEqual(suggestions(p).map((x) => x.id)); expect(JSON.stringify(p)).toBe(before);
    expect(() => suggestions(blankProject(), "advanced", null)).not.toThrow(); expect(suggestions(blankProject(), "advanced", doc).every((x) => x.rule !== "missing-roles")).toBe(true);
  });
  it("prompts for a key when synths exist and none is set", () => { expect(suggestions(blankProject(), "beginner", null).some((x) => x.rule === "key")).toBe(true); const p = blankProject(); p.key = { root: 0, scale: "major" }; expect(suggestions(p, "beginner", null).some((x) => x.rule === "key")).toBe(false); });
  it("reads section types from marker labels and gives comparable section signatures", () => {
    expect(typeOfLabel("DROP 2")).toBe("drop"); expect(typeOfLabel("BREAKDOWN")).toBe("breakdown"); expect(typeOfLabel("Weird")).toBeNull();
    const p = generated(doc); expect(sectionSignature(p, { label: "x", start: 0, end: 1, bars: 1, roles: [] })).toEqual({ sig: "", notes: 0 });
  });
  it("only explains terms it has defined", () => { for (const s of suggestions(generated(doc))) for (const t of s.terms) expect(GLOSSARY.some((g) => g.id === t)).toBe(true); });
});

describe("dashboard and milestones", () => {
  it("shows your ticks and what is detected, separately", () => {
    const doc = refDoc("Ref", CLUB); const p = generated(doc); const g = defaultGuide(); const sec = p.plan!.sections[2]; sec.tasks[0].done = true;
    const d = dashboard(p, g); expect(d.tasks).toEqual({ done: 1, total: p.plan!.sections.reduce((n, s) => n + s.tasks.length, 0) }); expect(d.overall.done).toBe(0); expect(d.outstanding.length).toBeGreaterThan(0); expect(d.sections.every((s) => !s.hasClips)).toBe(true); // empty placeholder clips are not "content"
    for (const t of p.tracks) for (const c of t.clips) if (c.type === "midi") c.notes = [{ id: "n", pitch: 36, start: 0, duration: .25, velocity: 100, channel: 0 }];
    const after = dashboard(p, g); expect(after.sections.every((s) => s.hasClips)).toBe(true); expect(after.instruments.find((i) => i.role === "bass")!.hasClips).toBe(true); expect(after.instruments.find((i) => i.role === "vocal")!.hasClips).toBe(false); // the Vocals audio track has no audio yet expect(after.overall.done).toBe(0);
  });
  it("summarises the structure and compares an earlier milestone with now", () => {
    const doc = refDoc("Ref", CLUB); const p = generated(doc); const g = defaultGuide(); const then = summarise(p, g); expect(then.totalBars).toBe(totalBars(planFromReference(doc))); expect(then.tracks.length).toBe(p.tracks.length);
    const q = structuredClone(p); q.tracks.find((t) => t.name === "Bass")!.clips = []; q.tracks.push({ ...q.tracks[0], id: "t9", name: "New", clips: [] }); const rows = compareSummaries(then, summarise(q, g));
    expect(rows.find((r) => r.what === "Track New")!.change).toBe("added"); expect(rows.find((r) => r.what === "Track Bass")!.change).toBe("changed"); expect(rows.find((r) => r.what === "Tempo")!.change).toBe("same");
  });
});

describe("AI payload (optional, text only)", () => {
  it("contains structure and checks but no titles, artists, paths or audio", () => {
    const doc = refDoc("Secret Song Title", CLUB, { artist: "Famous Artist" }); const p = generated(doc); const plan = planFromReference(doc);
    const payload = buildAiPayload("beginner", plan, p, coachSuggestions({ level: "beginner", doc, plan, project: p }), "How do I make the drop bigger?");
    expect(payload.user).toMatch(/Drop 1/); expect(payload.user).toMatch(/How do I make the drop bigger/); expect(payload.user).not.toMatch(/Secret Song|Famous Artist|\/music|\.wav|sha256/); expect(payload.excludes.join(" ")).toMatch(/audio/i); expect(payload.system).toMatch(/Never suggest copying/);
  });
});

describe("reference set (T7)", () => {
  const A = refDoc("A", CLUB), B = refDoc("B", [["intro", 8], ["build-up", 8], ["drop", 16], ["breakdown", 8], ["build-up", 8], ["drop", 16], ["outro", 8]]), C = refDoc("C", [["intro", 16], ["build-up", 16], ["drop", 32], ["outro", 16]]);
  it("computes comparable metrics per reference", () => {
    const m = referenceMetrics(A); expect(m).toMatchObject({ totalBars: 128, drops: 2, intro: 16, outro: 16, build: 8, breakdown: 16, drop: 32 }); expect(m.sections.at(-1)!.to).toBeCloseTo(1, 6); expect(m.energy).toBeNull(); expect(m.seconds).toBeCloseTo(128 * BAR, 3);
  });
  it("keeps one reference per role and lets a role move", () => {
    let s = migrateReferenceSet({ items: [{ docId: "a", role: "primary" }, { docId: "b", role: "other" }, { docId: "c", role: "other" }] })!; s = setRole(s, "b", "primary"); expect(s.items.map((i) => i.role)).toEqual(["other", "primary", "other"]);
    s = setRole(s, "c", "other"); expect(s.items.filter((i) => i.role === "primary")).toHaveLength(1);
  });
  it("builds from the arrangement reference and reshapes energy from the energy reference", () => {
    const docs = new Map([[A.id, A], [B.id, B]]); const set = migrateReferenceSet({ items: [{ docId: A.id, role: "primary" }, { docId: B.id, role: "energy" }] })!;
    const noEnergy = planFromSet(docs, set)!; expect(noEnergy.sections).toHaveLength(7); expect(noEnergy.warnings.join(" ")).not.toMatch(/Energy shaped/); // B has no analysis curve → unchanged
    expect(planFromSet(new Map(), set)).toBeNull();
  });
  it("makes a composite from what the references share", () => {
    const r = compositePlan([A, B, C].map((d) => ({ title: d.title, plan: planFromReference(d) })))!; const types = r.plan.sections.map((s) => s.type);
    expect(types.filter((t) => t === "intro")).toHaveLength(1); expect(types.at(-1)).toBe("outro"); expect(r.plan.sections.filter((s) => s.type === "drop").length).toBeGreaterThanOrEqual(1);
    expect(r.plan.sections.find((s) => s.type === "intro")!.bars).toBe(16); // median of 16, 8, 16
    for (const s of r.plan.sections) { expect(s.bars % 2).toBe(0); expect(s.roles.length).toBeGreaterThan(0); }
    expect(r.report.perType.find((p) => p.type === "intro")!.lengths.map((l) => l.bars).sort((a, b) => a - b)).toEqual([8, 16, 16]);
    expect(JSON.stringify(r.plan)).not.toMatch(/\.wav|\/music/);
  });
  it("needs two references, skips ones without sections, and warns about very different tempos", () => {
    expect(compositePlan([{ title: "A", plan: planFromReference(A) }])).toBeNull(); const empty = { ...A, sections: [] } as ReferenceDoc;
    const r = compositePlan([A, B, empty].map((d) => ({ title: d.title, plan: planFromReference(d) })))!; expect(r.report.notes.join(" ")).toMatch(/left out/);
    const fast = { ...planFromReference(B), bpm: 174 }; expect(compositePlan([{ title: "A", plan: planFromReference(A) }, { title: "F", plan: fast }])!.report.notes.join(" ")).toMatch(/different tempos/);
  });
});

describe("genre template library (T7)", () => {
  const wanted = ["House", "Deep House", "Tech House", "Progressive House", "Melodic House", "Slap House", "UK Garage", "Bass House", "Trance", "Techno", "Drum & Bass", "Breakbeat", "Disco House", "Dance Pop", "Festival EDM"];
  it("ships all fifteen genres as original, read-only examples", () => {
    const names = STARTER_TEMPLATES.map((t) => t.subgenre || t.genre); for (const w of wanted) expect(names).toContain(w);
    expect(new Set(STARTER_TEMPLATES.map((t) => t.id)).size).toBe(STARTER_TEMPLATES.length); for (const t of STARTER_TEMPLATES) { expect(t.builtin).toBe(true); expect(t.provenance).toBeNull(); expect(t.sections.length).toBeGreaterThan(4); expect(t.bpmMin).toBeLessThanOrEqual(t.bpmMax); expect(t.notes.length).toBeGreaterThan(0); }
  });
  it("filters by genre", () => { expect(searchTemplates(STARTER_TEMPLATES, "", { genre: "House" }).length).toBeGreaterThan(5); });
  it("exports and imports a bundle, with new ids and skipped entries reported", () => {
    const mine = templateFromPlan(planFromReference(refDoc("A", CLUB)), { name: "Mine" }); const bundle = exportTemplates([STARTER_TEMPLATES[0], mine]); const r = importTemplates(bundle);
    expect(r.templates).toHaveLength(2); expect(r.templates.every((t) => !t.builtin && t.id !== mine.id && t.id !== STARTER_TEMPLATES[0].id)).toBe(true);
    const broken = JSON.stringify({ format: "DonkeyBillabongDJ Arrangement Template", version: 1, templates: [JSON.parse(bundle).templates[0], { nope: 1 }] }); expect(importTemplates(broken)).toMatchObject({ skipped: 1 });
    expect(() => importTemplates(JSON.stringify({ format: "DonkeyBillabongDJ Arrangement Template", templates: [] }))).toThrow(/no usable/);
    expect(importTemplates(JSON.stringify({ format: "DonkeyBillabongDJ Arrangement Template", version: 1, template: JSON.parse(bundle).templates[1] })).templates).toHaveLength(1);
  });
});

// ─── service ───
function rig(opts: { ai?: Partial<AiPort> & { ok?: boolean } | null } = {}) {
  let project = generated(refDoc("Ref", CLUB)); const doc = refDoc("Ref", CLUB); const docs = new Map<string, ReferenceDoc>([[doc.id, doc]]); const edits: { message: string; undoable: boolean }[] = []; const listeners = new Set<() => void>(); const open = vi.fn(async () => undefined);
  const studio = { getState: () => ({ playing: false, position: 0, project }), subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); }, editProject: (change: (p: ProductionProject) => ProductionProject, message: string, undoable = true) => { edits.push({ message, undoable }); project = change(structuredClone(project)); listeners.forEach((l) => l()); } } as unknown as StudioPort;
  const tracer = { getState: () => ({ doc }), savedReference: (id: string) => docs.get(id), open } as unknown as TrackTracer;
  const sent: { system: string; user: string }[] = []; const ai: AiPort | undefined = opts.ai === null ? undefined : { status: () => ({ ok: opts.ai?.ok ?? false, reason: opts.ai?.ok ? undefined : "Local-only mode", label: "Test provider", remote: true }), complete: async (system, user) => { sent.push({ system, user }); return "Try a new percussion layer."; } };
  const coach = new CoachService({ tracer, studio, ai });
  return { coach, edits, sent, open, docs, doc, getProject: () => project };
}
describe("coach service", () => {
  it("edits the guide as silent, non-undoable changes, and keeps the result valid", () => {
    const r = rig(); r.coach.setLevel("advanced"); r.coach.setItem("reference", "select", true); r.coach.addNote("  listen for the filter  ", "DROP 1"); r.coach.dismiss("x"); r.coach.dismiss("x");
    expect(r.edits.every((e) => !e.undoable)).toBe(true); const g = r.coach.guide(); expect(g.level).toBe("advanced"); expect(g.steps.reference!.items.select).toBe(true); expect(g.notes[0]).toMatchObject({ text: "listen for the filter", section: "DROP 1" }); expect(g.dismissed).toEqual(["x"]);
    r.coach.setItem("reference", "select", false); expect(r.coach.guide().steps.reference!.items.select).toBeUndefined(); r.coach.addNote("   "); expect(r.coach.guide().notes).toHaveLength(1);
  });
  it("marks a step done (ticking everything), skips, reopens and resets it", () => {
    const r = rig(); r.coach.setStepStatus("map", "done"); expect(stepProgress(r.coach.guide(), GUIDE_STEPS[1]).done).toBe(GUIDE_STEPS[1].items.length); r.coach.setStepStatus("map", "skipped"); expect(r.coach.guide().steps.map!.status).toBe("skipped"); r.coach.resetStep("map"); expect(r.coach.guide().steps.map).toBeUndefined();
  });
  it("adds and removes your own plan tasks, and refuses without a plan", () => {
    const r = rig(); const sec = r.getProject().plan!.sections[2]; r.coach.addPlanTask(sec.markerId, "try a shaker"); expect(r.getProject().plan!.sections[2].tasks.at(-1)!.text).toBe("try a shaker");
    const id = r.getProject().plan!.sections[2].tasks.at(-1)!.id; r.coach.removePlanTask(sec.markerId, id); expect(r.getProject().plan!.sections[2].tasks.some((t) => t.id === id)).toBe(false);
    const empty = rig(); empty.getProject().plan = undefined; expect(() => empty.coach.addPlanTask("nope", "x")).toThrow(/arrangement/);
  });
  it("saves milestones and compares with the project now", () => {
    const r = rig(); const m = r.coach.saveMilestone("First draft"); expect(r.coach.guide().milestones).toHaveLength(1); expect(r.coach.compareMilestone(m.id).every((x) => x.change === "same")).toBe(true);
    r.coach.setLevel("beginner"); r.getProject().tracks.pop(); expect(r.coach.compareMilestone(m.id).length).toBeGreaterThan(0); r.coach.deleteMilestone(m.id); expect(r.coach.guide().milestones).toHaveLength(0);
  });
  it("manages the reference set: add, duplicate refused, roles, open, remove", async () => {
    const r = rig(); r.coach.addCurrentToSet(); expect(r.coach.referenceSet().items[0].role).toBe("primary"); expect(() => r.coach.addCurrentToSet()).toThrow(/already/);
    r.coach.setRole(r.doc.id, "groove"); expect(r.coach.referenceSet().items[0].role).toBe("groove"); await r.coach.openFromSet(r.doc.id); expect(r.open).toHaveBeenCalledWith(expect.objectContaining({ ref: r.doc.ref, title: "Ref" }));
    expect(r.coach.setMetrics()[0].metrics?.totalBars).toBe(128); r.docs.clear(); expect(r.coach.setMetrics()[0].metrics).toBeNull(); r.coach.removeFromSet(r.doc.id); expect(r.coach.referenceSet().items).toHaveLength(0); expect((r.getProject() as { references?: unknown }).references).toBeUndefined();
  });
  it("never sends anything to an AI provider until you press send, and never when it isn't approved", async () => {
    const off = rig({ ai: { ok: false } }); off.coach.prepareAi("hi"); await off.coach.sendAi(); expect(off.sent).toHaveLength(0); expect(off.coach.aiStatus().available).toBe(false);
    const on = rig({ ai: { ok: true } }); on.coach.prepareAi("hi"); expect(on.sent).toHaveLength(0); expect(on.coach.getState().aiPayload?.user).toMatch(/Question: hi/); expect(on.coach.getState().aiPayload?.remote).toBe(true);
    await on.coach.sendAi(); expect(on.sent).toHaveLength(1); expect(on.sent[0].user).not.toMatch(/\.wav|Artist/); expect(on.coach.getState().aiReply).toMatch(/percussion/);
    const before = JSON.stringify(on.getProject()); await on.coach.sendAi(); expect(JSON.stringify(on.getProject())).toBe(before); on.coach.clearAi(); expect(on.coach.getState().aiPayload).toBeNull();
  });
  it("reports AI as unavailable when the build has no provider", () => { const r = rig({ ai: null }); expect(r.coach.aiStatus().available).toBe(false); r.coach.prepareAi("x"); expect(r.coach.getState().aiError).toMatch(/not available/); });
});
