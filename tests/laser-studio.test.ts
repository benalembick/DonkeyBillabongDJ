/**
 * LS1A/LS1B: capability model, PES provisional profiles, adapters, verification, pattern catalogue, virtual preview,
 * persistence, import/export and the "no output side effects" guarantee. No hardware; nothing here emits.
 */
import { describe, expect, it } from "vitest";
import { createLightingRig } from "./helpers/lightingHarness";
import { DocStore, type Doc, type DocPersistence, type DocKind } from "../src/setstudio/DocStore";
import { LaserStudio, type LaserStores } from "../src/laser/LaserStudio";
import { PES_MONO_PROFILE, PES_MULTI_ID, PES_MULTI_PROFILE, PES_MONO_ID, LASER_FIXTURE_DEFS, builtinProfile } from "../src/laser/pes";
import { effectiveProfile, migrateProfileState, profileToFixtureDef, type LaserFixtureProfile } from "../src/laser/profile";
import { checkCapability, physicalEligible } from "../src/laser/capability";
import { DmxPatternAdapter, resolveIntent, VirtualAdapter } from "../src/laser/adapters";
import { evaluateEligibility, emptyVerification, migrateVerification, redactVerification } from "../src/laser/verification";
import { EMPTY_QUERY, categoriesOf, filterPatterns, fixturePatternEntries, migrateCatalogue, migrateMeta, virtualPaths, virtualPatternEntries, viewOf } from "../src/laser/patterns";
import { DEFAULT_TRANSFORM, accuracyOf, previewColours, previewControls, sanitiseTransform, thumbnailDataUrl, transformPaths } from "../src/laser/preview";
import { LAYER_DESK, LAYER_LASER } from "../src/lighting/DmxEngine";
import { LaserOutputPolicy } from "../src/laser/policy";
import type { PatchedFixture } from "../src/lighting/fixtures";
import { migratePreview, type SavedPreview } from "../src/laser/preview";
import type { LaserProfileState } from "../src/laser/profile";
import type { LaserVerificationRecord } from "../src/laser/verification";
import type { PatternCatalogueDoc } from "../src/laser/patterns";

class MemDocs implements DocPersistence {
  data = new Map<string, Map<string, unknown>>();
  async list(kind: DocKind) { return [...(this.data.get(kind)?.values() ?? [])]; }
  async save(kind: DocKind, doc: Doc) { if (!this.data.has(kind)) this.data.set(kind, new Map()); this.data.get(kind)!.set(doc.id, JSON.parse(JSON.stringify(doc))); }
  async remove(kind: DocKind, id: string) { this.data.get(kind)?.delete(id); }
}
const stores = (p: DocPersistence): LaserStores => ({
  profiles: new DocStore<LaserProfileState>("laserprofile", p, migrateProfileState),
  patterns: new DocStore<PatternCatalogueDoc>("laserpattern", p, migrateCatalogue),
  verify: new DocStore<LaserVerificationRecord>("laserverify", p, migrateVerification),
  previews: new DocStore<SavedPreview>("laserpreview", p, migratePreview),
});
async function studio(p: DocPersistence = new MemDocs()) {
  const rig = await createLightingRig({ armed: true });
  let t = 5_000;
  const st = stores(p);
  const s = new LaserStudio({ lighting: rig.svc, stores: st, now: () => (t += 10), id: (() => { let i = 0; return () => `id${++i}`; })() });
  await s.load();
  const flush = async () => { await Promise.all(Object.values(st).map((x) => (x as DocStore<Doc>).flush())); };
  return { s, rig, p, flush };
}

/** A synthetic profile with everything verified — used only to test adapter mapping (never the real PES data). */
const verifiedCopy = (): LaserFixtureProfile => effectiveProfile(PES_MULTI_PROFILE, { id: PES_MULTI_ID, schema: 1, updatedAt: 0, baseRevision: 1, stateRevision: 2, selectedVariant: null, capabilityStatus: Object.fromEntries(PES_MULTI_PROFILE.capabilities.filter((c) => c.status !== "unsupported").map((c) => [c.id, { status: "verified" as const }])), history: [] });

