/**
 * Remote Audio Output (R2A): the pure logic, the permission gate in the real server, and the renderer-side host
 * driven by a fake peer connection and fake engine taps. No audio is rendered and no WebRTC runs here: real stream
 * delivery, latency and Safari behaviour are covered by the Electron + Chromium run and by physical-device notes
 * in docs/architecture/REMOTE_COMPANION.md.
 */
import http from "node:http";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  BitrateAdapter, DEFAULT_AUDIO_SETTINGS, QUALITY_PRESETS, allowedSources, effectiveHostDelayMs, estimateLatencyMs, hostFallbackActive, hostMuted, limitCandidates, parseAudioMsg,
  rewriteCandidates, sanitiseAudioSettings, shapeOpusSdp, sourceAllowed, validAudioSdp, type AudioServerMsg, type AudioSettings,
} from "../src/remote/audio";
import { parseClientMsg } from "../src/remote/protocol";
import { RemoteServer, type FromRenderer, type RendererMsg } from "../electron/remote/RemoteServer";
import { RemoteAudioHost } from "../src/remote/RemoteAudioHost";
import type { RemoteBridge, RemoteStatusDto } from "../src/remote/bridge";

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 3000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timed out waiting for condition"); await tick(5); } }

const OFFER = ["v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0", "m=audio 9 UDP/TLS/RTP/SAVPF 111 63 9 0 8", "c=IN IP4 0.0.0.0", "a=mid:0", "a=recvonly",
  "a=rtpmap:111 opus/48000/2", "a=rtcp-fb:111 transport-cc", "a=fmtp:111 minptime=10;useinbandfec=1", "a=rtpmap:63 red/48000/2", "a=fmtp:63 111/111", "a=rtpmap:9 G722/8000", "a=rtpmap:0 PCMU/8000", "a=rtpmap:8 PCMA/8000",
  "a=ptime:20", "a=candidate:1 1 udp 2113937151 abcd-1234.local 50001 typ host generation 0", "a=candidate:2 1 tcp 1518280447 10.0.0.9 9 typ host tcptype active", "a=candidate:3 1 udp 2113937151 10.0.0.9 50002 typ host"].join("\r\n") + "\r\n";

describe("audio settings, modes and host output", () => {
  it("defaults are off, host-only, no host delay", () => {
    expect(DEFAULT_AUDIO_SETTINGS).toEqual({ enabled: false, mode: "host", fallback: "host", hostDelayMs: 0, quality: "balanced" });
    expect(sanitiseAudioSettings(undefined)).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(sanitiseAudioSettings({ enabled: "yes", mode: "evil", hostDelayMs: 99999, quality: "x" })).toEqual({ ...DEFAULT_AUDIO_SETTINGS, hostDelayMs: 500 });
    expect(sanitiseAudioSettings({ enabled: true, mode: "remote", fallback: "muted", hostDelayMs: -5 }).hostDelayMs).toBe(0);
  });
  it("only remote-only mutes the host, and only while someone is really listening (unless fallback is muted)", () => {
    const s = (p: Partial<AudioSettings>): AudioSettings => ({ ...DEFAULT_AUDIO_SETTINGS, enabled: true, ...p });
    expect(hostMuted(s({ mode: "host" }), 3)).toBe(false);
    expect(hostMuted(s({ mode: "both" }), 3)).toBe(false);
    expect(hostMuted(s({ mode: "remote" }), 1)).toBe(true);
    expect(hostMuted(s({ mode: "remote" }), 0)).toBe(false);
    expect(hostFallbackActive(s({ mode: "remote" }), 0)).toBe(true);
    expect(hostMuted(s({ mode: "remote", fallback: "muted" }), 0)).toBe(true);
    expect(hostMuted({ ...s({ mode: "remote" }), enabled: false }, 2)).toBe(false);
  });
  it("host delay is off unless host + remote is playing with a listener", () => {
    const s: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS, enabled: true, mode: "both", hostDelayMs: 120 };
    expect(effectiveHostDelayMs(s, 1)).toBe(120);
    expect(effectiveHostDelayMs(s, 0)).toBe(0);
    expect(effectiveHostDelayMs({ ...s, mode: "host" }, 1)).toBe(0);
    expect(effectiveHostDelayMs({ ...s, enabled: false }, 1)).toBe(0);
    expect(effectiveHostDelayMs({ ...s, hostDelayMs: 0 }, 1)).toBe(0);
  });
  it("permissions map to sources; cue and decks need 'all'", () => {
    expect(allowedSources("off", 4)).toEqual([]);
    expect(allowedSources("master", 4)).toEqual(["master"]);
    expect(allowedSources("all", 2)).toEqual(["master", "cue", "deck0", "deck1"]);
    expect(sourceAllowed("master", "cue", 4)).toBe(false);
    expect(sourceAllowed("all", "deck3", 4)).toBe(true);
    expect(sourceAllowed("all", "deck3", 2)).toBe(false);
  });
});

