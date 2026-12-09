/**
 * Launchpad MK2 Device Adapter.
 *
 *  - Identity: sends a Device Inquiry and only starts driving the unit once the reply proves it is a
 *    Launchpad MK2 (or the user opted to trust the port name when SysEx is unavailable).
 *  - Initialises Session layout (all pad mappings assume it) and re-asserts it if the unit reports
 *    notes from a User layout, so a hardware layout change can't silently invalidate pad mappings.
 *  - LEDs: diffs each frame against what the unit already shows and sends only the changes — static
 *    colours as one batched RGB SysEx, flash/pulse as palette notes on channels 2/3 — at most every 20 ms.
 *    RGB SysEx is used only once the unit has answered the identity request (SysEx proven both ways);
 *    a unit trusted by port name gets palette notes, which work wherever plain MIDI does (on macOS the
 *    host's SysEx reached the MK2 in broken pieces and was ignored, while notes lit it).
 *  - Optional MIDI clock at the master tempo so hardware flashing/pulsing follows the music.
 *  - Disconnect: releases held momentary actions; never touches audio. Reconnect: identity again, then
 *    the current profile's LEDs are restored. Nothing is triggered by a (re)connection.
 */
import type { DeviceDriver, DeviceSession, DeviceTransport } from "../devices";
import type { EventLog } from "../../core/log";
import { ALL_BUTTONS, type ButtonId } from "./surface";
import { DEVICE_INQUIRY, MIDI_CLOCK, MK2_CLOCK_BPM, MK2_LAYOUT, decodeMk2, isMk2PortName, ledMessages, paletteMessage, rgbMessages, selectLayoutMessage, setAllMessage, type RgbLed } from "./mk2";
import type { IdentityStatus, LaunchpadDeviceInfo, LaunchpadPerformance, Timers } from "./LaunchpadPerformance";
import type { LedFrame, LedState } from "./types";
import { isOff } from "./palette";

export const IDENTITY_TIMEOUT_MS = 1500;
/** The identity request is repeated at these times (ms after connecting) while no reply has arrived. */
export const IDENTITY_RETRY_MS = [500, 1000] as const;
const FLUSH_MS = 20;
const LAYOUT_REASSERT_MS = 1000;
const CLOCK_TICK_MS = 60;
const CLOCK_LOOKAHEAD_MS = 120;

const realTimers: Timers = { now: () => performance.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t) };
const hexBytes = (b: ArrayLike<number>) => Array.from(b, (x) => x.toString(16).toUpperCase().padStart(2, "0")).join(" ");
const keyOf = (s: LedState) => `${s.colour}|${s.mode}`;

/**
 * MIDI clock pulses to send now: 24 per beat on the master's beat grid (every 24th pulse on a heard beat),
 * from the last pulse sent up to `lookaheadMs` ahead. Tempos outside the MK2's 40–240 BPM are sent at half
 * or double time (still beat-aligned). After a discontinuity (new epoch) or drift the grid is re-derived.
 */
export function planClockPulses(now: number, info: { bpm: number; phase: number; epoch: number }, last: { next: number | null; epoch: number }, lookaheadMs: number): { times: number[]; next: number } {
  let tempo = info.bpm;
  while (tempo > MK2_CLOCK_BPM.max) tempo /= 2;
  while (tempo < MK2_CLOCK_BPM.min) tempo *= 2;
  const interval = 60000 / tempo / 24;
  const beatStart = now - info.phase * (60000 / info.bpm);
  const onGrid = (t: number) => beatStart + Math.ceil((t - beatStart) / interval - 1e-6) * interval;
  const resync = info.epoch !== last.epoch || last.next === null || last.next < now - interval || Math.abs(last.next - onGrid(last.next)) > 2;
  let t = resync ? onGrid(now) : last.next!;
  const times: number[] = [];
  for (; t < now + lookaheadMs; t += interval) times.push(t);
  return { times, next: t };
}

