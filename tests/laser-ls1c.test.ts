/** LS1C: hardware readiness (four separate tracks), project decisions, hardware identity, verified pattern catalogue. No hardware; nothing emits. */
import { describe, expect, it } from "vitest";
import { PES_MULTI_PROFILE } from "../src/laser/pes";
import { hardwareReadiness, PROJECT_DECISIONS } from "../src/laser/readiness";
import { emptyVerification, migrateVerification } from "../src/laser/verification";
import { migrateMeta } from "../src/laser/patterns";

const patch = (o: Partial<{ interface: string; conflicts: string[]; channelCount: number }> = {}) => ({ universe: 1, address: 100, channelCount: 9, interface: "sending", conflicts: [] as string[], ...o });

describe("hardware readiness keeps four tracks apart", () => {
  it("a connected interface does not raise fixture verification or physical operation", () => {
    const r = hardwareReadiness({ profile: PES_MULTI_PROFILE, record: null, patch: patch(), emissionSupported: false });
    expect(r.tracks.interface.state).toBe("observed");
    expect(r.tracks.fixture.state).toBe("unverified");
    expect(r.tracks.operation.state).toBe("blocked");
    expect(r.tracks.operation.blockers.join(" ")).toMatch(/No emission path/);
    expect(r.tracks.interface.detail).toMatch(/does not show the fixture is responding/);
  });
  it("the owner's 'assessment complete' statement does not unblock operation or invent conditions", () => {
    const rec = emptyVerification(PES_MULTI_PROFILE, "verify:x", 1);
    rec.assessment.status = "user-confirmed";
    const r = hardwareReadiness({ profile: PES_MULTI_PROFILE, record: rec, patch: patch(), emissionSupported: false });
    expect(r.items.find((i) => i.id === "assessment-status")!.state).toBe("done");
    expect(r.items.find((i) => i.id === "restrictions")!.state).toBe("missing");
    expect(r.tracks.operation.blockers.join(" ")).toMatch(/restrictions have not been entered/);
  });
  it("even with emission supported (test only) missing conditions, interlock and verification still block", () => {
    const r = hardwareReadiness({ profile: PES_MULTI_PROFILE, record: emptyVerification(PES_MULTI_PROFILE, "v", 1), patch: patch(), emissionSupported: true });
    expect(r.tracks.operation.state).toBe("blocked");
    expect(r.tracks.operation.blockers.length).toBeGreaterThanOrEqual(3);
  });
  it("flags footprint mismatch, conflicts and an interface fault; unpatched is reported", () => {
    const r = hardwareReadiness({ profile: PES_MULTI_PROFILE, record: null, patch: patch({ channelCount: 8, conflicts: ["PAR 1"], interface: "error" }), emissionSupported: false });
    expect(r.items.find((i) => i.id === "footprint")!.state).toBe("missing");
    expect(r.items.find((i) => i.id === "conflicts")!.state).toBe("missing");
    expect(r.items.find((i) => i.id === "interface")!.state).toBe("blocked");
    expect(r.tracks.interface.state).toBe("fault");
    expect(hardwareReadiness({ profile: PES_MULTI_PROFILE, record: null, patch: null, emissionSupported: false }).items.find((i) => i.id === "patched")!.state).toBe("missing");
  });
  it("never assumes head count or colour independence", () => {
    const r = hardwareReadiness({ profile: PES_MULTI_PROFILE, record: emptyVerification(PES_MULTI_PROFILE, "v", 1), patch: patch(), emissionSupported: false });
    expect(r.items.find((i) => i.id === "heads")!.state).toBe("missing");
    expect(r.items.find((i) => i.id === "colours")!.state).toBe("missing");
    expect(r.items.find((i) => i.id === "variant")!.detail).toMatch(/heading match only/);
  });
  it("records the owner's decisions without inventing conditions", () => {
    expect(PROJECT_DECISIONS.map((d) => d.id)).toEqual(["assessment-complete", "physical-in-scope", "variant"]);
    expect(PROJECT_DECISIONS[0].text).toMatch(/NOT recorded in the repository/);
  });
});

describe("verification record LS1C fields", () => {
  it("round-trips identity, assessment status and acceptance; bounds and defaults garbage", () => {
    const rec = emptyVerification(PES_MULTI_PROFILE, "verify:x", 1);
    rec.hardware.serial = "SN1"; rec.hardware.headCount = 1; rec.assessment.status = "user-confirmed"; rec.acceptance = { status: "blocked", date: "2026-12-20", note: "n" };
    const back = migrateVerification(JSON.parse(JSON.stringify(rec)));
    expect(back.hardware.serial).toBe("SN1"); expect(back.hardware.headCount).toBe(1); expect(back.assessment.status).toBe("user-confirmed"); expect(back.acceptance.status).toBe("blocked");
    const bad = migrateVerification({ id: "verify:y", profileId: "p", hardware: { headCount: 999 }, assessment: { status: "weird" }, acceptance: { status: "accepted-ish" } });
    expect(bad.hardware.headCount).toBeNull(); expect(bad.assessment.status).toBe("not-recorded"); expect(bad.acceptance.status).toBe("not-started");
  });
  it("loads a pre-LS1C record (no new fields) without losing data", () => {
    const old = { id: "verify:z", profileId: "p", hardware: { classification: "Class 3B" }, assessment: { reference: "R" } };
    const m = migrateVerification(old);
    expect(m.hardware.classification).toBe("Class 3B"); expect(m.assessment.reference).toBe("R"); expect(m.hardware.serial).toBe("");
  });
});

describe("verified pattern metadata", () => {
  it("keeps verified fields, reduces photo paths to a name and accepts only virtual stand-ins", () => {
    const m = migrateMeta({ observed: { identity: "ring", status: "verified", verifiedId: "P3", referencePhoto: "C:\\x\\y\\ring.jpg", virtualApproximation: "virtual/circle" } }, "a#1");
    expect(m.observed!.referencePhoto).toBe("ring.jpg"); expect(m.observed!.virtualApproximation).toBe("virtual/circle");
    expect(migrateMeta({ observed: { virtualApproximation: "../../etc" } }, "a#1").observed!.virtualApproximation).toBeNull();
  });
});
