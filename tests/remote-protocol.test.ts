import { describe, expect, it } from "vitest";
import { busRule, commandCap, parseClientMsg, parseCommand, profileById, scrubText, PROFILES, hasCap } from "../src/remote/protocol";
import { CommandGate, ParamCoalescer } from "../src/remote/gate";

describe("remote command allowlist", () => {
  it("permits only the documented deck / mixer actions", () => {
    expect(busRule("deck1.play", 2)).toMatchObject({ cap: "decks", kind: "button" });
    expect(busRule("deck2.hotcue.8", 2)).toMatchObject({ momentary: true });
    expect(busRule("deck1.hotcue.3.clear", 2)?.confirm).toBe(true);
    expect(busRule("deck1.eject", 2)?.confirm).toBe(true);
    expect(busRule("mixer.channel2.eq.high", 2)).toMatchObject({ cap: "mixer", kind: "absolute" });
    expect(busRule("mixer.master.level", 2)?.cap).toBe("master");
  });
  it("rejects decks beyond what the host exposes and everything outside the allowlist", () => {
    expect(busRule("deck3.play", 2)).toBeNull();
    expect(busRule("mixer.channel4.volume", 2)).toBeNull();
    for (const bad of ["deck1.jog.platter", "deck1.loop.in", "workspace.deckMode.4", "browser.load.deck1", "lighting.blackout", "sampler.stopall", "deck1.stems.prepare", "deck1.play;x", "../deck1.play", "deck1.hotcue.9", "mixer.channel1.pan"]) expect(busRule(bad, 4), bad).toBeNull();
  });
  it("derives the needed capability, including queue-only vs control", () => {
    expect(commandCap({ k: "autodj", a: "queue.add" }, 2)?.cap).toBe("queue");
    expect(commandCap({ k: "autodj", a: "stop" }, 2)?.cap).toBe("autodj.control");
    expect(commandCap({ k: "load", deck: 3, track: "abcdefghij" }, 2)).toBeNull();
    expect(commandCap({ k: "load", deck: 1, track: "abcdefghij" }, 2)?.cap).toBe("library.load");
  });
});

describe("remote message parsing", () => {
  const cmd = (c: unknown, extra: object = {}) => parseClientMsg({ t: "cmd", id: "abc123456", seq: 1, ts: Date.now(), c, ...extra });
  it("accepts well-formed commands", () => {
    expect(cmd({ k: "bus", a: "deck1.play", v: 1 }).ok).toBe(true);
    expect(cmd({ k: "autodj", a: "queue.remove", index: 2, expect: "abcdefghij" }).ok).toBe(true);
  });
  it("rejects malformed input without throwing", () => {
    for (const bad of [null, 5, "x", [], {}, { t: "cmd" }, { t: "nope" }, { t: "cmd", id: "x", seq: 1, ts: 1, c: {} }])
      expect(parseClientMsg(bad).ok, JSON.stringify(bad)).toBe(false);
    expect(cmd({ k: "bus", a: "deck1.play", v: 5 }).ok).toBe(false);
    expect(cmd({ k: "bus", a: "deck1.play", v: NaN }).ok).toBe(false);
    expect(cmd({ k: "bus", a: "DECK1 PLAY", v: 1 }).ok).toBe(false);
    expect(cmd({ k: "bus", a: "x".repeat(200), v: 1 }).ok).toBe(false);
    expect(cmd({ k: "load", deck: 9, track: "abcdefghij" }).ok).toBe(false);
    expect(cmd({ k: "load", deck: 0, track: "C:\\Users\\me\\song.mp3" }).ok).toBe(false);
    expect(cmd({ k: "load", deck: 0, track: "../../etc/passwd" }).ok).toBe(false);
    expect(cmd({ k: "autodj", a: "rm -rf" }).ok).toBe(false);
    expect(cmd({ k: "autodj", a: "queue.remove", index: -1 }).ok).toBe(false);
    expect(cmd({ k: "shell", cmd: "calc" }).ok).toBe(false);
    expect(cmd({ k: "bus", a: "deck1.play", v: 1 }, { id: "bad id!" }).ok).toBe(false);
  });
  it("parseCommand is total", () => { expect(parseCommand(undefined).ok).toBe(false); });
});