describe("signalling messages and SDP", () => {
  it("accepts exactly one audio m-section and refuses video, data channels and oversize SDP", () => {
    expect(validAudioSdp(OFFER)).toBe(true);
    expect(validAudioSdp(OFFER + "m=video 9 UDP/TLS/RTP/SAVPF 96\r\n")).toBe(false);
    expect(validAudioSdp(OFFER + "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n")).toBe(false);
    expect(validAudioSdp("v=0\r\nm=video 9 X 1\r\n")).toBe(false);
    expect(validAudioSdp("v=0\r\nm=audio 9 X 1\r\n" + "a=x:" + "y".repeat(3200))).toBe(false);
    expect(validAudioSdp("hello")).toBe(false);
    expect(validAudioSdp(42)).toBe(false);
  });
  it("parses the audio ops strictly", () => {
    expect(parseAudioMsg({ op: "offer", sdp: OFFER, source: "master", quality: "low" }).ok).toBe(true);
    expect(parseAudioMsg({ op: "offer", sdp: OFFER, source: "../etc", quality: "low" }).ok).toBe(false);
    expect(parseAudioMsg({ op: "offer", sdp: OFFER, source: "cue", quality: "ultra" }).ok).toBe(false);
    expect(parseAudioMsg({ op: "set", source: "deck9" }).ok).toBe(false);
    expect(parseAudioMsg({ op: "leave" }).ok).toBe(true);
    expect(parseAudioMsg({ op: "report", jitterMs: 9e9, concealedPct: -3, playing: true })).toMatchObject({ ok: true, value: { jitterMs: 5000, concealedPct: 0 } });
    expect(parseAudioMsg({ op: "report", jitterMs: "x" }).ok).toBe(false);
    expect(parseAudioMsg({ op: "exec" }).ok).toBe(false);
    expect(parseClientMsg({ t: "audio", a: { op: "leave" } }).ok).toBe(true);
    expect(parseClientMsg({ t: "audio", a: { op: "offer", sdp: "x" } }).ok).toBe(false);
  });
  it("shapes Opus: stereo, bitrate, packet time, Opus only, one m-section", () => {
    for (const q of ["low", "balanced", "high"] as const) {
      const out = shapeOpusSdp(OFFER, QUALITY_PRESETS[q]);
      expect(out).toMatch(/^m=audio 9 UDP\/TLS\/RTP\/SAVPF 111\r?$/m);
      expect(out).toContain(`maxaveragebitrate=${QUALITY_PRESETS[q].bitrate}`);
      expect(out).toContain("stereo=1;sprop-stereo=1");
      expect(out).toContain(`a=ptime:${QUALITY_PRESETS[q].ptime}`);
      expect(out).not.toMatch(/G722|PCMU|PCMA|red\/48000/);
      expect(out.match(/^m=/gm)).toHaveLength(1);
      expect(out.length).toBeLessThan(OFFER.length);
      expect(validAudioSdp(out)).toBe(true);
    }
    expect(shapeOpusSdp("v=0\r\nm=audio 9 X 0\r\n", QUALITY_PRESETS.low)).toBe("v=0\r\nm=audio 9 X 0\r\n"); // no Opus: left alone
  });
  it("rewrites host candidates to the bound LAN address and drops everything else", () => {
    const answer = ["v=0", "m=audio 9 UDP/TLS/RTP/SAVPF 111", "a=candidate:1 1 udp 2113937151 aaaa-1.local 50001 typ host generation 0", "a=candidate:2 1 udp 2113937151 bbbb-2.local 50002 typ host generation 0",
      "a=candidate:3 1 udp 2113937151 10.9.9.9 50003 typ host", "a=candidate:4 1 tcp 1518280447 aaaa-1.local 9 typ host tcptype passive", "a=candidate:5 1 udp 1 203.0.113.7 50004 typ srflx raddr 0.0.0.0 rport 0", "a=candidate:6 1 udp 2113937151 192.168.1.20 50005 typ host", "a=end-of-candidates"].join("\r\n") + "\r\n";
    const r = rewriteCandidates(answer, "192.168.1.20");
    const lines = r.sdp.split(/\r?\n/).filter((l) => l.startsWith("a=candidate:"));
    expect(lines).toHaveLength(3);
    for (const l of lines) expect(l).toContain(" 192.168.1.20 ");
    expect(r.sdp).not.toMatch(/\.local|10\.9\.9\.9|203\.0\.113\.7|tcp/);
    expect(r.sdp).toContain("a=end-of-candidates");
    expect(rewriteCandidates(answer, "192.168.1.20", 1).kept).toBe(1);
  });
  it("limits the phone's candidates to keep the offer small", () => {
    const out = limitCandidates(OFFER, 1);
    expect(out.match(/^a=candidate:/gm)).toHaveLength(1);
    expect(out).not.toContain(" tcp ");
  });
});

