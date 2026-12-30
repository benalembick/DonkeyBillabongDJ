import { describe, it, expect } from "vitest";
import { parseToMain, parseToConsole, LINK_LOST_MS, HEARTBEAT_MS } from "../src/ui/minidj/consoleProtocol";
import { RemoteHost } from "../src/ui/minidj/remoteHost";
import { ConsoleBridge } from "../src/ui/minidj/consoleBridge";
import { validateConsoleView, type ConsoleView } from "../src/ui/minidj/consoleContract";
import { BUILTIN_PROFILES, CONSOLE_GROUPS, sanitiseLayout, sanitiseSaved } from "../src/ui/minidj/consoleProfiles";
import { sanitiseConsolePrefs, DEFAULT_CONSOLE_PREFS } from "../src/ui/minidj/consolePrefs";
import { placeBounds, visibleOn } from "../src/ui/minidj/windowPlacement";
import { PreviewTap, PREVIEW_ACK_TIMEOUT_MS } from "../src/ui/minidj/previewTap";
import type { ConsoleHost, AutoDjInfo, VdjInfo } from "../src/ui/minidj/consoleHost";
import type { PortLike } from "../src/vdj/engine/transport";

describe("console protocol validation (untrusted renderer → main)", () => {
  it("accepts only allow-listed commands and clamps values", () => {
    expect(parseToMain({ k: "cmd", action: "deck1.play", value: 1 })).toEqual({ k: "cmd", action: "deck1.play", value: 1 });
    expect(parseToMain({ k: "cmd", action: "mixer.crossfader", value: 99 })).toEqual({ k: "cmd", action: "mixer.crossfader", value: 1 });
    for (const bad of ["lighting.arm", "deck5.play", "app.quit", "deck1.play;x", "mixer.master.level", "../x"]) expect(parseToMain({ k: "cmd", action: bad, value: 1 }), bad).toBeNull();
    expect(parseToMain({ k: "cmd", action: "deck1.play", value: NaN })).toBeNull();
    expect(parseToMain(null)).toBeNull(); expect(parseToMain({ k: "nope" })).toBeNull();
  });
  it("validates rpc ops and arguments", () => {
    expect(parseToMain({ k: "rpc", id: 1, op: "vdj.setParam", args: ["x", 0.5] })).not.toBeNull();
    expect(parseToMain({ k: "rpc", id: 1, op: "vdj.setParam", args: [5, 0.5] })).toBeNull();
    expect(parseToMain({ k: "rpc", id: 1, op: "library.load", args: [9, "ref", false] })).toBeNull();
    expect(parseToMain({ k: "rpc", id: 1, op: "shell.exec", args: [] })).toBeNull();
    expect(parseToMain({ k: "rpc", id: 1.5, op: "vdj.blackout", args: [] })).toBeNull();
  });
  it("cfg is clamped", () => {
    const m = parseToMain({ k: "cfg", cfg: { visible: true, waveFps: 999, preview: { on: true, fps: 999, width: 99999 } } });
    expect(m && m.k === "cfg" && m.cfg.preview).toEqual({ on: true, fps: 15, width: 480 });
  });
  it("console-side parser rejects junk", () => { expect(parseToConsole({ k: "wave", deck: 9, w: null })).toBeNull(); expect(parseToConsole({ k: "tick", pos: "x", cue: [] })).toBeNull(); expect(parseToConsole({ k: "hb", t: 1 })).not.toBeNull(); });
});

