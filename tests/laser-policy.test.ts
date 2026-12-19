/**
 * LS1A: the central laser output gate, traced through the REAL LightingService / DmxEngine with a fake bridge.
 * Nothing here touches hardware; no test emits (the mock "emission path" is a policy flag and a recorded frame).
 */
import { describe, expect, it } from "vitest";
import { createLightingRig, RIG } from "./helpers/lightingHarness";
import { LAYER_DESK, LAYER_IDENTIFY, LAYER_INPUT, LAYER_LASER, LAYER_PERFORM, LAYER_SOUND } from "../src/lighting/DmxEngine";
import { LASER_ACK_ITEMS, LaserOutputPolicy } from "../src/laser/policy";
import { PES_MULTI_ID, PES_MULTI_PROFILE, PES_MONO_ID } from "../src/laser/pes";
import { defaultIo } from "../src/lighting/io";
import type { PatchedFixture } from "../src/lighting/fixtures";

const LASER: PatchedFixture = { id: "laser1", name: "PES laser", defId: PES_MULTI_ID, mode: PES_MULTI_PROFILE.mode.name, universe: 1, address: 100, channelCount: 9 };
const ALL_ACK = LASER_ACK_ITEMS.map((a) => a.id);
const L = (n: number) => 99 + n; // 1-based DMX channel of laser channel n

const lastFrame = (bridge: { frames: { universe: number; data: Uint8Array }[] }, u = 1) => [...bridge.frames].reverse().find((f) => f.universe === u)?.data;
const rig = (policy?: LaserOutputPolicy, extra: PatchedFixture[] = []) => createLightingRig({ fixtures: [...RIG, LASER, ...extra], armed: true, laserPolicy: policy });

/** Make the gate eligible (a mock outcome — LS1 has no real emission path) and authorise it. */
async function openGate(r: Awaited<ReturnType<typeof rig>>, policy: LaserOutputPolicy) {
  r.bridge.status(1, { output: "connected", input: "disabled", detail: "mock" });
  policy.setEligibility(PES_MULTI_ID, { eligible: true, missing: [] });
  r.tick();
  return policy.authorise("laser1", { operator: "Test operator", acknowledged: ALL_ACK });
}

describe("LS1A output path 1–6: every layer is stopped at the laser channels", () => {
  const sources: [string, string][] = [["DMX Desk / Virtual Console / fixture controls", LAYER_DESK], ["sound-to-light", LAYER_SOUND], ["performance (effects, scenes, Launchpad lighting, shows)", LAYER_PERFORM], ["external Art-Net input", LAYER_INPUT], ["identify", LAYER_IDENTIFY]];
  for (const [name, layer] of sources) {
    it(`${name} cannot drive a laser channel (default build, armed output)`, async () => {
      const r = await rig();
      r.svc.engine.writeLayer(layer, 1, new Uint8Array(512).fill(200)); // everything, including the laser channels and the PARs
      r.svc.engine.setChannel(LAYER_DESK, 1, 1, 255);
      r.tick();
      const f = lastFrame(r.bridge)!;
      for (let i = 1; i <= 9; i++) expect(f[L(i) - 1]).toBe(0);
      expect(f[0]).toBeGreaterThan(0); // conventional fixtures are unaffected
      expect(r.svc.laser.fixtures()[0].requested).toBe(true);
      expect(r.svc.laser.blockedCount).toBeGreaterThan(0);
    });
  }

  it("the requested state is visible and the physical state is always unknown", async () => {
    const r = await rig();
    r.svc.setDesk(1, L(2), 77);
    r.tick();
    const s = r.svc.laser.statusOf("laser1")!;
    expect(s.requested).toBe(true);
    expect(s.requestedBy).toContain(LAYER_DESK);
    expect(s.authorised).toBe(false);
    expect(s.physical).toBe("unknown");
    expect(s.reasons.join(" ")).toMatch(/not enabled in this build/);
  });

  it("sound-to-light 'allow lasers' cannot bypass the gate", async () => {
    const r = await rig();
    r.svc.setSound({ allowLasers: true, fixtures: ["laser1", "par1"] } as never);
    r.svc.engine.writeLayer(LAYER_SOUND, 1, new Uint8Array(512).fill(255));
    r.tick();
    expect(lastFrame(r.bridge)![L(1) - 1]).toBe(0);
  });

  it("the grand master, claims and inversion cannot put a value on a laser channel", async () => {
    const r = await rig();
    r.svc.setDesk(1, L(1), 255);
    r.svc.engine.claimChannels(LAYER_PERFORM, 1, [L(1), L(2)]);
    r.svc.engine.setInvertedChannels(1, [L(1) - 1]);
    r.tick();
    expect(lastFrame(r.bridge)![L(1) - 1]).toBe(0);
  });
});

