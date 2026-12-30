/** Detached Mini DJ Console wire protocol (MessagePort between the main window's ConsoleBridge and the console window's RemoteHost). */
import type { AutoDjInfo, PreviewConfig, Result, TrackHit, VdjInfo } from "./consoleHost";
import { CONSOLE_ACTION_RE } from "./consoleHost";
import type { ConsoleView } from "./consoleContract";

export const CONSOLE_PROTOCOL_VERSION = 1;
export const HEARTBEAT_MS = 1000;
export const LINK_LOST_MS = 4000;
export const MAX_PEAKS = 200000;

export interface WaveMeta { key: string; duration: number; bpm: number | null; firstBeat: number | null; peaks: Float32Array | null }
export type ToConsole =
  | { k: "hello"; v: number }
  | { k: "view"; view: ConsoleView }
  | { k: "tick"; levels: { channels: number[]; master: number } | null; pos: number[]; cue: number[] }
  | { k: "wave"; deck: number; w: WaveMeta | null }
  | { k: "autodj"; v: AutoDjInfo }
  | { k: "vdj"; v: VdjInfo }
  | { k: "frame"; bitmap: ImageBitmap | null; black: boolean }
  | { k: "res"; id: number; res: Result | TrackHit[] }
  | { k: "hb"; t: number };

export type RpcOp = "autodj.pause" | "autodj.resume" | "autodj.skip" | "vdj.blackout" | "vdj.restore" | "vdj.selectLook" | "vdj.setPalette" | "vdj.cameraReset" | "vdj.setParam" | "vdj.cameraNudge" | "library.search" | "library.load";
export const RPC_OPS: readonly RpcOp[] = ["autodj.pause", "autodj.resume", "autodj.skip", "vdj.blackout", "vdj.restore", "vdj.selectLook", "vdj.setPalette", "vdj.cameraReset", "vdj.setParam", "vdj.cameraNudge", "library.search", "library.load"];
export interface ConsoleCfg { visible: boolean; meters: boolean; waveFps: number; preview: PreviewConfig }
export type ToMain =
  | { k: "cmd"; action: string; value: number }
  | { k: "rpc"; id: number; op: RpcOp; args: unknown[] }
  | { k: "cfg"; cfg: ConsoleCfg }
  | { k: "ack" }
  | { k: "hb"; t: number };

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const str = (x: unknown, max: number): string | null => (typeof x === "string" && x.length <= max ? x : null);

/** Validates a message arriving at the MAIN window (untrusted: it comes from another renderer). Returns a sanitised message or null. */
export function parseToMain(x: unknown): ToMain | null {
  if (!isObj(x)) return null;
  switch (x.k) {
    case "cmd": return typeof x.action === "string" && CONSOLE_ACTION_RE.test(x.action) && fin(x.value) ? { k: "cmd", action: x.action, value: Math.max(-1, Math.min(1, x.value)) } : null;
    case "ack": return { k: "ack" };
    case "hb": return { k: "hb", t: fin(x.t) ? x.t : 0 };
    case "cfg": {
      const c = isObj(x.cfg) ? x.cfg : null; if (!c) return null;
      const p = isObj(c.preview) ? c.preview : {};
      return { k: "cfg", cfg: { visible: c.visible === true, meters: c.meters !== false, waveFps: fin(c.waveFps) ? Math.max(0, Math.min(30, Math.round(c.waveFps))) : 10, preview: { on: p.on === true, fps: fin(p.fps) ? Math.max(1, Math.min(15, Math.round(p.fps))) : 10, width: fin(p.width) ? Math.max(96, Math.min(480, Math.round(p.width))) : 240 } } };
    }
    case "rpc": {
      if (!fin(x.id) || !Number.isInteger(x.id) || !(RPC_OPS as readonly unknown[]).includes(x.op) || !Array.isArray(x.args) || x.args.length > 4) return null;
      const a = x.args as unknown[], op = x.op as RpcOp;
      const ok = (() => {
        switch (op) {
          case "autodj.pause": case "autodj.resume": case "autodj.skip": case "vdj.blackout": case "vdj.restore": case "vdj.cameraReset": return true;
          case "vdj.selectLook": case "vdj.setPalette": case "library.search": return str(a[0], 200) !== null;
          case "vdj.setParam": return str(a[0], 64) !== null && fin(a[1]);
          case "vdj.cameraNudge": return isObj(a[0]) && Object.values(a[0]).every(fin);
          case "library.load": return Number.isInteger(a[0]) && (a[0] as number) >= 0 && (a[0] as number) < 4 && str(a[1], 2000) !== null && typeof a[2] === "boolean";
        }
      })();
      return ok ? { k: "rpc", id: x.id, op, args: a } : null;
    }
  }
  return null;
}

/** Validates a message arriving at the CONSOLE window (from the main window; less hostile, but still checked). */
export function parseToConsole(x: unknown): ToConsole | null {
  if (!isObj(x)) return null;
  switch (x.k) {
    case "hello": return { k: "hello", v: fin(x.v) ? x.v : 0 };
    case "hb": return { k: "hb", t: fin(x.t) ? x.t : 0 };
    case "view": return isObj(x.view) ? { k: "view", view: x.view as unknown as ConsoleView } : null;
    case "tick": return Array.isArray(x.pos) && Array.isArray(x.cue) ? { k: "tick", levels: isObj(x.levels) && Array.isArray(x.levels.channels) ? { channels: (x.levels.channels as unknown[]).map((n) => (fin(n) ? n : 0)).slice(0, 4), master: fin(x.levels.master) ? x.levels.master : 0 } : null, pos: (x.pos as unknown[]).map((n) => (fin(n) ? n : 0)).slice(0, 4), cue: (x.cue as unknown[]).map((n) => (fin(n) ? n : 0)).slice(0, 4) } : null;
    case "wave": {
      if (!fin(x.deck) || x.deck < 0 || x.deck > 3) return null;
      if (x.w === null) return { k: "wave", deck: x.deck, w: null };
      const w = isObj(x.w) ? x.w : null; if (!w || typeof w.key !== "string" || !fin(w.duration)) return null;
      const peaks = w.peaks instanceof Float32Array && w.peaks.length <= MAX_PEAKS ? w.peaks : null;
      return { k: "wave", deck: x.deck, w: { key: w.key.slice(0, 200), duration: w.duration, bpm: fin(w.bpm) ? w.bpm : null, firstBeat: fin(w.firstBeat) ? w.firstBeat : null, peaks } };
    }
    case "autodj": return isObj(x.v) ? { k: "autodj", v: x.v as unknown as AutoDjInfo } : null;
    case "vdj": return isObj(x.v) ? { k: "vdj", v: x.v as unknown as VdjInfo } : null;
    case "frame": return { k: "frame", bitmap: typeof ImageBitmap !== "undefined" && x.bitmap instanceof ImageBitmap ? x.bitmap : null, black: x.black === true };
    case "res": return fin(x.id) ? { k: "res", id: x.id, res: x.res as Result | TrackHit[] } : null;
  }
  return null;
}
