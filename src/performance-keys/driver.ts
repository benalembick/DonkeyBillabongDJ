import type { DeviceDriver, DeviceSession, DeviceTransport } from "../controllers/devices";
import type { PerformanceKeys } from "./PerformanceKeys";

/**
 * Claims keyboard ports for Performance Keys through the shared ControllerManager (single owner of Web MIDI, hot-plug
 * and per-port routing). One handler per port, so a keyboard message can never reach the DDJ-SB or Launchpad.
 * Keyboards have no LEDs/SysEx, so the session is purely input.
 */
export class PerformanceKeysDriver implements DeviceDriver {
  readonly id = "performance-keys";
  readonly name = "Performance Keys keyboard";
  constructor(private readonly pk: PerformanceKeys) {}

  matches(portName: string): boolean { return this.pk.claims(portName); }

  connect(transport: DeviceTransport): DeviceSession {
    // The same physical keyboard on this computer and on a Desktop Remote stays two separate devices.
    const id = transport.origin ? `${transport.portName}@${transport.origin}` : transport.portName;
    this.pk.deviceConnected(id, transport.portName);
    return {
      handle: (bytes) => this.pk.input(id, transport.portName, bytes, "hardware"),
      disconnect: () => this.pk.deviceDisconnected(id),
      shutdown: () => this.pk.deviceDisconnected(id),
    };
  }
}
