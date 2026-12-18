import { describe, expect, it } from "vitest";
import { Rolling, assertNoSecrets, audioHealth, buildReport, controlHealth, parseBrowser, parseDiag } from "../src/remote/diag";
import { parseClientMsg } from "../src/remote/protocol";
import { CHECK_IDS, CHECKLIST, loadChecks, summarise } from "../src/remote/checklist";
import { readFileSync } from "node:fs";

describe("Rolling window", () => {
  it("is bounded and computes median, p95 and jitter", () => {
    const r = new Rolling(5);
    for (let i = 1; i <= 100; i++) r.push(i);
    expect(r.count).toBe(5);
    expect(r.median()).toBe(98); expect(r.p95()).toBe(100); expect(r.last).toBe(100);
    expect(r.jitter()).toBe(1);
    r.push(NaN); r.push(Infinity); expect(r.count).toBe(5);
    r.clear(); expect(r.median()).toBeNull(); expect(r.jitter()).toBeNull();
  });
  it("jitter is the mean change between consecutive samples", () => { const r = new Rolling(10); [10, 20, 10, 20].forEach((x) => r.push(x)); expect(r.jitter()).toBe(10); });
});

describe("parseBrowser", () => {
  const ua = {
    iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.71 Mobile Safari/537.36",
    edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.2592.68",
    macSafari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
    firefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0",
  };
  it("names the browser and OS coarsely and never keeps the full string", () => {
    expect(parseBrowser(ua.iphone)).toEqual({ name: "Safari", os: "iOS (iPhone)", version: "17.5" });
    expect(parseBrowser(ua.ipad)).toMatchObject({ name: "Safari", os: "iPadOS" });
    expect(parseBrowser(ua.android)).toMatchObject({ name: "Chrome", os: "Android", version: "126.0" });
    expect(parseBrowser(ua.edge)).toMatchObject({ name: "Edge", os: "Windows" });
    expect(parseBrowser(ua.macSafari)).toMatchObject({ name: "Safari", os: "macOS", version: "17.4" });
    expect(parseBrowser(ua.firefox)).toMatchObject({ name: "Firefox", os: "Windows" });
    expect(parseBrowser("")).toMatchObject({ name: "Unknown", os: "Unknown" });
  });
});