describe("PES provisional profiles (verbatim from the manual)", () => {
  it("monochrome 8-channel table is transcribed exactly", () => {
    const m = PES_MONO_PROFILE.mode;
    expect(m.channelCount).toBe(8);
    expect(m.channels.map((c) => c.ranges.map((r) => `${r.min}-${r.max}`).join(","))).toEqual(["0-63,64-127,128-191,192-255", "0-255", "0-127,128-191,192-255", "0-127,128-255", "0-127,128-255", "0-127,128-255", "0-127,128-255", "0-63,64-127,128-191,192-255"]);
    expect(m.channels[0].ranges.map((r) => r.label)).toEqual(["Laser closing", "Pattern control mode", "Self-propelled model", "Audio Mode"]);
  });

  it("multicolour 9-channel table is transcribed exactly, with value 64 on CH1 flagged ambiguous", () => {
    const m = builtinProfile(PES_MULTI_ID)!.mode;
    expect(m.channelCount).toBe(9);
    const ch1 = m.channels[0];
    const amb = ch1.ranges.filter((r) => r.ambiguous);
    expect(amb).toHaveLength(1);
    expect([amb[0].min, amb[0].max]).toEqual([64, 64]);
    expect(m.channels[8].ranges.map((r) => r.label)).toEqual(["Color select (colour list and boundaries not documented)", "Color change select"]);
    expect(m.channels[7].ranges[1].label).toBe(m.channels[7].ranges[2].label.replace("Min~max speed select", "Min~max speed select")); // duplicate wording kept (A3)
  });

  it("every channel's ranges tile 0–255 with no gap or overlap", () => {
    for (const p of [PES_MONO_PROFILE, PES_MULTI_PROFILE]) for (const c of p.mode.channels) {
      let next = 0;
      for (const r of c.ranges) { expect(r.min).toBe(next); next = r.max + 1; }
      expect(next).toBe(256);
    }
  });

  it("invents nothing: 25 slots, no intensity/strobe, no per-head control, no pattern boundaries", () => {
    expect(PES_MULTI_PROFILE.patternSlots).toBe(25);
    const st = (id: string) => PES_MULTI_PROFILE.capabilities.find((c) => c.id === id)!.status;
    expect(st("intensity")).toBe("unsupported");
    expect(st("strobe")).toBe("unsupported");
    expect(st("multiHead")).toBe("unsupported");
    expect(st("independentHeads")).toBe("unsupported");
    expect(PES_MONO_PROFILE.capabilities.find((c) => c.id === "colour")!.status).toBe("unsupported"); // mono table has no colour channel
    expect(PES_MULTI_PROFILE.ambiguities.length).toBeGreaterThanOrEqual(25);
    expect(JSON.stringify(PES_MULTI_PROFILE)).not.toMatch(/patternBoundaries|boundaryTable/);
  });

  it("is provisional, virtual-only, RGB selected by default, with variant metadata", () => {
    expect(PES_MULTI_PROFILE.status).toBe("provisional");
    expect(PES_MULTI_PROFILE.outputEligibility).toBe("virtual-only");
    expect(PES_MULTI_PROFILE.selectedVariant).toBe("RGB");
    expect(PES_MULTI_PROFILE.variants.map((v) => v.id)).toEqual(["RGB", "RGY", "RG"]);
    expect(PES_MONO_PROFILE.variants.map((v) => v.id)).toContain("monochrome");
    expect(PES_MULTI_PROFILE.capabilities.some((c) => physicalEligible(c))).toBe(false);
  });

  it("generates patchable laser fixture definitions (explicit laser metadata) with ambiguous values marked", () => {
    expect(LASER_FIXTURE_DEFS.map((d) => d.id)).toEqual([PES_MULTI_ID, PES_MONO_ID]);
    const d = profileToFixtureDef(PES_MULTI_PROFILE);
    expect(d.laser).toBe(true);
    expect(d.category).toBe("laser");
    expect(d.modes[0].channels).toHaveLength(9);
    expect(d.modes[0].channels[0].capabilities!.some((c) => /AMBIGUOUS/.test(c.name))).toBe(true);
  });
});