describe("LS1A: the open gate carries only the laser layer", () => {
  it("opens only with every condition and then carries ONLY LAYER_LASER values; other layers are ignored and reported", async () => {
    const policy = new LaserOutputPolicy({ emissionSupported: true });
    const r = await rig(policy);
    const a = await openGate(r, policy);
    expect(a.ok).toBe(true);
    r.svc.engine.setChannel(LAYER_LASER, 1, L(2), 40);
    r.svc.engine.setChannel(LAYER_DESK, 1, L(3), 250); // a foreign request
    r.tick();
    const f = lastFrame(r.bridge)!;
    expect(f[L(2) - 1]).toBe(40);
    expect(f[L(3) - 1]).toBe(0);
    expect(policy.diagnostics().entries.some((e) => e.kind === "ownership")).toBe(true);
    expect(policy.statusOf("laser1")!.stage).toBe("authorised");
  });

  it("is refused without each requirement", async () => {
    const policy = new LaserOutputPolicy({ emissionSupported: true });
    const r = await rig(policy);
    // no interface status / eligibility yet
    expect(policy.authorise("laser1", { operator: "x", acknowledged: ALL_ACK }).ok).toBe(false);
    r.bridge.status(1, { output: "connected", input: "disabled", detail: "" });
    policy.setEligibility(PES_MULTI_ID, { eligible: false, missing: ["Independent assessment reference"] });
    const denied = policy.authorise("laser1", { operator: "x", acknowledged: ALL_ACK });
    expect(denied.ok).toBe(false);
    expect(denied.reasons.join(" ")).toMatch(/assessment reference/);
    policy.setEligibility(PES_MULTI_ID, { eligible: true, missing: [] });
    expect(policy.authorise("laser1", { operator: "", acknowledged: ALL_ACK }).ok).toBe(false);
    expect(policy.authorise("laser1", { operator: "x", acknowledged: ALL_ACK.slice(1) }).ok).toBe(false);
    expect(policy.authorise("laser1", { operator: "x", acknowledged: ALL_ACK }).ok).toBe(true);
  });

  it("the default build can never open: emission is not supported", async () => {
    const r = await rig();
    r.bridge.status(1, { output: "connected", input: "disabled", detail: "" });
    r.svc.laser.setEligibility(PES_MULTI_ID, { eligible: true, missing: [] });
    const res = r.svc.laser.authorise("laser1", { operator: "x", acknowledged: ALL_ACK });
    expect(res.ok).toBe(false);
    r.svc.engine.setChannel(LAYER_LASER, 1, L(2), 99);
    r.tick();
    expect(lastFrame(r.bridge)![L(2) - 1]).toBe(0);
  });

  it("is refused when output is not armed or the interface is down, and for patch conflicts", async () => {
    const policy = new LaserOutputPolicy({ emissionSupported: true });
    const r = await createLightingRig({ fixtures: [...RIG, LASER], armed: false, laserPolicy: policy });
    r.bridge.status(1, { output: "connected", input: "disabled", detail: "" });
    policy.setEligibility(PES_MULTI_ID, { eligible: true, missing: [] });
    expect(policy.authorise("laser1", { operator: "x", acknowledged: ALL_ACK }).reasons.join(" ")).toMatch(/not armed/);
    r.svc.arm();
    r.bridge.status(1, { output: "disconnected", input: "disabled", detail: "" });
    expect(policy.authorise("laser1", { operator: "x", acknowledged: ALL_ACK }).reasons.join(" ")).toMatch(/disconnected/);
    r.bridge.status(1, { output: "connected", input: "disabled", detail: "" });
    r.svc.saveFixture({ id: "clash", name: "Clash", defId: "generic/dimmer", mode: "1-channel", universe: 1, address: 102, channelCount: 1 }, true);
    expect(policy.authorise("laser1", { operator: "x", acknowledged: ALL_ACK }).reasons.join(" ")).toMatch(/conflict/);
  });
});