describe("adaptation and estimates", () => {
  it("steps the bitrate down after two bad samples and back up after five clean ones, within the preset", () => {
    const p = QUALITY_PRESETS.balanced;
    const a = new BitrateAdapter(p);
    expect(a.update({ lossFraction: 0.1, rttMs: 20 })).toBeNull();
    expect(a.update({ lossFraction: 0.1, rttMs: 20 })).toBe(96_000);
    for (let i = 0; i < 12; i++) a.update({ lossFraction: 0.2, rttMs: 500 });
    expect(a.current).toBe(p.minBitrate);
    expect(a.update({ lossFraction: 0.2, rttMs: 500 })).toBeNull(); // floor
    let ups = 0; for (let i = 0; i < 40; i++) if (a.update({ lossFraction: 0, rttMs: 10 }) !== null) ups++;
    expect(ups).toBeGreaterThan(0);
    expect(a.current).toBe(p.bitrate); // never above the preset
    expect(a.update({ lossFraction: 0, rttMs: 10 })).toBeNull();
    expect(a.update({ lossFraction: 0.03, rttMs: 20 })).toBeNull(); // in-between samples do nothing
  });
  it("estimates a larger delay for slower presets, longer buffers and manual offsets", () => {
    const base = { ptime: 10, rttMs: 4, jitterMs: 10 };
    expect(estimateLatencyMs({ ...base, ptime: 20 })).toBeGreaterThan(estimateLatencyMs(base));
    expect(estimateLatencyMs({ ...base, jitterMs: 100 })).toBeGreaterThan(estimateLatencyMs(base));
    expect(estimateLatencyMs({ ...base, offsetMs: 250 })).toBe(estimateLatencyMs(base) + 250);
  });
});

// ── permission gate in the real server ───────────────────────────────────────────────────────────

let tmp: string, server: RemoteServer, port: number, base: string;
const toRenderer: RendererMsg[] = [];
let devices: unknown = null;
const freePort = () => new Promise<number>((res) => { const s = http.createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "dbdj-raudio-"));
  writeFileSync(path.join(tmp, "index.html"), "<!doctype html>");
  port = await freePort();
  server = new RemoteServer({
    toRenderer: (m) => { toRenderer.push(m); }, networkInterfaces: () => ({ Wi: [{ address: "192.168.50.5", family: "IPv4", internal: false } as never] }), bindHost: () => "127.0.0.1",
    webRoot: tmp, readArtwork: async () => null, hostName: "T", platform: "win32", appVersion: "1", loadDevices: () => devices, saveDevices: (r) => { devices = r; },
  });
  server.applySaved({}); server.configure({ port });
  expect((await server.start()).running).toBe(true);
  server.fromRenderer({ type: "hostinfo", info: { deckCount: 4, features: { decks: true, mixer: true, library: true, autodj: true, hotcues: true, headphoneCue: true, artwork: true, audio: true } } });
  base = `http://127.0.0.1:${port}`;
});
afterAll(async () => { await server.stop(); rmSync(tmp, { recursive: true, force: true }); });