export class Mk2Session implements DeviceSession {
  identity: IdentityStatus = "checking";
  firmware: number | null = null;
  deviceId: number | null = null;
  latencyMs: number | null = null;
  active = false;
  connected = true;
  /** What the unit shows now, per button. */
  private shown = new Map<ButtonId, string>();
  private pending: LedFrame | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private identityTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimers: ReturnType<typeof setTimeout>[] = [];
  private inquiryAt: number | null = null;
  private latencyWaiters: ((ms: number | null) => void)[] = [];
  private lastLayoutAssert = -Infinity;
  private clockTimer: ReturnType<typeof setTimeout> | null = null;
  private nextClockAt: number | null = null;
  private clockEpoch = -1;
  private blank = false;

  constructor(
    readonly transport: DeviceTransport,
    private readonly perf: LaunchpadPerformance,
    private readonly onStatus: (s: Mk2Session) => void,
    private readonly log: EventLog | null,
    private readonly timers: Timers = realTimers,
  ) {}

  get ready(): boolean {
    return this.connected && (this.identity === "confirmed" || this.identity === "assumed");
  }

  /** RGB SysEx for LEDs only when the unit has answered over SysEx; otherwise palette notes. */
  get ledSysex(): boolean {
    return this.transport.sysex && this.identity === "confirmed";
  }

  start(): void {
    if (!this.transport.hasOutput || !this.transport.sysex) {
      // Without an output or SysEx the identity can't be asked for.
      this.identity = this.perf.getPrefs().assumeMk2 ? "assumed" : "unconfirmed";
      this.log?.warn("controllers", `${this.transport.portName}: ${!this.transport.hasOutput ? "no MIDI output port" : "SysEx not available"} — ${this.identity === "assumed" ? "treating it as a Launchpad MK2 (your setting)" : "identity can't be confirmed, so the Launchpad stays idle. Settings → Launchpad can trust the port name"}`);
      this.onStatus(this);
      if (this.ready) this.initialise();
      return;
    }
    this.sendInquiry();
    // A reply can be lost (port still opening, SysEx mangled on the way): ask again before giving up.
    this.retryTimers = IDENTITY_RETRY_MS.map((ms) => this.timers.setTimeout(() => {
      if (this.identity === "checking" && this.connected) this.sendInquiry();
    }, ms));
    this.identityTimer = this.timers.setTimeout(() => {
      this.identityTimer = null;
      if (this.identity !== "checking") return;
      this.identity = this.perf.getPrefs().assumeMk2 ? "assumed" : "unconfirmed";
      this.log?.warn("controllers", `${this.transport.portName} didn't answer the identity request — ${this.identity === "assumed" ? "treating it as a Launchpad MK2 (your setting); LEDs use MIDI note colours because SysEx isn't getting through" : "it stays idle. Settings → Launchpad can trust the port name"}`);
      this.onStatus(this);
      if (this.ready) this.initialise();
    }, IDENTITY_TIMEOUT_MS);
  }

  /** Re-evaluate after "trust the port name" changes. */
  reconsiderIdentity(): void {
    const assume = this.perf.getPrefs().assumeMk2;
    if (this.identity === "unconfirmed" && assume) {
      this.identity = "assumed";
      this.perf.noteDeviceEvent("Trusted by port name — LEDs use MIDI note colours (no SysEx reply)");
      this.initialise();
    } else if (this.identity === "assumed" && !assume) {
      this.clearUnit();
      this.identity = "unconfirmed";
    }
    this.onStatus(this);
  }

  private sendInquiry(): void {
    this.inquiryAt = this.timers.now();
    this.transport.send([...DEVICE_INQUIRY]);
  }

