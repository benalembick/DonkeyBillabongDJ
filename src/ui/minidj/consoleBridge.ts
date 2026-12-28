/**
 * Main-window side of the detached console. Serves ONE port: pushes view/levels/positions/wave/AutoDJ/VDJ/preview frames, executes validated
 * commands and RPCs through the in-process host (so the same allow-lists, deck-load guard and engine reservations apply). The detached window
 * never owns audio, MIDI or playback state. Resource use is gated by what the console reports (visible / meters / preview) and by a heartbeat.
 */
import type { ConsoleHost } from "./consoleHost";
import { HEARTBEAT_MS, LINK_LOST_MS, parseToMain, type ConsoleCfg, type ToConsole, type ToMain } from "./consoleProtocol";
import { PreviewTap, type TapSource } from "./previewTap";
import type { PortLike } from "../../vdj/engine/transport";

export interface BridgeDeps { host: ConsoleHost; tapSource: TapSource; now?: () => number; setInterval?: (f: () => void, ms: number) => unknown; clearInterval?: (h: unknown) => void }

export class ConsoleBridge {
  private cfg: ConsoleCfg = { visible: false, meters: true, waveFps: 10, preview: { on: false, fps: 10, width: 240 } };
  private offs: (() => void)[] = [];
  private timers: unknown[] = [];
  private lastRx = 0; private lost = false;
  private waveKeys: (string | null)[] = [null, null, null, null];
  private tap: PreviewTap;
  private now: () => number;
  private vdjTimer: ReturnType<typeof setTimeout> | null = null; private vdjLast = 0;
  /** Test/diagnostic counters. */
  sent = { view: 0, tick: 0, wave: 0, frame: 0 }; disposed = false;

  constructor(private port: PortLike, private d: BridgeDeps) {
    this.now = d.now ?? (() => performance.now());
    this.tap = new PreviewTap(d.tapSource, (f) => {
      if (this.disposed) { f.bitmap?.close(); return; }
      if (f.black || !f.bitmap) this.post({ k: "frame", bitmap: null, black: true });
      else { this.post({ k: "frame", bitmap: f.bitmap, black: false }, [f.bitmap]); this.sent.frame++; }
    }, this.now);
    this.lastRx = this.now();
    port.onmessage = (e) => this.onMessage(e.data);
    const si = d.setInterval ?? ((f, ms) => setInterval(f, ms));
    this.timers.push(si(() => this.beat(), HEARTBEAT_MS));
    this.post({ k: "hello", v: 1 });
  }

  private post(m: ToConsole, transfer?: Transferable[]): void { if (this.disposed) return; try { (this.port as unknown as { postMessage(m: unknown, t?: Transferable[]): void }).postMessage(m, transfer); } catch { /* closed */ } }

  private beat(): void {
    if (this.disposed) return;
    this.post({ k: "hb", t: this.now() });
    const lost = this.now() - this.lastRx > LINK_LOST_MS;
    if (lost && !this.lost) { this.lost = true; this.stopFeeds(); this.tap.dispose(); }   // console gone/hung: stop all work for it
    else if (!lost && this.lost) { this.lost = false; this.applyCfg(); }
  }

  private onMessage(raw: unknown): void {
    const m: ToMain | null = parseToMain(raw); if (!m || this.disposed) return;
    this.lastRx = this.now();
    if (this.lost) { this.lost = false; this.applyCfg(); }
    switch (m.k) {
      case "cmd": this.d.host.send(m.action, m.value); break;
      case "ack": this.tap.ack(); break;
      case "hb": break;
      case "cfg": this.cfg = m.cfg; this.applyCfg(); break;
      case "rpc": void this.runRpc(m.id, m.op, m.args); break;
    }
  }

