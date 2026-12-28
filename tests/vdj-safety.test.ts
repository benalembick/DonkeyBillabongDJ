import { describe, it, expect } from "vitest";
import { assessFrames, fixture, greyForLuminance, type FrameSequence, type RGB } from "../src/vdj/safety/assess";
import { BlackoutState } from "../src/vdj/safety/blackout";
import { FlashGovernor, GLOBAL_LIMITS, limitsFor, PROFILE_LIMITS, resolveSafety, sanitiseCustomLimits, SAFE_IDLE } from "../src/vdj/safety/policy";
import { STANDARDS } from "../src/vdj/safety/standards";

const W = 48, H = 32, FPS = 30;
const toggle = (hz: number, a: RGB, b: RGB) => (_f: number, t: number): RGB => (Math.floor(t * hz * 2) % 2 === 0 ? a : b);
const BLACK: RGB = [0, 0, 0], WHITE: RGB = [255, 255, 255];
const DIM_G = greyForLuminance(0.3), DIM: RGB = [DIM_G, DIM_G, DIM_G];
const subject = { id: "fixture", version: "1" };
const run = (seq: FrameSequence, profile: "standard" | "family" = "standard") => assessFrames(seq, { subject, profile });
const check = (r: ReturnType<typeof run>, id: string) => r.checks.find((c) => c.id === id)!;

describe("standards constants", () => {
  it("carry the verified published values", () => {
    expect(STANDARDS.wcag.generalFlashDelta).toBe(0.1);
    expect(STANDARDS.wcag.generalFlashDarkerBelow).toBe(0.8);
    expect(STANDARDS.wcag.maxFlashesPerSecond).toBe(3);
    expect(STANDARDS.itu.darkerBelowCdm2).toBe(160);
    expect(STANDARDS.itu.deltaCdm2).toBe(20);
  });
  it("VDJ limits are never looser than the published flash rate", () => {
    expect(GLOBAL_LIMITS.maxFlashesPerSecond).toBeLessThanOrEqual(STANDARDS.wcag.maxFlashesPerSecond);
    for (const p of Object.values(PROFILE_LIMITS)) expect(p.maxFlashesPerSecond).toBeLessThanOrEqual(GLOBAL_LIMITS.maxFlashesPerSecond);
  });
});