async function pair(profile = "full"): Promise<{ cookie: string; id: string }> {
  server.resetRateLimits();
  const ch = server.newPairing(profile)!;
  const r = await fetch(`${base}/api/pair`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin: ch.pin, challenge: ch.challenge, name: "Phone" }) });
  const j = await r.json() as { device: { id: string } };
  return { cookie: r.headers.get("set-cookie")!.split(";")[0], id: j.device.id };
}
class Phone {
  ws!: WebSocket; msgs: { t: string; a?: AudioServerMsg; [k: string]: unknown }[] = [];
  static async open(cookie: string): Promise<Phone> {
    const p = new Phone();
    p.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: cookie, Origin: base } });
    p.ws.on("message", (d) => p.msgs.push(JSON.parse(String(d))));
    await new Promise<void>((res, rej) => { p.ws.once("open", () => res()); p.ws.once("error", rej); });
    p.ws.send(JSON.stringify({ t: "hello", v: 1, now: Date.now() }));
    await until(() => p.audio().some((a) => a.op === "avail"));
    return p;
  }
  audio(): AudioServerMsg[] { return this.msgs.filter((m) => m.t === "audio").map((m) => m.a!); }
  last(op: string): AudioServerMsg | undefined { return [...this.audio()].reverse().find((a) => a.op === op); }
  offer(source = "master", quality = "balanced") { this.ws.send(JSON.stringify({ t: "audio", a: { op: "offer", sdp: OFFER, source, quality } })); }
  close() { this.ws.close(); }
}
const audioMsgs = () => toRenderer.filter((m) => m.type === "audio") as Extract<RendererMsg, { type: "audio" }>[];

