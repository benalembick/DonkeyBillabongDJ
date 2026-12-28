import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { buildConsoleView, viewSignature } from "../src/ui/minidj/consoleView";
import { validateConsoleView, trackKeyOf, type ConsoleView } from "../src/ui/minidj/consoleContract";
import { ConsoleStore, MIN_INTERVAL_MS, type ConsoleEngine } from "../src/ui/minidj/ConsoleStore";
import { CONSOLE_PREFS_KEY, DEFAULT_CONSOLE_PREFS, decksFor, loadConsolePrefs, sanitiseConsolePrefs, saveConsolePrefs } from "../src/ui/minidj/consolePrefs";
import { ConsoleBody, fmtClock } from "../src/ui/minidj/MiniConsole";
import type { EngineState } from "../src/core/engine/DJEngine";

type D = Record<string, unknown>;
const track = (over: D = {}) => ({ ref: "C:/Music/secret/path/a.mp3", title: "Mr. Brightside", artist: "The Killers", bpm: 148, camelot: "10B", ...over });
const deck = (i: number, over: D = {}) => ({ index: i, track: null, status: "empty", duration: 0, playing: false, cuePoint: 0, sync: false, beatGrid: null, ...over });
const eng = (decks: D[]) => ({ decks, mixer: { masterLevel: 0.8, crossfader: 0.5, channels: [0, 1, 2, 3].map(() => ({ volume: 1, mute: false })) }, reservations: ["automation", "automation", "manual", "manual"] }) as unknown as EngineState;
const base = (decks: D[], over: Record<string, unknown> = {}) => ({ engine: eng(decks), deckMode: 4 as const, masterGain: 1, routingGain: () => 1, bpmOf: () => 148, posOf: () => 0, rev: 1, at: 1000, ...over });
const four = () => [deck(0, { track: track(), status: "ready", playing: true, duration: 200, beatGrid: { bpm: 148 }, sync: true }), deck(1), deck(2), deck(3)];

describe("S02-A console state contract", () => {
  it("builds deck identity and metadata from the engine, without exposing the file path", () => {
    const v = buildConsoleView(base(four()));
    const a = v.decks[0];
    expect(a).toMatchObject({ letter: "A", phase: "playing", title: "Mr. Brightside", artist: "The Killers", bpm: 148, key: "10B", durationS: 200, onAir: "yes", sync: "yes", analysis: "analysed" });
    expect(JSON.stringify(v)).not.toContain("secret");
    expect(a.trackKey).toBe(trackKeyOf("C:/Music/secret/path/a.mp3"));
    expect(v.decks[1]).toMatchObject({ phase: "empty", title: null, onAir: "na", sync: "na", analysis: "na", bpm: null });
  });
  it("represents missing BPM and key honestly", () => {
    const v = buildConsoleView(base([deck(0, { track: track({ bpm: null, camelot: null, key: null }), status: "ready" }), deck(1)], { deckMode: 2, bpmOf: () => null }));
    expect(v.decks[0]).toMatchObject({ bpm: null, key: null, analysis: "none", phase: "ready" });
  });
  it("loading, error and unavailable states", () => {
    const v = buildConsoleView(base([deck(0, { status: "loading", track: track(), loadProgress: 0.42 }), deck(1, { status: "error", error: "decode failed" }), deck(2, { status: "ready", track: track({ unavailableReason: "File missing" }) }), deck(3)]));
    expect(v.decks[0]).toMatchObject({ phase: "loading", loadProgress: 0.42 });
    expect(v.decks[1]).toMatchObject({ phase: "error", error: "decode failed" });
    expect(v.decks[2]).toMatchObject({ phase: "unavailable", unavailableReason: "File missing" });
  });
  it("paused vs ready depends on the playhead, not on guessing", () => {
    const mk = (pos: number) => buildConsoleView(base([deck(0, { track: track(), status: "ready", cuePoint: 0 }), deck(1)], { deckMode: 2, posOf: () => pos })).decks[0].phase;
    expect(mk(0)).toBe("ready"); expect(mk(31.5)).toBe("paused");
  });
  it("on air: yes only when playing and routed to the master; off-air when faded out; unknown when routing cannot be read", () => {
    const d = [deck(0, { track: track(), status: "ready", playing: true }), deck(1)];
    expect(buildConsoleView(base(d, { deckMode: 2 })).decks[0].onAir).toBe("yes");
    expect(buildConsoleView(base(d, { deckMode: 2, routingGain: () => 0 })).decks[0].onAir).toBe("no");
    expect(buildConsoleView(base(d, { deckMode: 2, routingGain: () => { throw new Error("x"); } })).decks[0].onAir).toBe("unknown");
    expect(buildConsoleView(base([deck(0, { track: track(), status: "ready", playing: false }), deck(1)], { deckMode: 2 })).decks[0].onAir).toBe("no");
  });
  it("two-deck mode exposes two decks; four-deck mode four", () => {
    expect(buildConsoleView(base(four(), { deckMode: 2 })).decks).toHaveLength(2);
    expect(buildConsoleView(base(four())).decks).toHaveLength(4);
  });
  it("round-trips through JSON and rejects malformed views (future MessagePort boundary)", () => {
    const v = buildConsoleView(base(four()));
    expect(validateConsoleView(JSON.parse(JSON.stringify(v)))).toEqual(v);
    expect(validateConsoleView({ ...v, v: 2 })).toBeNull();
    expect(validateConsoleView({ ...v, decks: v.decks.slice(0, 3) })).toBeNull();
    expect(validateConsoleView({ ...v, connection: "nope" })).toBeNull();
    expect(validateConsoleView({ ...v, decks: v.decks.map((d, i) => (i === 0 ? { ...d, phase: "exploding" } : d)) })).toBeNull();
    expect(validateConsoleView(null)).toBeNull();
    const long = JSON.parse(JSON.stringify(v)); long.decks[0].title = "x".repeat(1000);
    expect(validateConsoleView(long)!.decks[0].title).toHaveLength(160);
  });
  it("signature ignores rev/at so playhead-only changes never re-render", () => {
    const a = buildConsoleView(base(four())), b = buildConsoleView(base(four(), { rev: 9, at: 5000 }));
    expect(viewSignature(a)).toBe(viewSignature(b));
  });
});

