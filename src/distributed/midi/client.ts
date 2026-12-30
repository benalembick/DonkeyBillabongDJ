/**
 * Desktop Remote: sharing a physical controller (DDJ-SB, Launchpad MK2) with the master.
 *
 * Web MIDI is read HERE; the raw messages are batched (8 ms) and sent to the master, whose own mapping / Launchpad driver /
 * deck layers / soft takeover handle them. LED bytes come back through the per-session "midi.out" topic and are written to
 * this controller's output port. Only MIDI control data moves: nothing here selects or routes audio hardware, so a DDJ-SB on
 * this PC is never treated as the master's sound card.
 *
 * Rules: sharing is opt-in per port; nothing is queued while the link is down (control simply stops, and the master
 * releases anything held); a controller another source already owns is refused, never shared; playback on the master is
 * never touched by anything that happens here.
 */
import { Emitter } from "../../core/events";
import { DistError } from "../contracts";
import type { RemoteLink } from "../live/client";
import { MAX_MIDI_BATCH, validMidi, type MidiControllerView, type MidiFrame, type MidiStatus } from "./ops";

export type MidiAvailability = "pending" | "available" | "unsupported" | "denied";
export type PortStatus = "idle" | "attaching" | "active" | "refused" | "lost" | "unplugged";
export interface PortView { key: string; name: string; hasOutput: boolean; present: boolean; shared: boolean; status: PortStatus; reason: string | null; label: string | null; kind: "mapping" | "driver" | null; sent: number }
export interface MidiStats { sent: number; batches: number; dropped: number; rejected: number; rttMs: number | null; avgRttMs: number | null; maxRttMs: number | null; ledMs: number | null; avgLedMs: number | null; ledFrames: number; resyncs: number }
export interface MidiState { availability: MidiAvailability; sysex: boolean; allowed: boolean | null; ports: PortView[]; others: MidiControllerView[]; local: MidiStatus["local"]; stats: MidiStats; masterLabelNote: string }

export interface PortLike { id: string; name: string | null; state: string; onmidimessage?: ((e: { data: ArrayLike<number> | null }) => void) | null; send?(bytes: number[], timestamp?: number): void }
export interface AccessLike { inputs: { values(): Iterable<PortLike> }; outputs: { values(): Iterable<PortLike> }; onstatechange: ((e?: unknown) => void) | null }
export interface MidiEnv { request(sysex: boolean): Promise<AccessLike>; now(): number; wall(): number }
const realEnv = (): MidiEnv => ({
  request: (sysex) => (navigator as unknown as { requestMIDIAccess(o: { sysex: boolean }): Promise<AccessLike> }).requestMIDIAccess({ sysex }),
  now: () => performance.now(), wall: () => Date.now(),
});

const SHARED_KEY = "dbdj.remote.midi.shared";
const FLUSH_MS = 8;
const slug = (n: string) => n.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56) || "port";
const emptyStats = (): MidiStats => ({ sent: 0, batches: 0, dropped: 0, rejected: 0, rttMs: null, avgRttMs: null, maxRttMs: null, ledMs: null, avgLedMs: null, ledFrames: 0, resyncs: 0 });

interface Slot { key: string; name: string; input: PortLike | null; output: PortLike | null; status: PortStatus; reason: string | null; label: string | null; kind: "mapping" | "driver" | null; sent: number; queue: number[][]; held: number[][]; timer: ReturnType<typeof setTimeout> | null; inflight: number; attachGen: number }

export class RemoteMidi extends Emitter<{ change: MidiState }> {
  private access: AccessLike | null = null;
  private slots = new Map<string, Slot>();
  private shared: Set<string>;
  private s: MidiState;
  private rescanTimer: ReturnType<typeof setTimeout> | null = null;
  private offConn: () => void; private offOut: (() => void) | null = null;
  private applied = -1; private starting = false; private rttN = 0; private ledN = 0;