describe("server: listening permission is separate from control permission", () => {
  it("is off by default: nothing is relayed and the phone is told why", async () => {
    const { cookie } = await pair("full");
    const p = await Phone.open(cookie);
    expect(p.last("avail")).toMatchObject({ enabled: false, perm: "off", sources: [] });
    toRenderer.length = 0;
    p.offer();
    await until(() => !!p.last("error"));
    expect(p.last("error")).toMatchObject({ code: "disabled" });
    expect(audioMsgs()).toHaveLength(0);
    p.close();
  });
  it("enabled but device not allowed: refused even for a full-control profile", async () => {
    server.configure({ audio: { ...DEFAULT_AUDIO_SETTINGS, enabled: true } });
    const { cookie } = await pair("full");
    const p = await Phone.open(cookie);
    expect(p.last("avail")).toMatchObject({ enabled: true, perm: "off", sources: [] });
    toRenderer.length = 0;
    p.offer();
    await until(() => !!p.last("error"));
    expect(p.last("error")).toMatchObject({ code: "forbidden" });
    expect(audioMsgs()).toHaveLength(0);
    p.close();
  });
  it("a read-only device can be allowed to listen without gaining any control", async () => {
    const { cookie, id } = await pair("readonly");
    server.setDevice(id, { audio: "master" });
    const p = await Phone.open(cookie);
    expect(p.last("avail")).toMatchObject({ perm: "master", sources: ["master"] });
    toRenderer.length = 0;
    p.offer("master");
    await until(() => audioMsgs().length === 1);
    expect(audioMsgs()[0]).toMatchObject({ perm: "master", a: { op: "offer", source: "master" } });
    p.ws.send(JSON.stringify({ t: "cmd", id: "cmdaaaaaa1", seq: 1, ts: Date.now(), c: { k: "bus", a: "deck1.play", v: 1 } }));
    await until(() => p.msgs.some((m) => m.t === "ack"));
    expect(p.msgs.find((m) => m.t === "ack")).toMatchObject({ ok: false, code: "forbidden" });
    p.close();
  });
  it("master-only devices cannot pick the cue mix or a deck; 'all' devices can", async () => {
    const a = await pair("assistant"), b = await pair("assistant");
    server.setDevice(a.id, { audio: "master" }); server.setDevice(b.id, { audio: "all" });
    const pa = await Phone.open(a.cookie), pb = await Phone.open(b.cookie);
    toRenderer.length = 0;
    pa.offer("cue");
    await until(() => !!pa.last("error"));
    expect(pa.last("error")).toMatchObject({ code: "forbidden" });
    pa.ws.send(JSON.stringify({ t: "audio", a: { op: "set", source: "deck2" } }));
    await until(() => pa.audio().filter((x) => x.op === "error").length >= 2);
    expect(audioMsgs()).toHaveLength(0);
    pb.offer("cue"); pb.ws.send(JSON.stringify({ t: "audio", a: { op: "set", source: "deck3" } }));
    await until(() => audioMsgs().length === 2);
    expect(audioMsgs().map((m) => (m.a as { source?: string }).source)).toEqual(["cue", "deck3"]);
    pa.close(); pb.close();
  });
  it("tells the renderer who may listen, and again when a permission is withdrawn", async () => {
    const { cookie, id } = await pair("assistant");
    server.setDevice(id, { audio: "all" });
    const p = await Phone.open(cookie);
    const latest = () => [...toRenderer].reverse().find((m) => m.type === "clients") as Extract<RendererMsg, { type: "clients" }>;
    await until(() => Object.values(latest().audio.perms).includes("all"));
    expect(latest().audio.enabled).toBe(true);
    server.setDevice(id, { audio: "off" });
    await until(() => !Object.values(latest().audio.perms).includes("all"));
    await until(() => p.audio().filter((a) => a.op === "avail").some((a) => a.op === "avail" && a.perm === "off"));
    p.close();
  });
  it("refuses malformed or non-audio SDP and floods without relaying them", async () => {
    const { cookie, id } = await pair("assistant");
    server.setDevice(id, { audio: "all" });
    const p = await Phone.open(cookie);
    toRenderer.length = 0;
    p.ws.send(JSON.stringify({ t: "audio", a: { op: "offer", sdp: OFFER + "m=video 9 UDP/TLS/RTP/SAVPF 96\r\n", source: "master", quality: "low" } }));
    p.ws.send(JSON.stringify({ t: "audio", a: { op: "bogus" } }));
    await tick(80);
    expect(audioMsgs()).toHaveLength(0);
    for (let i = 0; i < 40; i++) p.ws.send(JSON.stringify({ t: "audio", a: { op: "set", source: "master" } }));
    await until(() => p.audio().some((a) => a.op === "error" && a.code === "rate"));
    expect(audioMsgs().length).toBeLessThanOrEqual(30);
    p.close();
  });
  it("limits how fast one device can start listen sessions (each builds a WebRTC connection on the host)", async () => {
    const { cookie, id } = await pair("assistant");
    server.setDevice(id, { audio: "all" });
    server.configure({ audio: { ...DEFAULT_AUDIO_SETTINGS, enabled: true } });
    const p = await Phone.open(cookie);
    toRenderer.length = 0;
    for (let i = 0; i < 12; i++) p.ws.send(JSON.stringify({ t: "audio", a: { op: "offer", sdp: OFFER, source: "master", quality: "low" } }));
    await until(() => p.audio().filter((a) => a.op === "error" && a.code === "rate").length >= 8);
    expect(audioMsgs().filter((m) => m.a.op === "offer")).toHaveLength(4);
    p.close();
  });
  it("turning streaming off tells every phone and the renderer; remote-only mute reflects the listener count", async () => {
    const { cookie, id } = await pair("assistant");
    server.setDevice(id, { audio: "all" });
    const p = await Phone.open(cookie);
    server.configure({ audio: { ...DEFAULT_AUDIO_SETTINGS, enabled: true, mode: "remote" } });
    await until(() => p.audio().some((a) => a.op === "avail" && a.mode === "remote"));
    expect(p.last("avail")).toMatchObject({ hostMuted: false }); // nobody live: fallback keeps the speakers on
    server.fromRenderer({ type: "audioLive", count: 1 });
    await until(() => (p.last("avail") as { hostMuted: boolean }).hostMuted === true);
    server.fromRenderer({ type: "audioLive", count: 0 });
    await until(() => (p.last("avail") as { hostMuted: boolean }).hostMuted === false);
    server.configure({ audio: { ...DEFAULT_AUDIO_SETTINGS, enabled: false } });
    await until(() => (p.last("avail") as { enabled: boolean }).enabled === false);
    p.close();
  });
  it("never restores remote-only mode on launch", () => {
    const s = new RemoteServer({ toRenderer: () => undefined, networkInterfaces: () => ({}), webRoot: tmp, readArtwork: async () => null, hostName: "x", platform: "win32", appVersion: "1", loadDevices: () => null, saveDevices: () => undefined });
    const r = s.applySaved({ audio: { enabled: true, mode: "remote", fallback: "muted" } });
    expect(r.audio).toMatchObject({ enabled: true, mode: "host", fallback: "muted" });
  });
  it("relays the host's answer only to the device that asked", async () => {
    const { cookie, id } = await pair("assistant");
    server.setDevice(id, { audio: "all" });
    server.configure({ audio: { ...DEFAULT_AUDIO_SETTINGS, enabled: true } });
    const p = await Phone.open(cookie), q = await Phone.open((await pair("assistant")).cookie);
    toRenderer.length = 0;
    p.offer("master");
    await until(() => audioMsgs().length === 1);
    server.fromRenderer({ type: "audio", client: audioMsgs()[0]!.client, a: { op: "answer", sdp: "v=0\r\nm=audio 9 X 1\r\n", source: "master", quality: "balanced" } } as FromRenderer);
    await until(() => !!p.last("answer"));
    await tick(40);
    expect(q.last("answer")).toBeUndefined();
    p.close(); q.close();
  });
});