describe("capability model, intent resolution and adapters", () => {
  it("unsupported capabilities are reported and never silently translated", () => {
    expect(checkCapability(PES_MULTI_PROFILE.capabilities, "intensity").ok).toBe(false);
    const r = resolveIntent(PES_MULTI_PROFILE, { source: "t", position: { h: 0.5 }, size: { value: 0.3 }, pattern: { slot: 7 }, colour: { id: "red" } });
    expect(r.virtual.positionH).toBe(0.5);
    expect(r.physical).toEqual({}); // nothing verified → nothing physical
    expect(r.physicalBlocked.map((b) => b.capability).sort()).toEqual(["colour", "pattern", "positionH", "size"]);
    expect(r.accuracy).toBe("illustrative");
    const u = resolveIntent(PES_MULTI_PROFILE, { source: "t", emit: true });
    expect(u.unsupported).toHaveLength(0);
    expect(resolveIntent(PES_MONO_PROFILE, { source: "t", colour: { id: "red" } }).unsupported[0].capability).toBe("colour");
  });

  it("pattern and colour can never be sent: the manual documents no DMX boundary table, even for a fully verified copy", () => {
    const r = resolveIntent(verifiedCopy(), { source: "t", pattern: { slot: 3 }, colour: { id: "red" }, size: { value: 0.5 } });
    expect(r.physical.size).toBe(0.5);
    expect(r.physical.pattern).toBeUndefined();
    expect(r.physical.colour).toBeUndefined();
  });

  it("the DMX adapter maps only verified capabilities, avoids ambiguous/boundary/autonomous values and writes ONLY the laser layer", async () => {
    const rig = await createLightingRig({});
    const p = verifiedCopy();
    const a = new DmxPatternAdapter(rig.svc.engine, p, { universe: 1, address: 100 });
    a.apply(resolveIntent(p, { source: "t", emit: true, position: { h: 1, v: 0 }, size: { value: 1 }, rotation: { mode: "spin", value: 1, direction: "B" } }));
    const v = (n: number) => rig.svc.engine.getLayerValue(LAYER_LASER, 1, 99 + n);
    expect(v(1)).toBe(96); // mid of 65–127: never 64, never ≥128 (auto/sound)
    expect(v(6)).toBe(127);
    expect(v(7)).toBe(0);
    expect(v(8)).toBe(63);
    expect(v(3)).toBe(255);
    for (let i = 1; i <= 9; i++) expect(rig.svc.engine.getLayerValue(LAYER_DESK, 1, 99 + i)).toBe(0);
    a.dark();
    for (let i = 1; i <= 9; i++) expect(v(i)).toBe(0);
    // an unverified profile maps nothing
    const b = new DmxPatternAdapter(rig.svc.engine, PES_MULTI_PROFILE, { universe: 1, address: 200 });
    b.apply(resolveIntent(PES_MULTI_PROFILE, { source: "t", emit: true, size: { value: 1 } }));
    expect(rig.svc.engine.getLayerValue(LAYER_LASER, 1, 200)).toBe(0);
  });

  it("an adapter's output still cannot reach a fixture through the default (closed) gate", async () => {
    const f: PatchedFixture = { id: "L", name: "L", defId: PES_MULTI_ID, mode: PES_MULTI_PROFILE.mode.name, universe: 1, address: 100, channelCount: 9 };
    const rig = await createLightingRig({ fixtures: [f], armed: true });
    const p = verifiedCopy();
    new DmxPatternAdapter(rig.svc.engine, p, { universe: 1, address: 100 }).apply(resolveIntent(p, { source: "t", emit: true }));
    rig.tick();
    const sent = [...rig.bridge.frames].reverse().find((x) => x.universe === 1)?.data;
    expect(sent?.[99] ?? 0).toBe(0);
  });

  it("the virtual adapter remembers the last state and can go dark", () => {
    const v = new VirtualAdapter();
    const seen: unknown[] = [];
    v.subscribe((s) => seen.push(s));
    v.apply(resolveIntent(PES_MULTI_PROFILE, { source: "t", size: { value: 0.2 } }));
    expect(v.physical).toBe(false);
    expect(v.last?.virtual.size).toBe(0.2);
    v.dark();
    expect(v.last).toBeNull();
    expect(seen).toHaveLength(2);
  });
});

