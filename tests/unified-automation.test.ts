import { describe, expect, it } from "vitest";
import { rank, sanitiseAutomation, explain, type Candidate, type MusicContext } from "../src/unified/automation";
import { UnifiedControl, type UnifiedDeps } from "../src/unified/UnifiedControl";

const cand = (id: string, energy: number | null, tags: string[] = [], over: Partial<Candidate> = {}): Candidate => ({ id, name: id, energy, tags, favourite: false, usable: null, ...over });
const ctx = (energy: number, o: Partial<MusicContext> = {}): MusicContext => ({ energy, trend: "steady", section: null, confidence: 1, ...o });

describe("scene ranking", () => {
  it("prefers the scene whose energy matches the music and says why", () => {
    const r = rank([cand("calm", 0.2), cand("wild", 0.9)], ctx(0.85), [], { avoid: 3 }); expect(r[0].id).toBe("wild"); expect(r[0].reasons.join(" ")).toMatch(/close match/);
  });
  it("section and trend tags raise the score", () => {
    const r = rank([cand("a", 0.6), cand("b", 0.6, ["drop"])], ctx(0.6, { section: "drop" }), [], { avoid: 0 }); expect(r[0].id).toBe("b"); expect(r[0].reasons.join(" ")).toMatch(/drop/);
    const t = rank([cand("a", 0.5), cand("b", 0.5, ["build"])], ctx(0.5, { trend: "building" }), [], { avoid: 0 }); expect(t[0].id).toBe("b");
  });
  it("avoids repeating recent scenes and explains it", () => {
    const r = rank([cand("a", 0.5), cand("b", 0.5)], ctx(0.5), ["a"], { avoid: 3 }); expect(r[0].id).toBe("b"); expect(r.find((x) => x.id === "a")!.reasons.join(" ")).toMatch(/avoided/);
    expect(rank([cand("a", 0.5)], ctx(0.5), ["a", "b", "c", "d"], { avoid: 3 })[0].reasons.join(" ")).not.toMatch(/avoided/);
  });
  it("excludes unusable scenes with a reason and sorts them last", () => {
    const r = rank([cand("gone", 0.5, [], { usable: "its visual scene was deleted" }), cand("ok", 0.1)], ctx(0.5), [], { avoid: 0 }); expect(r[0].id).toBe("ok"); expect(r[1].excluded).toMatch(/deleted/);
  });
  it("low analysis confidence lowers scores and is reported", () => { const r = rank([cand("a", 0.5)], ctx(0.5, { confidence: 0.2 }), [], { avoid: 0 }); expect(r[0].score).toBeLessThan(0.8); expect(r[0].reasons.join(" ")).toMatch(/confidence/); });
  it("explanations name the music and the chosen scene", () => { const r = rank([cand("a", 0.5)], ctx(0.5), [], { avoid: 0 }); expect(explain(r[0], ctx(0.5))).toMatch(/a: score/); expect(explain(undefined, ctx(0.5))).toMatch(/No scene/); });
  it("config is bounded", () => { expect(sanitiseAutomation({ mode: "zzz", overrideS: 99999, avoid: -3, minScore: 7 })).toMatchObject({ mode: "off", overrideS: 600, avoid: 0, minScore: 1 }); });
});

function rig(extra: Partial<UnifiedDeps> = {}) {
  const store = new Map<string, string>(); let now = 0; const calls: string[] = []; const vis = { bo: false }; const lit = { bo: false };
  const music = { energy: 0.9, trend: "steady" as const, section: null as string | null, confidence: 1, events: [] as string[], stale: false };
  const c = { pos: 0, run: true, bpm: 120, bt: 0 }; let tap: ((f: CanvasImageSource | null) => void) | null = null;
  const d: UnifiedDeps = {
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) }, noTimers: true, now: () => now, addFrameTap: (fn) => { tap = fn; return () => {}; },
    clock: () => c, music: () => music,
    lx: { fixtures: () => [], groups: () => [], automate: () => null, releaseFixtures: () => {}, ownedBy: () => null, isBlackout: () => lit.bo, isArmed: () => false, scenes: () => [{ id: "ls", slot: 1, name: "L" }], launchScene: () => null, activeSceneId: () => null },
    lighting: { isBlackout: () => lit.bo, setBlackout: (on) => { lit.bo = on; }, isArmed: () => false, onBlackoutChange: () => () => {} },
    visual: { blackoutActive: () => vis.bo, operatorBlackout: () => vis.bo, blackout: () => { vis.bo = true; }, restore: () => ({ ok: true, reason: null }), onChange: () => () => {}, saveScene: async () => "n", recall: (id) => calls.push("recall:" + id), prepare: (id) => calls.push("prepare:" + id), hasScene: (id) => id.startsWith("v"), sceneName: () => "x", programSceneId: () => null },
    ...extra,
  };
  const u = new UnifiedControl(d); u.start();
  return { u, calls, c, music, vis, lit, at: (t: number, pos: number) => { now = t; c.pos = pos; tap?.({} as CanvasImageSource); }, set now(t: number) { now = t; } };
}
async function twoScenes(r: ReturnType<typeof rig>) {
  const a = (await r.u.captureScene("Calm", { visualSceneId: "v1", lightingSceneId: null }))!, b = (await r.u.captureScene("Wild", { visualSceneId: "v2", lightingSceneId: null }))!;
  r.u.doc.scenes[0].energy = 0.2; r.u.doc.scenes[1].energy = 0.9; r.calls.length = 0; return { a, b };
}
/** Run bars up to and including a counted-phrase line (beat 16 at 120 BPM = 8000 ms). */
const toPhrase = (r: ReturnType<typeof rig>, startMs = 0) => { for (let b = 1; b <= 16; b++) r.at(startMs + b * 500 + 5, b * 500 + 5 + startMs); };

