/**
 * Operation registry: the ONLY way anything becomes callable across the network (and, so that local and remote
 * behave identically, also locally). A definition says what the input must look like, which capability it needs,
 * and its idempotency / confirmation / ordering policy. Handlers are bound separately, host-side only.
 */
import { DistError, OP_RE, isDistCap, isForbiddenCap, isForbiddenOp, type DistCap, type OperationInfo, type Parsed } from "./contracts";

/** Facts the host supplies when resolving per-input rules (for example how many decks exist). */
export interface HostEnv { deckCount: number }

export interface Resolved {
  cap: DistCap;
  confirm?: boolean;
  /** Same key = same logical control: only the newest value matters and older ones may be superseded. */
  coalesceKey?: string;
  /** Press/release pair; the host releases it if the caller disconnects while held. */
  momentary?: boolean;
}

export interface OperationDef<I = unknown> {
  id: string;
  kind: "command" | "query";
  /** Safe to execute twice with the same effect. Non-idempotent commands are never retried by anything. */
  idempotent: boolean;
  /** Static capability, or null when `resolve` decides per input. */
  cap: DistCap | null;
  confirm?: boolean;
  /** Commands only: reject when the caller's `baseRev` is behind the entity's current revision. */
  revisioned?: boolean;
  parse(raw: unknown): Parsed<I>;
  /** Per-input capability / confirm / coalescing. Returning null means "not permitted for this input". */
  resolve?(input: I, env: HostEnv): Resolved | null;
}

export class OperationRegistry {
  private defs = new Map<string, OperationDef<never>>();

  define<I>(def: OperationDef<I>): this {
    if (!OP_RE.test(def.id)) throw new Error(`Invalid operation id "${def.id}"`);
    if (isForbiddenOp(def.id)) throw new Error(`Operation "${def.id}" is in a forbidden namespace (safety, output, ipc, fs, shell)`);
    if (def.cap !== null && (isForbiddenCap(def.cap) || !isDistCap(def.cap))) throw new Error(`Operation "${def.id}" requires an unknown or forbidden capability "${def.cap}"`);
    if (def.cap === null && !def.resolve) throw new Error(`Operation "${def.id}" needs a cap or a resolve()`);
    if (this.defs.has(def.id)) throw new Error(`Operation "${def.id}" is already defined`);
    if (def.kind === "query" && !def.idempotent) throw new Error(`Query "${def.id}" must be idempotent`);
    this.defs.set(def.id, def as unknown as OperationDef<never>);
    return this;
  }

  get(id: string): OperationDef | undefined { return this.defs.get(id) as unknown as OperationDef | undefined; }
  ids(): string[] { return [...this.defs.keys()]; }

  info(): OperationInfo[] {
    return [...this.defs.values()].map((d) => ({ id: d.id, kind: d.kind, idempotent: d.idempotent, confirm: !!d.confirm, dynamicCap: d.cap === null, cap: d.cap }));
  }

  /**
   * Validate and authorise one call. Throws DistError (unknown / invalid / forbidden / confirm). The same function runs
   * for the local adapter (all capabilities, confirmation left to the local UI) and for every remote connection.
   */
  prepare(kind: "command" | "query", op: string, raw: unknown, ctx: { env: HostEnv; caps: ReadonlySet<DistCap>; confirmed: boolean; enforceConfirm: boolean }): { def: OperationDef; input: unknown; resolved: Resolved } {
    const def = this.get(op);
    if (!def || def.kind !== kind) throw new DistError("unknown", `Unknown ${kind} "${op}"`);
    const parsed = def.parse(raw);
    if (!parsed.ok) throw new DistError("invalid", `${op}: ${parsed.reason}`);
    const resolved = def.resolve ? def.resolve(parsed.value, ctx.env) : def.cap ? { cap: def.cap } : null;
    if (!resolved) throw new DistError("forbidden", `${op}: not permitted for this input`);
    if (isForbiddenCap(resolved.cap)) throw new DistError("forbidden", `${op}: capability is never remotely grantable`);
    if (!ctx.caps.has(resolved.cap)) throw new DistError("forbidden", `${op}: requires "${resolved.cap}"`);
    const needsConfirm = def.confirm === true || resolved.confirm === true;
    if (needsConfirm && ctx.enforceConfirm && !ctx.confirmed) throw new DistError("confirm", `${op}: needs explicit confirmation`);
    return { def, input: parsed.value, resolved };
  }
}