describe("verification records", () => {
  const complete = (): LaserVerificationRecord => {
    const r = emptyVerification(PES_MULTI_PROFILE, "verify:x", 1);
    r.hardware = { ...r.hardware, photos: [], documentation: [{ id: "d", kind: "manual", label: "m", ref: "manual.pdf", addedAt: 1 }], classification: "as labelled", warningLabelText: "label", dmxChannelCount: 9, opticalConfiguration: "x", supportedColours: "x", serial: "", firmware: "", headCount: null, controllableColours: "" };
    r.assessment = { ...r.assessment, reference: "REF-1", assessor: "A", date: "2026-01-01", restrictions: "as stated", permittedScope: "scope", documentRef: null, status: "documented", confirmedOn: "", requiredMeasures: "" };
    r.protective = { physicalInterlock: true, independentEStop: true, notes: "" };
    r.verifiedOn = "2026-01-02";
    r.operator = "op";
    for (const a of PES_MULTI_PROFILE.ambiguities) if (a.safety) r.resolvedAmbiguities[a.id] = { note: "n", evidenceIds: [] };
    return r;
  };

  it("lists every missing requirement for an empty record and none for no record at all", () => {
    expect(evaluateEligibility(PES_MULTI_PROFILE, null).missing).toEqual(["No verification record"]);
    const e = evaluateEligibility(PES_MULTI_PROFILE, emptyVerification(PES_MULTI_PROFILE, "v", 1));
    expect(e.eligible).toBe(false);
    expect(e.missing.join("|")).toMatch(/classification/);
    expect(e.missing.join("|")).toMatch(/interlock/);
    expect(e.missing.join("|")).toMatch(/A2/);
  });

  it("a complete record still needs the blackout capability verified; imported or stale records never count", () => {
    const rec = complete();
    expect(evaluateEligibility(PES_MULTI_PROFILE, rec).missing).toEqual(["Fixture-side off (blackout) capability verified"]);
    const v = verifiedCopy();
    const ok = evaluateEligibility({ ...v, ambiguities: v.ambiguities }, { ...rec, profileRef: { id: PES_MULTI_ID, baseRevision: 1, stateRevision: v.stateRevision } });
    expect(ok.eligible).toBe(true);
    expect(evaluateEligibility(v, { ...rec, imported: true, profileRef: { id: PES_MULTI_ID, baseRevision: 1, stateRevision: v.stateRevision } }).eligible).toBe(false);
    expect(evaluateEligibility(v, { ...rec, profileRef: { id: PES_MULTI_ID, baseRevision: 1, stateRevision: 1 } }).missing.join()).toMatch(/profile changed/);
  });

  it("paths are reduced to file names and operator identity is not exported", () => {
    const rec = migrateVerification({ ...complete(), operator: "Ben", hardware: { ...complete().hardware, photos: [{ id: "p", kind: "photo", label: "front", ref: "C:\\Users\\someone\\Pictures\\IMG_1.jpg", addedAt: 1 }] } });
    expect(rec.hardware.photos[0].ref).toBe("IMG_1.jpg");
    const red = redactVerification(rec);
    expect(red.operator).toBe("");
    expect(JSON.stringify(red)).not.toMatch(/Users/);
  });
});

