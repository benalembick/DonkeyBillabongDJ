/** Shared world for the WP3 tests: a real DJEngine, CommandBus, AutoDJ and stores on a fake audio device (the master), and a simulated link. */
import { CommandBus } from "../../src/core/commands";
import { Emitter } from "../../src/core/events";
import { DJEngine } from "../../src/core/engine/DJEngine";
import { EventLog } from "../../src/core/log";
import { LibraryStore } from "../../src/library/LibraryStore";
import { PlaylistStore } from "../../src/library/PlaylistStore";
import { AutoDJ } from "../../src/autodj/AutoDJ";
import { WorkspaceStore } from "../../src/workspace/WorkspaceStore";
import { TrackIdIndex } from "../../src/remote/trackIds";
import { ROLE_CAPS } from "../../src/distributed/contracts";
import { HostRouter, type Session } from "../../src/distributed/host";
import { RemoteAdapter } from "../../src/distributed/remoteAdapter";
import { connectLoopback, type Loopback, type LoopbackOptions } from "../../src/distributed/loopback";
import { deskCoalesceKey } from "../../src/distributed/live/rules";
import { createDesktopExecutor, type DesktopHostParts } from "../../src/distributed/live/host";
import type { DesktopOps } from "../../src/distributed/live/ops";
import { FakeAudioEngine } from "../fakes";

export const tick = (ms = 10) => new Promise<void>((r) => setTimeout(r, ms));
export const SECRET = "C:\\Users\\dj\\Music\\secret-folder\\Opening Track.wav";

export class FakeAnalysis extends Emitter<{ overview: void }> {
  data: Record<number, { fps: number; low: Float32Array; mid: Float32Array; high: Float32Array; sections: { kind: string; start: number; end: number; confidence: number }[] }> = {};
  get(deck: number) { return this.data[deck] ?? null; }
}
export const synth = (n: number) => { const f = (k: number) => Float32Array.from({ length: n }, (_, i) => Math.abs(Math.sin((i + k) / 9)) * (0.4 + (i % 7) / 14)); return { fps: 150, low: f(0), mid: f(3), high: f(5), sections: [{ kind: "drop", start: 10, end: 20, confidence: 0.8 }] }; };

export async function master() {
  const bus = new CommandBus();
  const fake = new FakeAudioEngine(4);
  const library = new LibraryStore(), playlists = new PlaylistStore(null);
  library.addFiles([{ ref: SECRET, name: "Opening Track.wav" }, { ref: "other", name: "Other.wav" }, { ref: "c", name: "C.wav" }, { ref: "d", name: "D.wav" }]);
  const engine = new DJEngine({ bus, audio: fake, log: new EventLog(), deckCount: 4, browser: library, loadBytes: async () => new ArrayBuffer(300) });
  const autoDJ = new AutoDJ({ engine, bus, audio: fake, library, playlists, analysis: { get: () => null } });
  const workspace = new WorkspaceStore(null); workspace.setDeckMode(4);
  const analysis = new FakeAnalysis();
  const ids = new TrackIdIndex(7);
  const audio = { getStatus: () => fake.getStatus(), getLevels: () => ({ channels: [0.4, 0.2, 0, 0], master: 0.5, buses: {} }), getPosition: (d: number) => fake.positions[d] };
  const audit: { op: string; ok: boolean; name: string }[] = [];
  const parts: DesktopHostParts = createDesktopExecutor({
    bus, engine, audio: audio as never, library, playlists, autoDJ, workspace, analysis: analysis as never, ids, log: { info() {}, warn() {} },
    tickMs: 15, stateMs: 10, scratchIdleMs: 150, audit: (e) => audit.push({ op: e.op, ok: e.ok, name: e.caller.name }),
  });
  const router = new HostRouter({ executor: parts.executor, host: { name: "Master Mac", platform: "darwin", appVersion: "0.1.70", deckCount: 4 } });
  const calls: { action: string; value: number; source: string }[] = [];
  bus.on("dispatched", (c) => calls.push({ action: c.action, value: c.value, source: c.source }));
  return { bus, fake, library, playlists, engine, autoDJ, workspace, analysis, ids, audio, parts, router, calls, audit };
}
export type Master = Awaited<ReturnType<typeof master>>;

export const session = (role: keyof typeof ROLE_CAPS = "operator", id = "sessA"): Session => ({ id, name: "Windows PC", role, kind: "desktop", caps: new Set(ROLE_CAPS[role]) });

export function remoteOf(m: Master, role: keyof typeof ROLE_CAPS = "operator", lo: LoopbackOptions = {}, id = "sessA") {
  const ref: { lb: Loopback | null; frames: string[]; sent: string[] } = { lb: null, frames: [], sent: [] };
  const svc = new RemoteAdapter<DesktopOps>({
    connect: async () => {
      const lb = connectLoopback(m.router, session(role, id), lo); ref.lb = lb;
      const inner = lb.client.onMessage.bind(lb.client);
      lb.client.onMessage = (cb) => inner((t) => { ref.frames.push(t); cb(t); });
      const send = lb.client.send.bind(lb.client);
      lb.client.send = (t) => { ref.sent.push(t); return send(t); };
      return lb.client;
    },
    client: { name: "Windows PC", kind: "desktop" }, coalesceKey: deskCoalesceKey,
  });
  return { svc, ref };
}

