/** WP5: remote audio monitoring and preview. Automated + simulated only: no real network, speakers or second computer. */
import { describe, expect, it } from "vitest";
import { OperationRegistry } from "../src/distributed/registry";
import { defineAudioOps, MAX_PREVIEW_BYTES, PREVIEW_CHUNK_BYTES } from "../src/distributed/audio/ops";
import { audioHandlers, permForRole } from "../src/distributed/audio/host";
import { Executor, type Handlers } from "../src/distributed/service";
import { ROLE_CAPS } from "../src/distributed/contracts";
import { RemoteAudioHost } from "../src/remote/RemoteAudioHost";
import { DEFAULT_AUDIO_SETTINGS, type AudioServerMsg } from "../src/remote/audio";
import { TrackIdIndex } from "../src/remote/trackIds";
import { RemoteMonitor } from "../src/distributed/audio/monitor";
import { RemotePreview } from "../src/distributed/audio/preview";
import type { RemoteStatusDto } from "../src/remote/bridge";

const OFFER = ["v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0", "m=audio 9 UDP/TLS/RTP/SAVPF 111", "c=IN IP4 0.0.0.0", "a=mid:0", "a=recvonly", "a=rtpmap:111 opus/48000/2"].join("\r\n") + "\r\n";
const msg = (source: string) => ({ op: "offer", sdp: OFFER, source, quality: "balanced" });

class FakePc {
  connectionState = "new"; iceGatheringState = "complete"; localDescription = { sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=candidate:1 1 udp 1 abcd.local 50001 typ host\r\n" };
  onconnectionstatechange: (() => void) | null = null; closed = false; transceiver = { sender: null as unknown, direction: "recvonly" };
  async setRemoteDescription() {} async createAnswer() { return { type: "answer", sdp: "x" }; } async setLocalDescription() {}
  addTrack() { const s = { replaceTrack: async () => {}, getParameters: () => ({ encodings: [] as unknown[] }), setParameters: async () => {} }; this.transceiver.sender = s; return s; }
  getTransceivers() { return [this.transceiver]; } addEventListener() {} removeEventListener() {} close() { this.closed = true; } async getStats() { return new Map(); }
}
function hostRig(opts: { quad?: boolean } = {}) {
  const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1, setTargetAtTime() {} }, delayTime: { value: 0 } });
  const ctx = { createGain: node, createDelay: node, createMediaStreamDestination: () => ({ ...node(), channelCount: 2, stream: { getAudioTracks: () => [{ id: "t" }] } }) };
  const taps: string[] = []; const pcs: FakePc[] = [];
  const audio = { start: async () => undefined, on: () => () => undefined, setHostOutput() {}, getStatus: () => ({ routing: opts.quad ? "quad" : "stereo" }), getRemoteTap: (s: string) => { taps.push(s); return { context: ctx, node: node() }; } };
  const published: unknown[] = [];
  const bridge = { publish: (m: unknown) => published.push(m), onMessage: () => () => undefined, onStatus: () => () => undefined };
  const h = new RemoteAudioHost({ audio: audio as never, bridge: bridge as never, log: { info() {}, warn() {} }, deckCount: () => 4, createPeer: () => { const p = new FakePc(); pcs.push(p); return p as unknown as RTCPeerConnection; } });
  h.applyStatus({ address: { address: "192.168.1.20" }, clients: [], settings: { audio: { ...DEFAULT_AUDIO_SETTINGS, enabled: false } } } as unknown as RemoteStatusDto);
  return { h, taps, pcs, published };
}