describe("S02-B0 authoritative deck state", () => {
  const one = (d: D, over: Record<string, unknown> = {}) => buildConsoleView(base([deck(0, { track: track(), status: "ready", duration: 200, ...d }), deck(1)], { deckMode: 2, ...over })).decks[0];
  it("reports cueing from the engine's previewing flag (playing + previewing), not from the playhead", () => {
    expect(one({ playing: true, previewing: true }).phase).toBe("cueing");
    expect(one({ playing: true, previewing: false }).phase).toBe("playing");
  });
  it("reports ended when parked at the end of the track, paused when stopped mid-track, ready at the cue point", () => {
    expect(one({}, { posOf: () => 200 }).phase).toBe("ended");
    expect(one({}, { posOf: () => 199.95 }).phase).toBe("ended");
    expect(one({}, { posOf: () => 120 }).phase).toBe("paused");
    expect(one({ cuePoint: 31.5 }, { posOf: () => 31.5 }).phase).toBe("ready");
    expect(one({ duration: 0 }, { posOf: () => 5 }).phase).toBe("paused");
  });
  it("air: on-air, off-air, stopped, tail and unknown are distinct; unknown is never shown as no", () => {
    expect(one({ playing: true }).air).toBe("on-air");
    expect(one({ playing: true }, { routingGain: () => 0 }).air).toBe("off-air");
    expect(one({}, { levelOf: () => 0 }).air).toBe("stopped");
    const tail = one({}, { levelOf: () => 0.2 });
    expect(tail.air).toBe("tail"); expect(tail.onAir).toBe("yes");
    expect(one({}, { levelOf: () => 0.2, routingGain: () => 0 }).air).toBe("stopped");
    expect(one({ playing: true }, { routingGain: () => { throw new Error("x"); } }).onAir).toBe("unknown");
    expect(buildConsoleView(base([deck(0), deck(1)], { deckMode: 2 })).decks[0].air).toBe("na");
  });
  it("only reads the channel level for a stopped, routed deck", () => {
    const lv = vi.fn(() => 0.5);
    one({ playing: true }, { levelOf: lv }); one({}, { levelOf: lv, routingGain: () => 0 });
    expect(lv).not.toHaveBeenCalled();
    one({}, { levelOf: lv }); expect(lv).toHaveBeenCalledTimes(1);
  });
  it("a failing or non-finite level reading means no tail, not an error", () => {
    expect(one({}, { levelOf: () => { throw new Error("no analyser"); } }).air).toBe("stopped");
    expect(one({}, { levelOf: () => NaN }).air).toBe("stopped");
    expect(one({}, { levelOf: () => null }).air).toBe("stopped");
  });
  it("the adapter re-checks stopped decks every 500 ms (tail, seek) with no engine event, and stops when nothing needs it", () => {
    let t = 0; let level = 0.3; const timers: { at: number; fn: () => void }[] = [];
    const st = deck(0, { track: track(), status: "ready", duration: 200 });
    const state = eng([st, deck(1), deck(2), deck(3)]);
    const engine: ConsoleEngine = { getState: () => state, on: () => () => {}, getPosition: () => 20, getBpm: () => 148, channelRouting: () => ({ outputGain: 1 }) };
    const store = new ConsoleStore({ engine, deckMode: () => 4, masterGain: () => 1, levelOf: () => level, now: () => t, setTimer: (fn, ms) => { const h = { at: t + ms, fn }; timers.push(h); return h; }, clearTimer: () => {} });
    const run = (ms: number) => { t += ms; for (const h of [...timers]) if (h.at <= t) { timers.splice(timers.indexOf(h), 1); h.fn(); } };
    store.setVisible(true); expect(store.getView().decks[0].air).toBe("tail");
    run(501); expect(store.getView().decks[0].air).toBe("tail");
    level = 0; run(501); expect(store.getView().decks[0].air).toBe("stopped");
    // deck A is still loaded and stopped (ready/paused): it keeps being re-read at 2 Hz, never faster
    const b = store.builds; for (let i = 0; i < 4; i++) run(500); expect(store.builds - b).toBe(4); // exactly 2 Hz over 2 s
    store.setVisible(false); const b2 = store.builds; run(5000); expect(store.builds).toBe(b2); // hidden: nothing runs
  });
  it("a seek of a stopped deck (no engine event) is picked up by the re-check: paused -> ready", () => {
    let t = 0; let pos = 40; const timers: { at: number; fn: () => void }[] = [];
    const state = eng([deck(0, { track: track(), status: "ready", duration: 200 }), deck(1)]);
    const engine: ConsoleEngine = { getState: () => state, on: () => () => {}, getPosition: () => pos, getBpm: () => 148, channelRouting: () => ({ outputGain: 1 }) };
    const store = new ConsoleStore({ engine, deckMode: () => 2, masterGain: () => 1, now: () => t, setTimer: (fn, ms) => { const h = { at: t + ms, fn }; timers.push(h); return h; }, clearTimer: () => {} });
    const run = (ms: number) => { t += ms; for (const h of [...timers]) if (h.at <= t) { timers.splice(timers.indexOf(h), 1); h.fn(); } };
    store.setVisible(true); expect(store.getView().decks[0].phase).toBe("paused");
    pos = 0.05; run(501); expect(store.getView().decks[0].phase).toBe("ready");
    pos = 200; run(501); expect(store.getView().decks[0].phase).toBe("ended");
  });
  it("the validator accepts the new phases and rejects an unknown air state", () => {
    const v = JSON.parse(JSON.stringify(one({ playing: true, previewing: true })));
    const view = buildConsoleView(base(four()));
    expect(validateConsoleView(JSON.parse(JSON.stringify(view)))).not.toBeNull();
    const bad = JSON.parse(JSON.stringify(view)); bad.decks[0].air = "loud";
    expect(validateConsoleView(bad)).toBeNull(); expect(v.phase).toBe("cueing");
  });
});