  constructor(private link: RemoteLink, private env: MidiEnv = realEnv()) {
    super();
    let saved: string[] = []; try { saved = JSON.parse(localStorage.getItem(SHARED_KEY) ?? "[]"); } catch { /* none */ }
    this.shared = new Set(Array.isArray(saved) ? saved.filter((x) => typeof x === "string") : []);
    this.s = { availability: "pending", sysex: false, allowed: null, ports: [], others: [], local: [], stats: emptyStats(), masterLabelNote: "Only MIDI control data is sent. Audio is never routed by a controller: choose your monitoring output on the Audio tab." };
    this.offConn = link.service.onConnection((c) => { if (c.status === "live") this.onLive(); else this.onDown(); });
    if (this.shared.size) void this.start();
  }
  dispose(): void { this.offConn(); this.offOut?.(); for (const sl of this.slots.values()) this.release(sl, false); if (this.access) this.access.onstatechange = null; if (this.rescanTimer) clearTimeout(this.rescanTimer); }

  state(): MidiState { return this.s; }
  private changed(): void {
    const ports: PortView[] = [...this.slots.values()].map((sl) => ({ key: sl.key, name: sl.name, hasOutput: !!sl.output, present: !!sl.input, shared: this.shared.has(sl.key), status: sl.status, reason: sl.reason, label: sl.label, kind: sl.kind, sent: sl.sent }));
    this.s = { ...this.s, ports };
    this.emit("change", this.s);
  }

  /** Opens Web MIDI and lists controllers. Does not share anything by itself. */
  async start(): Promise<void> {
    if (this.access || this.starting) return;
    this.starting = true;
    try {
      let sysex = true;
      try { this.access = await this.env.request(true); } catch { sysex = false; this.access = await this.env.request(false); }
      this.s = { ...this.s, availability: "available", sysex };
      this.access.onstatechange = () => this.scheduleRescan();
      this.rescan();
      if (this.link.isLive()) this.onLive();
    } catch (e) {
      this.s = { ...this.s, availability: typeof navigator !== "undefined" && "requestMIDIAccess" in navigator ? "denied" : "unsupported" };
      void e; this.changed();
    } finally { this.starting = false; }
  }

  private scheduleRescan(): void { if (this.rescanTimer) clearTimeout(this.rescanTimer); this.rescanTimer = setTimeout(() => { this.rescanTimer = null; this.rescan(); }, 250); }

  private rescan(): void {
    if (!this.access) return;
    const seen = new Map<string, { input: PortLike; output: PortLike | null }>();
    const outs = [...this.access.outputs.values()].filter((o) => o.state === "connected");
    const count = new Map<string, number>();
    for (const input of this.access.inputs.values()) {
      if (input.state !== "connected") continue;
      const name = input.name ?? input.id; const base = slug(name); const n = (count.get(base) ?? 0) + 1; count.set(base, n);
      const out = outs.find((o) => o.name === name) ?? outs.find((o) => o.name && (name.includes(o.name) || o.name.includes(name))) ?? null;
      seen.set(n === 1 ? base : `${base}-${n}`, { input, output: out });
    }
    for (const [key, v] of seen) {
      let sl = this.slots.get(key);
      if (!sl) { sl = { key, name: v.input.name ?? v.input.id, input: null, output: null, status: "idle", reason: null, label: null, kind: null, sent: 0, queue: [], held: [], timer: null, inflight: 0, attachGen: 0 }; this.slots.set(key, sl); }
      const wasGone = !sl.input;
      sl.input = v.input; sl.output = v.output;
      if (wasGone && sl.status === "unplugged") { sl.status = "idle"; sl.reason = null; }
      if (this.shared.has(key) && (sl.status === "idle" || sl.status === "lost") && this.link.isLive()) void this.attach(sl);
    }
    for (const sl of this.slots.values()) {
      if (seen.has(sl.key)) continue;
      if (sl.input) { // unplugged
        const was = sl.status === "active" || sl.status === "attaching";
        this.release(sl, was && this.link.isLive());
        sl.input = null; sl.output = null; sl.status = "unplugged"; sl.reason = "Unplugged"; sl.label = null; sl.kind = null;
      }
    }
    this.changed();
  }