describe("pattern catalogue", () => {
  it("has exactly the 25 documented slots, named Pattern 01–25, with unknown geometry and no DMX mapping", () => {
    const e = fixturePatternEntries(PES_MULTI_PROFILE);
    expect(e).toHaveLength(25);
    expect(e[0].defaultName).toBe("Pattern 01");
    expect(e[24].defaultName).toBe("Pattern 25");
    expect(e[6].id).toBe(`${PES_MULTI_ID}#7`);
    expect(e.every((x) => x.source === "fixture")).toBe(true);
    expect(e.every((x) => !("dmx" in x) && !("range" in x) && !("value" in x))).toBe(true);
    expect(e.every((x) => viewOf(x, undefined).geometry === "unknown")).toBe(true);
  });

  it("virtual patterns are separate, illustrative and deterministic", () => {
    const v = virtualPatternEntries();
    expect(v.length).toBeGreaterThanOrEqual(14);
    expect(v.every((x) => x.source === "virtual" && x.profileId === null && viewOf(x, undefined).geometry === "illustrative")).toBe(true);
    for (const x of v) {
      const a = virtualPaths(x.id);
      expect(a.length).toBeGreaterThan(0);
      expect(JSON.stringify(virtualPaths(x.id))).toBe(JSON.stringify(a));
      for (const p of a) for (const [px, py] of p.pts) { expect(Math.abs(px)).toBeLessThanOrEqual(1); expect(Math.abs(py)).toBeLessThanOrEqual(1); }
    }
    expect(virtualPaths("fixture-slot-1")).toEqual([]); // no geometry is ever invented for a fixture id
  });

  it("searches, filters, sorts and keeps favourites and recent", () => {
    const e = [...fixturePatternEntries(PES_MULTI_PROFILE), ...virtualPatternEntries()];
    const meta = { [e[2].id]: { ...migrateMeta({ name: "Heart-ish", tags: ["warm", "slow"], favourite: true, category: "Shapes" }, e[2].id) }, [e[30].id]: migrateMeta({ tags: ["warm"] }, e[30].id) };
    const views = e.map((x) => viewOf(x, meta[x.id]));
    expect(filterPatterns(views, { ...EMPTY_QUERY, text: "heart" }).map((v) => v.entry.id)).toEqual([e[2].id]);
    expect(filterPatterns(views, { ...EMPTY_QUERY, favouritesOnly: true })).toHaveLength(1);
    expect(filterPatterns(views, { ...EMPTY_QUERY, tag: "warm" })).toHaveLength(2);
    expect(filterPatterns(views, { ...EMPTY_QUERY, source: "virtual" }).length).toBe(14);
    expect(filterPatterns(views, { ...EMPTY_QUERY, geometry: "unknown" }).length).toBe(25);
    expect(filterPatterns(views, { ...EMPTY_QUERY, category: "Shapes" }).map((v) => v.entry.id)).toContain(e[2].id);
    expect(filterPatterns(views, EMPTY_QUERY, "favourite")[0].entry.id).toBe(e[2].id);
    expect(filterPatterns(views.slice(0, 5), EMPTY_QUERY, "recent", [e[3].id, e[1].id]).map((v) => v.entry.id).slice(0, 2)).toEqual([e[3].id, e[1].id]);
    expect(categoriesOf(views)).toContain("Uncategorised");
    expect(views[2].displayName).toBe("Heart-ish");
    expect(views[2].entry.defaultName).toBe("Pattern 03"); // identity kept
  });

  it("metadata loading drops unknown fields and rejects oversized or non-image thumbnails", () => {
    const m = migrateMeta({ name: "x".repeat(500), thumbnail: "javascript:alert(1)", hack: 1, tags: ["a", 3] }, "id");
    expect(m.name).toHaveLength(80);
    expect(m.thumbnail).toBeNull();
    expect(m.tags).toEqual(["a"]);
    expect((m as unknown as Record<string, unknown>).hack).toBeUndefined();
    expect(migrateMeta({ thumbnail: "data:image/svg+xml;utf8,<svg/>" }, "i").thumbnail).toContain("svg");
    expect(() => migrateCatalogue({})).toThrow();
  });
});