describe("S02-A embedded adapter (ConsoleStore)", () => {
  function fake() {
    let state = eng(four()); const cbs = new Set<(s: EngineState) => void>(); let t = 0; const timers: { at: number; fn: () => void }[] = [];
    const engine: ConsoleEngine = { getState: () => state, on: (_e, cb) => { cbs.add(cb); return () => cbs.delete(cb); }, getPosition: vi.fn(() => 12.3), getBpm: () => 148, channelRouting: () => ({ outputGain: 1 }) };
    let modeCb: (() => void) | null = null; let mode: 2 | 4 = 4;
    const store = new ConsoleStore({ engine, deckMode: () => mode, masterGain: () => 1, watchDeckMode: (cb) => { modeCb = cb; return () => { modeCb = null; }; }, now: () => t, setTimer: (fn, ms) => { const h = { at: t + ms, fn }; timers.push(h); return h; }, clearTimer: (h) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); } });
    return { engine, store, set(d: D[]) { state = eng(d); cbs.forEach((c) => c(state)); }, mode(m: 2 | 4) { mode = m; modeCb?.(); }, run(ms: number) { t += ms; for (const h of [...timers]) if (h.at <= t) { timers.splice(timers.indexOf(h), 1); h.fn(); } }, cbs: () => cbs.size, modeSub: () => modeCb !== null };
  }
  it("does not listen to the engine while hidden and hydrates immediately when shown", () => {
    const f = fake(); expect(f.cbs()).toBe(0); expect(f.store.engineSubscribed()).toBe(false);
    f.store.setVisible(true); expect(f.cbs()).toBe(1); expect(f.store.getView().decks[0].title).toBe("Mr. Brightside");
    f.store.setVisible(false); expect(f.cbs()).toBe(0); expect(f.modeSub()).toBe(false);
  });
  it("hidden console does no work on engine changes", () => {
    const f = fake(); const before = f.store.builds; f.set(four()); f.set(four()); f.run(500);
    expect(f.store.builds).toBe(before);
  });
  it("coalesces rapid engine events and bumps rev only for visible changes", () => {
    const f = fake(); f.store.setVisible(true); const rev0 = f.store.getView().rev; const b0 = f.store.builds;
    for (let i = 0; i < 50; i++) f.set(four());
    f.run(MIN_INTERVAL_MS + 1);
    expect(f.store.builds - b0).toBeLessThanOrEqual(2);
    expect(f.store.getView().rev).toBe(rev0);                           // nothing visible changed
    const d = four(); d[1] = deck(1, { track: track({ ref: "b", title: "Don't Look Back in Anger", artist: "Oasis" }), status: "ready" });
    f.set(d); f.run(MIN_INTERVAL_MS + 1);
    expect(f.store.getView().rev).toBe(rev0 + 1); expect(f.store.getView().decks[1].title).toBe("Don't Look Back in Anger");
  });
  it("follows the deck mode", () => {
    const f = fake(); f.store.setVisible(true); expect(f.store.getView().deckCount).toBe(4);
    f.mode(2); f.run(MIN_INTERVAL_MS + 1); expect(f.store.getView().deckCount).toBe(2);
  });
  it("repeated show/hide never leaks listeners or engine subscriptions", () => {
    const f = fake(); const unsub = f.store.subscribe(() => undefined);
    for (let i = 0; i < 200; i++) { f.store.setVisible(true); f.store.setVisible(false); }
    expect(f.cbs()).toBe(0); expect(f.modeSub()).toBe(false);
    f.store.setVisible(true); f.store.setVisible(true); expect(f.cbs()).toBe(1);
    unsub(); expect(f.store.listenerCount()).toBe(0);
    f.store.dispose(); expect(f.cbs()).toBe(0);
  });
  it("clock() reads playheads on demand and is not part of the view", () => {
    const f = fake(); f.store.setVisible(true); const rev = f.store.getView().rev;
    expect(f.store.clock().decks[0]).toEqual({ i: 0, pos: 12.3 }); expect(f.store.getView().rev).toBe(rev);
  });
  it("a throwing listener does not break the store", () => {
    const f = fake(); f.store.subscribe(() => { throw new Error("ui"); }); const ok = vi.fn(); f.store.subscribe(ok);
    f.store.setVisible(true); expect(ok).toHaveBeenCalled();
  });
});