  /** MIDI round trip: identity request → reply. */
  measureLatency(): Promise<number | null> {
    if (!this.transport.hasOutput || !this.transport.sysex) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.latencyWaiters.push(resolve);
      this.sendInquiry();
      this.timers.setTimeout(() => {
        const i = this.latencyWaiters.indexOf(resolve);
        if (i >= 0) {
          this.latencyWaiters.splice(i, 1);
          resolve(null);
        }
      }, IDENTITY_TIMEOUT_MS);
    });
  }

  handle(bytes: ArrayLike<number>): void {
    const msg = decodeMk2(bytes);
    switch (msg.kind) {
      case "identity": {
        const rtt = this.inquiryAt !== null ? this.timers.now() - this.inquiryAt : null;
        this.inquiryAt = null;
        if (rtt !== null) this.latencyMs = rtt;
        for (const w of this.latencyWaiters.splice(0)) w(rtt);
        if (this.identity === "confirmed") return this.onStatus(this);
        this.clearIdentityTimers();
        const wasReady = this.ready;
        this.identity = "confirmed";
        this.firmware = msg.identity.firmware;
        this.deviceId = msg.identity.deviceId;
        this.log?.info("controllers", `Launchpad MK2 confirmed on ${this.transport.portName} (firmware ${msg.identity.firmware})`);
        this.perf.noteDeviceEvent(`Identity confirmed: Launchpad MK2, firmware ${msg.identity.firmware}, device ID ${msg.identity.deviceId + 1}`);
        this.onStatus(this);
        if (!wasReady) this.initialise();
        else this.resync(); // was trusted by name: SysEx now proven, switch LEDs to full RGB
        return;
      }
      case "button":
        if (!this.ready || !this.active) return;
        this.perf.input(msg.id, msg.pressed, "hardware", hexBytes(bytes));
        return;
      case "layout-drift": {
        if (!this.ready) return;
        const now = this.timers.now();
        if (now - this.lastLayoutAssert < LAYOUT_REASSERT_MS) return;
        this.lastLayoutAssert = now;
        this.log?.info("controllers", `Launchpad left Session layout (MIDI channel ${msg.channel}) — switching it back so pad mappings stay valid`);
        this.perf.noteDeviceEvent(`Layout change detected (channel ${msg.channel}) — Session layout restored`);
        this.transport.send(selectLayoutMessage(MK2_LAYOUT.session));
        this.resync();
        return;
      }
      default:
        return;
    }
  }

  /** Session layout, blank unit, then the current frame. */
  private initialise(): void {
    if (!this.transport.hasOutput) return;
    if (this.ledSysex) {
      this.transport.send(selectLayoutMessage(MK2_LAYOUT.session));
      this.transport.send(setAllMessage(0));
    } else {
      for (const id of ALL_BUTTONS) {
        const m = paletteMessage(id, 0, "static");
        if (m) this.transport.send(m);
      }
    }
    this.shown.clear();
    for (const id of ALL_BUTTONS) this.shown.set(id, keyOf({ colour: "#000000", mode: "static" }));
    this.blank = false;
    if (this.active) this.applyFrame(this.perf.getFrame());
    this.updateClock();
  }

  /** Forget what the unit shows and send the whole frame again (brightness change, layout restore…). */
  resync(): void {
    this.shown.clear();
    this.blank = false;
    if (this.active) this.applyFrame(this.perf.getFrame());
    this.updateClock();
  }

  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    if (active) this.resync();
    else this.clearUnit();
  }

  applyFrame(frame: LedFrame): void {
    if (!this.ready || !this.active || !this.transport.hasOutput) return;
    this.pending = frame;
    if (this.flushTimer) return;
    this.flushTimer = this.timers.setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, FLUSH_MS);
  }

  /** Send only what changed (for tests: call directly). */
  flush(): void {
    const frame = this.pending;
    this.pending = null;
    if (!frame || !this.ready || !this.active) return;
    const prefs = this.perf.getPrefs();
    if (!prefs.feedback) {
      if (!this.blank) this.clearUnit();
      return;
    }
    this.blank = false;
    const rgb: RgbLed[] = [];
    const shorts: number[][] = [];
    const opts = { sysex: this.ledSysex, brightness: prefs.brightness };
    for (const id of ALL_BUTTONS) {
      const s = frame[id] ?? { colour: "#000000", mode: "static" as const };
      const k = keyOf(s);
      const before = this.shown.get(id);
      if (before === k) continue;
      // Leaving flash/pulse needs a channel-1 message to stop it (manual p.9–10).
      if (before && !before.endsWith("|static")) {
        const stop = paletteMessage(id, 0, "static");
        if (stop) shorts.push(stop);
      }
      const m = ledMessages(id, isOff(s.colour) ? "#000000" : s.colour, s.mode, opts);
      shorts.push(...m.short);
      if (m.rgb) rgb.push(m.rgb);
      this.shown.set(id, k);
    }
    for (const m of shorts) this.transport.send(m);
    for (const m of rgbMessages(rgb)) this.transport.send(m);
  }

  /** All LEDs off and flashing/pulsing stopped. */
  private clearUnit(): void {
    if (!this.transport.hasOutput) return;
    for (const [id, k] of this.shown) {
      if (k.endsWith("|static")) continue;
      const stop = paletteMessage(id, 0, "static");
      if (stop) this.transport.send(stop);
    }
    if (this.ledSysex) this.transport.send(setAllMessage(0));
    else for (const id of ALL_BUTTONS) {
      const m = paletteMessage(id, 0, "static");
      if (m) this.transport.send(m);
    }
    this.shown.clear();
    for (const id of ALL_BUTTONS) this.shown.set(id, keyOf({ colour: "#000000", mode: "static" }));
    this.blank = true;
  }

  // ───────────── MIDI clock (beat-synchronised hardware flashing/pulsing) ─────────────

  updateClock(): void {
    const want = this.ready && this.active && this.transport.hasOutput && this.perf.getPrefs().beatLighting === "clock";
    if (!want) {
      if (this.clockTimer) this.timers.clearTimeout(this.clockTimer);
      this.clockTimer = null;
      this.nextClockAt = null;
      return;
    }
    if (!this.clockTimer) this.clockTick();
  }

  /**
   * Schedules 24-per-beat F8 messages a little ahead using Web MIDI timestamps, so renderer timer jitter
   * doesn't reach the clock. Pulses are placed on the master deck's beat grid: every 24th pulse falls on a
   * heard beat (output latency compensated by the shared PerformanceClock), and after any discontinuity
   * (seek, beat jump, loop wrap, master change) the pulse grid is re-derived from the new phase.
   * The MK2 manual (p.12) documents only the tempo use of MIDI clock — no Start/Song Position — so the
   * unit's own flash/pulse cycle can't be forced onto the downbeat; the software lighting mode can.
   * Stops sending while the master isn't playing (the unit keeps the last tempo it heard, or 120 BPM).
   */
  private clockTick(): void {
    this.clockTimer = this.timers.setTimeout(() => this.clockTick(), CLOCK_TICK_MS);
    const info = this.perf.clockInfo();
    if (!info) {
      this.nextClockAt = null;
      return;
    }
    const plan = planClockPulses(this.timers.now(), info, { next: this.nextClockAt, epoch: this.clockEpoch }, CLOCK_LOOKAHEAD_MS);
    for (const t of plan.times) this.transport.send([MIDI_CLOCK], t);
    this.nextClockAt = plan.next;
    this.clockEpoch = info.epoch;
  }

  disconnect(): void {
    this.connected = false;
    for (const t of [this.flushTimer, this.clockTimer]) if (t) this.timers.clearTimeout(t);
    this.flushTimer = this.clockTimer = null;
    this.clearIdentityTimers();
    for (const w of this.latencyWaiters.splice(0)) w(null);
    if (this.active) this.perf.releaseAll("hardware");
    this.active = false;
    this.onStatus(this);
  }

  private clearIdentityTimers(): void {
    if (this.identityTimer) this.timers.clearTimeout(this.identityTimer);
    for (const t of this.retryTimers) this.timers.clearTimeout(t);
    this.identityTimer = null;
    this.retryTimers = [];
  }

  shutdown(): void {
    if (this.ready) {
      try {
        this.clearUnit();
      } catch {
        /* device already gone */
      }
    }
  }
}

