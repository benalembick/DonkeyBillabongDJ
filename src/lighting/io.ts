/**
 * Universe input/output configuration shared by the renderer and the main
 * process. New protocols are added as new OutputKind/InputKind values plus a
 * provider — the DMX engine and the UI don't change.
 */

export type OutputKind = "none" | "artnet" | "sacn" | "usb-pro";
export type InputKind = "none" | "artnet";

export const OUTPUT_LABELS: Record<OutputKind, string> = {
  none: "None",
  artnet: "Art-Net",
  sacn: "sACN / E1.31",
  "usb-pro": "USB DMX (Enttec Pro / Open DMX)",
};
export const INPUT_LABELS: Record<InputKind, string> = { none: "None", artnet: "Art-Net" };

export interface UniverseIo {
  universe: number;
  output: OutputKind;
  input: InputKind;
  artnet: {
    /** Node IP, or a broadcast address (default 255.255.255.255). */
    host: string;
    /** 15-bit Art-Net port-address to send to (default universe − 1). */
    portAddress: number;
    /** Port-address to listen on when Art-Net is the input. */
    inputPortAddress: number;
  };
  sacn: {
    universe: number;
    priority: number;
    /** Optional unicast target; empty = multicast. */
    host?: string;
  };
}

export type LinkState = "disabled" | "connected" | "disconnected" | "sending" | "error" | "unavailable";

/** An Art-Net node as it described itself in its last ArtPollReply. */
export interface ArtNode {
  ip: string;
  name: string;
  online: boolean;
  lastReplyAt: number;
  /** Time from our last poll to its reply. */
  replyMs?: number;
  mac?: string;
  report?: string;
  outputs?: { portAddress: number; active: boolean }[];
}

/** Checks of a node's address that do not rely on Art-Net. Each is run separately and reported by name. */
export interface ReachChecks {
  at: number;
  /** ICMP ping. */
  ping: { ok: boolean; ms: number };
  /** A request for the node's web page. `answered` is true even if the connection was refused: something is there. */
  web: { ok: boolean; answered: boolean; ms: number; status?: number };
  /** Hardware address in this computer's ARP table. It can linger after a device leaves, so it never counts on its own. */
  mac?: string;
}

/** Live Art-Net figures for one universe, measured by the sender. */
export interface NetInfo {
  host: string;
  /** Ping, web page and ARP results. Not set for broadcast. */
  reach?: ReachChecks;
  nodes: ArtNode[];
  sentPerSec: number;
  lastSentAt: number | null;
  sendError?: string;
  receivedPerSec: number;
  receivedFrom?: string;
}

export interface IoStatus {
  output: LinkState;
  input: LinkState;
  detail: string;
  net?: NetInfo;
}

export function defaultIo(universe: number): UniverseIo {
  return {
    universe,
    output: "none",
    input: "none",
    artnet: { host: "255.255.255.255", portAddress: universe - 1, inputPortAddress: universe - 1 },
    sacn: { universe, priority: 100 },
  };
}

/** What happens to the lights when the app closes or an output goes away. */
export type ExitBehaviour = "blackout" | "hold";