describe("S02-A presentation preferences", () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };
  it("defaults, round trip and recovery from bad data", () => {
    const s = mem(); expect(loadConsolePrefs(s)).toEqual(DEFAULT_CONSOLE_PREFS);
    const P = { ...DEFAULT_CONSOLE_PREFS, open: true, collapsed: true, pair: "cd" as const, waveFps: 5, meters: false, x: 10, y: 20, w: 800 };
    saveConsolePrefs(P, s); expect(loadConsolePrefs(s)).toEqual(P);
    s.m.set(CONSOLE_PREFS_KEY, "{not json"); expect(loadConsolePrefs(s)).toEqual(DEFAULT_CONSOLE_PREFS);
    expect(sanitiseConsolePrefs({ v: 1, open: "yes", pair: "zz", waveFps: 7 })).toEqual({ ...DEFAULT_CONSOLE_PREFS, open: false, pair: "auto" });
    expect(sanitiseConsolePrefs({ v: 9, open: true })).toEqual(DEFAULT_CONSOLE_PREFS);
  });
  it("stores presentation only: no playback or command data", () => {
    const s = mem(); saveConsolePrefs({ ...DEFAULT_CONSOLE_PREFS, open: true, pair: "ab" }, s);
    expect(Object.keys(JSON.parse(s.m.get(CONSOLE_PREFS_KEY)!)).sort()).toEqual(["collapsed", "compact", "detached", "groups", "meters", "onTop", "open", "pair", "preview", "profile", "saved", "v", "w", "waveFps", "x", "y"]);
  });
  it("decksFor maps pairs and adapts to the deck count", () => {
    expect(decksFor("ab", 4)).toEqual([0, 1]); expect(decksFor("cd", 4)).toEqual([2, 3]); expect(decksFor("all", 4)).toEqual([0, 1, 2, 3]); expect(decksFor("auto", 4)).toEqual([0, 1, 2, 3]);
    expect(decksFor("cd", 2)).toEqual([0, 1]); expect(decksFor("auto", 2)).toEqual([0, 1]);
  });
});