  /** Stop forwarding and (optionally) tell the master to let go, which releases any held buttons there. */
  private release(sl: Slot, tell: boolean): void {
    if (sl.timer) { clearTimeout(sl.timer); sl.timer = null; }
    sl.queue = []; sl.held = []; sl.attachGen++;
    if (sl.input) sl.input.onmidimessage = null;
    if (tell) void this.link.service.command("midi.detach", { port: sl.key }).catch(() => undefined);
  }

  share(key: string, on: boolean): void {
    if (on) this.shared.add(key); else this.shared.delete(key);
    try { localStorage.setItem(SHARED_KEY, JSON.stringify([...this.shared])); } catch { /* best effort */ }
    const sl = this.slots.get(key);
    if (sl) {
      if (on) { if (sl.input && this.link.isLive() && sl.status !== "active" && sl.status !== "attaching") void this.attach(sl); else if (!this.link.isLive()) { sl.status = "lost"; sl.reason = "Not connected to the master"; } }
      else { this.release(sl, sl.status === "active" || sl.status === "attaching"); sl.status = "idle"; sl.reason = null; sl.label = null; sl.kind = null; }
    }
    this.changed();
  }

  private async attach(sl: Slot): Promise<void> {
    if (!sl.input || !this.link.isLive()) return;
    const gen = ++sl.attachGen;
    sl.status = "attaching"; sl.reason = null; this.changed();
    sl.queue = []; sl.held = [];
    sl.input.onmidimessage = (e) => this.onIn(sl, e.data); // listen first: a Launchpad answers its identity request quickly
    try {
      const r = await this.link.service.command("midi.attach", { port: sl.key, name: sl.name, hasOutput: !!sl.output, sysex: this.s.sysex });
      if (gen !== sl.attachGen) return;
      if (!r.ok) {
        sl.status = "refused"; sl.reason = r.reason ?? "The master refused this controller"; sl.held = [];
        if (r.code === "disabled") this.s = { ...this.s, allowed: false };
        if (sl.input) sl.input.onmidimessage = null;
      } else {
        sl.status = "active"; sl.label = r.label ?? null; sl.kind = r.kind ?? null; this.s = { ...this.s, allowed: true };
        const held = sl.held; sl.held = []; for (const m of held) this.enqueue(sl, m);
      }
    } catch (e) {
      if (gen !== sl.attachGen) return;
      sl.status = "lost"; sl.reason = e instanceof DistError ? (e.code === "forbidden" ? "This computer is not allowed to connect controllers" : e.message) : "Could not reach the master";
      if (sl.input) sl.input.onmidimessage = null;
    }
    this.changed();
  }

  private onIn(sl: Slot, data: ArrayLike<number> | null): void {
    if (!data || !data.length) return;
    const m = Array.from(data as ArrayLike<number>);
    if (m[0] >= 0xf8) return; // timing clock / active sensing: nothing maps these, and they would flood the link
    if (!validMidi(m)) { this.s.stats.rejected++; return; }
    if (sl.status === "attaching") { if (sl.held.length < 64) sl.held.push(m); return; }
    if (sl.status !== "active") return;
    if (!this.link.isLive()) { this.s.stats.dropped++; return; } // never queued while offline
    this.enqueue(sl, m);
  }

  private enqueue(sl: Slot, m: number[]): void {
    sl.queue.push(m);
    if (sl.queue.length >= MAX_MIDI_BATCH) { this.flush(sl); return; }
    if (!sl.timer) sl.timer = setTimeout(() => this.flush(sl), FLUSH_MS);
  }

