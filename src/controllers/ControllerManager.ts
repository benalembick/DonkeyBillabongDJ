/**
 * Controller engine: discovers MIDI devices (with hot-plug), attaches the
 * matching mapping to each device, feeds the MIDI monitor, and keeps
 * controller LEDs in sync with engine state.
 *
 * Resilience: a disconnect never touches the audio engine; decks keep playing.
 */
import type { CommandBus } from "../core/commands";
import { Emitter } from "../core/events";
import type { EventLog } from "../core/log";
import { parseMidi, type MidiMessage } from "./midi/message";
import { MappingRuntime, type Translation } from "./mapping/MappingRuntime";
import type { ControllerMapping, InputBinding } from "./mapping/schema";
import { actionCatalog } from "../core/actions";
import { DeckLayers, type ControllerSide } from "./layers";
import { SoftTakeover } from "./softTakeover";
import type { DeviceDriver, DeviceSession } from "./devices";

export interface MonitorEntry {
  id: number;
  message: MidiMessage;
  /** `action` is the mapping's action; `routed` (when different) is where the deck layer sent it. */
  translations: (Translation & { routed?: string })[];
  /** Name of the mapping that handled it, if any. */
  mapping?: string;
  /** Set when a device driver (not a mapping) handled it, e.g. "Launchpad MK2". */
  driver?: string;
}

export interface ControllerInfo {
  /** Stable key: the input port name. */
  portName: string;
  mappingId: string | null;
  mappingName: string | null;
  connected: boolean;
  hasOutput: boolean;
  /** Set when a device driver (e.g. the Launchpad MK2 adapter) handles this port instead of a mapping. */
  driverId?: string | null;
  driverName?: string | null;
  /** WP6: the Desktop Remote this controller is plugged into (its MIDI is relayed). Absent = this computer. */
  origin?: string;
}

/** A controller on a Desktop Remote, relayed over the distributed link (docs/architecture/DESKTOP_REMOTE_WP6_IMPLEMENTATION.md). */
export interface RemotePortSpec {
  id: string;
  name: string;
  hasOutput: boolean;
  sysex: boolean;
  origin: string;
  /** Bytes for the remote device's output (LEDs). `timestamp` is a performance.now() time on THIS computer. */
  send(bytes: number[], timestamp?: number): void;
}
export type RemoteAttach =
  | { ok: true; kind: "mapping" | "driver"; label: string; push(bytes: ArrayLike<number>): void; close(forget?: boolean): void }
  | { ok: false; code: "conflict" | "unsupported"; reason: string };

/** Actions a relayed controller may never trigger: physical output arming and safety (a relayed pad is not a local, deliberate decision). */
const REMOTE_DENIED = /^(lighting\.output\.|laser\.|dmx\.|safety\.|output\.)/;

export type MidiAvailability = "pending" | "available" | "unsupported" | "denied";

interface Attached {
  input: MIDIInput;
  output: MIDIOutput | null;
  runtime: MappingRuntime | null;
  /** Device-driver session (instead of a mapping runtime). */
  session: DeviceSession | null;
  driver: DeviceDriver | null;
  /** A relayed port: not in Web MIDI, so a rescan must not drop it. */
  virtual?: { origin: string; sysex: boolean };
}

export interface FeedbackSource {
  getFeedback(key: string): number;
  on(event: "state", listener: () => void): () => void;
}