describe("S02-A console rendering (server-side render of the presentational body)", () => {
  const html = (v: ConsoleView, pair: "auto" | "ab" | "cd" | "all", collapsed = false) => renderToString(createElement(ConsoleBody, { view: v, pair, store: null, collapsed })).replace(/<!-- -->/g, "");
  it("shows A/B, C/D and all four decks", () => {
    const v = buildConsoleView(base(four()));
    expect(html(v, "ab")).toContain("DECK A"); expect(html(v, "ab")).not.toContain("DECK C");
    expect(html(v, "cd")).toContain("DECK C"); expect(html(v, "cd")).not.toContain("DECK A");
    const all = html(v, "all"); for (const l of "ABCD") expect(all).toContain(`DECK ${l}`);
  });
  it("states are written as text, not colour only", () => {
    const v = buildConsoleView(base([deck(0, { track: track(), status: "ready", playing: true, beatGrid: { bpm: 148 } }), deck(1, { status: "error", error: "decode failed" }), deck(2), deck(3, { track: track({ bpm: null, camelot: null }), status: "ready" })], { bpmOf: (i: number) => (i === 3 ? null : 148) }));
    const h = html(v, "all");
    expect(h).toContain("PLAYING"); expect(h).toContain("ON AIR"); expect(h).toContain("ERROR"); expect(h).toContain("decode failed"); expect(h).toContain("EMPTY"); expect(h).toContain("No track loaded");
    expect(h).toContain("not analysed");
    expect(h).toContain('aria-label="Deck A: PLAYING, on air"');
  });
  it("collapsed renders no deck content", () => {
    expect(html(buildConsoleView(base(four())), "all", true)).not.toContain("DECK A");
  });
  it("stale connection is labelled", () => {
    expect(html({ ...buildConsoleView(base(four())), connection: "stale" }, "ab")).toContain("STALE");
  });
  it("clock formatting", () => { expect(fmtClock(75.9)).toBe("01:15"); expect(fmtClock(-3)).toBe("00:00"); expect(fmtClock(NaN)).toBe("00:00"); });
  it("the presentational body without `controls` stays free of buttons, canvases and inputs (monitor mode)", () => {
    const h = html(buildConsoleView(base(four())), "all");
    expect(h).not.toMatch(/<button/i); expect(h).not.toMatch(/<canvas/i); expect(h).not.toMatch(/<input/i);
  });
});