describe("assessment harness", () => {
  it("fails a full-frame 4 Hz black/white flash", () => {
    const r = run(fixture({ w: W, h: H, fps: FPS, seconds: 2, colour: toggle(4, BLACK, WHITE) }));
    expect(check(r, "general-flash").status).toBe("fail");
    expect(r.status).toBe("failed-implemented-checks");
  });
  it("passes a full-frame 1 Hz flash on the published checks and states its limits", () => {
    const r = run(fixture({ w: W, h: H, fps: FPS, seconds: 3, colour: toggle(1, BLACK, DIM) }));
    expect(check(r, "general-flash").status).toBe("pass");
    expect(check(r, "patterns").status).toBe("unsupported");
    expect(r.limitations.length).toBeGreaterThan(0);
    expect(r.unverified.length).toBeGreaterThan(0);
    expect(r.status).toBe("passed-implemented-checks"); // 3 s < 1 s window not needed; patterns unsupported is reported, not a failure
  });
  it("does not count a change below 10 % relative luminance", () => {
    const a = greyForLuminance(0.5), b = greyForLuminance(0.55);
    const r = run(fixture({ w: W, h: H, fps: FPS, seconds: 2, colour: toggle(5, [a, a, a], [b, b, b]) }));
    expect(check(r, "general-flash").status).toBe("pass");
    expect(r.measurements!.maxGeneralFlashesPerSecond).toBeLessThanOrEqual(0.5);
  });
  it("does not count flashes whose darker state is at or above 0.80", () => {
    const a = greyForLuminance(0.82), b = greyForLuminance(1);
    const r = run(fixture({ w: W, h: H, fps: FPS, seconds: 2, colour: toggle(5, [a, a, a], [b, b, b]) }));
    expect(check(r, "general-flash").status).toBe("pass");
  });
  it("area test: a small fast flash passes, a large one fails", () => {
    const small = run(fixture({ w: W, h: H, fps: FPS, seconds: 2, colour: toggle(4, BLACK, WHITE), region: 0.01 }));
    const large = run(fixture({ w: W, h: H, fps: FPS, seconds: 2, colour: toggle(4, BLACK, WHITE), region: 0.5 }));
    expect(check(small, "general-flash").status).toBe("pass");
    expect(check(large, "general-flash").status).toBe("fail");
  });
  it("detects a saturated-red transition even at equal luminance", () => {
    const g = greyForLuminance(0.2126);
    const r = run(fixture({ w: W, h: H, fps: FPS, seconds: 2, colour: toggle(4, [255, 0, 0], [g, g, g]) }));
    expect(check(r, "general-flash").status).toBe("pass");
    expect(check(r, "red-flash").status).toBe("fail");
  });
  it("flags long sustained flashing for review even when rate-compliant", () => {
    const r = run(fixture({ w: W, h: H, fps: FPS, seconds: 7, colour: toggle(1.5, BLACK, DIM) }));
    expect(check(r, "general-flash").status).toBe("pass");
    expect(check(r, "sustained-flashing").status).toBe("review");
    expect(r.status).toBe("requires-review");
  });
  it("stricter profile rate is reported separately", () => {
    const seq = fixture({ w: W, h: H, fps: FPS, seconds: 2, colour: toggle(2, BLACK, DIM) });
    expect(check(run(seq, "standard"), "general-flash").status).toBe("pass");
    expect(check(run(seq, "family"), "profile-flash-rate").status).toBe("fail");
  });
  it("is deterministic", () => {
    const seq = fixture({ w: W, h: H, fps: FPS, seconds: 2, colour: toggle(4, BLACK, WHITE) });
    expect(JSON.stringify(run(seq))).toBe(JSON.stringify(run(seq)));
  });
  it("refuses invalid input rather than guessing", () => {
    expect(run({ width: 2, height: 2, fps: 30, frames: [] }).status).toBe("not-assessed");
    expect(run({ width: W, height: H, fps: 0, frames: [new Uint8Array(W * H * 4), new Uint8Array(W * H * 4)] }).status).toBe("not-assessed");
    expect(run({ width: W, height: H, fps: 30, frames: [new Uint8Array(4), new Uint8Array(4)] }).status).toBe("not-assessed");
  });
  it("never says safe", () => {
    const r = run(fixture({ w: W, h: H, fps: FPS, seconds: 2, colour: () => [10, 10, 10] }));
    expect(JSON.stringify(r).toLowerCase()).not.toMatch(/"status":"safe"/);
    expect(r.status).toBe("passed-implemented-checks");
  });
});

