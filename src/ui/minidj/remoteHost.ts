/** ConsoleHost for the detached console window: everything arrives over the port from the main window's ConsoleBridge; nothing local owns state. */
import type { ConsoleClock, ConsoleView } from "./consoleContract";
import { HEARTBEAT_MS, LINK_LOST_MS, parseToConsole, type ConsoleCfg, type RpcOp, type ToMain } from "./consoleProtocol";
import type { AutoDjInfo, ConsoleHost, PreviewConfig, PreviewFrame, Result, TrackHit, VdjInfo, WaveInfo } from "./consoleHost";
import type { PortLike } from "../../vdj/engine/transport";

const EMPTY_VIEW: ConsoleView = { v: 1, rev: 0, at: 0, deckCount: 4, connection: "disconnected", mixer: { crossfader: 0.5, master: 1 },
  decks: [0, 1, 2, 3].map((i) => ({ index: i, letter: "ABCD"[i], phase: "empty" as const, trackKey: null, title: null, artist: null, bpm: null, key: null, durationS: null, onAir: "na" as const, air: "na" as const, sync: "na" as const, playing: false, volume: 0, mute: false, reserved: "manual" as const, analysis: "na" as const, loadProgress: null, error: null, unavailableReason: null })) };
const EMPTY_AD: AutoDjInfo = { status: "OFF", current: null, next: null, nextSeconds: null };
const EMPTY_VDJ: VdjInfo = { blackout: false, lifecycle: "closed", fps: 0, presetId: null, variationId: null, paletteId: "", palettes: [], looks: [], camera: null, accents: [] };
export interface RemoteDeps { now?: () => number; setInterval?: (f: () => void, ms: number) => unknown; clearInterval?: (h: unknown) => void; dock?: () => void; setOnTop?: (on: boolean) => void; validateView: (x: unknown) => ConsoleView | null }