describe("LS1A: authorisation is revoked, never inherited", () => {
  const setup = async () => {
    let t = 1_000_000;
    const policy = new LaserOutputPolicy({ emissionSupported: true, now: () => t, authorisationTtlMs: 60_000 });
    const r = await rig(policy);
    expect((await openGate(r, policy)).ok).toBe(true);
    r.svc.engine.setChannel(LAYER_LASER, 1, L(2), 40);
    r.tick();
    expect(lastFrame(r.bridge)![L(2) - 1]).toBe(40);
    return { policy, r, advance: (ms: number) => (t += ms) };
  };

  it("disarm", async () => {
    const { policy, r } = await setup();
    r.svc.disarm();
    expect(policy.isOpen("laser1")).toBe(false);
    r.svc.arm();
    r.tick();
    expect(lastFrame(r.bridge)![L(2) - 1]).toBe(0); // re-arming grants nothing
  });

  it("interface reconnect (any status change)", async () => {
    const { policy, r } = await setup();
    r.bridge.status(1, { output: "disconnected", input: "disabled", detail: "" });
    expect(policy.isOpen("laser1")).toBe(false);
    r.bridge.status(1, { output: "connected", input: "disabled", detail: "" });
    r.tick();
    expect(lastFrame(r.bridge)![L(2) - 1]).toBe(0);
    expect(policy.diagnostics().entries.some((e) => e.kind === "connection")).toBe(true);
  });

  it("patch or output configuration changes", async () => {
    const { policy, r } = await setup();
    r.svc.saveFixture({ ...LASER, address: 120 }, true);
    expect(policy.isOpen("laser1")).toBe(false);
  });

  it("verification changes", async () => {
    const { policy } = await setup();
    policy.setEligibility(PES_MULTI_ID, { eligible: false, missing: ["Physical interlock confirmed present"] });
    expect(policy.isOpen("laser1")).toBe(false);
  });

  it("blackout (and releasing it does not resume)", async () => {
    const { policy, r } = await setup();
    r.svc.setBlackout(true);
    r.tick();
    expect(Math.max(...lastFrame(r.bridge)!)).toBe(0);
    expect(policy.isOpen("laser1")).toBe(false);
    r.svc.setBlackout(false);
    r.tick();
    expect(lastFrame(r.bridge)![L(2) - 1]).toBe(0);
  });

  it("expiry", async () => {
    const { policy, r, advance } = await setup();
    advance(61_000);
    r.tick();
    expect(policy.isOpen("laser1")).toBe(false);
    expect(lastFrame(r.bridge)![L(2) - 1]).toBe(0);
  });

  it("a restart starts closed: authorisation is session-only", async () => {
    const { r } = await setup();
    const r2 = await createLightingRig({ stored: JSON.parse(JSON.stringify(r.svc.getConfig())), armed: false });
    r2.svc.arm();
    r2.svc.engine.setChannel(LAYER_LASER, 1, L(2), 40);
    r2.tick();
    expect(r2.svc.laser.fixtures()[0].authorised).toBe(false);
    expect(lastFrame(r2.bridge)![L(2) - 1]).toBe(0);
  });
});