// ── in-memory port pair + fake clock ──
function linked(): [PortLike, PortLike] {
  const a: PortLike = { postMessage: (m) => queueMicrotask(() => b.onmessage?.({ data: m })), onmessage: null };
  const b: PortLike = { postMessage: (m) => queueMicrotask(() => a.onmessage?.({ data: m })), onmessage: null };
  return [a, b];
}
const flush = () => new Promise((r) => setTimeout(r, 5));
function fakeHost() {
  const sent: [string, number][] = []; const calls: string[] = [];
  const listeners = { view: new Set<() => void>() };
  let visible = false;
  const decks = [0, 1, 2, 3].map((i) => ({ index: i, letter: "ABCD"[i], phase: "empty", trackKey: null, title: null, artist: null, bpm: null, key: null, durationS: null, onAir: "na", air: "na", sync: "na", playing: false, volume: 0.5, mute: false, reserved: "manual", analysis: "na", loadProgress: null, error: null, unavailableReason: null }));
  const view = { v: 1, rev: 1, at: 0, deckCount: 4, decks, mixer: { crossfader: 0.5, master: 1 }, connection: "live" } as unknown as ConsoleView;
  const host: ConsoleHost = {
    kind: "embedded", send: (a, v) => sent.push([a, v]),
    view: { get: () => view, subscribe: (l) => { listeners.view.add(l); return () => listeners.view.delete(l); }, setVisible: (v) => { visible = v; }, clock: () => ({ at: 0, decks: [] }) },
    levels: () => ({ channels: [0.1, 0.2, 0, 0], master: 0.3 }), wave: (i) => (i === 0 ? { key: "k1", peaks: [0.1, 0.5], duration: 100, pos: 5, cue: 1, bpm: 120, firstBeat: 0, ready: true } : null),
    autoDj: { get: () => ({ status: "OFF", current: null, next: null, nextSeconds: null }) as AutoDjInfo, subscribe: () => () => {}, pause: () => calls.push("pause"), resume: () => {}, skip: () => calls.push("skip") },
    vdj: { get: () => ({ blackout: false, lifecycle: "running", fps: 60, presetId: null, variationId: null, paletteId: "p", palettes: [], looks: [], camera: null, accents: [] }) as VdjInfo, subscribe: () => () => {}, blackout: () => calls.push("blackout"), restore: async () => ({ ok: true }), selectLook: async () => ({ ok: false, reason: "restricted" }), setPalette: () => {}, cameraReset: () => {}, setParam: () => {}, cameraNudge: () => {} },
    library: { search: async (q) => [{ ref: "r1", title: q, artist: null }], load: async () => ({ ok: false, reason: "deck is playing", overridable: false }) },
  };
  return { host, sent, calls, isVisible: () => visible };
}
const noTap = { addTap: () => () => {} };

describe("detached console: bridge ↔ remote host over a port", () => {
  function rig() {
    const [p1, p2] = linked(); const f = fakeHost(); let t = 0; const timers: (() => void)[] = [];
    const si = (fn: () => void) => { timers.push(fn); return timers.length; };
    const bridge = new ConsoleBridge(p1, { host: f.host, tapSource: noTap, now: () => t, setInterval: si, clearInterval: () => {} });
    const remote = new RemoteHost(p2, { now: () => t, setInterval: si, clearInterval: () => {}, validateView: validateConsoleView });
    return { bridge, remote, f, adv: (ms: number) => { t += ms; timers.forEach((x) => x()); } };
  }
  it("does no feed work until the console says it is visible, then sends view/wave/tick", async () => {
    const r = rig(); await flush();
    expect(r.f.isVisible()).toBe(false); expect(r.bridge.sent.view + r.bridge.sent.tick).toBe(0);
    r.remote.view.setVisible(true); await flush();
    expect(r.f.isVisible()).toBe(true); expect(r.bridge.sent.view).toBeGreaterThan(0); expect(r.bridge.sent.wave).toBe(1);
    expect(r.remote.view.get().connection).toBe("live");
    expect(r.remote.wave(0)?.pos).toBe(5); expect(r.remote.levels()?.master).toBeCloseTo(0.3);
  });
  it("executes allow-listed commands and refuses others", async () => {
    const r = rig(); await flush();
    r.remote.send("deck2.play", 1); r.remote.send("lighting.arm", 1); (r.remote as unknown as { post(m: unknown): void }).post({ k: "cmd", action: "x.y", value: 1 }); await flush();
    expect(r.f.sent).toEqual([["deck2.play", 1]]);
  });
  it("rpc round trip: results and refusals reach the console", async () => {
    const r = rig(); await flush();
    expect(await r.remote.library.search("abc")).toEqual([{ ref: "r1", title: "abc", artist: null }]);
    expect(await r.remote.vdj.selectLook("x")).toEqual({ ok: false, reason: "restricted" });
    expect(await r.remote.library.load(0, "r1", false)).toMatchObject({ ok: false, reason: "deck is playing" });
    r.remote.vdj.blackout(); r.remote.autoDj.skip(); await flush(); expect(r.f.calls).toEqual(["blackout", "skip"]);
  });
  it("heartbeat: console marks the link lost when the bridge goes quiet, recovers on traffic", async () => {
    const r = rig(); await flush(); r.adv(HEARTBEAT_MS); await flush();
    expect(r.remote.linkLost).toBe(false);
    // bridge disposed (main window gone): nothing arrives any more
    r.bridge.dispose();
    for (let i = 0; i < 6; i++) r.adv(HEARTBEAT_MS);
    expect(r.remote.linkLost).toBe(true); expect(r.remote.view.get().connection).toBe("disconnected");
  });
  it("bridge stops all feeds when the console goes silent (resource cleanup) and disposing releases the view", async () => {
    const r = rig(); await flush(); r.remote.view.setVisible(true); await flush(); expect(r.f.isVisible()).toBe(true);
    r.remote.dispose();
    for (let i = 0; i < Math.ceil(LINK_LOST_MS / HEARTBEAT_MS) + 2; i++) r.adv(HEARTBEAT_MS);
    expect(r.f.isVisible()).toBe(false);
    r.bridge.dispose(); expect(r.bridge.disposed).toBe(true);
  });
});

