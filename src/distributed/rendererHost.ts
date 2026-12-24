/**
 * Renderer half of the Master endpoint. The network, TLS and authentication live in the main process; the engine,
 * stores and the HostRouter live here (the renderer is the authority). Authenticated connections arrive as relay
 * events, are accepted by the router with the role-derived capabilities main attached, and answer through the bridge.
 */
import { isDistCap, type DistCap } from "./contracts";
import type { HostRelayEvent } from "./bridge";
import type { HostConnection, HostRouter } from "./host";

export interface RelayBridge {
  relayReady(): void;
  relayOut(connId: string, text: string): void;
  relayClosed(connId: string): void;
  onRelay(cb: (e: HostRelayEvent) => void): () => void;
}

export class HostRelay {
  private conns = new Map<string, HostConnection>();
  private off: (() => void) | null = null;
  constructor(private router: HostRouter, private bridge: RelayBridge) {}

  start(): void {
    this.off = this.bridge.onRelay((e) => this.on(e));
    this.bridge.relayReady();
  }
  dispose(): void { this.off?.(); this.off = null; this.router.closeAll("master shutting down"); this.conns.clear(); }
  count(): number { return this.conns.size; }

  private on(e: HostRelayEvent): void {
    switch (e.t) {
      case "open": {
        const caps = new Set<DistCap>(e.session.caps.filter(isDistCap));
        const c = this.router.accept({ id: e.session.id, name: e.session.name, role: e.session.role, kind: "desktop", caps }, (text) => { this.bridge.relayOut(e.connId, text); return true; });
        this.conns.set(e.connId, c);
        return;
      }
      case "frame": this.conns.get(e.connId)?.receive(e.text); return;
      case "drain": this.conns.get(e.connId)?.drain(); return;
      case "close": { const c = this.conns.get(e.connId); this.conns.delete(e.connId); c?.close("closed by transport"); return; }
    }
  }
}
