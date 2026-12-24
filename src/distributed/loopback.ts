/**
 * In-process transport pair for tests and development: JSON text frames, strict ordering (like a WebSocket), with
 * optional latency, jitter, frame loss, a one-way blackhole and a bounded host send buffer. It is a SIMULATION:
 * results obtained with it are "simulated network" tests, never physical network measurements.
 */
import type { HostConnection, HostRouter, Session } from "./host";
import type { Timers, Transport } from "./remoteAdapter";

export interface LoopbackOptions {
  latencyMs?: number;
  jitterMs?: number;
  /** 0..1 probability a frame is dropped (simulates a stalled link; real WebSockets do not lose frames in order). */
  lossRate?: number;
  rng?: () => number;
  timers?: Pick<Timers, "setTimeout">;
  /** Host→client frames in flight before send() starts returning false (backpressure). */
  hostBufferLimit?: number;
}

export interface Loopback {
  client: Transport;
  conn: HostConnection;
  /** Cut the link: both sides see a close. */
  sever(reason?: string): void;
  /** Silently drop everything the host sends (client sees a dead but open link). */
  blackholeHost(on: boolean): void;
  stats(): { toHost: number; toClient: number; dropped: number; inFlightToClient: number };
}

export function connectLoopback(router: HostRouter, session: Session, o: LoopbackOptions = {}): Loopback {
  const rng = o.rng ?? Math.random;
  const timers = o.timers ?? { setTimeout: (f: () => void, m: number) => setTimeout(f, m) };
  let clientMsg: (t: string) => void = () => undefined;
  let clientClose: (r: string) => void = () => undefined;
  let open = true;
  let blackhole = false;
  const stat = { toHost: 0, toClient: 0, dropped: 0, inFlightToClient: 0 };
  // Strict ordering: a frame never overtakes an earlier one, even with jitter.
  const lastAt = { toHost: 0, toClient: 0 };
  const deliver = (dir: "toHost" | "toClient", fn: () => void): void => {
    if ((o.lossRate ?? 0) > 0 && rng() < (o.lossRate ?? 0)) { stat.dropped++; return; }
    const base = (o.latencyMs ?? 0) + (o.jitterMs ? rng() * o.jitterMs : 0);
    const at = Math.max(lastAt[dir], base);
    lastAt[dir] = at;
    if (at <= 0) void Promise.resolve().then(fn); else timers.setTimeout(fn, at);
  };

  let conn!: HostConnection;
  const hostSend = (text: string): boolean => {
    if (!open || blackhole) return true;
    stat.toClient++; stat.inFlightToClient++;
    deliver("toClient", () => { stat.inFlightToClient--; if (open) clientMsg(text); if (stat.inFlightToClient === 0 && open) conn.drain(); });
    return stat.inFlightToClient <= (o.hostBufferLimit ?? Infinity);
  };
  conn = router.accept(session, hostSend);

  const client: Transport = {
    send(text) { if (!open) return false; stat.toHost++; deliver("toHost", () => { if (open) conn.receive(text); }); return true; },
    onMessage(cb) { clientMsg = cb; },
    onClose(cb) { clientClose = cb; },
    close() { if (!open) return; open = false; conn.close("client closed"); },
  };
  return {
    client, conn,
    sever(reason = "link severed") { if (!open) return; open = false; conn.close(reason); clientClose(reason); },
    blackholeHost(on) { blackhole = on; },
    stats: () => ({ ...stat }),
  };
}
