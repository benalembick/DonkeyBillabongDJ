/**
 * WP8 master side: who is connected, and who did what (attribution), shared with every connected computer so several
 * desktops can work side by side without surprising each other.
 *
 * Presence is names, roles and timestamps only: never addresses, ports, tokens or certificates. The activity list is the
 * master's command audit, filtered to meaningful actions and bounded; a burst of the same action by the same computer
 * (a fader sweep) is folded into one line. This module is observational: it cannot change any control.
 */
import type { Session } from "../host";
import type { AuditEntry, StateSource, Unsubscribe } from "../service";

export interface PresenceClient { name: string; role: string; kind: string; since: number; lastAt: number; cmds: number }
export interface ActivityEntry { at: number; session: string; who: string; role: string; op: string; ok: boolean; n: number; code?: string }
export interface PresenceState { clients: Record<string, PresenceClient>; activity: ActivityEntry[] }

/** High-rate or plumbing operations that say nothing useful to a human reading "who did what". */
const QUIET = /^(midi\.in|midi\.status|audio\.signal|audio\.status|preview\.(info|chunk)|.*\.(putChunk|chunk|info|list)|import\.(chunk|begin|cancel)|deck\.scratch.*|clock\..*)$/;
export const ACTIVITY_LIMIT = 40;
export const FOLD_MS = 1500;

export class CollabHub {
  private clients = new Map<string, PresenceClient>();
  private activity: ActivityEntry[] = [];
  private r = 1;
  private subs = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private now: () => number = Date.now, private throttleMs = 200) {}

  /** Wire into HostRouter's session hook. A connection counts as present once it has said hello, until it closes. */
  session = (e: { type: "open" | "close"; session: Session }): void => {
    const s = e.session;
    if (e.type === "open") { const t = this.now(); this.clients.set(s.id, { name: s.name.slice(0, 60), role: s.role, kind: s.kind, since: t, lastAt: t, cmds: 0 }); this.changed(true); }
    else if (this.clients.delete(s.id)) this.changed(true);
  };

  /** Wire into the Executor's audit hook (commands only). */
  note = (e: AuditEntry): void => {
    if (e.kind !== "command" || QUIET.test(e.op)) return;
    const c = this.clients.get(e.caller.session);
    if (c) { c.lastAt = e.at; c.cmds++; }
    const last = this.activity[0];
    if (last && last.session === e.caller.session && last.op === e.op && last.ok === e.ok && e.at - last.at < FOLD_MS) { last.n++; last.at = e.at; }
    else { this.activity.unshift({ at: e.at, session: e.caller.session, who: e.caller.name.slice(0, 60), role: e.caller.role, op: e.op, ok: e.ok, n: 1, ...(e.code ? { code: e.code } : {}) }); if (this.activity.length > ACTIVITY_LIMIT) this.activity.length = ACTIVITY_LIMIT; }
    this.changed(false);
  };

  /** Every role with `view` may see who else is connected and what they did. */
  topic(): StateSource<PresenceState> {
    return {
      cap: "view",
      get: () => this.state(),
      rev: () => this.r,
      subscribe: (cb): Unsubscribe => { this.subs.add(cb); return () => { this.subs.delete(cb); }; },
    };
  }
  state(): PresenceState { return { clients: Object.fromEntries([...this.clients].map(([k, v]) => [k, { ...v }])), activity: this.activity.map((a) => ({ ...a })) }; }
  count(): number { return this.clients.size; }
  dispose(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; this.subs.clear(); }

  private changed(now: boolean): void {
    if (now) { if (this.timer) { clearTimeout(this.timer); this.timer = null; } this.fire(); return; }
    if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.fire(); }, this.throttleMs);
  }
  private fire(): void { this.r++; for (const s of [...this.subs]) s(); }
}