describe("parseDiag", () => {
  const good = { browser: { name: "Safari", os: "iOS", version: "17" }, view: { w: 390, h: 800, dpr: 3, portrait: true, standalone: false }, visible: true, control: { rttMs: 5 }, caps: { webrtc: true }, audio: null };
  it("accepts a normal report and rejects non-objects", () => {
    expect(parseDiag(good).ok).toBe(true);
    for (const bad of [null, 5, "x", undefined]) expect(parseDiag(bad).ok).toBe(false);
  });
  it("clamps numbers, whitelists capabilities and strips control characters", () => {
    const r = parseDiag({ ...good, browser: { name: "A\u0007B", os: "x".repeat(99), version: "1" }, control: { rttMs: -4, jitterMs: 1e12, acks: 3.7 }, caps: { webrtc: true, evil: true, wakeLock: "yes" }, audio: { status: "live", kbps: 1e9, lossPct: 500, stalls: 2.6 } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.browser.name).toBe("A B"); expect(r.value.browser.os).toHaveLength(24);
    expect(r.value.control.rttMs).toBe(0); expect(r.value.control.jitterMs).toBe(60000); expect(r.value.control.acks).toBe(4);
    expect(r.value.caps).toEqual({ webrtc: true });
    expect(r.value.audio).toMatchObject({ kbps: 5000, lossPct: 100, stalls: 3 });
  });
  it("is accepted through the wire parser, and malformed reports are rejected without throwing", () => {
    expect(parseClientMsg({ t: "diag", d: good }).ok).toBe(true);
    expect(parseClientMsg({ t: "diag", d: 12 }).ok).toBe(false);
  });
});

describe("health summaries keep control and audio separate", () => {
  it("control", () => {
    expect(controlHealth({ rttMedianMs: 20, jitterMs: 5, heartbeatAgeMs: 100 })).toBe("good");
    expect(controlHealth({ rttMedianMs: 120, jitterMs: 5, heartbeatAgeMs: 100 })).toBe("fair");
    expect(controlHealth({ rttMedianMs: 400, jitterMs: 5, heartbeatAgeMs: 100 })).toBe("poor");
    expect(controlHealth({ rttMedianMs: 20, jitterMs: 5, heartbeatAgeMs: 9000 })).toBe("poor");
    expect(controlHealth({ rttMedianMs: null, jitterMs: null, heartbeatAgeMs: null })).toBe("unknown");
  });
  it("audio is judged on loss, concealment and status, not on the control round trip", () => {
    expect(audioHealth(null)).toBe("unknown");
    expect(audioHealth({ status: "live", lossPct: 0, concealedPct: 0, jitterBufferMs: 40 })).toBe("good");
    expect(audioHealth({ status: "live", lossPct: 2, concealedPct: 0, jitterBufferMs: 40 })).toBe("fair");
    expect(audioHealth({ status: "live", lossPct: 9, concealedPct: 0, jitterBufferMs: 40 })).toBe("poor");
    expect(audioHealth({ status: "buffering", lossPct: 0, concealedPct: 0, jitterBufferMs: 40 })).toBe("poor");
  });
});

describe("diagnostic export", () => {
  const base = {
    generatedAt: "2026-12-17T00:00:00.000Z", app: { version: "0.1.63", platform: "win32" },
    server: { running: true, port: 8765, interface: "Wi-Fi", transport: "http+ws (not encrypted); WebRTC media encrypted" as const, messagesIn: 1, messagesOut: 2, rejected: 0, droppedTicks: 0, locked: false },
    audio: { enabled: true, mode: "host", quality: "balanced", fallback: "host", hostSpeakersMuted: false, liveListeners: 0, hostDelayMs: 0 },
    hostCpu: null, devices: [],
  };
  it("builds a labelled report", () => { const r = buildReport(base); expect(r.kind).toBe("donkeybillabongdj-remote-diagnostics"); expect(r.notes.join(" ")).toMatch(/No tokens, PINs, file paths or audio/); });
  it("refuses to include file paths, tokens or PINs", () => {
    expect(() => buildReport({ ...base, devices: [{ name: "C:\\Users\\ben\\Music\\x.mp3" } as never] })).toThrow();
    expect(() => buildReport({ ...base, devices: [{ name: "/Users/ben/Music/x.mp3" } as never] })).toThrow();
    expect(() => assertNoSecrets({ cookie: "dbdj_remote=abc" })).toThrow();
    expect(() => assertNoSecrets({ note: "PIN: 123456" })).toThrow();
    expect(() => assertNoSecrets({ ok: "Safari 17.5 on iOS" })).not.toThrow();
  });
});

describe("physical-device checklist", () => {
  it("ids are unique, and every id appears in the written acceptance document", () => {
    expect(new Set(CHECK_IDS).size).toBe(CHECK_IDS.length);
    expect(CHECKLIST.length).toBeGreaterThan(5);
    const doc = readFileSync("docs/remote/PHYSICAL_DEVICE_ACCEPTANCE_TEST.md", "utf8");
    for (const id of CHECK_IDS) expect(doc, id).toContain(id);
  });
  it("starts as Not tested and never invents a pass", () => {
    const c = loadChecks(null);
    expect(summarise(c)).toEqual({ pass: 0, fail: 0, nt: CHECK_IDS.length, na: 0 });
    expect(summarise(loadChecks("{bad json")).nt).toBe(CHECK_IDS.length);
    const bad = loadChecks(JSON.stringify({ "PAIR-1": "pass", "DECK-1": "hacked" }));
    expect(bad["PAIR-1"]).toBe("pass"); expect(bad["DECK-1"]).toBe("nt");
  });
});