export class ControllerManager extends Emitter<{
  controllers: ControllerInfo[];
  monitor: MonitorEntry;
  availability: MidiAvailability;
}> {
  private access: MIDIAccess | null = null;
  private attached = new Map<string, Attached>(); // key: input port id
  private known = new Map<string, ControllerInfo>(); // key: port name (survives disconnects)
  private snapshot: ControllerInfo[] | null = null;
  private mappings: ControllerMapping[];
  private overrides = new Map<string, ControllerMapping>(); // port name → user-selected mapping
  private availability: MidiAvailability = "pending";
  private monitorId = 1;
  private msgTimes: number[] = [];
  private rescanTimer: ReturnType<typeof setTimeout> | null = null;
  private ledPending = false;
  private simRuntimes = new Map<string, MappingRuntime>();
  /** Button presses in flight: physical control → the deck action the press went to (its release goes there too). */
  private held = new Map<string, string>();
  /** Output ports whose send failure was already logged. */
  private sendErrors = new Set<string>();
  /** Where each binding's last message actually went (for the MIDI monitor). */
  private lastRouted = new WeakMap<InputBinding, string>();
  private drivers: DeviceDriver[];
  /** SysEx was granted (device drivers need it for identity and RGB LEDs). */
  private sysex = false;

  private readonly bus: CommandBus;
  private readonly feedback: FeedbackSource;
  private readonly log: EventLog;
  /** Deck layers (left side A/C, right side B/D). Fixed at A/B outside four-deck mode. */
  readonly layers: DeckLayers;
  /** Soft takeover for absolute controls (faders, knobs, tempo). */
  readonly takeover: SoftTakeover | null;

  constructor(opts: { bus: CommandBus; feedback: FeedbackSource; log: EventLog; mappings: ControllerMapping[]; layers?: DeckLayers; takeover?: SoftTakeover; drivers?: DeviceDriver[] }) {
    super();
    this.drivers = opts.drivers ?? [];
    this.bus = opts.bus;
    this.feedback = opts.feedback;
    this.log = opts.log;
    this.mappings = opts.mappings;
    this.layers = opts.layers ?? new DeckLayers();
    this.takeover = opts.takeover ?? null;
    // LED feedback: coalesce engine state changes to one refresh per animation frame.
    this.feedback.on("state", () => this.scheduleLedRefresh());
    let last = this.layers.getState();
    this.layers.on("change", (s) => {
      // The side's controls now drive another deck: both decks' absolute controls wait for pickup.
      const moved = (["left", "right"] as ControllerSide[]).filter((side) => s[side] !== last[side]);
      const decks = new Set(moved.flatMap((side) => [last[side], s[side]]));
      if (decks.size) this.takeover?.requirePickup((t) => [...decks].some((d) => t.startsWith(`deck${d + 1}.`) || t.startsWith(`mixer.channel${d + 1}.`)));
      if (moved.length) this.log.info("controllers", moved.map((side) => `${side === "left" ? "Left" : "Right"} controller side → deck ${String.fromCharCode(65 + s[side])}`).join(" · "));
      last = s;
      this.scheduleLedRefresh();
    });
  }

  /** LED feedback key as the hardware sees it → value (deck keys follow the side's selected deck). */
  feedbackValue(key: string): number {
    return this.layers.feedback(key) ?? this.feedback.getFeedback(this.layers.routeFeedback(key));
  }

  /**
   * Every mapped input goes through here: deck layer routing, then soft takeover for absolute controls,
   * then the command bus. `physical` identifies the control on its device (layer-independent).
   */
  private dispatchMapped(physical: string, binding: InputBinding, value: number, remote = false): void {
    const isButton = actionCatalog().get(binding.action)?.valueType === "button";
    let target = this.layers.resolve(binding);
    if (isButton) {
      // A release goes wherever its press went, even if the layer changed in between (no stuck CUE/jog touch).
      const key = `${physical}|${binding.modifier ?? ""}`;
      if (value > 0) this.held.set(key, target);
      else {
        target = this.held.get(key) ?? target;
        this.held.delete(key);
      }
    }
    this.lastRouted.set(binding, target);
    if (remote && REMOTE_DENIED.test(target)) { this.log.warn("controllers", `A relayed controller tried ${target}: refused (output arming and safety stay on this computer)`); return; }
    const meta = actionCatalog().get(target);
    const relative = binding.encoding === "relative-offset64" || binding.encoding === "relative-twos-complement" || binding.encoding === "relative-signed-bit";
    if (this.takeover && meta?.valueType === "absolute" && !relative && binding.encoding !== "button") {
      const v = this.takeover.process(target, physical, value);
      if (v === null) return;
      this.bus.dispatch({ action: target, value: v, source: "midi" });
      this.takeover.commit(target);
      return;
    }
    this.bus.dispatch({ action: target, value, source: "midi" });
  }

  /** Engine actions this mapping's absolute controls drive right now (for soft takeover priming). */
  private absoluteTargets(mapping: ControllerMapping): string[] {
    return mapping.inputs.filter((b) => actionCatalog().get(b.action)?.valueType === "absolute").map((b) => this.layers.resolve(b));
  }

  private makeRuntime(mapping: ControllerMapping, portKey: string, send: (bytes: number[]) => void, remote = false): MappingRuntime {
    return new MappingRuntime(
      mapping,
      (_action, value, binding) => this.dispatchMapped(`${portKey}|${binding.control}`, binding, value, remote),
      send,
      (key) => this.feedbackValue(key),
    );
  }

  private withRouting(translations: Translation[]): (Translation & { routed?: string })[] {
    return translations.map((t) => {
      const routed = this.lastRouted.get(t.binding) ?? this.layers.resolve(t.binding);
      return routed === t.action ? t : { ...t, routed };
    });
  }

  async init(): Promise<void> {
    if (typeof navigator === "undefined" || !("requestMIDIAccess" in navigator)) {
      this.setAvailability("unsupported");
      this.log.warn("controllers", "Web MIDI is not available in this environment. Use the desktop app or a Chromium browser.");
      return;
    }
    const t0 = performance.now();
    try {
      // SysEx lets device drivers confirm identity and drive RGB LEDs; mappings don't need it.
      try {
        this.access = await navigator.requestMIDIAccess({ sysex: true });
        this.sysex = true;
      } catch (err) {
        if (!this.drivers.length) throw err;
        this.log.warn("controllers", `MIDI SysEx was refused (${String(err)}) — continuing without it`);
        this.access = await navigator.requestMIDIAccess({ sysex: false });
        this.sysex = false;
      }
      this.log.info(
        "controllers",
        `MIDI ready in ${Math.round(performance.now() - t0)} ms: ${this.access.inputs.size} input(s), ${this.access.outputs.size} output(s)`,
      );
    } catch (err) {
      this.setAvailability("denied");
      this.log.error("controllers", `MIDI access was denied: ${String(err)}`);
      return;
    }
    this.setAvailability("available");
    this.access.onstatechange = () => this.scheduleRescan();
    this.rescan();
  }

  getAvailability(): MidiAvailability {
    return this.availability;
  }

  /** Stable snapshot (same array until something changes) — safe for useSyncExternalStore. */
  getControllers(): ControllerInfo[] {
    if (!this.snapshot) this.snapshot = [...this.known.values()];
    return this.snapshot;
  }

  private publishControllers(): void {
    this.snapshot = null;
    this.emit("controllers", this.getControllers());
  }

  getMappings(): ControllerMapping[] {
    return this.mappings;
  }

  /** Runtime for the first connected device using `mappingId` (for the test screen). */
  getActiveMapping(): ControllerMapping | null {
    for (const a of this.attached.values()) if (a.runtime) return a.runtime.mapping;
    return null;
  }

  /** Install a mapping (e.g. imported from Mixxx) and optionally force it onto a port. */
  addMapping(mapping: ControllerMapping, forcePortName?: string): void {
    // Newest mapping takes priority over built-ins for matching ports.
    this.mappings = [mapping, ...this.mappings.filter((m) => m.id !== mapping.id)];
    if (forcePortName) this.overrides.set(forcePortName, mapping);
    this.reattachAll();
  }

  /** Messages per second over the last second (diagnostics). */
  messagesPerSecond(): number {
    const now = performance.now();
    while (this.msgTimes.length && now - this.msgTimes[0] > 1000) this.msgTimes.shift();
    return this.msgTimes.length;
  }

  /**
   * Feed raw MIDI bytes through a mapping exactly as if they came from the
   * device (same parser, runtime and command bus). Used by the controller
   * simulator and automated tests; physical hardware is still the real test.
   */
  simulate(mappingId: string, bytes: number[]): Translation[] {
    const mapping = this.mappings.find((m) => m.id === mappingId);
    if (!mapping) throw new Error(`No mapping ${mappingId}`);
    let rt = this.simRuntimes.get(mappingId);
    if (!rt) {
      rt = this.makeRuntime(mapping, `simulator:${mappingId}`, () => undefined);
      this.simRuntimes.set(mappingId, rt);
      this.takeover?.prime(this.absoluteTargets(mapping));
    }
    const msg = parseMidi(bytes, "simulator", `${mapping.name} (simulated)`, performance.now());
    const translations = rt.handle(msg);
    this.emit("monitor", { id: this.monitorId++, message: msg, translations: this.withRouting(translations), mapping: mapping.name });
    return translations;
  }

  // ───────────────────────── relayed controllers (WP6) ─────────────────────────

  private remotePorts = new Map<string, { input: MIDIInput; inputId: string; portName: string }>();

  /** Which source currently drives a mapping/driver ("this computer" or a remote's name), or null when free. */
  private holderOf(kind: string): string | null {
    for (const a of this.attached.values()) {
      const k = a.driver ? `driver:${a.driver.id}` : a.runtime ? `mapping:${a.runtime.mapping.id}` : null;
      if (k === kind) return a.virtual ? a.virtual.origin : "this computer";
    }
    return null;
  }

  /** What would handle a port with this name, as an ownership key (null = nothing: it would be monitor-only). */
  describePort(portName: string): { key: string; kind: "mapping" | "driver"; label: string } | null {
    const d = this.findDriver(portName);
    if (d) return { key: `driver:${d.id}`, kind: "driver", label: d.name };
    const m = this.findMapping(portName);
    return m ? { key: `mapping:${m.id}`, kind: "mapping", label: m.name } : null;
  }

  /**
   * Attach a controller that is plugged into a Desktop Remote. It goes through exactly the same mapping / driver, deck layers
   * and soft takeover as a local one. Rules: only controllers that have a mapping or driver here; one owner per controller type
   * (a second one is refused, never silently shared); LEDs go back out through spec.send. Playback is never touched.
   */
  attachRemote(spec: RemotePortSpec): RemoteAttach {
    this.closeRemote(spec.id, false);
    const d = this.describePort(spec.name);
    if (!d) return { ok: false, code: "unsupported", reason: `${spec.name} has no mapping or profile on the master, so there is nothing to drive` };
    const holder = this.holderOf(d.key);
    if (holder) return { ok: false, code: "conflict", reason: `${d.label} is already in use by ${holder}. Release it there first.` };
    const inputId = `remote:${spec.id}`;
    const input = { id: inputId, name: spec.name, state: "connected", type: "input", onmidimessage: null } as unknown as MIDIInput;
    const output = spec.hasOutput ? ({ id: inputId, name: spec.name, state: "connected", type: "output", send: (b: ArrayLike<number>, ts?: number) => spec.send(Array.from(b), ts) } as unknown as MIDIOutput) : null;
    this.remotePorts.set(spec.id, { input, inputId, portName: spec.name });
    this.attach(input, output, { origin: spec.origin, sysex: spec.sysex });
    this.publishControllers();
    return {
      ok: true, kind: d.kind, label: d.label,
      push: (bytes) => { try { input.onmidimessage?.({ data: Uint8Array.from(bytes as ArrayLike<number>), timeStamp: performance.now() } as MIDIMessageEvent); } catch (e) { this.log.error("controllers", `Relayed MIDI failed: ${String(e)}`); } },
      close: (forget = false) => this.closeRemote(spec.id, forget),
    };
  }

  /** The remote port goes away (unplugged, link lost, released). Held buttons are released; audio is untouched. */
  closeRemote(id: string, forget = false): void {
    const r = this.remotePorts.get(id); if (!r) return;
    this.remotePorts.delete(id);
    const a = this.attached.get(r.inputId);
    if (a) this.detach(r.inputId, a);
    if (forget) this.known.delete(r.portName);
    this.publishControllers();
  }

  /** Turn LEDs off (call on shutdown). */
  shutdown(): void {
    for (const a of this.attached.values()) {
      try {
        a.runtime?.clearOutputs();
        a.session?.shutdown();
      } catch {
        /* device may already be gone */
      }
    }
  }

  // ───────────────────────────── discovery ─────────────────────────────

  private setAvailability(a: MidiAvailability): void {
    this.availability = a;
    this.emit("availability", a);
  }

  private scheduleRescan(): void {
    if (this.rescanTimer) clearTimeout(this.rescanTimer);
    // Ports appear/disappear in bursts during USB enumeration; debounce.
    this.rescanTimer = setTimeout(() => {
      this.rescanTimer = null;
      this.rescan();
    }, 250);
  }

  /** Whether MIDI SysEx is available. */
  hasSysex(): boolean {
    return this.sysex;
  }

  private findDriver(portName: string): DeviceDriver | null {
    if (this.overrides.has(portName)) return null; // a mapping forced onto the port wins
    return this.drivers.find((d) => d.matches(portName)) ?? null;
  }

  private findMapping(portName: string): ControllerMapping | null {
    const o = this.overrides.get(portName);
    if (o) return o;
    for (const m of this.mappings) {
      for (const p of m.match.portNamePatterns) {
        try {
          if (new RegExp(p, "i").test(portName)) return m;
        } catch {
          /* invalid user pattern */
        }
      }
    }
    return null;
  }

  private findOutput(portName: string): MIDIOutput | null {
    if (!this.access) return null;
    let best: MIDIOutput | null = null;
    for (const out of this.access.outputs.values()) {
      if (out.state !== "connected") continue;
      if (out.name === portName) return out;
      // Windows sometimes decorates names differently for in/out ports.
      if (out.name && (portName.includes(out.name) || out.name.includes(portName))) best = out;
    }
    return best;
  }

  private rescan(): void {
    if (!this.access) return;
    const seen = new Set<string>();
    for (const input of this.access.inputs.values()) {
      if (input.state !== "connected") continue;
      seen.add(input.id);
      if (!this.attached.has(input.id)) this.attach(input);
    }
    for (const [id, a] of this.attached) {
      if (!seen.has(id) && !a.virtual) this.detach(id, a);
    }
    this.publishControllers();
  }

  /** Re-run port → mapping/driver selection (e.g. after the user claims a keyboard port for Performance Keys). */
  reapplyPorts(): void {
    if (this.access) this.reattachAll();
  }

  private reattachAll(): void {
    for (const [id, a] of [...this.attached]) {
      this.detach(id, a, true);
      this.attach(a.input, a.virtual ? a.output : undefined, a.virtual);
    }
    this.publishControllers();
  }

  private attach(input: MIDIInput, outputOverride?: MIDIOutput | null, virtual?: { origin: string; sysex: boolean }): void {
    const portName = input.name ?? input.id;
    const output = outputOverride !== undefined ? outputOverride : this.findOutput(portName);
    const driver = this.findDriver(portName);
    if (driver) return this.attachDevice(input, output, driver, virtual);
    const mapping = this.findMapping(portName);
    let runtime: MappingRuntime | null = null;
    if (mapping) runtime = this.makeRuntime(mapping, `port:${portName}`, (bytes) => this.sendTo(output, bytes), !!virtual);
    const a: Attached = { input, output, runtime, session: null, driver: null, virtual };
    this.attached.set(input.id, a);
    input.onmidimessage = (e: MIDIMessageEvent) => this.onMessage(a, e);

    const wasKnown = this.known.get(portName);
    this.known.set(portName, {
      portName,
      mappingId: mapping?.id ?? null,
      mappingName: mapping?.name ?? null,
      connected: true,
      hasOutput: !!output,
      driverId: null,
      driverName: null,
      ...(virtual ? { origin: virtual.origin } : {}),
    });
    const label = mapping?.name ?? portName;
    // Soft takeover: on first connection the hardware drives values from where they are now; after a
    // reconnect nothing is trusted (the controls may have moved while unplugged) — every one waits for pickup.
    if (mapping && wasKnown && !wasKnown.connected) this.takeover?.reset(`port:${portName}|`);
    else if (mapping) this.takeover?.prime(this.absoluteTargets(mapping));
    for (const k of [...this.held.keys()]) if (k.startsWith(`port:${portName}|`)) this.held.delete(k);
    if (wasKnown && !wasKnown.connected) this.log.info("controllers", `${label} reconnected`);
    else this.log.info("controllers", `${label} connected${mapping ? ` (mapping: ${mapping.name})` : " (no mapping — monitor only)"}`);
    if (mapping && !output) this.log.warn("controllers", `${label}: no MIDI output port found, LEDs disabled`);
    runtime?.refreshOutputs(true);
  }

  /** A port handled by a device driver: the driver's session gets every message from it. */
  private attachDevice(input: MIDIInput, output: MIDIOutput | null, driver: DeviceDriver, virtual?: { origin: string; sysex: boolean }): void {
    const portName = input.name ?? input.id;
    const wasKnown = this.known.get(portName);
    const a: Attached = { input, output, runtime: null, session: null, driver, virtual };
    const origin = virtual ? { origin: virtual.origin } : {};
    this.attached.set(input.id, a);
    // Listen first: the driver's identity request may be answered immediately.
    input.onmidimessage = (e: MIDIMessageEvent) => this.onMessage(a, e);
    this.known.set(portName, { portName, mappingId: null, mappingName: null, connected: true, hasOutput: !!output, driverId: driver.id, driverName: driver.name, ...origin });
    try {
      a.session = driver.connect({ portName, hasOutput: !!output, sysex: virtual ? virtual.sysex : this.sysex, origin: virtual?.origin, send: (bytes, timestamp) => this.sendTo(output, bytes, timestamp) });
    } catch (err) {
      this.log.error("controllers", `${driver.name}: couldn't start (${String(err)})`);
    }
    this.known.set(portName, { portName, mappingId: null, mappingName: null, connected: true, hasOutput: !!output, driverId: driver.id, driverName: driver.name, ...origin });
    this.log.info("controllers", `${driver.name} ${wasKnown && !wasKnown.connected ? "reconnected" : "connected"} (${portName})`);
  }

  private detach(id: string, a: Attached, silent = false): void {
    a.input.onmidimessage = null;
    this.attached.delete(id);
    // Buttons still held on a vanished port get their release, so nothing momentary sticks
    // (beat roll, hot cue preview, CUE, jog touch/scratch). Releases of toggles are ignored by their handlers.
    const prefix = `port:${a.input.name ?? a.input.id}|`;
    for (const [key, target] of [...this.held]) {
      if (!key.startsWith(prefix)) continue;
      this.held.delete(key);
      this.bus.dispatch({ action: target, value: 0, source: "midi" });
    }
    try {
      a.session?.disconnect();
    } catch (err) {
      this.log.error("controllers", `${a.driver?.name ?? "Device"}: disconnect failed (${String(err)})`);
    }
    if (silent) return;
    const portName = a.input.name ?? a.input.id;
    const info = this.known.get(portName);
    if (info) this.known.set(portName, { ...info, connected: false });
    // Audio is intentionally untouched: playback continues.
    this.log.warn("controllers", `${a.runtime?.mapping.name ?? a.driver?.name ?? portName} disconnected — playback continues`);
  }

  private sendTo(output: MIDIOutput | null, bytes: number[], timestamp?: number): void {
    if (!output || output.state !== "connected") return;
    try {
      if (timestamp !== undefined) output.send(bytes, timestamp);
      else output.send(bytes);
    } catch (err) {
      // Usually the device vanished mid-send (rescan cleans up); anything else is worth one log line per port.
      if (!this.sendErrors.has(output.id)) {
        this.sendErrors.add(output.id);
        this.log.warn("controllers", `${output.name ?? output.id}: MIDI send failed (${String(err)}) — further send errors on this port aren't logged`);
      }
    }
  }

  private onMessage(a: Attached, e: MIDIMessageEvent): void {
    if (!e.data) return;
    const msg = parseMidi(e.data, a.input.id, a.input.name ?? a.input.id, e.timeStamp);
    this.msgTimes.push(performance.now());
    if (this.msgTimes.length > 4000) this.msgTimes.splice(0, 2000);
    let translations: Translation[] = [];
    try {
      if (a.session) a.session.handle(e.data, e.timeStamp);
      else translations = a.runtime ? a.runtime.handle(msg) : [];
    } catch (err) {
      this.log.error("controllers", `${a.driver ? `${a.driver.name} error` : "Mapping error"}: ${String(err)}`);
    }
    // A driver-handled port is never "unmapped" (so it can't also play the Sampler via raw MIDI notes).
    this.emit("monitor", { id: this.monitorId++, message: msg, translations: this.withRouting(translations), mapping: a.runtime?.mapping.name ?? a.driver?.name, driver: a.driver?.name });
  }

  private scheduleLedRefresh(): void {
    // Coalesce bursts of state changes (e.g. a knob sweep) into one diff pass.
    // A microtask (not rAF) so LEDs still update while the window is hidden.
    if (this.ledPending) return;
    this.ledPending = true;
    queueMicrotask(() => {
      this.ledPending = false;
      for (const a of this.attached.values()) a.runtime?.refreshOutputs();
    });
  }
}
