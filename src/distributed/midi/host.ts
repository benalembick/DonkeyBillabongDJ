/**
 * WP6 master side: owns the relay of controllers plugged into Desktop Remotes.
 *
 *  - Incoming MIDI from a remote is pushed into the ControllerManager as if it came from a local port (same mapping or
 *    Launchpad driver, deck layers and soft takeover). Relayed controllers cannot arm output or touch safety (ControllerManager).
 *  - LED bytes the master would send to that device are put in a per-remote mailbox that is delivered by the per-session
 *    "midi.out" topic (a bounded window of the most recent frames; a slow remote resynchronises, never replays a backlog).
 *  - One owner per controller type; a refused attach says who holds it.
 *  - If the remote vanishes or the link drops, its controllers are detached (held buttons released). Playback is never touched.
 */
import { DistError } from "../contracts";
import type { Caller, Handlers, StateSource, Unsubscribe } from "../service";
import type { RemoteAttach, RemotePortSpec, ControllerInfo } from "../../controllers/ControllerManager";
import { MAX_PORTS_PER_SESSION, OUT_WINDOW, type MidiAttachResult, type MidiFrame, type MidiOps, type MidiStatus } from "./ops";

export interface ControllerPort {
  attachRemote(spec: RemotePortSpec): RemoteAttach;
  getControllers(): ControllerInfo[];
}

class Mailbox implements StateSource<Record<string, MidiFrame>> {
  cap = "midi.control" as const;
  seq = 0; private r = 0; private frames = new Map<number, MidiFrame>(); private subs = new Set<() => void>();
  constructor(private now: () => number) {}
  push(p: string, b: number[], tsAbs: number | undefined, perfNow: number): void {
    const d = tsAbs === undefined ? 0 : Math.max(0, Math.min(5000, Math.round(tsAbs - perfNow)));
    this.frames.set(++this.seq, { p, b, d, t: this.now() });
    this.frames.delete(this.seq - OUT_WINDOW);
    this.r++;
    for (const s of this.subs) s();
  }
  clear(): void { this.frames.clear(); this.r++; for (const s of this.subs) s(); }
  get(): Record<string, MidiFrame> { const o: Record<string, MidiFrame> = {}; for (const [k, v] of this.frames) o[String(k)] = v; return o; }
  rev(): number { return this.r; }
  subscribe(cb: () => void): Unsubscribe { this.subs.add(cb); return () => this.subs.delete(cb); }
}

interface Port { name: string; handle: Extract<RemoteAttach, { ok: true }>; kind: "mapping" | "driver"; label: string; since: number; origin: string }

export class RemoteMidiHost {
  private controllers: ControllerPort | null = null;
  private enabled = false;
  private boxes = new Map<string, Mailbox>();
  private ports = new Map<string, Map<string, Port>>();
  private hooked = new Set<string>();
  private perfNow: () => number;
  constructor(private o: { log: { info(s: string, m: string): void; warn(s: string, m: string): void }; now?: () => number; perfNow?: () => number }) { this.perfNow = o.perfNow ?? (() => performance.now()); }

  bind(c: ControllerPort): void { this.controllers = c; }
  setEnabled(on: boolean): void { if (this.enabled === on) return; this.enabled = on; if (!on) this.dropAll("remote controllers were switched off on the master"); }
  isEnabled(): boolean { return this.enabled; }
  private box(session: string): Mailbox { let b = this.boxes.get(session); if (!b) { b = new Mailbox(this.o.now ?? Date.now); this.boxes.set(session, b); } return b; }

  /** True while any relayed controller handled by a device driver (a Launchpad) is attached: its pads can never arm output. */
  relayedPadsAttached(): boolean { for (const m of this.ports.values()) for (const p of m.values()) if (p.kind === "driver") return true; return false; }
  attachedCount(): number { let n = 0; for (const m of this.ports.values()) n += m.size; return n; }

  dropSession(session: string, why = "its link closed"): void {
    const m = this.ports.get(session); if (!m) return;
    for (const [port, p] of m) { try { p.handle.close(false); } catch { /* gone */ } this.o.log.info("controllers", `${p.label} (${p.origin}) released: ${why} — playback continues`); void port; }
    this.ports.delete(session); this.hooked.delete(session); this.boxes.get(session)?.clear();
  }
  dropAll(why: string): void { for (const s of [...this.ports.keys()]) this.dropSession(s, why); }

