/**
 * Operating modes and what each is allowed to own. This is declarative policy, asserted by tests, that the
 * application factory (and later the mode-switch workflow, WP2) must follow:
 *  - a Desktop Remote never creates a playback engine, opens the library database, or drives physical outputs;
 *  - only the Master accepts clients; Standalone is exactly today's behaviour.
 */
export type OperatingMode = "standalone" | "master" | "remote";
export const OPERATING_MODES: readonly OperatingMode[] = ["standalone", "master", "remote"];
export const isOperatingMode = (s: unknown): s is OperatingMode => typeof s === "string" && (OPERATING_MODES as readonly string[]).includes(s);

export interface ModePolicy {
  /** Creates the Web Audio engine, decks and mixer that make programme audio. */
  ownsPlaybackEngine: boolean;
  /** Opens library.sqlite and runs file IO / tag writing / analysis jobs. */
  ownsLibraryDatabase: boolean;
  /** Drives DMX / laser / any physical output (still subject to every existing local approval and interlock). */
  ownsPhysicalOutput: boolean;
  /** Listens for mobile and desktop clients. */
  acceptsClients: boolean;
  /** Local services come from a LocalAdapter or a RemoteAdapter. */
  serviceAdapter: "local" | "remote";
  /** Local MIDI controllers are read here and routed to whichever adapter is active. */
  readsLocalControllers: boolean;
}

export const MODE_POLICY: Record<OperatingMode, ModePolicy> = {
  standalone: { ownsPlaybackEngine: true, ownsLibraryDatabase: true, ownsPhysicalOutput: true, acceptsClients: false, serviceAdapter: "local", readsLocalControllers: true },
  master: { ownsPlaybackEngine: true, ownsLibraryDatabase: true, ownsPhysicalOutput: true, acceptsClients: true, serviceAdapter: "local", readsLocalControllers: true },
  remote: { ownsPlaybackEngine: false, ownsLibraryDatabase: false, ownsPhysicalOutput: false, acceptsClients: false, serviceAdapter: "remote", readsLocalControllers: true },
};

/** Mode changes are refused while programme audio is playing unless the operator explicitly confirms (WP2 wires the UI). */
export function canSwitchMode(from: OperatingMode, to: OperatingMode, s: { playing: boolean; clients: number; confirmed: boolean }): { ok: true } | { ok: false; reason: string } {
  if (from === to) return { ok: true };
  if (s.playing && !s.confirmed) return { ok: false, reason: "A deck is playing. Confirm to switch mode; playback will stop." };
  if (from === "master" && s.clients > 0 && !s.confirmed) return { ok: false, reason: `${s.clients} remote device(s) are connected and will be disconnected.` };
  return { ok: true };
}