describe("virtual preview maths", () => {
  const square = [{ closed: true, pts: [[1, 0], [0, 1]] as [number, number][] }];
  it("rotates, flips, scales and moves", () => {
    const t = { ...DEFAULT_TRANSFORM, size: 1 };
    const r = transformPaths(square, { ...t, rotation: 90 })[0].pts;
    expect(r[0][0]).toBeCloseTo(0); expect(r[0][1]).toBeCloseTo(1);
    expect(transformPaths(square, { ...t, flipH: true })[0].pts[0][0]).toBeCloseTo(-1);
    expect(transformPaths(square, { ...t, flipV: true })[0].pts[1][1]).toBeCloseTo(-1);
    expect(transformPaths(square, { ...t, size: 0.5, posH: 0.25, posV: -0.25 })[0].pts[0]).toEqual([0.75, -0.25]);
    expect(transformPaths(square, t, 90)[0].pts[0][1]).toBeCloseTo(1); // running spin
  });

  it("clamps hostile or saved values and rejects bad colours", () => {
    const s = sanitiseTransform({ rotation: 1e9, spin: -1e9, posH: 5, size: 0, colour: "red;drop" });
    expect(s.rotation).toBe(3600);
    expect(s.spin).toBe(-720);
    expect(s.posH).toBe(1);
    expect(s.size).toBe(0.15);
    expect(s.colour).toBe(DEFAULT_TRANSFORM.colour);
  });

  it("states what the preview is, and disables controls the profile does not support with a reason", () => {
    const slot = fixturePatternEntries(PES_MONO_PROFILE)[0];
    expect(accuracyOf(slot, "unknown")).toBe("documented");
    expect(accuracyOf(virtualPatternEntries()[0], "illustrative")).toBe("illustrative");
    expect(accuracyOf(slot, "observed")).toBe("approximate");
    expect(accuracyOf(slot, "verified")).toBe("verified");
    const colour = previewControls(slot, PES_MONO_PROFILE).find((c) => c.id === "colour")!;
    expect(colour.enabled).toBe(false);
    expect(colour.note).toMatch(/not supported/);
    expect(previewControls(virtualPatternEntries()[0], PES_MONO_PROFILE).every((c) => c.enabled)).toBe(true);
    expect(previewColours(PES_MULTI_PROFILE).map((c) => c.id)).toEqual(["red", "green", "blue"]);
    expect(previewColours(PES_MULTI_PROFILE)[2].note).toMatch(/unverified/);
    expect(thumbnailDataUrl(virtualPaths("virtual/star"))).toMatch(/^data:image\/svg\+xml/);
  });
});