describe("safety policy", () => {
  const ctx = { profile: "standard" as const, blackout: false, stale: false };
  it("applies the lowest cap and reports the layer", () => {
    const r = resolveSafety({ defaults: { brightness: 1, beatPulse: 1 }, user: { brightness: 1 } }, ctx);
    expect(r.applied.brightness).toBeLessThanOrEqual(PROFILE_LIMITS.standard.maxBrightness);
    expect(r.applied.beatPulse).toBeLessThanOrEqual(PROFILE_LIMITS.standard.maxBeatPulse);
    expect(r.limitedBy.brightness).toBeDefined();
  });
  it("audio and user input cannot exceed profile caps", () => {
    const r = resolveSafety({ defaults: { brightness: 0.2 }, user: { brightness: 1 }, audio: { brightness: 5 } }, { ...ctx, profile: "ambient" });
    expect(r.applied.brightness).toBeLessThanOrEqual(PROFILE_LIMITS.ambient.maxBrightness);
  });
  it("rejects non-finite and negative values", () => {
    const r = resolveSafety({ defaults: { brightness: 0.5, motion: NaN, intensity: -1 } }, ctx);
    expect(r.rejected).toEqual(expect.arrayContaining(["motion", "intensity"]));
    expect(r.applied.motion).toBe(0);
  });
  it("blackout beats everything; stale gives safe idle", () => {
    const b = resolveSafety({ defaults: { brightness: 1 } }, { ...ctx, blackout: true });
    expect(b.visible).toBe(false);
    expect(b.mode).toBe("blackout");
    expect(b.applied.brightness).toBe(0);
    const s = resolveSafety({ defaults: { brightness: 1, motion: 1 } }, { ...ctx, stale: true });
    expect(s.mode).toBe("idle");
    expect(s.applied.brightness).toBeLessThanOrEqual(SAFE_IDLE.brightness);
    expect(s.applied.motion).toBe(0);
  });
  it("custom limits can only tighten", () => {
    const c = sanitiseCustomLimits({ maxBrightness: 5, maxFlashesPerSecond: 99, minFlashSpacingMs: 1 });
    expect(c.maxBrightness).toBeLessThanOrEqual(GLOBAL_LIMITS.maxBrightness);
    expect(c.maxFlashesPerSecond).toBeLessThanOrEqual(GLOBAL_LIMITS.maxFlashesPerSecond);
    expect(c.minFlashSpacingMs).toBeGreaterThanOrEqual(GLOBAL_LIMITS.minFlashSpacingMs);
    expect(limitsFor("custom", "garbage").maxBrightness).toBeLessThanOrEqual(GLOBAL_LIMITS.maxBrightness);
  });
  it("FlashGovernor keeps a hostile 10 Hz drive inside the profile (checked by the assessor)", () => {
    const gov = new FlashGovernor(limitsFor("standard"));
    const fps = 60, w = 24, h = 16;
    const frames: Uint8Array[] = [];
    for (let f = 0; f < fps * 4; f++) {
      const y = gov.step(Math.floor((f / fps) * 20) % 2 === 0 ? 0 : 1, 1 / fps);
      const g = greyForLuminance(y);
      const px = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) { px[i * 4] = g; px[i * 4 + 1] = g; px[i * 4 + 2] = g; px[i * 4 + 3] = 255; }
      frames.push(px);
    }
    expect(gov.blocked).toBeGreaterThan(0);
    const r = assessFrames({ width: w, height: h, fps, frames }, { subject, profile: "standard" });
    expect(r.checks.find((c) => c.id === "general-flash")!.status).toBe("pass");
    expect(r.checks.find((c) => c.id === "profile-flash-rate")!.status).toBe("pass");
  });
});

describe("blackout state", () => {
  it("starts black; only an operator restore with a newer id clears it", () => {
    const b = new BlackoutState("s1");
    expect(b.active).toBe(true);
    expect(b.restore(1, "s1", "auto")).toEqual({ ok: false, error: "not-operator" });
    expect(b.restore(1, "s1", "reconnect").ok).toBe(false);
    expect(b.restore(1, "s2", "operator")).toEqual({ ok: false, error: "wrong-session" });
    expect(b.restore(1, "s1", "operator").ok).toBe(true);
    expect(b.active).toBe(false);
  });
  it("is idempotent and a stale restore cannot undo a newer blackout", () => {
    const b = new BlackoutState("s1", false);
    b.blackout(5, "s1"); b.blackout(5, "s1");
    expect(b.active).toBe(true);
    expect(b.restore(4, "s1", "operator")).toEqual({ ok: false, error: "stale-id" });
    expect(b.restore(6, "s1", "operator").ok).toBe(true);
    b.blackout(3, "s1");
    expect(b.active).toBe(true);
  });
  it("failsafe blacks out and reconnection does not restore", () => {
    const b = new BlackoutState("s1", false);
    b.failsafe();
    expect(b.active).toBe(true);
    expect(b.restore(0, "s1", "reconnect").ok).toBe(false);
    expect(b.active).toBe(true);
    expect(b.restore(1, "s1", "operator").ok).toBe(true);
  });
  it("a new session starts black and old-session commands are ignored", () => {
    const b = new BlackoutState("s1", false);
    b.setSession("s2");
    expect(b.active).toBe(true);
    expect(b.restore(9, "s1", "operator").ok).toBe(false);
    expect(b.blackout(9, "s1")).toBe(false);
  });
});