describe("S02-A no file paths in the view", () => {
  it("scrubs Windows, POSIX and quoted paths from engine error text", async () => {
    const { scrubPaths } = await import("../src/ui/minidj/consoleView");
    expect(scrubPaths("Error: ENOENT: no such file or directory, open 'C:\\Music\\secret\\a.mp3'")).not.toMatch(/secret|Music/);
    expect(scrubPaths("open C:/Music/secret/a.mp3 failed")).not.toMatch(/secret/);
    expect(scrubPaths("cannot read /Users/ben/Music/a.mp3")).not.toMatch(/ben|Music/);
    expect(scrubPaths("Decode failed")).toBe("Decode failed");
    const v = buildConsoleView(base([deck(0, { status: "error", error: "open 'C:\\Users\\x\\secret.mp3'", track: track() }), deck(1)], { deckMode: 2 }));
    expect(JSON.stringify(v)).not.toMatch(/secret|C:\\/);
  });
});

describe("S02-B console source guarantees (static check)", () => {
  it("creates no engine/deck/audio node/MIDI connection, no direct bus use and starts no analysis; commands only via useSend", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = "src/ui/minidj";
    const src = readdirSync(dir).filter((f) => /\.tsx?$/.test(f)).map((f) => [f, readFileSync(`${dir}/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")] as const);
    expect(src.length).toBeGreaterThanOrEqual(5);
    for (const [f, text] of src) {
      // The embedded host is the ONE place that forwards a command, and only after the action allow-list check.
      if (f === "embeddedHost.ts") expect(text).toMatch(/CONSOLE_ACTION_RE\.test\(action\)[^;]*app\.bus\.send/);
      for (const bad of [/new\s+(DJEngine|WebAudioEngine|AudioContext|OfflineAudioContext|AudioWorkletNode|Worker|AnalysisService)\b/, /requestMIDIAccess/, ...(f === "embeddedHost.ts" ? [] : [/\bbus\.(send|dispatch)\b/, /\bapp\.bus\b/]), /\.analy[sz]e\s*\(/, /\b(engine|audio)\.(play|pause|setPlaying)\s*\(/])
        expect(text, `${f} must not match ${bad}`).not.toMatch(bad);
    }
  });
});

describe("S02-B authoritative transport/mixer fields", () => {
  it("view carries engine playing, fader, mute, reservation and mixer values", () => {
    const e = base(four());
    e.engine.decks[0].playing = true; e.engine.mixer.crossfader = 0.25; e.engine.mixer.masterLevel = 0.8; e.engine.mixer.channels[1].volume = 0.4; e.engine.mixer.channels[1].mute = true;
    const v = buildConsoleView(e);
    expect(v.decks[0].playing).toBe(true); expect(v.decks[1].playing).toBe(false);
    expect(v.decks[1].volume).toBe(0.4); expect(v.decks[1].mute).toBe(true);
    expect(v.mixer).toEqual({ crossfader: 0.25, master: 0.8 });
    expect(v.decks[0].reserved).toBe("automation"); expect(v.decks[2].reserved).toBe("manual");
  });
  it("a fader or crossfader change changes the signature (so hardware/remote moves re-render the console)", () => {
    const a = buildConsoleView(base(four())); const e2 = base(four()); e2.engine.mixer.crossfader = 0.9;
    expect(viewSignature(buildConsoleView(e2))).not.toBe(viewSignature(a));
  });
  it("the validator keeps the S02-B fields and clamps bad values", () => {
    const v = JSON.parse(JSON.stringify(buildConsoleView(base(four())))); v.mixer = { crossfader: 9, master: -3 }; v.decks[0].volume = 5;
    const r = validateConsoleView(v)!; expect(r.mixer).toEqual({ crossfader: 1, master: 0 }); expect(r.decks[0].volume).toBe(1);
  });
});