describe("automation modes", () => {
  it("suggest mode explains but changes nothing", async () => {
    const r = rig(); const { b } = await twoScenes(r); r.u.setAutomation({ mode: "suggest" }); r.at(0, 0); toPhrase(r);
    expect(r.calls).toEqual([]); expect(r.u.autoDecision).toMatch(/Wild/); expect(r.u.ranking()?.ranked[0].id).toBe(b.id);
  });
  it("assisted mode prepares the best scene into Next only", async () => {
    const r = rig(); await twoScenes(r); r.u.setAutomation({ mode: "assisted" }); r.at(0, 0); toPhrase(r); expect(r.calls).toEqual(["prepare:v2"]);
  });
  it("automatic mode takes it, then avoids repeating on the next boundary", async () => {
    const r = rig(); await twoScenes(r); r.u.setAutomation({ mode: "automatic", avoid: 1, minScore: 0.1 }); r.at(0, 0); toPhrase(r); expect(r.calls).toEqual(["recall:v2"]);
    r.calls.length = 0; toPhrase(r, 8000); expect(r.calls[0]).toBe("recall:v1");   // Wild was just played, so Calm is chosen despite the mismatch
  });
  it("holds the current look when nothing scores well", async () => {
    const r = rig(); await twoScenes(r); r.u.setAutomation({ mode: "automatic", minScore: 0.99 }); r.at(0, 0); toPhrase(r); expect(r.calls).toEqual([]); expect(r.u.autoDecision).toMatch(/Held the current look/);
  });
  it("is idle with no music analysis and says so", async () => {
    const r = rig(); await twoScenes(r); r.music.stale = true; r.u.setAutomation({ mode: "automatic" }); r.at(0, 0); toPhrase(r); expect(r.calls).toEqual([]); expect(r.u.autoDecision).toMatch(/No fresh music/);
  });
  it("a manual action pauses automation, then it returns on its own", async () => {
    const r = rig(); const { a } = await twoScenes(r); r.u.setAutomation({ mode: "automatic", overrideS: 20 }); r.at(0, 0);
    r.u.recallScene(a.id, "take"); r.calls.length = 0; expect(r.u.automationPaused()).toBe(true); toPhrase(r); expect(r.calls).toEqual([]);
    toPhrase(r, 30000); expect(r.calls.length).toBe(1);   // 20 s later it is back
  });
  it("hold / resume are explicit; blackout always wins and automation never releases it", async () => {
    const r = rig(); await twoScenes(r); r.u.setAutomation({ mode: "automatic" }); r.at(0, 0); r.u.holdAutomation(); toPhrase(r); expect(r.calls).toEqual([]);
    r.u.resumeAutomation(); r.vis.bo = true; toPhrase(r, 8000); expect(r.calls).toEqual([]); expect(r.vis.bo).toBe(true);
  });
  it("a restart never resumes automatic or assisted mode", async () => {
    const r = rig(); r.u.setAutomation({ mode: "automatic" }); const saved = [...(r as unknown as { u: UnifiedControl }).u.doc.scenes]; void saved;
    const raw = (r.u as unknown as { d: UnifiedDeps }).d.storage!.getItem("dbdj.unified.v1")!; expect(JSON.parse(raw).automation.mode).toBe("automatic");
    const again = new UnifiedControl({ ...(r.u as unknown as { d: UnifiedDeps }).d }); expect(again.doc.automation.mode).toBe("off");
  });
  it("detected sections trigger automation when the boundary is 'section'", async () => {
    const r = rig(); await twoScenes(r); r.u.setAutomation({ mode: "automatic", boundary: "section" }); r.at(0, 0); r.music.events = ["drop"]; r.at(300, 10); r.at(600, 20);
    expect(r.calls).toEqual(["recall:v2"]);
  });
});

describe("Event Set stage clock", () => {
  it("prepares the stage's scene by default, takes only when chosen, never under blackout or manual override", async () => {
    const r = rig(); const { a, b } = await twoScenes(r); r.u.setStageScene("ev", "s1", a.id); r.u.setStageScene("ev", "s2", b.id);
    expect(r.u.onStage("ev", "s1")).toBe(false);   // follow is off
    r.u.setStageFollow("prepare"); expect(r.u.onStage("ev", "s1")).toBe(true); expect(r.calls).toEqual(["prepare:v1"]); expect(r.u.onStage("ev", "s1")).toBe(false);   // same stage: once
    r.u.setStageFollow("take"); r.calls.length = 0; r.u.onStage("ev", "s2"); expect(r.calls).toEqual(["recall:v2"]);
    r.u.setStageScene("ev", "s3", a.id); r.vis.bo = true; r.calls.length = 0; r.u.onStage("ev", "s3"); expect(r.calls).toEqual(["prepare:v1"]);   // blackout: prepared, not taken
  });
  it("is blocked while automation is paused by a manual action", async () => {
    const r = rig(); const { a } = await twoScenes(r); r.u.setAutomation({ mode: "suggest", overrideS: 0 }); r.u.setStageScene("ev", "s1", a.id); r.u.setStageFollow("take"); r.u.holdAutomation(); r.calls.length = 0;
    expect(r.u.onStage("ev", "s1")).toBe(false); expect(r.calls).toEqual([]);
  });
});
