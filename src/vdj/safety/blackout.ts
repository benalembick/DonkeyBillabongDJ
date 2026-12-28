/**
 * Authoritative VDJ blackout (V1.3D). Pure state machine; visual output only — it has no reference to audio, lighting or laser.
 *
 * Rules enforced here (and tested):
 *  - blackout wins over everything and is idempotent;
 *  - only an explicit operator restore clears it; automatic sources (adaptive quality, recovery, reconnection, scene changes,
 *    safety-policy updates) can never clear it;
 *  - commands carry a monotonically increasing id; a restore with an id lower than the latest blackout is ignored;
 *  - a different session can never clear it;
 *  - loss of control (failsafe) also blacks out, and reconnection does not restore: the operator must restore deliberately.
 */
export type RestoreSource = "operator" | "auto" | "recovery" | "reconnect" | "scene" | "policy";

export interface BlackoutSnapshot {
  active: boolean;
  /** Why it is active. */
  reason: "operator" | "failsafe" | "startup" | "recovery" | null;
  /** Id of the newest blackout-affecting command applied (blackout or restore). */
  lastId: number;
  /** Id of the newest blackout command. A restore must be newer than this. */
  blackoutId: number;
  session: string;
}

export type RestoreResult = { ok: true } | { ok: false; error: "not-operator" | "stale-id" | "wrong-session" | "not-blacked-out" };

export class BlackoutState {
  private s: BlackoutSnapshot;

  /** A new engine starts blacked out ("startup"): nothing is visible until the operator restores. */
  constructor(session: string, startBlack = true) {
    this.s = { active: startBlack, reason: startBlack ? "startup" : null, lastId: 0, blackoutId: 0, session };
  }

  get active(): boolean {
    return this.s.active;
  }

  snapshot(): BlackoutSnapshot {
    return { ...this.s };
  }

  setSession(session: string): void {
    // A new session starts blacked out; the previous session's commands can no longer clear it.
    this.s = { active: true, reason: "startup", lastId: 0, blackoutId: 0, session };
  }

  /** Blackout always succeeds (even for an old id: being black is never wrong) but never moves the id backwards. */
  blackout(id: number, session: string, reason: BlackoutSnapshot["reason"] = "operator"): boolean {
    if (session !== this.s.session) return false;
    this.s.active = true;
    this.s.reason = this.s.reason === "failsafe" && reason === "operator" ? "operator" : reason;
    if (id > this.s.blackoutId) this.s.blackoutId = id;
    if (id > this.s.lastId) this.s.lastId = id;
    return true;
  }

  /** Local failsafe (lost control / unrecoverable state): same effect, no command id. */
  failsafe(reason: "failsafe" | "recovery" = "failsafe"): void {
    this.s.active = true;
    this.s.reason = reason;
    this.s.blackoutId = Math.max(this.s.blackoutId, this.s.lastId);
  }

  restore(id: number, session: string, source: RestoreSource): RestoreResult {
    if (source !== "operator") return { ok: false, error: "not-operator" };
    if (session !== this.s.session) return { ok: false, error: "wrong-session" };
    if (!this.s.active) return { ok: false, error: "not-blacked-out" };
    if (id <= this.s.blackoutId) return { ok: false, error: "stale-id" };
    this.s.active = false;
    this.s.reason = null;
    if (id > this.s.lastId) this.s.lastId = id;
    return { ok: true };
  }
}