  private async runRpc(id: number, op: string, a: unknown[]): Promise<void> {
    const h = this.d.host;
    let res: unknown = { ok: true };
    try {
      switch (op) {
        case "autodj.pause": h.autoDj.pause(); break; case "autodj.resume": h.autoDj.resume(); break; case "autodj.skip": h.autoDj.skip(); break;
        case "vdj.blackout": h.vdj.blackout(); break;
        case "vdj.restore": res = await h.vdj.restore(); break;
        case "vdj.selectLook": res = await h.vdj.selectLook(String(a[0])); break;
        case "vdj.setPalette": h.vdj.setPalette(String(a[0])); break;
        case "vdj.cameraReset": h.vdj.cameraReset(); break;
        case "vdj.setParam": h.vdj.setParam(String(a[0]), Number(a[1])); break;
        case "vdj.cameraNudge": h.vdj.cameraNudge(a[0] as never); break;
        case "library.search": res = await h.library.search(String(a[0])); break;
        case "library.load": res = await h.library.load(Number(a[0]), String(a[1]), a[2] === true); break;
        default: res = { ok: false, reason: "unknown request" };
      }
    } catch (e) { res = { ok: false, reason: e instanceof Error ? e.message : "failed" }; }
    this.post({ k: "res", id, res: res as never });
  }

  // ── feeds (only while the console says it is visible) ──
  private stopFeeds(): void {
    for (const o of this.offs) o(); this.offs = [];
    for (const t of this.timers.slice(1)) (this.d.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>)))(t);
    this.timers = this.timers.slice(0, 1);
    if (this.vdjTimer) { clearTimeout(this.vdjTimer); this.vdjTimer = null; }
    this.d.host.view.setVisible(false);
  }
  private applyCfg(): void {
    this.stopFeeds();
    const c = this.cfg;
    this.tap.configure(c.preview); this.tap.setVisible(c.visible && !this.lost);
    if (!c.visible || this.lost) return;
    const h = this.d.host;
    h.view.setVisible(true);
    const sendView = () => { this.sent.view++; this.post({ k: "view", view: h.view.get() }); };
    this.offs.push(h.view.subscribe(sendView)); sendView();
    const sendAd = () => this.post({ k: "autodj", v: h.autoDj.get() }); this.offs.push(h.autoDj.subscribe(sendAd)); sendAd();
    const sendVdj = () => this.post({ k: "vdj", v: h.vdj.get() });
    this.offs.push(h.vdj.subscribe(() => { if (this.vdjTimer) return; const wait = Math.max(0, 250 - (this.now() - this.vdjLast)); this.vdjTimer = setTimeout(() => { this.vdjTimer = null; this.vdjLast = this.now(); sendVdj(); }, wait); })); sendVdj();
    const si = this.d.setInterval ?? ((f, ms) => setInterval(f, ms));
    // Positions, cue points and meters: one small message at a time-base that matches the console's own redraw rate (min 5 Hz for the clock).
    const period = Math.max(33, Math.round(1000 / Math.max(5, c.waveFps || 5)));
    this.timers.push(si(() => this.tick(), period));
    this.tick();
  }
  private tick(): void {
    const h = this.d.host, n = h.view.get().deckCount;
    const pos: number[] = [], cue: number[] = [];
    for (let i = 0; i < n; i++) {
      const w = h.wave(i);
      const key = w ? w.key : null;
      if (key !== this.waveKeys[i]) {
        this.waveKeys[i] = key; this.sent.wave++;
        this.post({ k: "wave", deck: i, w: w ? { key: w.key, duration: w.duration, bpm: w.bpm, firstBeat: w.firstBeat, peaks: w.peaks ? Float32Array.from(w.peaks as ArrayLike<number>) : null } : null });
      }
      pos.push(w?.pos ?? 0); cue.push(w?.cue ?? 0);
    }
    this.sent.tick++;
    this.post({ k: "tick", levels: this.cfg.meters ? h.levels() : null, pos, cue });
  }

  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    this.stopFeeds(); this.tap.dispose();
    for (const t of this.timers) (this.d.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>)))(t);
    this.timers = []; this.port.onmessage = null; try { this.port.close?.(); } catch { /* closed */ }
  }
}