describe("LaserStudio service: persistence, versioning, undo, import/export", () => {
  it("profile changes are versioned, evidence-gated and visible in saved content", async () => {
    const { s } = await studio();
    expect(s.profile(PES_MULTI_ID)!.stateRevision).toBe(1);
    expect(s.setCapabilityStatus(PES_MULTI_ID, "rotation", "verified", "looked right")).toMatch(/evidence/i);
    expect(s.setCapabilityStatus(PES_MULTI_ID, "rotation", "verified", "", ["nope"])).toMatch(/Evidence ids/);
    const ev = s.addEvidence(PES_MULTI_ID, "photos", { kind: "photo", label: "rotation test", ref: "C:\\x\\y\\IMG_9.jpg" });
    expect(ev.ref).toBe("IMG_9.jpg");
    const prev = s.savePreview({ name: "first", patternId: `${PES_MULTI_ID}#1`, profileId: PES_MULTI_ID, transform: DEFAULT_TRANSFORM, accuracy: "documented" });
    expect(s.previewStatus(prev).ok).toBe(true);
    expect(s.setCapabilityStatus(PES_MULTI_ID, "rotation", "verified", "ok", [ev.id])).toBeNull();
    const p = s.profile(PES_MULTI_ID)!;
    expect(p.stateRevision).toBe(2);
    expect(p.capabilities.find((c) => c.id === "rotation")!.status).toBe("verified");
    expect(p.status).toBe("provisional"); // everything else is still unverified
    expect(s.previewStatus(prev).problems.join()).toMatch(/revision 1\.1/); // saved content can tell which revision it used
    expect(s.setCapabilityStatus(PES_MULTI_ID, "rotation", "illustrative")).toMatch(/Illustrative/);
    expect(s.setCapabilityStatus(PES_MULTI_ID, "rotation", "documented", "lowered")).toBeNull();
  });

  it("everything persists and recovers in a new session (autosave via the document store)", async () => {
    const a = await studio();
    a.s.updateMeta(PES_MULTI_ID, `${PES_MULTI_ID}#4`, { name: "Spinny", tags: ["fast"], favourite: true });
    a.s.markViewed(PES_MULTI_ID, `${PES_MULTI_ID}#4`);
    a.s.savePreview({ name: "p", patternId: "virtual/star", profileId: null, transform: { ...DEFAULT_TRANSFORM, rotation: 45 }, accuracy: "illustrative" });
    a.s.saveVerification(PES_MULTI_ID, (r) => { r.hardware.classification = "noted"; });
    a.s.setVariant(PES_MULTI_ID, "RGY");
    await a.flush();
    const b = await studio(a.p);
    const v = b.s.views(PES_MULTI_ID).find((x) => x.entry.slot === 4)!;
    expect(v.displayName).toBe("Spinny");
    expect(v.meta.favourite).toBe(true);
    expect(b.s.recent(PES_MULTI_ID)[0]).toBe(`${PES_MULTI_ID}#4`);
    expect(b.s.previews()[0].transform.rotation).toBe(45);
    expect(b.s.verification(PES_MULTI_ID)!.hardware.classification).toBe("noted");
    expect(b.s.profile(PES_MULTI_ID)!.selectedVariant).toBe("RGY");
    expect(b.s.setVariant(PES_MULTI_ID, "monochrome")).toMatch(/not defined/);
  });

  it("metadata edits undo and redo; original identity is preserved; unknown ids are ignored", async () => {
    const { s } = await studio();
    const id = `${PES_MULTI_ID}#2`;
    s.updateMeta(PES_MULTI_ID, id, { name: "A" });
    s.updateMeta(PES_MULTI_ID, id, { name: "B" });
    expect(s.views(PES_MULTI_ID)[1].displayName).toBe("B");
    s.undo();
    expect(s.views(PES_MULTI_ID)[1].displayName).toBe("A");
    s.undo();
    expect(s.views(PES_MULTI_ID)[1].displayName).toBe("Pattern 02");
    s.redo();
    expect(s.views(PES_MULTI_ID)[1].displayName).toBe("A");
    s.updateMeta(PES_MULTI_ID, "nonsense", { name: "x" });
    expect(s.views(PES_MULTI_ID)).toHaveLength(25);
    expect(s.views(PES_MULTI_ID)[1].entry.id).toBe(id);
  });

  it("only fixture slots take observations; an observation never gives a slot a DMX mapping", async () => {
    const { s } = await studio();
    expect(s.recordObservation("virtual", "virtual/star", { identity: "x", characteristics: "", supportedTransforms: "", limitations: "", verifiedOn: null })).toMatch(/Only fixture/);
    const id = `${PES_MULTI_ID}#9`;
    expect(s.recordObservation(PES_MULTI_ID, id, { identity: "Looks like a ring", characteristics: "closed", supportedTransforms: "rotate", limitations: "", verifiedOn: "2026-12-20" })).toBeNull();
    const v = s.views(PES_MULTI_ID)[8];
    expect(v.geometry).toBe("observed");
    expect(JSON.stringify(v.meta)).not.toMatch(/"dmx|range/i);
  });

  it("import can never raise trust and local metadata wins", async () => {
    const a = await studio();
    const ev = a.s.addEvidence(PES_MULTI_ID, "photos", { kind: "photo", label: "x", ref: "i.jpg" });
    a.s.setCapabilityStatus(PES_MULTI_ID, "rotation", "verified", "", [ev.id]);
    a.s.updateMeta(PES_MULTI_ID, `${PES_MULTI_ID}#1`, { name: "Exported name" });
    a.s.saveVerification(PES_MULTI_ID, (r) => { r.operator = "Someone"; r.protective = { physicalInterlock: true, independentEStop: true, notes: "" }; });
    await a.flush();
    const text = a.s.exportBundle();
    expect(text).not.toMatch(/Someone/);
    const b = await studio();
    b.s.updateMeta(PES_MULTI_ID, `${PES_MULTI_ID}#1`, { name: "Local name" });
    const rep = b.s.importBundle(text);
    expect(rep.ok).toBe(true);
    expect(rep.downgraded).toBeGreaterThan(0);
    expect(b.s.profile(PES_MULTI_ID)!.capabilities.find((c) => c.id === "rotation")!.status).toBe("provisional");
    expect(b.s.views(PES_MULTI_ID)[0].displayName).toBe("Local name");
    expect(b.s.verification(PES_MULTI_ID)!.imported).toBe(true);
    expect(b.s.eligibility(PES_MULTI_ID).missing.join()).toMatch(/imported/);
    expect(b.s.importBundle("not json").ok).toBe(false);
    expect(b.s.importBundle(JSON.stringify({ format: "other" })).error).toMatch(/not a Laser Studio/i);
    expect(b.s.importBundle(JSON.stringify({ format: "dbdj-laser-studio", schema: 99 })).error).toMatch(/newer/);
  });

  it("deleted and missing references are reported, not fatal", async () => {
    const { s } = await studio();
    const orphan = migratePreview({ id: "o", patternId: "other/profile#3", name: "x", transform: {}, profileRef: { id: "other/profile", baseRevision: 1, stateRevision: 1 } });
    expect(s.previewStatus(orphan).problems.join()).toMatch(/profile .* missing/);
    expect(s.previewStatus(migratePreview({ id: "v", patternId: "virtual/zzz" })).ok).toBe(false);
    await s.deletePreview("nothing");
  });

  it("hardware overview lists a patched laser, its stage and the gate, and the pushed eligibility is conservative", async () => {
    const f: PatchedFixture = { id: "L", name: "My laser", defId: PES_MULTI_ID, mode: PES_MULTI_PROFILE.mode.name, universe: 1, address: 50, channelCount: 9 };
    const rig = await createLightingRig({ fixtures: [f], armed: true });
    const s = new LaserStudio({ lighting: rig.svc, stores: stores(new MemDocs()) });
    await s.load();
    const hw = s.hardware();
    expect(hw.emissionSupported).toBe(false);
    expect(hw.fixtures).toHaveLength(1);
    expect(hw.fixtures[0].profileStatus).toBe("provisional");
    expect(hw.fixtures[0].gate!.physical).toBe("unknown");
    expect(hw.fixtures[0].stage).not.toBe("output-authorised");
    expect(s.eligibility(PES_MULTI_ID).eligible).toBe(false);
  });

  it("browsing, editing, previewing and saving never touch DMX output", async () => {
    const rig = await createLightingRig({ fixtures: [{ id: "L", name: "L", defId: PES_MULTI_ID, mode: PES_MULTI_PROFILE.mode.name, universe: 1, address: 50, channelCount: 9 }], armed: true });
    const s = new LaserStudio({ lighting: rig.svc, stores: stores(new MemDocs()) });
    await s.load();
    rig.tick();
    const v0 = rig.svc.engine.version;
    const frames0 = rig.bridge.frames.length;
    const cat = PES_MULTI_ID;
    for (const e of s.entries(cat)) { s.markViewed(cat, e.id); s.toggleFavourite(cat, e.id); }
    s.savePreview({ name: "p", patternId: `${cat}#3`, profileId: cat, transform: DEFAULT_TRANSFORM, accuracy: "documented" });
    new VirtualAdapter().apply(resolveIntent(s.selectedProfile(), { source: "preview", emit: true, position: { h: 1 }, size: { value: 1 } }));
    s.exportBundle();
    for (let i = 0; i < 5; i++) rig.tick();
    expect(rig.svc.engine.version).toBe(v0);
    expect(rig.bridge.frames.slice(frames0).every((f) => f.data.slice(49, 58).every((x) => x === 0))).toBe(true);
    expect(rig.svc.laser.blockedCount).toBe(0);
  });

  it("the policy default stays closed for the built-in eligibility result", () => {
    const p = new LaserOutputPolicy();
    expect(p.emissionSupported).toBe(false);
  });
});

describe("LS1C: verified pattern entries need evidence", () => {
  it("refuses 'verified' without mapping evidence and date; accepts it with both; unknown stand-ins are dropped", async () => {
    const { s } = await studio();
    const cat = PES_MULTI_ID; const id = `${PES_MULTI_ID}#3`;
    const base = { identity: "ring", characteristics: "", supportedTransforms: "", limitations: "", verifiedOn: null };
    expect(s.recordObservation(cat, id, { ...base, status: "verified" })).toMatch(/needs mapping evidence/);
    expect(s.recordObservation(cat, id, { ...base, verifiedOn: "2026-12-20", mappingEvidence: "photo 1", status: "verified", virtualApproximation: "virtual/nope" })).toBeNull();
    const v = s.views(cat).find((x) => x.entry.id === id)!;
    expect(v.meta.observed!.status).toBe("verified"); expect(v.meta.observed!.virtualApproximation).toBeNull(); expect(v.geometry).toBe("verified");
  });
});