/** The driver ControllerManager uses for any "Launchpad MK2" port. Several units can be connected; one drives the profile engine. */
export class LaunchpadMk2Driver implements DeviceDriver {
  readonly id = "launchpad-mk2";
  readonly name = "Launchpad MK2";
  private sessions: Mk2Session[] = [];
  private known = new Map<string, LaunchpadDeviceInfo>();

  constructor(
    private readonly perf: LaunchpadPerformance,
    private readonly log: EventLog | null = null,
    private readonly timers: Timers = realTimers,
  ) {
    perf.on("frame", (f) => {
      for (const s of this.sessions) if (s.active) s.applyFrame(f);
    });
    perf.on("devicePrefs", () => {
      for (const s of this.sessions) {
        s.reconsiderIdentity();
        if (s.active) s.resync();
      }
      this.elect();
    });
    perf.latencyProbe = () => this.sessions.find((s) => s.active)?.measureLatency() ?? Promise.resolve(null);
  }

  matches(portName: string): boolean {
    return isMk2PortName(portName);
  }

  connect(transport: DeviceTransport): DeviceSession {
    const session = new Mk2Session(transport, this.perf, (s) => this.onStatus(s), this.log, this.timers);
    this.sessions.push(session);
    const wasKnown = this.known.get(transport.portName);
    this.perf.noteDeviceEvent(`${wasKnown && !wasKnown.connected ? "Reconnected" : "Connected"}: ${transport.portName}`);
    this.onStatus(session);
    session.start();
    return session;
  }