  topic(): StateSource & { forCaller(c: Caller): StateSource } {
    const empty: StateSource = { cap: "midi.control", get: () => ({}), rev: () => 0, subscribe: () => () => undefined };
    return { ...empty, forCaller: (c) => this.box(c.session) };
  }

  handlers(): Handlers {
    const ctrl = () => { if (!this.controllers) throw new DistError("unavailable", "Controllers are not available on the master"); return this.controllers; };
    return {
      "midi.attach": ((i: MidiOps["midi.attach"]["in"], ctx) => {
        const session = ctx.caller.session; const box = this.box(session);
        const res = (r: Omit<MidiAttachResult, "seq">): MidiAttachResult => ({ ...r, seq: box.seq });
        if (!this.enabled) return res({ ok: false, code: "disabled", reason: "Remote controllers are switched off on the master (Settings → Distributed DJ)" });
        const mine = this.ports.get(session) ?? new Map<string, Port>();
        if (!mine.has(i.port) && mine.size >= MAX_PORTS_PER_SESSION) return res({ ok: false, code: "limit", reason: `At most ${MAX_PORTS_PER_SESSION} controllers per remote` });
        if (!this.hooked.has(session)) { this.hooked.add(session); ctx.onDisconnect(() => this.dropSession(session)); }
        const origin = ctx.caller.name;
        const spec: RemotePortSpec = { id: `${session}:${i.port}`, name: i.name, hasOutput: i.hasOutput, sysex: i.sysex, origin, send: (bytes, ts) => box.push(i.port, bytes, ts, this.perfNow()) };
        const r = ctrl().attachRemote(spec);
        if (!r.ok) { mine.delete(i.port); if (!mine.size) this.ports.delete(session); this.o.log.warn("controllers", `${i.name} from ${origin} refused: ${r.reason}`); return res({ ok: false, code: r.code, reason: r.reason }); }
        mine.set(i.port, { name: i.name, handle: r, kind: r.kind, label: r.label, since: Date.now(), origin });
        this.ports.set(session, mine);
        this.o.log.info("controllers", `${r.label} on ${origin} is now controlling this session (MIDI relayed; its audio, if any, is not routed here)`);
        return res({ ok: true, kind: r.kind, label: r.label });
      }) as Handlers[string],

      "midi.detach": ((i: MidiOps["midi.detach"]["in"], ctx) => {
        const m = this.ports.get(ctx.caller.session); const p = m?.get(i.port);
        if (p && m) { p.handle.close(false); m.delete(i.port); if (!m.size) this.ports.delete(ctx.caller.session); this.o.log.info("controllers", `${p.label} on ${p.origin} released — playback continues`); }
        return { ok: true };
      }) as Handlers[string],

      "midi.in": ((i: MidiOps["midi.in"]["in"], ctx) => {
        const p = this.ports.get(ctx.caller.session)?.get(i.port);
        if (!p) throw new DistError("unavailable", "That controller is not attached on the master");
        for (const m of i.msgs) p.handle.push(m);
        return { accepted: i.msgs.length, at: (this.o.now ?? Date.now)() };
      }) as Handlers[string],

      "midi.status": ((_i, ctx) => {
        const view = (session: string, port: string, p: Port) => ({ port, name: p.name, origin: p.origin, kind: p.kind, label: p.label, mine: session === ctx.caller.session, since: p.since });
        const all = [...this.ports].flatMap(([s, m]) => [...m].map(([port, p]) => view(s, port, p)));
        const local = (this.controllers?.getControllers() ?? []).filter((c) => c.connected && !c.origin).map((c) => ({ name: c.portName, label: c.driverName ?? c.mappingName ?? null }));
        const out: MidiStatus = { enabled: this.enabled, mine: all.filter((v) => v.mine), others: all.filter((v) => !v.mine), local, maxPorts: MAX_PORTS_PER_SESSION };
        return out;
      }) as Handlers[string],
    };
  }
}