describe("preview tap", () => {
  it("is bounded, blackout-aware and stops when disabled", async () => {
    const taps = new Set<(st: never, c: HTMLCanvasElement | null) => void>(); const frames: { black: boolean; hasBitmap: boolean }[] = []; let t = 0;
    const g = globalThis as unknown as { createImageBitmap?: unknown }; const orig = g.createImageBitmap;
    let made = 0; g.createImageBitmap = () => { made++; return Promise.resolve({ close() {} }); };
    const tap = new PreviewTap({ addTap: (fn) => { taps.add(fn as never); return () => taps.delete(fn as never); } }, (f) => frames.push({ black: f.black, hasBitmap: !!f.bitmap }), () => t);
    expect(tap.running).toBe(false);
    tap.configure({ on: true, fps: 10, width: 240 }); expect(tap.running).toBe(true);
    const canvas = { width: 960, height: 540 } as HTMLCanvasElement; const fire = (bo: boolean) => taps.forEach((f) => f({ blackout: bo } as never, canvas));
    t = 1000; fire(false); fire(false); await Promise.resolve(); await Promise.resolve();
    expect(made).toBe(1);                      // one in flight: the second call in the same instant is not captured
    t = 1200; fire(false); expect(made).toBe(1); expect(tap.dropped).toBeGreaterThan(0);   // not acked yet: dropped, never queued
    tap.ack(); t = 1400; fire(false); expect(made).toBe(2);
    fire(true); expect(frames.at(-1)).toEqual({ black: true, hasBitmap: false });           // blackout: black frame, no capture
    expect(made).toBe(2);
    t = 1400 + PREVIEW_ACK_TIMEOUT_MS + 10; tap.ack(); fire(false); await Promise.resolve(); expect(made).toBe(3);
    tap.setVisible(false); expect(tap.running).toBe(false);
    tap.setVisible(true); tap.configure({ on: false, fps: 10, width: 240 }); expect(tap.running).toBe(false);
    g.createImageBitmap = orig;
  });
});

describe("profiles, layout prefs and window placement", () => {
  it("built-in profiles cover the suggested set and every group key", () => {
    expect(BUILTIN_PROFILES.map((p) => p.name)).toEqual(["Compact DJ", "Four Deck", "VDJ Performance", "Mixer Only", "Auto DJ Monitor"]);
    for (const p of BUILTIN_PROFILES) expect(Object.keys(p.groups).sort()).toEqual([...CONSOLE_GROUPS].sort());
  });
  it("sanitises hostile layout and saved profiles", () => {
    expect(sanitiseLayout({ pair: "zz", waveFps: 7, groups: { decks: "no", waves: false } }).groups.waves).toBe(false);
    const s = sanitiseSaved([{ name: "  <b>Night</b> ", groups: { quick: false } }, { name: "" }, 5, ...Array.from({ length: 20 }, (_, i) => ({ name: "p" + i }))]);
    expect(s.length).toBeLessThanOrEqual(8); expect(s[0].name).not.toMatch(/[<>]/);
    const p = sanitiseConsolePrefs({ v: 1, groups: { vdj: true, preview: true }, profile: "x".repeat(200), preview: { fps: 99, width: 7 }, detached: "yes" });
    expect(p.profile.length).toBeLessThanOrEqual(48); expect(p.preview.fps).toBe(10); expect(p.detached).toBe(false);
    expect(sanitiseConsolePrefs({ v: 9 })).toEqual(DEFAULT_CONSOLE_PREFS);
  });
  it("window placement: keeps saved bounds on a connected display, else recentres on the primary", () => {
    const d1 = { x: 0, y: 0, width: 1920, height: 1040 }, d2 = { x: 1920, y: 0, width: 1920, height: 1040 };
    const saved = { x: 2100, y: 100, width: 700, height: 500 };
    expect(placeBounds(saved, [d1, d2], d1)).toEqual(saved);
    const b = placeBounds(saved, [d1], d1);               // second monitor unplugged
    expect(visibleOn(b, [d1])).toBe(true); expect(b.x).toBeLessThan(1920);
    expect(placeBounds({ x: NaN, y: 0, width: 1, height: 1 }, [d1], d1).width).toBeGreaterThanOrEqual(420);
    expect(visibleOn({ x: 1900, y: 0, width: 700, height: 500 }, [d1])).toBe(false);   // only 20px visible
  });
});