// ── renderer host with a fake peer connection and fake engine taps ───────────────────────────────

function makeCtx() {
  const node = () => { const n: Record<string, unknown> = { connected: new Set(), gain: { value: 1, setTargetAtTime() {} }, delayTime: { value: 0, setTargetAtTime() {} }, context: ctx }; n.connect = (t: unknown) => { (n.connected as Set<unknown>).add(t); return t; }; n.disconnect = () => (n.connected as Set<unknown>).clear(); return n; };
  const ctx: Record<string, unknown> = { currentTime: 0 };
  ctx.createGain = node; ctx.createDelay = node;
  ctx.createMediaStreamDestination = () => ({ ...node(), channelCount: 2, channelCountMode: "", stream: { getAudioTracks: () => [{ id: "t" }] } });
  return ctx as unknown as AudioContext;
}
class FakePc {
  connectionState = "new"; iceGatheringState = "complete"; localDescription = { sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=candidate:1 1 udp 1 abcd.local 50001 typ host\r\n" };
  onconnectionstatechange: (() => void) | null = null; closed = false; params: unknown = null; transceiver = { sender: null as unknown, direction: "recvonly" };
  async setRemoteDescription() {} async createAnswer() { return { type: "answer", sdp: "x" }; } async setLocalDescription() {}
  addTrack() { const sender = { replaceTrack: async () => {}, getParameters: () => ({ encodings: [] as { maxBitrate?: number }[] }), setParameters: async (p: unknown) => { this.params = p; } }; this.transceiver.sender = sender; return sender; }
  getTransceivers() { return [this.transceiver]; } addEventListener() {} removeEventListener() {} close() { this.closed = true; } async getStats() { return new Map(); }
  connect() { this.connectionState = "connected"; this.onconnectionstatechange?.(); }
  fail() { this.connectionState = "failed"; this.onconnectionstatechange?.(); }
}
function rig(settings: Partial<AudioSettings> = {}) {
  const published: unknown[] = []; const hostOut: { muted: boolean; delayMs: number }[] = []; const taps: unknown[] = []; const pcs: FakePc[] = []; let rebuild: (() => void) | null = null;
  const ctx = makeCtx();
  const audio = { start: async () => undefined, on: (cb: (e: { type: string }) => void) => { rebuild = () => cb({ type: "rebuilt" }); return () => undefined; }, setHostOutput: (o: { muted: boolean; delayMs: number }) => { hostOut.push(o); }, getRemoteTap: (s: unknown) => { taps.push(s); return { context: ctx, node: (ctx as unknown as { createGain(): AudioNode }).createGain() }; } };
  const bridge = { publish: (m: unknown) => { published.push(m); }, onMessage: () => () => undefined, onStatus: () => () => undefined } as unknown as RemoteBridge;
  const h = new RemoteAudioHost({ audio: audio as never, bridge, log: { info() {}, warn() {} }, deckCount: () => 4, createPeer: () => { const p = new FakePc(); pcs.push(p); return p as unknown as RTCPeerConnection; } });
  const st = { address: { address: "192.168.1.20" }, clients: [{ id: "c1", name: "Ben's phone" }, { id: "c2", name: "Tablet" }], settings: { audio: { ...DEFAULT_AUDIO_SETTINGS, enabled: true, ...settings } } } as unknown as RemoteStatusDto;
  h.applyStatus(st);
  const replies = (client = "c1") => published.filter((m) => (m as { type?: string; client?: string }).type === "audio" && (m as { client: string }).client === client).map((m) => (m as { a: AudioServerMsg }).a);
  const offer = (client: string, source: "master" | "cue" | "deck0" = "master") => h.onClientMessage(client, "all", { op: "offer", sdp: OFFER, source, quality: "balanced" });
  return { h, published, hostOut, taps, pcs, replies, offer, st, rebuild: () => rebuild?.() };
}
const last = <T,>(a: T[]) => a[a.length - 1];

describe("RemoteAudioHost (fake peer + fake engine)", () => {
  it("creates nothing while streaming is disabled or the device is not allowed", async () => {
    const off = rig({ enabled: false });
    await off.offer("c1");
    expect(off.pcs).toHaveLength(0);
    expect(off.replies()[0]).toMatchObject({ op: "error", code: "disabled" });
    const r = rig();
    r.h.setClients(true, { c1: "off" });
    await r.h.onClientMessage("c1", "all", { op: "offer", sdp: OFFER, source: "master", quality: "balanced" });
    expect(r.pcs).toHaveLength(0);
    expect(r.replies()[0]).toMatchObject({ code: "forbidden" });
    r.h.setClients(true, { c1: "master" });
    await r.h.onClientMessage("c1", "master", { op: "offer", sdp: OFFER, source: "cue", quality: "balanced" });
    expect(r.pcs).toHaveLength(0);
    expect(r.taps).toHaveLength(0);
  });
  it("answers with host-only candidates at the LAN address and taps the requested source", async () => {
    const r = rig(); r.h.setClients(true, { c1: "all" });
    await r.offer("c1", "cue");
    expect(r.taps).toEqual(["cue"]);
    const ans = r.replies().find((a) => a.op === "answer") as Extract<AudioServerMsg, { op: "answer" }>;
    expect(ans.sdp).toContain(" 192.168.1.20 50001 typ host");
    expect(ans.sdp).not.toContain(".local");
    expect(r.pcs[0]!.transceiver.direction).toBe("sendonly");
    expect(r.pcs[0]!.params).toMatchObject({ encodings: [{ maxBitrate: QUALITY_PRESETS.balanced.bitrate }] });
  });
  it("remote-only mutes the host only once a listener is connected, and restores it when the last one leaves", async () => {
    const r = rig({ mode: "remote" }); r.h.setClients(true, { c1: "all", c2: "all" });
    await r.offer("c1");
    expect(last(r.hostOut)).toMatchObject({ muted: false }); // answered but not yet connected: speakers stay on
    r.pcs[0]!.connect();
    expect(last(r.hostOut)).toMatchObject({ muted: true });
    expect(last(r.published.filter((m) => (m as { type: string }).type === "audioLive"))).toMatchObject({ count: 1 });
    await r.offer("c2"); r.pcs[1]!.connect();
    r.h.clientGone("c1");
    expect(last(r.hostOut)).toMatchObject({ muted: true });
    r.h.setListener("c2", { muted: true });
    r.h.clientGone("c2");
    expect(last(r.hostOut)).toMatchObject({ muted: false }); // fallback: speakers back on
    expect(r.pcs.every((p) => p.closed)).toBe(true);
  });
  it("fallback 'muted' keeps the host silent after the last listener leaves", async () => {
    const r = rig({ mode: "remote", fallback: "muted" }); r.h.setClients(true, { c1: "all" });
    await r.offer("c1"); r.pcs[0]!.connect(); r.h.clientGone("c1");
    expect(last(r.hostOut)).toMatchObject({ muted: true });
  });
  it("host + remote applies the host delay only while a listener is live", async () => {
    const r = rig({ mode: "both", hostDelayMs: 150 }); r.h.setClients(true, { c1: "all" });
    await r.offer("c1"); r.pcs[0]!.connect();
    expect(last(r.hostOut)).toEqual({ muted: false, delayMs: 150 });
    r.h.clientGone("c1");
    expect(last(r.hostOut)).toEqual({ muted: false, delayMs: 0 });
  });
  it("a failed connection closes that listener only and tells the phone", async () => {
    const r = rig(); r.h.setClients(true, { c1: "all", c2: "all" });
    await r.offer("c1"); await r.offer("c2"); r.pcs[0]!.connect(); r.pcs[1]!.connect();
    r.pcs[0]!.fail();
    expect(r.replies("c1").some((a) => a.op === "end")).toBe(true);
    expect(r.h.getView().listeners.map((l) => l.client)).toEqual(["c2"]);
    expect(r.pcs[1]!.closed).toBe(false);
  });
  it("drops a listener the moment its permission is withdrawn or streaming is turned off", async () => {
    const r = rig(); r.h.setClients(true, { c1: "all", c2: "master" });
    await r.offer("c1"); await r.h.onClientMessage("c2", "master", { op: "offer", sdp: OFFER, source: "master", quality: "low" });
    expect(r.h.getView().listeners).toHaveLength(2);
    r.h.setClients(true, { c1: "off", c2: "master" });
    expect(r.h.getView().listeners.map((l) => l.client)).toEqual(["c2"]);
    r.h.applyStatus({ ...r.st, settings: { audio: { ...DEFAULT_AUDIO_SETTINGS, enabled: false } } } as unknown as RemoteStatusDto);
    expect(r.h.getView().listeners).toHaveLength(0);
    expect(r.replies("c2").some((a) => a.op === "end")).toBe(true);
  });
  it("limits simultaneous listeners and lets a device replace its own stream", async () => {
    const r = rig(); const perms: Record<string, "all"> = {}; for (let i = 0; i < 6; i++) perms[`d${i}`] = "all"; r.h.setClients(true, perms);
    for (let i = 0; i < 6; i++) await r.offer(`d${i}`);
    expect(r.h.getView().listeners).toHaveLength(4);
    expect(r.replies("d5")[0]).toMatchObject({ code: "busy" });
    const before = r.pcs.length;
    await r.offer("d0");
    expect(r.h.getView().listeners).toHaveLength(4);
    expect(r.pcs.length).toBe(before + 1);
    expect(r.pcs[0]!.closed).toBe(true);
  });
  it("per-device volume, mute, offset and source changes never touch the host output", async () => {
    const r = rig({ mode: "both" }); r.h.setClients(true, { c1: "all" });
    await r.offer("c1"); r.pcs[0]!.connect();
    const calls = r.hostOut.length;
    r.h.setListener("c1", { volume: 0.3, muted: true, offsetMs: 80, source: "deck0" });
    await tick(60);
    expect(r.h.getView().listeners[0]).toMatchObject({ volume: 0.3, muted: true, offsetMs: 80, source: "deck0" });
    expect(r.hostOut.length).toBe(calls);
    r.h.setListener("c1", { offsetMs: 99999 });
    expect(r.h.getView().listeners[0]!.offsetMs).toBe(1000);
  });
  it("re-points listeners at the new graph after an audio rebuild without renegotiating", async () => {
    const r = rig(); r.h.setClients(true, { c1: "all" });
    await r.offer("c1");
    const before = r.taps.length;
    r.rebuild();
    expect(r.taps.length).toBe(before + 1);
    expect(r.h.getView().listeners).toHaveLength(1);
    expect(r.pcs).toHaveLength(1);
  });
});