  private flush(sl: Slot): void {
    if (sl.timer) { clearTimeout(sl.timer); sl.timer = null; }
    if (!sl.queue.length) return;
    const msgs = sl.queue.splice(0, MAX_MIDI_BATCH);
    if (sl.queue.length) sl.timer = setTimeout(() => this.flush(sl), 0);
    if (!this.link.isLive() || sl.status !== "active") { this.s.stats.dropped += msgs.length; return; }
    const t0 = this.env.now(); const st = this.s.stats;
    sl.inflight++;
    this.link.service.command("midi.in", { port: sl.key, msgs }).then(() => {
      const rtt = this.env.now() - t0; this.rttN++;
      st.sent += msgs.length; st.batches++; sl.sent += msgs.length;
      st.rttMs = Math.round(rtt * 10) / 10; st.maxRttMs = Math.max(st.maxRttMs ?? 0, st.rttMs);
      st.avgRttMs = Math.round((((st.avgRttMs ?? rtt) * Math.min(this.rttN - 1, 199) + rtt) / Math.min(this.rttN, 200)) * 10) / 10;
      if (this.rttN % 20 === 0) this.changed();
    }).catch((e) => {
      st.dropped += msgs.length; // a failed batch is never retried: a repeat could press a button twice
      if (e instanceof DistError && e.code === "unavailable" && sl.status === "active") { sl.status = "lost"; sl.reason = "The master released this controller"; this.release(sl, false); this.changed(); }
      else if (e instanceof DistError && e.code === "rate") this.changed();
    }).finally(() => { sl.inflight--; });
  }

  private onLive(): void {
    if (!this.offOut && this.link.service.negotiated()?.caps.includes("midi.control")) {
      this.offOut = this.link.service.subscribe<Record<string, MidiFrame>>("midi.out", (u) => this.onOut(u.state, u.stale));
    }
    for (const sl of this.slots.values()) if (sl.input && this.shared.has(sl.key) && (sl.status === "lost" || sl.status === "idle")) void this.attach(sl);
    void this.refresh();
  }

  /** The link dropped: control stops at once; the master has already released everything this remote was holding. */
  private onDown(): void {
    this.applied = -1; // the next snapshot (after reconnect) re-bases the frame sequence
    for (const sl of this.slots.values()) if (sl.status === "active" || sl.status === "attaching") { this.release(sl, false); sl.status = "lost"; sl.reason = "Not connected to the master"; }
    this.changed();
  }

  async refresh(): Promise<void> {
    if (!this.link.isLive()) return;
    try { const r = await this.link.service.query("midi.status", {}); this.s = { ...this.s, allowed: r.enabled, others: r.others, local: r.local }; this.changed(); } catch { /* not permitted or not live */ }
  }

  // ── LED / output frames from the master ─────────────────────────────────────────

  private onOut(state: Record<string, MidiFrame> | null, stale: boolean): void {
    if (stale || !state) return;
    const seqs = Object.keys(state).map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    if (!seqs.length) { if (this.applied < 0) this.applied = 0; return; }
    if (this.applied < 0) { this.applied = seqs[seqs.length - 1]; return; } // frames from before this subscription are stale
    const fresh = seqs.filter((n) => n > this.applied);
    if (!fresh.length) return;
    if (fresh[0] > this.applied + 1 && this.applied > 0) { // fell behind the master's window: redraw instead of replaying history
      this.s.stats.resyncs++; this.applied = fresh[fresh.length - 1];
      for (const sl of this.slots.values()) if (sl.status === "active" && sl.input) void this.attach(sl);
      this.changed(); return;
    }
    const clock = this.link.connection().clockOffsetMs ?? 0; const st = this.s.stats;
    for (const n of fresh) {
      const f = state[String(n)]; this.applied = n;
      const sl = this.slots.get(f.p); if (!sl || sl.status !== "active" || !sl.output?.send) continue;
      try { sl.output.send(f.b, f.d > 0 ? this.env.now() + f.d : undefined); } catch { /* device vanished: rescan cleans up */ }
      st.ledFrames++; const lat = Math.max(0, this.env.wall() + clock - f.t); this.ledN++;
      st.ledMs = Math.round(lat); st.avgLedMs = Math.round(((st.avgLedMs ?? lat) * Math.min(this.ledN - 1, 199) + lat) / Math.min(this.ledN, 200));
    }
    if (this.ledN % 20 === 0) this.changed();
  }
}