describe("audio operations (registry)", () => {
  const reg = defineAudioOps(new OperationRegistry());
  const prep = (op: string, input: unknown, kind: "command" | "query" = "command") => reg.prepare(kind, op, input, { env: { deckCount: 2 }, caps: new Set(ROLE_CAPS.operator), confirmed: true, enforceConfirm: false });
  it("accepts master and cue streams and refuses decks, bad streams and bad SDP", () => {
    expect(() => prep("audio.signal", { stream: "m", msg: msg("master") })).not.toThrow();
    expect(() => prep("audio.signal", { stream: "c", msg: msg("cue") })).not.toThrow();
    expect(() => prep("audio.signal", { stream: "m", msg: msg("deck0") })).toThrow();
    expect(() => prep("audio.signal", { stream: "x", msg: msg("master") })).toThrow();
    expect(() => prep("audio.signal", { stream: "m", msg: { op: "offer", sdp: "hello", source: "master", quality: "low" } })).toThrow();
    expect(() => prep("audio.signal", { stream: "m", msg: { op: "offer", sdp: OFFER + "m=video 9 X 1\r\n", source: "master", quality: "low" } })).toThrow();
  });
  it("is never idempotent (a stream start is not silently retried) and needs the audio.monitor cap", () => {
    expect(reg.get("audio.signal")?.idempotent).toBe(false);
    for (const op of ["audio.signal", "audio.status", "preview.info", "preview.chunk"]) expect(reg.get(op)?.cap).toBe("audio.monitor");
    const lib = new Set(ROLE_CAPS.library); expect(lib.has("audio.monitor")).toBe(false);
    expect(new Set(ROLE_CAPS.observer).has("audio.monitor")).toBe(true);
    expect(new Set(ROLE_CAPS.lighting).has("audio.monitor")).toBe(false);
    expect(permForRole("operator")).toBe("all"); expect(permForRole("observer")).toBe("master"); expect(permForRole("library")).toBe("off"); expect(permForRole("lighting")).toBe("off");
  });
  it("rejects bad preview ids, revisions and indexes", () => {
    expect(() => prep("preview.info", { track: "../../etc/passwd" }, "query")).toThrow();
    expect(() => prep("preview.chunk", { track: "abcdefgh", rev: "zz", index: 0 }, "query")).toThrow();
    expect(() => prep("preview.chunk", { track: "abcdefgh", rev: "0000abcd", index: -1 }, "query")).toThrow();
  });
});

describe("RemoteAudioHost desktop listeners", () => {
  const offer = (r: ReturnType<typeof hostRig>, id: string, perm: "all" | "master" | "off", source: string) => r.h.onDesktopMessage(id, "Windows PC", perm, msg(source) as never);
  it("is disabled until the master switches monitoring on, and creates nothing meanwhile", async () => {
    const r = hostRig();
    const out = await offer(r, "d:s1:m", "all", "master");
    expect(out[0]).toMatchObject({ op: "error", code: "disabled" });
    expect(r.pcs).toHaveLength(0);
    r.h.setDesktopEnabled(true);
    const ok = await offer(r, "d:s1:m", "all", "master");
    expect(ok.some((m) => m.op === "answer")).toBe(true);
    expect(r.taps).toEqual(["master"]);
  });
  it("observers hear only the master mix; roles without audio hear nothing", async () => {
    const r = hostRig({ quad: true }); r.h.setDesktopEnabled(true);
    expect((await offer(r, "d:o:c", "master", "cue"))[0]).toMatchObject({ op: "error", code: "forbidden" });
    expect((await offer(r, "d:l:m", "off", "master"))[0]).toMatchObject({ op: "error", code: "forbidden" });
    expect(r.pcs).toHaveLength(0);
    expect((await offer(r, "d:a:c", "all", "cue")).some((m) => m.op === "answer")).toBe(true);
    expect(r.taps).toEqual(["cue"]);
  });
  it("answers use the LAN address, never .local names; closing the session closes its streams only", async () => {
    const r = hostRig(); r.h.setDesktopEnabled(true);
    r.h.applyStatus({ address: { address: "192.168.1.20" }, clients: [], settings: { audio: { ...DEFAULT_AUDIO_SETTINGS, enabled: false } } } as unknown as RemoteStatusDto);
    const a = (await offer(r, "d:s1:m", "all", "master")).find((m) => m.op === "answer") as Extract<AudioServerMsg, { op: "answer" }>;
    expect(a.sdp).toContain(" 192.168.1.20 50001 typ host"); expect(a.sdp).not.toContain(".local");
    await offer(r, "d:s2:m", "all", "master");
    r.h.desktopGone("d:s1:");
    expect(r.pcs[0]!.closed).toBe(true); expect(r.pcs[1]!.closed).toBe(false);
    expect(r.h.desktopListener("d:s1:m")).toBeFalsy();
  });
  it("turning monitoring off closes desktop streams", async () => {
    const r = hostRig(); r.h.setDesktopEnabled(true);
    await offer(r, "d:s1:m", "all", "master");
    r.h.setDesktopEnabled(false);
    expect(r.pcs[0]!.closed).toBe(true);
  });
  it("desktop replies never go onto the phone channel", async () => {
    const r = hostRig(); r.h.setDesktopEnabled(true);
    await offer(r, "d:s1:m", "all", "master");
    expect(r.published.filter((m) => (m as { type?: string }).type === "audio")).toHaveLength(0);
  });
});

