/** Desktop Remote: read-only view of who else is connected and what they did (WP8). */
import { Emitter } from "../../core/events";
import type { RemoteLink } from "../live/client";
import type { ActivityEntry, PresenceClient, PresenceState } from "./hub";

export class RemotePresence extends Emitter<{ change: void }> {
  private st: PresenceState = { clients: {}, activity: [] };
  private stale = true;
  private attached = false;
  private offs: (() => void)[] = [];
  constructor(link: RemoteLink) {
    super();
    const attach = () => { if (this.attached || !link.isLive()) return; this.attached = true; this.offs.push(link.service.subscribe<Partial<PresenceState>>("presence", (u) => { this.stale = u.stale; if (!u.stale && u.state && "clients" in u.state) this.st = { clients: u.state.clients ?? {}, activity: u.state.activity ?? [] }; this.emit("change", undefined); })); };
    this.offs.push(link.service.onConnection(() => attach())); attach();
  }
  clients(): ({ id: string } & PresenceClient)[] { return Object.entries(this.st.clients).map(([id, c]) => ({ id, ...c })).sort((a, b) => a.since - b.since); }
  activity(): ActivityEntry[] { return this.st.activity; }
  isStale(): boolean { return this.stale; }
  dispose(): void { this.offs.forEach((o) => o()); this.offs = []; }
}