export class RemoteHost implements ConsoleHost {
  kind = "detached" as const;
  private cv = EMPTY_VIEW; private ad = EMPTY_AD; private vd = EMPTY_VDJ;
  private lv: { channels: number[]; master: number } | null = null; private pos = [0, 0, 0, 0]; private cue = [0, 0, 0, 0];
  private waves: (WaveInfo | null)[] = [null, null, null, null];
  private ls = { view: new Set<() => void>(), ad: new Set<() => void>(), vdj: new Set<() => void>() };
  private frameLs = new Set<(f: PreviewFrame) => void>();
  private pending = new Map<number, (r: unknown) => void>(); private nextId = 1;
  private lastRx = 0; private lost = true; private timer: unknown = null; private cfg: ConsoleCfg = { visible: false, meters: true, waveFps: 10, preview: { on: false, fps: 10, width: 240 } };
  private now: () => number;
  constructor(private port: PortLike, private d: RemoteDeps) {
    this.now = d.now ?? (() => performance.now());
    port.onmessage = (e) => this.onMessage(e.data);
    this.timer = (d.setInterval ?? ((f, ms) => setInterval(f, ms)))(() => this.tick(), HEARTBEAT_MS);
    this.post({ k: "hb", t: this.now() });
  }
  get linkLost(): boolean { return this.lost; }
  dispose(): void { if (this.timer !== null) (this.d.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>)))(this.timer); this.timer = null; this.port.onmessage = null; try { this.port.close?.(); } catch { /* closed */ } for (const f of this.pending.values()) f({ ok: false, reason: "Console closed" }); this.pending.clear(); }

  private post(m: ToMain): void { try { this.port.postMessage(m); } catch { /* port closed */ } }
  private tick(): void {
    this.post({ k: "hb", t: this.now() });
    const lost = this.now() - this.lastRx > LINK_LOST_MS;
    if (lost !== this.lost) { this.lost = lost; this.cv = { ...this.cv, connection: lost ? "disconnected" : "live" }; this.ls.view.forEach((l) => l()); }
  }
  private onMessage(raw: unknown): void {
    const m = parseToConsole(raw); if (!m) return;
    this.lastRx = this.now();
    if (this.lost) { this.lost = false; this.cv = { ...this.cv, connection: "live" }; this.ls.view.forEach((l) => l()); this.post({ k: "cfg", cfg: this.cfg }); }
    switch (m.k) {
      case "view": { const v = this.d.validateView(m.view); if (v) { this.cv = { ...v, connection: "live" }; this.ls.view.forEach((l) => l()); } break; }
      case "tick": this.lv = m.levels; this.pos = m.pos; this.cue = m.cue; break;
      case "wave": this.waves[m.deck] = m.w ? { key: m.w.key, peaks: m.w.peaks, duration: m.w.duration, pos: 0, cue: 0, bpm: m.w.bpm, firstBeat: m.w.firstBeat, ready: true } : null; break;
      case "autodj": this.ad = m.v; this.ls.ad.forEach((l) => l()); break;
      case "vdj": this.vd = m.v; this.ls.vdj.forEach((l) => l()); break;
      case "frame": for (const l of this.frameLs) l({ bitmap: m.bitmap, black: m.black, at: this.now() }); if (!this.frameLs.size) m.bitmap?.close(); this.post({ k: "ack" }); break;
      case "res": { const f = this.pending.get(m.id); if (f) { this.pending.delete(m.id); f(m.res); } break; }
    }
  }
  private rpc<T>(op: RpcOp, args: unknown[], fallback: T): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve) => {
      const t = setTimeout(() => { this.pending.delete(id); resolve(fallback); }, 5000);
      this.pending.set(id, (r) => { clearTimeout(t); resolve(r as T); });
      this.post({ k: "rpc", id, op, args });
    });
  }
  private sub = (set: Set<() => void>) => (l: () => void) => { set.add(l); return () => { set.delete(l); }; };

  // Arrow properties: the UI passes these around unbound (e.g. `const send = host.send`).
  send = (action: string, value: number): void => { this.post({ k: "cmd", action, value }); };
  readonly view = {
    get: () => this.cv, subscribe: this.sub(this.ls.view),
    setVisible: (v: boolean) => { this.cfg = { ...this.cfg, visible: v }; this.post({ k: "cfg", cfg: this.cfg }); },
    clock: (): ConsoleClock => ({ at: this.now(), decks: this.cv.decks.map((_, i) => ({ i, pos: this.pos[i] ?? 0 })) }),
  };
  levels = () => this.lv;
  wave = (deck: number): WaveInfo | null => { const w = this.waves[deck]; return w ? { ...w, pos: this.pos[deck] ?? 0, cue: this.cue[deck] ?? 0 } : null; };
  readonly autoDj = { get: () => this.ad, subscribe: this.sub(this.ls.ad), pause: () => void this.rpc("autodj.pause", [], null), resume: () => void this.rpc("autodj.resume", [], null), skip: () => void this.rpc("autodj.skip", [], null) };
  readonly vdj = {
    get: () => this.vd, subscribe: this.sub(this.ls.vdj),
    blackout: () => void this.rpc("vdj.blackout", [], null),
    restore: () => this.rpc<Result>("vdj.restore", [], { ok: false, reason: "No answer from the main window" }),
    selectLook: (id: string) => this.rpc<Result>("vdj.selectLook", [id], { ok: false, reason: "No answer from the main window" }),
    setPalette: (id: string) => void this.rpc("vdj.setPalette", [id], null), cameraReset: () => void this.rpc("vdj.cameraReset", [], null),
    setParam: (id: string, v: number) => void this.rpc("vdj.setParam", [id, v], null), cameraNudge: (d: Parameters<ConsoleHost["vdj"]["cameraNudge"]>[0]) => void this.rpc("vdj.cameraNudge", [d], null),
  };
  readonly library = {
    search: (q: string) => this.rpc<TrackHit[]>("library.search", [q], []),
    load: (deck: number, ref: string, confirmed: boolean) => this.rpc<Result>("library.load", [deck, ref, confirmed], { ok: false, reason: "No answer from the main window" }),
  };
  readonly preview = {
    subscribe: (l: (f: PreviewFrame) => void) => { this.frameLs.add(l); return () => { this.frameLs.delete(l); }; },
    configure: (c: PreviewConfig) => { this.cfg = { ...this.cfg, preview: c }; this.post({ k: "cfg", cfg: this.cfg }); },
  };
  readonly window = { dock: () => this.d.dock?.(), setAlwaysOnTop: (on: boolean) => this.d.setOnTop?.(on) };
}