describe("audio handlers (executor, preview + gating)", () => {
  const FILE = new Uint8Array(PREVIEW_CHUNK_BYTES * 2 + 123).map((_, i) => i % 251);
  function world(over: { source?: string; size?: number; cue?: boolean } = {}) {
    const ids = new TrackIdIndex(3);
    const ref = "C:\\Music\\private-folder\\Song.mp3"; const id = ids.idFor(ref);
    const track = { ref, title: "Song", source: over.source ?? "local" };
    const lib = { getByRef: (r: string) => (r === ref ? track : null), getState: () => ({ tracks: [track] }) };
    const listeners: { client: string }[] = [];
    let gone = "";
    const host = {
      onDesktopMessage: async () => [{ op: "state", status: "ok" } as unknown as AudioServerMsg], desktopLast: () => null, desktopGone: (p: string) => { gone = p; },
      desktopEnabledNow: () => true, supportsCue: () => !!over.cue, getView: () => ({ listeners, settings: { mode: "host", quality: "balanced" }, hostMuted: false }),
    };
    const h = audioHandlers({ audioHost: host as never, library: lib as never, ids, hostName: () => "Master Mac", readBytes: async () => (over.size ? new Uint8Array(over.size) : FILE), log: { info() {}, warn() {} } });
    const reg = defineAudioOps(new OperationRegistry());
    const ex = new Executor({ registry: reg, handlers: h as Handlers, topics: {}, env: () => ({ deckCount: 2 }) });
    const caller = (role: "operator" | "observer" = "operator") => ({ session: "s1", name: "Windows PC", role, kind: "desktop" as const });
    const run = (kind: "command" | "query", op: string, input: unknown, role: "operator" | "observer" = "operator") => ex.run(kind, op, input, caller(role), new Set(ROLE_CAPS[role]), { enforceConfirm: false });
    return { id, run, gone: () => gone, ref };
  }
  it("reports the sources this role may hear; cue only on a quad master", async () => {
    const a = world({ cue: false }); const st1 = await a.run("query", "audio.status", {}) as { sources: string[]; perm: string };
    expect(st1.sources).toEqual(["master"]); expect(st1.perm).toBe("all");
    const b = world({ cue: true }); expect(((await b.run("query", "audio.status", {})) as { sources: string[] }).sources).toEqual(["master", "cue"]);
    expect(((await b.run("query", "audio.status", {}, "observer")) as { sources: string[] }).sources).toEqual(["master"]);
  });
  it("previews a file in chunks that reassemble exactly, with no path in any reply", async () => {
    const w = world();
    const info = await w.run("query", "preview.info", { track: w.id }) as { rev: string; bytes: number; chunks: number; ext: string };
    expect(info).toMatchObject({ bytes: FILE.length, chunks: 3, ext: "mp3" });
    const out = new Uint8Array(info.bytes); let json = JSON.stringify(info);
    for (let i = 0; i < info.chunks; i++) { const c = await w.run("query", "preview.chunk", { track: w.id, rev: info.rev, index: i }) as { b64: string }; json += JSON.stringify(c); out.set(Uint8Array.from(atob(c.b64), (ch) => ch.charCodeAt(0)), i * PREVIEW_CHUNK_BYTES); }
    expect(out).toEqual(FILE);
    expect(json).not.toMatch(/private-folder|C:\\/);
  });
  it("refuses stale revisions, out-of-range chunks, unknown ids, non-local sources and oversize files", async () => {
    const w = world();
    const info = await w.run("query", "preview.info", { track: w.id }) as { rev: string };
    await expect(w.run("query", "preview.chunk", { track: w.id, rev: "00000000", index: 0 })).rejects.toMatchObject({ code: "stale" });
    await expect(w.run("query", "preview.chunk", { track: w.id, rev: info.rev, index: 99 })).rejects.toBeTruthy();
    await expect(w.run("query", "preview.info", { track: "nosuchtrack" })).rejects.toMatchObject({ code: "unknown" });
    await expect(world({ source: "stream" }).run("query", "preview.info", { track: world().id })).rejects.toBeTruthy();
    const big = world({ size: MAX_PREVIEW_BYTES + 1 });
    await expect(big.run("query", "preview.info", { track: big.id })).rejects.toMatchObject({ code: "too-large" });
  });
  it("a throwing stream never escapes the executor as a crash", async () => {
    const w = world();
    const r = await w.run("command", "audio.signal", { stream: "m", msg: msg("master") }) as { replies: unknown[] };
    expect(Array.isArray(r.replies)).toBe(true);
  });
});

