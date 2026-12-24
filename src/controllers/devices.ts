/**
 * Device drivers: controllers that need more than a declarative mapping (identity handshake, SysEx,
 * RGB LEDs, their own profile engine) — e.g. the Novation Launchpad MK2.
 *
 * ControllerManager stays the single owner of Web MIDI discovery, hot-plug and port routing: when a
 * port matches a driver, the port's input is handed to that driver's session instead of a
 * MappingRuntime. One handler per port, so a message can never be handled twice.
 */

export interface DeviceTransport {
  readonly portName: string;
  readonly hasOutput: boolean;
  /** SysEx was granted by Web MIDI. */
  readonly sysex: boolean;
  /** Where the physical device is: undefined = this computer; otherwise the name of the Desktop Remote it is plugged into (WP6). */
  readonly origin?: string;
  /** Send to the device's output port. `timestamp` (performance.now() ms) schedules the message. */
  send(bytes: number[], timestamp?: number): void;
}

export interface DeviceSession {
  /** One incoming message (raw bytes, Web MIDI timestamp). */
  handle(bytes: ArrayLike<number>, timestamp: number): void;
  /** The port went away (unplugged, or the session is being replaced). Must not touch audio. */
  disconnect(): void;
  /** App closing: turn the device's LEDs off. */
  shutdown(): void;
}

export interface DeviceDriver {
  readonly id: string;
  readonly name: string;
  matches(portName: string): boolean;
  connect(transport: DeviceTransport): DeviceSession;
}