  /** Activate the preferred (or first ready) unit; the rest stay dark. */
  elect(): void {
    const preferred = this.perf.getPrefs().preferredPort;
    const ready = this.sessions.filter((s) => s.ready);
    const chosen = ready.find((s) => s.transport.portName === preferred) ?? ready[0] ?? null;
    for (const s of this.sessions) s.setActive(s === chosen);
    this.publish();
  }

  private onStatus(s: Mk2Session): void {
    if (!s.connected) {
      this.sessions = this.sessions.filter((x) => x !== s);
      this.perf.noteDeviceEvent(`Disconnected: ${s.transport.portName} — playback continues`);
    }
    const info: LaunchpadDeviceInfo = {
      portName: s.transport.portName,
      model: "Launchpad MK2",
      connected: s.connected,
      hasInput: true,
      hasOutput: s.transport.hasOutput,
      sysex: s.transport.sysex,
      identity: s.identity,
      firmware: s.firmware,
      deviceId: s.deviceId,
      active: s.active,
      latencyMs: s.latencyMs,
      feedback: false,
    };
    this.known.set(s.transport.portName, info);
    // Status changes can change which unit should drive the engine.
    const before = this.sessions.find((x) => x.active) ?? null;
    const preferred = this.perf.getPrefs().preferredPort;
    const ready = this.sessions.filter((x) => x.ready);
    const chosen = ready.find((x) => x.transport.portName === preferred) ?? ready[0] ?? null;
    if (chosen !== before) for (const x of this.sessions) x.setActive(x === chosen);
    this.publish();
  }

  private publish(): void {
    const prefs = this.perf.getPrefs();
    for (const s of this.sessions) {
      const k = this.known.get(s.transport.portName);
      if (k) this.known.set(s.transport.portName, { ...k, identity: s.identity, firmware: s.firmware, deviceId: s.deviceId, active: s.active, latencyMs: s.latencyMs, connected: s.connected, feedback: s.active && s.ready && prefs.feedback && s.transport.hasOutput });
    }
    this.perf.setDevices([...this.known.values()]);
  }
}