describe("LS1A startup, saved setups and hold-last-look", () => {
  it("a setup saved before output arming (transmits at start) never transmits a laser value", async () => {
    const stored = { universes: [{ ...defaultIo(1), output: "artnet" }], fixtures: [LASER, ...RIG] }; // no armAtStart key → legacy auto-arm
    const r = await createLightingRig({ stored });
    expect(r.svc.isArmed()).toBe(true); // the documented legacy behaviour is preserved for conventional lighting
    r.svc.setDesk(1, L(1), 192);
    r.svc.setDesk(1, 1, 255);
    r.tick();
    const f = lastFrame(r.bridge)!;
    expect(f[L(1) - 1]).toBe(0);
    expect(f[0]).toBeGreaterThan(0);
  });

  it("a saved desk look on a laser channel does not survive a restart as output", async () => {
    const stored = { universes: [{ ...defaultIo(1), output: "artnet" }], fixtures: [LASER], armAtStart: true };
    const r = await createLightingRig({ stored });
    r.svc.engine.setChannel(LAYER_PERFORM, 1, L(2), 200);
    r.tick();
    expect(lastFrame(r.bridge)![L(2) - 1]).toBe(0);
  });

  it("hold-last-look holds conventional fixtures but darkens a laser on disarm", async () => {
    const policy = new LaserOutputPolicy({ emissionSupported: true });
    const r = await rig(policy);
    r.svc.setExitBehaviour("hold");
    expect((await openGate(r, policy)).ok).toBe(true);
    r.svc.engine.setChannel(LAYER_LASER, 1, L(2), 40);
    r.svc.setDesk(1, 1, 255);
    r.tick();
    expect(lastFrame(r.bridge)![L(2) - 1]).toBe(40);
    const n = r.bridge.frames.length;
    r.svc.disarm();
    const last = lastFrame(r.bridge)!;
    expect(r.bridge.frames.length).toBeGreaterThan(n);
    expect(last[0]).toBeGreaterThan(0); // held
    for (let i = 1; i <= 9; i++) expect(last[L(i) - 1]).toBe(0); // never held
  });

  it("shutdown with hold darkens the laser (the main process does the same at quit)", async () => {
    const policy = new LaserOutputPolicy({ emissionSupported: true });
    const r = await rig(policy);
    r.svc.setExitBehaviour("hold");
    await openGate(r, policy);
    r.svc.engine.setChannel(LAYER_LASER, 1, L(2), 40);
    r.tick();
    r.svc.shutdown();
    expect(lastFrame(r.bridge)![L(2) - 1]).toBe(0);
    expect(policy.isOpen("laser1")).toBe(false);
  });

  it("the main process is told every laser channel and its dark value", async () => {
    const r = await rig();
    r.svc.setExitBehaviour("hold"); // triggers a configure
    expect(r.bridge.laserDark.length).toBe(9);
    expect(r.bridge.laserDark[0]).toEqual({ universe: 1, channel: 100, value: 0 });
  });
});

describe("LS1A: identification, ownership and unprofiled lasers", () => {
  it("a laser definition without a Laser Studio profile is still gated (no profile reason)", async () => {
    const r = await createLightingRig({ fixtures: [{ id: "q", name: "QLC laser", defId: "qlc/foo-laser", mode: "m", universe: 1, address: 200, channelCount: 4 }], armed: true });
    // simulate an imported laser def
    (r.svc as unknown as { update(p: unknown): void }).update({ customDefs: [{ id: "qlc/foo-laser", manufacturer: "Foo", model: "Laser", category: "laser", laser: true, modes: [{ name: "m", channels: [{ name: "a", type: "laser" }, { name: "b", type: "laser" }, { name: "c", type: "laser" }, { name: "d", type: "laser" }] }] }] });
    r.svc.setDesk(1, 200, 255);
    r.tick();
    expect(lastFrame(r.bridge)![199]).toBe(0);
    expect(r.svc.laser.fixtures()[0].stage).toBe("no-profile");
  });

  it("non-laser fixtures are untouched and the gate costs nothing when no laser is patched", async () => {
    const r = await createLightingRig({ armed: true });
    expect(r.svc.laser.hasLasers()).toBe(false);
    r.svc.setDesk(1, 1, 255);
    r.tick();
    expect(lastFrame(r.bridge)![0]).toBeGreaterThan(0);
  });

  it("the mono profile is a separate laser definition and is gated the same way", async () => {
    const r = await createLightingRig({ fixtures: [{ id: "m", name: "mono", defId: PES_MONO_ID, mode: "8-channel (monochrome table)", universe: 1, address: 300, channelCount: 8 }], armed: true });
    r.svc.setDesk(1, 301, 255);
    r.tick();
    expect(lastFrame(r.bridge)![300]).toBe(0);
  });

  it("diagnostics export is redacted (no paths, no operator names)", async () => {
    const policy = new LaserOutputPolicy({ emissionSupported: true });
    const r = await rig(policy);
    await openGate(r, policy);
    const out = policy.exportDiagnostics();
    expect(out).not.toMatch(/Test operator/);
    expect(out).not.toMatch(/[A-Za-z]:\\/);
    expect(JSON.parse(out).format).toBe("dbdj-laser-diagnostics");
  });
});