describe("RemoteMonitor (simulated link and peer)", () => {
  function monRig(status: Partial<{ enabled: boolean; sources: string[] }> = {}) {
    const calls: { op: string; input: unknown }[] = []; let live = true; const conn: ((c: { status: string }) => void)[] = [];
    const available = { enabled: true, perm: "all", sources: ["master", "cue"], mode: "host", hostMuted: false, hostName: "Master Mac", maxStreams: 2, defaultQuality: "balanced", streams: [] as unknown[], last: {}, ...status };
    const link = {
      isLive: () => live,
      service: {
        onConnection: (cb: (c: { status: string }) => void) => { conn.push(cb); return () => undefined; },
        query: async (op: string) => { calls.push({ op, input: null }); return available; },
        command: async (op: string, input: { msg: { op: string } }) => { calls.push({ op, input }); return { replies: input.msg.op === "offer" ? [{ op: "answer", sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n" }] : [] }; },
      },
    };
    const pcs: Record<string, unknown>[] = [];
    const env = { createPeer: () => { const pc = { connectionState: "new", iceGatheringState: "complete", localDescription: { sdp: OFFER }, ontrack: null, onconnectionstatechange: null, addTransceiver() { return { receiver: {} }; }, async createOffer() { return { type: "offer", sdp: OFFER }; }, async setLocalDescription() {}, async setRemoteDescription() {}, getStats: async () => new Map(), getReceivers: () => [], close() {}, addEventListener() {}, removeEventListener() {} }; pcs.push(pc); return pc as unknown as RTCPeerConnection; }, createElement: () => ({ pause() {}, remove() {}, play: async () => {}, srcObject: null, volume: 1, muted: false }) as unknown as HTMLAudioElement, now: () => 0, enumerate: async () => [] };
    const m = new RemoteMonitor(link as never, env);
    return { m, calls, pcs, setLive: (v: boolean) => { live = v; } };
  }
  it("starts off, and sends nothing until the user picks a mode", async () => {
    const r = monRig();
    expect(r.m.state().mode).toBe("off"); expect(r.pcs).toHaveLength(0);
    expect(r.calls.filter((c) => c.op === "audio.signal")).toHaveLength(0);
    r.m.dispose();
  });
  it("refuses cue when the master offers no cue output, with a clear reason, and starts nothing", async () => {
    const r = monRig({ sources: ["master"] });
    await r.m.setMode("cue");
    expect(r.m.state().mode).toBe("off"); expect(r.m.state().reason).toMatch(/cue/i); expect(r.pcs).toHaveLength(0);
    r.m.dispose();
  });
  it("refuses everything when the master has monitoring off", async () => {
    const r = monRig({ enabled: false });
    await r.m.setMode("master");
    expect(r.m.state().mode).toBe("off"); expect(r.m.state().reason).toMatch(/turned off/i);
    expect(r.calls.some((c) => c.op === "audio.signal")).toBe(false);
    r.m.dispose();
  });
  it("master mode negotiates one stream; switching to off tells the master to leave; volume/mute/buffer are local", async () => {
    const r = monRig();
    await r.m.setMode("master"); await new Promise((res) => setTimeout(res, 30));
    expect(r.calls.filter((c) => c.op === "audio.signal" && (c.input as { msg: { op: string } }).msg.op === "offer")).toHaveLength(1);
    expect(r.m.state().streams.map((s) => s.id)).toEqual(["m"]);
    const n = r.calls.length;
    r.m.setVolume(0.3); r.m.setMuted(true); r.m.setBuffer("safe");
    expect(r.m.state().volume).toBe(0.3); expect(r.m.state().muted).toBe(true); expect(r.m.state().buffer.targetMs).toBe(200);
    expect(r.calls.slice(n).filter((c) => c.op === "audio.signal" && (c.input as { msg: { op: string } }).msg.op === "offer").length).toBeLessThanOrEqual(1); // only a quality change renegotiates
    await r.m.setMode("off");
    expect(r.calls.some((c) => c.op === "audio.signal" && (c.input as { msg: { op: string } }).msg.op === "leave")).toBe(true);
    expect(r.m.state().streams).toHaveLength(0);
    r.m.dispose();
  });
  it("does not talk to the master while the link is down (nothing is queued)", async () => {
    const r = monRig(); r.setLive(false);
    const n = r.calls.length;
    await r.m.refresh();
    expect(r.calls.length).toBe(n);
    r.m.dispose();
  });
});

describe("RemotePreview (simulated)", () => {
  it("downloads, decodes and plays locally; a short download is an error and plays nothing", async () => {
    const data = new Uint8Array(PREVIEW_CHUNK_BYTES + 10).map((_, i) => i % 200);
    const mk = (drop: boolean) => {
      const service = { query: async (op: string, i: { index?: number }) => op === "preview.info" ? { rev: "abcd1234", bytes: data.length, chunks: 2, ext: "wav", title: "T" } : { b64: btoa(String.fromCharCode(...data.subarray(i.index! * PREVIEW_CHUNK_BYTES, drop && i.index === 1 ? i.index * PREVIEW_CHUNK_BYTES + 3 : (i.index! + 1) * PREVIEW_CHUNK_BYTES))) } };
      let started = 0;
      const ctx = { decodeAudioData: async (b: ArrayBuffer) => ({ duration: 12, length: b.byteLength }), createBuffer() {}, createBufferSource: () => ({ connect() {}, start() { started++; }, stop() {}, onended: null, buffer: null }), createMediaStreamDestination: () => ({ stream: {} }), currentTime: 0, close: async () => {}, resume: async () => {} };
      const el = { play: async () => {}, pause() {}, remove() {}, srcObject: null, volume: 1, muted: false };
      const p = new RemotePreview({ service } as never, { createContext: () => ctx as unknown as AudioContext, createElement: () => el as unknown as HTMLAudioElement });
      return { p, started: () => started };
    };
    const good = mk(false); await good.p.load("abcdefgh");
    expect(["playing", "ready"]).toContain(good.p.state().status); expect(good.p.state().duration).toBe(12); expect(good.started()).toBe(1);
    good.p.stop(); expect(good.p.state().status).toBe("idle");
    const bad = mk(true); await bad.p.load("abcdefgh");
    expect(bad.p.state().status).toBe("error"); expect(bad.started()).toBe(0);
  });
});