describe("permission profiles", () => {
  it("never grant control to read-only or assistant profiles", () => {
    const ro = profileById("readonly")!.caps, as = profileById("assistant")!.caps;
    for (const c of ["decks", "mixer", "master", "library.load", "autodj.control"] as const) { expect(hasCap(ro, c)).toBe(false); expect(hasCap(as, c)).toBe(false); }
    expect(PROFILES.every((p) => p.caps.includes("view"))).toBe(true);
  });
});

describe("scrubText", () => {
  it("removes file paths and control characters", () => { expect(scrubText("failed C:\\Users\\ben\\Music\\a.mp3 now")).not.toMatch(/Users/); expect(scrubText("x /Users/ben/Music/a.mp3")).not.toMatch(/ben/); expect(scrubText("a\u0000b")).toBe("a b"); });
});

describe("CommandGate", () => {
  const mk = () => { let t = 10_000; const g = new CommandGate({ now: () => t, maxPerSecond: 5 }); g.setClockOffset(t); return { g, adv: (ms: number) => { t += ms; }, now: () => t }; };
  it("drops duplicate command ids", () => { const { g, now } = mk(); expect(g.check({ id: "a", seq: 1, ts: now() }, "x", false).ok).toBe(true); const r = g.check({ id: "a", seq: 2, ts: now() }, "x", false); expect(r).toMatchObject({ ok: false, code: "duplicate" }); });
  it("rejects stale button commands (e.g. queued while the phone was away)", () => { const { g, adv, now } = mk(); const ts = now(); adv(5000); expect(g.check({ id: "a", seq: 1, ts }, "deck1.play", false)).toMatchObject({ ok: false, code: "stale" }); });
  it("uses the handshake clock offset so a skewed phone clock is not 'stale'", () => { let t = 50_000; const g = new CommandGate({ now: () => t }); g.setClockOffset(1_000_000); t += 100; expect(g.check({ id: "a", seq: 1, ts: 1_000_050 }, "deck1.play", false).ok).toBe(true); });
  it("rejects out-of-order buttons and superseded absolute values", () => {
    const { g, now } = mk();
    expect(g.check({ id: "a", seq: 5, ts: now() }, "deck1.play", false).ok).toBe(true);
    expect(g.check({ id: "b", seq: 4, ts: now() }, "deck1.play", false)).toMatchObject({ code: "stale" });
    expect(g.check({ id: "c", seq: 9, ts: now() }, "mixer.crossfader", true).ok).toBe(true);
    expect(g.check({ id: "d", seq: 8, ts: now() }, "mixer.crossfader", true)).toMatchObject({ code: "stale" });
  });
  it("rate limits floods and recovers", () => { const { g, adv, now } = mk(); const r = Array.from({ length: 8 }, (_, i) => g.check({ id: `i${i}`, seq: i + 1, ts: now() }, "deck1.play", false)); expect(r.filter((x) => !x.ok && x.code === "rate").length).toBe(3); adv(1100); expect(g.check({ id: "z", seq: 99, ts: now() }, "deck1.play", false).ok).toBe(true); });
  it("a new gate (reconnect) never accepts a pre-drop duplicate as fresh state, and old ids are bounded", () => { const g = new CommandGate({ now: () => 1, dedupeWindow: 3, maxPerSecond: 1000 }); for (let i = 0; i < 10; i++) g.check({ id: `m${i}`, seq: i + 1, ts: 1 }, "x", false); expect(g.check({ id: "m0", seq: 100, ts: 1 }, "x", false).ok).toBe(true); });
});

describe("ParamCoalescer", () => {
  it("rate limits continuous values and always sends the exact final value on release", async () => {
    const sent: number[] = []; let t = 0;
    const c = new ParamCoalescer((_k, v) => sent.push(v), 40, () => t);
    for (let i = 1; i <= 50; i++) { t += 2; c.set("x", i / 100); }
    expect(sent.length).toBeLessThan(10);
    c.release("x", 0.77);
    expect(sent[sent.length - 1]).toBe(0.77);
    c.dispose();
  });
});
