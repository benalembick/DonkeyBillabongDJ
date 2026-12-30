/**
 * Desktop Remote: lighting and Virtual Stage, rendered locally.
 *
 *  RemoteLighting   a READ-ONLY mirror of the master's lighting status, patch and live DMX values. It has no way to arm,
 *                   disarm, blackout, transmit or edit the patch: those methods simply do not exist here.
 *  RemoteStageSync  keeps this computer's own VirtualStage (the same class and 3D viewport the master uses) in step with
 *                   the master's venues. Camera, view, mode, undo history, Listen settings and window layout stay local.
 */
import { Emitter } from "../../core/events";
import { GENERIC_FIXTURES, type FixtureDef, type PatchedFixture } from "../../lighting/fixtures";
import { LASER_FIXTURE_DEFS } from "../../laser/pes";
import type { StageLightingSource, VirtualStage } from "../../lighting/stage/VirtualStage";
import type { LightingConfig } from "../../lighting/LightingService";
import { DistError } from "../contracts";
import type { RemoteLink } from "../live/client";
import { fnv } from "./hash";
import { MAX_STAGE_BYTES, STAGE_CHUNK_BYTES, type LightingStatusWire, type StageMeta } from "./ops";

const unb64 = (s: string): Uint8Array => { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const b64 = (bytes: Uint8Array): string => { let t = ""; for (let i = 0; i < bytes.length; i += 8192) t += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(t); };

export class RemoteLighting extends Emitter<{ config: unknown; status: void; tick: number }> implements StageLightingSource {
  private wire: LightingStatusWire | null = null;
  private frames = new Map<number, Uint8Array>();
  private defsCache: { custom: FixtureDef[]; all: FixtureDef[] } | null = null;
  private offs: (() => void)[] = [];
  readonly engine: StageLightingSource["engine"];
  /** Mirror only. Output is controlled on the master. */
  readonly readOnly = true as const;

  constructor(link: RemoteLink) {
    super();
    this.engine = { compute: (u) => this.frames.get(u) ?? new Uint8Array(512), isBlackout: () => this.wire?.blackout ?? false };
    // Subscribe only once connected and permitted (a role without lighting.view would otherwise hold the link back).
    const attach = () => { if (this.attached || !link.isLive() || !link.service.negotiated()?.caps.includes("lighting.view")) return; this.attached = true; this.subscribe(link); };
    this.offs.push(link.service.onConnection(() => attach())); attach();
  }
  private attached = false;
  private subscribe(link: RemoteLink): void {
    this.offs.push(
      link.service.subscribe<Partial<LightingStatusWire>>("lighting", (u) => { if (u.stale) return; this.wire = u.state && "fixtures" in u.state ? (u.state as LightingStatusWire) : null; this.emit("status", undefined); this.emit("config", this.getConfig()); }),
      link.service.subscribe<Record<string, string>>("dmx", (u) => {
        if (u.stale) return;
        for (const [k, v] of Object.entries(u.state ?? {})) { const n = Number(k.slice(1)); if (Number.isInteger(n) && typeof v === "string") { try { this.frames.set(n, unb64(v)); } catch { /* skip a bad frame */ } } }
        this.emit("tick", performance.now());
      }),
    );
  }
  dispose(): void { this.offs.forEach((o) => o()); this.offs = []; }

  status(): LightingStatusWire | null { return this.wire; }
  isArmed(): boolean { return this.wire?.armed ?? false; }
  getConfig(): LightingConfig {
    const w = this.wire;
    return { version: 1, universes: (w?.universes ?? []).map((_, i) => ({ universe: i })), fixtures: (w?.fixtures ?? []) as PatchedFixture[], master: w?.master ?? 1, exitBehaviour: (w?.exitBehaviour ?? "blackout") } as unknown as LightingConfig;
  }
  get defs(): FixtureDef[] {
    const custom = this.wire?.customDefs ?? [];
    if (this.defsCache?.custom !== custom) this.defsCache = { custom, all: [...GENERIC_FIXTURES, ...LASER_FIXTURE_DEFS, ...custom] };
    return this.defsCache.all;
  }
}

export interface StageSyncState { status: "waiting" | "synced" | "syncing" | "offline" | "unavailable" | "error"; notice: string | null; conflicts: number; lastSyncAt: number | null }
interface Syn { rev: string; local: string }
const SYNC_KEY = "dbdj.remote.stage.sync.v1";

export class RemoteStageSync extends Emitter<{ state: StageSyncState }> {
  private s: StageSyncState = { status: "waiting", notice: null, conflicts: 0, lastSyncAt: null };
  private synced = new Map<string, Syn>();
  private initialised = false;
  private metas: Record<string, StageMeta> | null = null;
  private busy = false; private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private offs: (() => void)[] = [];

  constructor(private link: RemoteLink, private stage: VirtualStage) {
    super();
    try { const raw = JSON.parse(localStorage.getItem(SYNC_KEY) ?? "null") as { initialised?: boolean; items?: Record<string, Syn> } | null; this.initialised = raw?.initialised === true; for (const [k, v] of Object.entries(raw?.items ?? {})) if (v && typeof v.rev === "string" && typeof v.local === "string") this.synced.set(k, v); } catch { /* fresh */ }
    this.offs.push(
      link.service.subscribe<Record<string, StageMeta>>("stage", (u) => { if (u.stale) return; this.metas = u.state ?? {}; this.schedule(50); }),
      link.service.onConnection((c) => { if (c.status === "live") this.schedule(100); else this.set({ status: "offline" }); }),
      stage.on("change", () => this.schedule(700)),
    );
  }
  dispose(): void { this.offs.forEach((o) => o()); this.offs = []; if (this.timer) clearTimeout(this.timer); }
  state(): StageSyncState { return this.s; }
  private set(p: Partial<StageSyncState>): void { this.s = { ...this.s, ...p }; this.emit("state", this.s); }
  private persist(): void { try { localStorage.setItem(SYNC_KEY, JSON.stringify({ initialised: this.initialised, items: Object.fromEntries(this.synced) })); } catch { /* best effort */ } }
  private schedule(ms: number): void { if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = null; void this.run(); }, ms); }
  private localHash(id: string): string | null { const j = this.stage.layoutJson(id); return j === null ? null : fnv(j); }

  /** One reconciliation pass. Idempotent: it only acts on differences between this computer, the master and the last agreed state. */
  async run(): Promise<void> {
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      for (let pass = 0; pass < 4; pass++) {
        this.again = false;
        if (!this.link.isLive()) { this.set({ status: "offline" }); return; }
        // The topic says "something changed"; the list is the authority for what to do (a stale topic must never look like a deletion).
        const list = await this.link.service.query("stage.list", {});
        this.metas = Object.fromEntries(list.items.map(({ id: i, ...m }) => [i, m]));
        const metas = this.metas;
        if (!metas || Object.keys(metas).length === 0) { this.set({ status: this.metas ? "unavailable" : "waiting", notice: this.metas ? "The master does not offer Virtual Stage sync." : null }); return; }
        this.set({ status: "syncing" });
        const changed = await this.pass(metas);
        if (!changed && !this.again) break;
      }
      this.set({ status: "synced", lastSyncAt: Date.now() });
    } catch (e) {
      this.set({ status: "error", notice: e instanceof DistError ? e.message : "Virtual Stage sync failed" });
    } finally { this.busy = false; if (this.again) this.schedule(300); }
  }

  private async pass(metas: Record<string, StageMeta>): Promise<boolean> {
    let acted = false;
    const localIds = this.stage.layoutIds();
    // First connection ever: this computer's remote-mode venues are a mirror of the master, not independent work.
    if (!this.initialised) {
      for (const id of Object.keys(metas)) await this.pull(id);
      for (const id of localIds) if (!(id in metas)) this.stage.remove(id);
      this.initialised = true; this.persist(); return true;
    }
    for (const [id, m] of Object.entries(metas)) {
      const s = this.synced.get(id); const lh = this.localHash(id);
      if (lh === null) { // not here
        if (s) { acted = true; await this.removeOnMaster(id, m.rev, s); } else { acted = true; await this.pull(id); }
        continue;
      }
      if (!s) { // exists on both sides but was never agreed: keep the local one as a copy, then take the master's
        if (lh !== m.rev) { this.conflictCopy(id); }
        acted = true; await this.pull(id); continue;
      }
      if (s.rev !== m.rev) { // the master changed
        if (lh !== s.local) this.conflictCopy(id);
        acted = true; await this.pull(id); continue;
      }
      if (lh !== s.local) { acted = true; await this.push(id, m.rev); }
    }
    for (const id of this.stage.layoutIds()) {
      if (id in metas) continue;
      const s = this.synced.get(id);
      if (s && this.localHash(id) === s.local) { acted = true; this.synced.delete(id); this.stage.remove(id); this.persist(); this.set({ notice: "A venue was removed on the master." }); } // deleted there, untouched here
      else { acted = true; this.synced.delete(id); await this.push(id, null); } // new here (or edited here after the master deleted it)
    }
    return acted;
  }

  private conflictCopy(id: string): void {
    const j = this.stage.layoutJson(id); if (!j) return;
    const l = JSON.parse(j) as { id: string; name: string };
    l.id = `${id}-mine-${Math.random().toString(36).slice(2, 7)}`; l.name = `${String(l.name).slice(0, 60)} (my changes)`;
    this.stage.ingestLayout(l);
    this.set({ conflicts: this.s.conflicts + 1, notice: `"${l.name}" was changed on the master while you edited it. Your version is kept as "${l.name}"; the master's version is shown under the original name.` });
  }

  private async pull(id: string): Promise<void> {
    const svc = this.link.service;
    const info = await svc.query("stage.info", { id });
    if (info.bytes > MAX_STAGE_BYTES) throw new DistError("too-large", "A venue is too large to sync");
    const out = new Uint8Array(info.bytes); let next = 0; let got = 0; let fail: unknown = null;
    const worker = async () => { while (!fail) { const i = next++; if (i >= info.chunks) return; try { const c = unb64((await svc.query("stage.chunk", { id, rev: info.rev, index: i })).b64); out.set(c, i * STAGE_CHUNK_BYTES); got += c.length; } catch (e) { fail = e; } } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (fail) { if (fail instanceof DistError && fail.code === "stale") { this.schedule(100); return; } throw fail; }
    if (got !== info.bytes) throw new DistError("invalid", "A venue download was incomplete");
    let raw: unknown; try { raw = JSON.parse(new TextDecoder().decode(out)); } catch { throw new DistError("invalid", "A venue could not be read"); }
    if (!this.stage.ingestLayout(raw)) throw new DistError("invalid", "A venue could not be read");
    this.synced.set(id, { rev: info.rev, local: this.localHash(id) ?? "" }); this.persist();
  }

  private async push(id: string, baseRev: string | null): Promise<void> {
    const json = this.stage.layoutJson(id); if (!json) return;
    const bytes = new TextEncoder().encode(json);
    if (bytes.length > MAX_STAGE_BYTES) { this.set({ notice: "A venue is too large to send to the master (over 12 MB); it stays on this computer." }); this.synced.set(id, { rev: "", local: fnv(json) }); return; }
    const svc = this.link.service; const chunks = Math.ceil(bytes.length / STAGE_CHUNK_BYTES);
    try {
      const { upload } = await svc.command("stage.putBegin", { id, baseRev, bytes: bytes.length, chunks });
      let next = 0; let fail: unknown = null;
      const worker = async () => { while (!fail) { const i = next++; if (i >= chunks) return; try { await svc.command("stage.putChunk", { upload, index: i, b64: b64(bytes.subarray(i * STAGE_CHUNK_BYTES, (i + 1) * STAGE_CHUNK_BYTES)) }); } catch (e) { fail = e; } } };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (fail) throw fail;
      const r = await svc.command("stage.putCommit", { upload });
      this.synced.set(id, { rev: r.rev, local: fnv(json) }); this.persist();
    } catch (e) {
      if (e instanceof DistError && e.code === "stale") { // the master moved on: refresh and let the next pass make a conflict copy
        const list = await svc.query("stage.list", {}); this.metas = Object.fromEntries(list.items.map(({ id: i, ...m }) => [i, m]));
        const s = this.synced.get(id); this.synced.set(id, { rev: s?.rev ?? "", local: s?.local ?? "" }); this.again = true; return;
      }
      if (e instanceof DistError && e.code === "forbidden") { this.set({ status: "error", notice: "This computer may view the stage but not change the master's venues." }); this.synced.set(id, { rev: this.metas?.[id]?.rev ?? "", local: fnv(json) }); return; }
      throw e;
    }
  }

  private async removeOnMaster(id: string, rev: string, s: Syn): Promise<void> {
    void s;
    const ok = await Promise.resolve(this.link.confirmer("You removed a venue here. Remove it on the master too?"));
    if (!ok) { await this.pull(id); return; } // keep it: bring it back
    try { await this.link.service.command("stage.remove", { id, baseRev: rev }, { confirm: true }); this.synced.delete(id); this.persist(); }
    catch (e) { if (e instanceof DistError && (e.code === "stale" || e.code === "invalid")) { await this.pull(id); this.set({ notice: e.message }); } else throw e; }
  }
}
