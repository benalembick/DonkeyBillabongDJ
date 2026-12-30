/**
 * Laser Studio service (Phases LS1A + LS1B): profiles (with versioned operator state), verification records, the pattern
 * catalogue and saved virtual previews, on top of the existing DocStore. It sends nothing anywhere: physical output
 * is decided by LaserOutputPolicy inside LightingService, and nothing in this service writes DMX.
 */
import { Emitter } from "../core/events";
import type { DocStore } from "../setstudio/DocStore";
import type { LightingService } from "../lighting/LightingService";
import type { Eligibility, LaserFixtureStatus } from "./policy";
import { LaserLiveDriver } from "./liveOutput";
import { CAPABILITY_IDS, STATUS_RANK, type CapabilityId, type CapabilityStatus } from "./capability";
import { BUILTIN_LASER_PROFILES, DEFAULT_LASER_PROFILE_ID, builtinProfile } from "./pes";
import { effectiveProfile, emptyProfileState, migrateProfileState, profileRef, sameProfileRevision, statusChangeError, type LaserFixtureProfile, type LaserProfileState, type LaserVariant } from "./profile";
import { emptyVerification, evaluateEligibility, redactVerification, migrateVerification, type EvidenceRef, type LaserVerificationRecord } from "./verification";
import {
  emptyCatalogue,
  emptyMeta,
  SHAPE_CAPTURE_LIMIT,
  type LaserPath,
  type ShapeCapture,
  fixturePatternEntries,
  migrateCatalogue,
  VIRTUAL_CATALOGUE_ID,
  virtualPatternEntries,
  viewOf,
  VIRTUAL_DEFS,
  type ObservedPattern,
  type PatternCatalogueDoc,
  type PatternEntry,
  type PatternMeta,
  type PatternView,
} from "./patterns";
import { migratePreview, sanitiseTransform, type PreviewAccuracy, type PreviewTransform, type SavedPreview } from "./preview";

export const BUNDLE_FORMAT = "dbdj-laser-studio";
export const BUNDLE_SCHEMA = 1;
const HISTORY_LIMIT = 100;

export interface LaserStores {
  profiles: DocStore<LaserProfileState>;
  patterns: DocStore<PatternCatalogueDoc>;
  verify: DocStore<LaserVerificationRecord>;
  previews: DocStore<SavedPreview>;
}

export type ConnectionStage = "interface-disconnected" | "interface-connected" | "fixture-configured" | "profile-provisional" | "profile-verified" | "output-restricted" | "authorisation-required" | "output-authorised" | "output-fault";

export interface HardwareRow {
  fixtureId: string;
  name: string;
  universe: number;
  address: number;
  channelCount: number;
  profileId: string | null;
  profileName: string;
  profileStatus: "provisional" | "verified" | "none";
  interface: string;
  interfaceDetail: string;
  stage: ConnectionStage;
  gate: LaserFixtureStatus | null;
  conflicts: string[];
}

export interface HardwareOverview {
  universes: { universe: number; output: string; status: string; detail: string }[];
  fixtures: HardwareRow[];
  armed: boolean;
  emissionSupported: boolean;
  blockedCount: number;
}

type UndoEntry = { id: string; before: PatternCatalogueDoc | null; after: PatternCatalogueDoc };

export class LaserStudio extends Emitter<{ change: void }> {
  private selected = DEFAULT_LASER_PROFILE_ID;
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(private readonly opts: { lighting: LightingService; stores: LaserStores; now?: () => number; id?: () => string; onError?: (e: unknown) => void }) {
    super();
    this.now = opts.now ?? (() => Date.now());
    this.newId = opts.id ?? (() => `${this.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`);
    const bump = () => this.emit("change", undefined);
    opts.lighting.on("config", bump);
    opts.lighting.on("status", bump);
    opts.lighting.laser.onChange(bump);
    for (const st of Object.values(opts.stores)) (st as DocStore<{ id: string; updatedAt: number }>).on("change", bump);
  }

  async load(): Promise<void> {
    await Promise.all(Object.values(this.opts.stores).map((s) => (s as DocStore<{ id: string; updatedAt: number }>).load()));
    this.pushEligibility();
    this.emit("change", undefined);
  }

  // ───────────── profiles ─────────────

  /** Live DMX driver for the patched laser fixtures (operator-managed; goes through the one DMX engine). */
  private live: LaserLiveDriver | null = null;
  liveDriver(): LaserLiveDriver {
    if (!this.live) {
      this.live = new LaserLiveDriver(this.opts.lighting);
      this.live.setLibrary({ resolve: (profileId, ref) => this.resolveLive(profileId, ref) });
    }
    return this.live;
  }

  /** Which of the operator's taught slots an effect's pattern reference means, with the DMX values learned for it. */
  resolveLive(profileId: string, ref: string | null): { slot: number; pattern?: number; size?: number } | "unmapped" | null {
    if (!ref) return null;
    const prof = this.profile(profileId);
    let v: PatternView | undefined;
    if (ref.startsWith("virtual/")) {
      v = this.views(profileId).find((x) => x.entry.source === "fixture" && x.meta.standIn.includes(ref));
      if (!v) return "unmapped";
    } else {
      const m = /#(\d+)$/.exec(ref);
      if (!m) return null;
      const slot = parseInt(m[1], 10);
      v = this.views(profileId).find((x) => x.entry.source === "fixture" && x.entry.id.endsWith(`#${slot}`));
      if (!v) return { slot };
    }
    const slot = Number(/#(\d+)$/.exec(v.entry.id)?.[1] ?? 1);
    const base = v.meta.shapes.find((c) => c.baseline);
    const pOff = prof?.mode.channels.find((c) => c.role === "pattern")?.offset;
    const sOff = prof?.mode.channels.find((c) => c.role === "size")?.offset;
    return { slot, pattern: base && pOff ? base.dmx[pOff - 1] : undefined, size: base && sOff ? base.dmx[sOff - 1] : undefined };
  }

  /** Built-in shape → the slot chosen as the laser's version of it (null when none). */
  standInSlot(profileId: string, virtualId: string): PatternView | null {
    return this.views(profileId).find((x) => x.entry.source === "fixture" && x.meta.standIn.includes(virtualId)) ?? null;
  }

  /** Choose which taught slot stands in for a built-in shape on the real laser (one slot per shape). */
  setStandIn(profileId: string, virtualId: string, slotId: string | null): void {
    this.editCatalogue(profileId, (d) => {
      for (const e of this.entries(profileId)) {
        if (e.source !== "fixture") continue;
        const cur = d.meta[e.id] ?? emptyMeta(e.id);
        const has = cur.standIn.includes(virtualId);
        const want = e.id === slotId;
        if (has === want) continue;
        d.meta[e.id] = { ...cur, standIn: want ? [...cur.standIn, virtualId] : cur.standIn.filter((x) => x !== virtualId), updatedAt: this.now() };
      }
    });
  }

  /** The best line shape known for a pattern reference: a taught slot's traced photo, else null. */
  tracedShape(profileId: string, ref: string): LaserPath[] | null {
    const v = ref.startsWith("virtual/") ? this.standInSlot(profileId, ref) : this.views(profileId).find((x) => x.entry.id === ref);
    const c = v?.meta.shapes.find((s) => s.baseline && s.paths) ?? v?.meta.shapes.find((s) => s.paths);
    return c?.paths ?? null;
  }

  /** Can Laser Studio drive the patched lasers right now? `problems` is empty when it can. */
  outputStatus(): { ready: boolean; problems: string[]; lasers: number } {
    const hw = this.hardware();
    const lg = this.opts.lighting;
    const problems: string[] = [];
    if (hw.fixtures.length === 0) problems.push("No laser fixture is patched — add a PES Motoreight laser under Lighting → Fixtures & Patch.");
    if (!hw.armed) problems.push("Lighting output is not armed — press Arm output.");
    const outs = hw.universes.filter((u) => u.output !== "none" && u.status !== "disabled");
    if (outs.length === 0) problems.push("No DMX output is configured — set one up under Lighting → Fixtures & Patch → Inputs & Outputs.");
    for (const u of outs) if (["error", "disconnected", "unavailable"].includes(u.status)) problems.push(`Universe ${u.universe} output is ${u.status}${u.detail ? ` — ${u.detail}` : ""}.`);
    if (lg.engine.isBlackout()) problems.push("Blackout is active — release it to output.");
    if (!lg.laser.emissionSupported) problems.push("The laser output path is disabled in this build.");
    return { ready: problems.length === 0, problems, lasers: hw.fixtures.length };
  }

  profiles(): LaserFixtureProfile[] {
    return BUILTIN_LASER_PROFILES.map((b) => effectiveProfile(b, this.opts.stores.profiles.get(b.id)));
  }

  profile(id: string): LaserFixtureProfile | null {
    const b = builtinProfile(id);
    return b ? effectiveProfile(b, this.opts.stores.profiles.get(id)) : null;
  }

  selectedProfileId(): string {
    return this.selected;
  }

  selectProfile(id: string): void {
    if (!builtinProfile(id) || id === this.selected) return;
    this.selected = id;
    this.emit("change", undefined);
  }

  selectedProfile(): LaserFixtureProfile {
    return this.profile(this.selected) ?? effectiveProfile(BUILTIN_LASER_PROFILES[0], undefined);
  }

  private stateFor(id: string): LaserProfileState {
    const b = builtinProfile(id)!;
    const cur = this.opts.stores.profiles.get(id);
    if (!cur) return emptyProfileState(b, this.now());
    // A newer built-in revision resets nothing silently: keep the operator's state but note the base change.
    return cur.baseRevision === b.baseRevision ? cur : { ...cur, baseRevision: b.baseRevision, stateRevision: cur.stateRevision + 1, history: [...cur.history, { stateRevision: cur.stateRevision + 1, at: this.now(), summary: `Built-in profile data updated to revision ${b.baseRevision}` }].slice(-50) };
  }

  private commitState(id: string, mutate: (s: LaserProfileState) => void, summary: string): void {
    const s = structuredClone(this.stateFor(id));
    mutate(s);
    s.stateRevision += 1;
    s.updatedAt = this.now();
    s.history = [...s.history, { stateRevision: s.stateRevision, at: s.updatedAt, summary }].slice(-50);
    this.opts.stores.profiles.save(s);
    this.pushEligibility();
  }

  setVariant(profileId: string, variant: LaserVariant["id"]): string | null {
    const b = builtinProfile(profileId);
    if (!b) return "Unknown profile";
    if (!b.variants.some((v) => v.id === variant)) return "That variant is not defined for this profile";
    this.commitState(profileId, (s) => (s.selectedVariant = variant), `Variant set to ${variant}`);
    return null;
  }

  /** Change a capability's status. Raising to "verified" needs evidence ids; lowering is always allowed. */
  setCapabilityStatus(profileId: string, cap: CapabilityId, status: CapabilityStatus, note = "", evidence: string[] = []): string | null {
    const p = this.profile(profileId);
    if (!p) return "Unknown profile";
    const c = p.capabilities.find((x) => x.id === cap);
    if (!c) return "Unknown capability";
    if (status === c.status && note === (c.note ?? "")) return null;
    const err = statusChangeError(c.status, status, evidence);
    if (err) return err;
    if (status === "verified") {
      const rec = this.verification(profileId);
      const known = new Set([...(rec?.hardware.photos ?? []), ...(rec?.hardware.documentation ?? [])].map((e) => e.id));
      if (rec?.assessment.documentRef) known.add(rec.assessment.documentRef.id);
      if (!evidence.some((e) => known.has(e) || Object.values(rec?.capabilityObservations ?? {}).some((o) => o?.evidenceIds.includes(e)))) return "Evidence ids must refer to evidence recorded in this profile's verification record";
    }
    this.commitState(profileId, (s) => (s.capabilityStatus[cap] = { status, ...(note ? { note } : {}), ...(evidence.length ? { evidence } : {}) }), `${cap}: ${c.status} → ${status}${note ? ` (${note.slice(0, 60)})` : ""}`);
    return null;
  }

  /** Where a status sits on the ladder — UI helper to offer only sensible choices. */
  static statusRank = STATUS_RANK;

  // ───────────── verification ─────────────

  verification(profileId: string): LaserVerificationRecord | null {
    return this.opts.stores.verify.get(`verify:${profileId}`) ?? null;
  }

  /** Create or update the profile's record. Saving re-stamps it with the current profile revision (the operator reviewed it). */
  saveVerification(profileId: string, edit: (r: LaserVerificationRecord) => void): LaserVerificationRecord | null {
    const p = this.profile(profileId);
    if (!p) return null;
    const cur = this.verification(profileId);
    const rec = structuredClone(cur ?? emptyVerification(p, `verify:${profileId}`, this.now()));
    edit(rec);
    rec.id = `verify:${profileId}`;
    rec.profileId = profileId;
    rec.profileRef = profileRef(p);
    rec.imported = false;
    rec.updatedAt = this.now();
    rec.schema = 1;
    this.opts.stores.verify.save(migrateVerification(rec));
    this.pushEligibility();
    return rec;
  }

  addEvidence(profileId: string, where: "photos" | "documentation", e: { kind: EvidenceRef["kind"]; label: string; ref: string }): EvidenceRef {
    const ev: EvidenceRef = { id: `ev-${this.newId()}`, kind: e.kind, label: e.label.slice(0, 200), ref: e.ref.replace(/^.*[\\/]/, "").slice(0, 200), addedAt: this.now() };
    this.saveVerification(profileId, (r) => r.hardware[where].push(ev));
    return ev;
  }

  eligibility(profileId: string): Eligibility {
    const p = this.profile(profileId);
    return p ? evaluateEligibility(p, this.verification(profileId)) : { eligible: false, missing: ["Unknown profile"] };
  }

  private pushEligibility(): void {
    for (const p of this.profiles()) this.opts.lighting.laser.setEligibility(p.id, this.eligibility(p.id));
  }

  // ───────────── hardware overview (connectivity & diagnostics) ─────────────

  hardware(): HardwareOverview {
    const l = this.opts.lighting;
    const cfg = l.getConfig();
    const gate = l.laser;
    const rows: HardwareRow[] = [];
    for (const f of cfg.fixtures) {
      const st = gate.statusOf(f.id);
      if (!st) continue;
      const prof = f.defId ? this.profile(f.defId) : null;
      const io = l.statusOf(f.universe);
      const conflicts = cfg.fixtures.filter((o) => o.id !== f.id && o.universe === f.universe && o.address < f.address + f.channelCount && f.address < o.address + o.channelCount).map((o) => o.name);
      const interfaceOk = io.output === "connected" || io.output === "sending";
      const stage: ConnectionStage = io.output === "error" ? "output-fault" : !interfaceOk ? "interface-disconnected" : st.stage === "authorised" ? "output-authorised" : st.stage === "authorisation-required" ? "authorisation-required" : st.stage === "restricted" ? "output-restricted" : prof?.status === "verified" ? "profile-verified" : st.stage === "no-profile" ? "fixture-configured" : "profile-provisional";
      rows.push({ fixtureId: f.id, name: f.name, universe: f.universe, address: f.address, channelCount: f.channelCount, profileId: prof?.id ?? null, profileName: prof ? `${prof.model} — ${prof.mode.name}` : "No Laser Studio profile", profileStatus: prof ? prof.status : "none", interface: io.output, interfaceDetail: io.detail, stage, gate: st, conflicts });
    }
    return {
      universes: cfg.universes.map((u) => ({ universe: u.universe, output: u.output, status: l.statusOf(u.universe).output, detail: l.statusOf(u.universe).detail })),
      fixtures: rows,
      armed: l.isArmed(),
      emissionSupported: gate.emissionSupported,
      blockedCount: gate.blockedCount,
    };
  }

  // ───────────── pattern catalogue ─────────────

  catalogueId(profileId: string | null): string {
    return profileId ?? VIRTUAL_CATALOGUE_ID;
  }

  entries(catalogue: string): PatternEntry[] {
    if (catalogue === VIRTUAL_CATALOGUE_ID) return virtualPatternEntries();
    const p = this.profile(catalogue);
    return p ? fixturePatternEntries(p) : [];
  }

  views(catalogue: string): PatternView[] {
    const doc = this.opts.stores.patterns.get(catalogue);
    return this.entries(catalogue).map((e) => {
      const base = viewOf(e, doc?.meta[e.id]);
      if (e.source === "virtual" && !doc?.meta[e.id]?.visual.length) {
        const d = VIRTUAL_DEFS.find((v) => `virtual/${v.id}` === e.id);
        if (d) base.meta = { ...base.meta, visual: d.visual };
      }
      return base;
    });
  }

  recent(catalogue: string): string[] {
    return this.opts.stores.patterns.get(catalogue)?.recent ?? [];
  }

  private editCatalogue(catalogue: string, mutate: (d: PatternCatalogueDoc) => void, record = true): void {
    const before = this.opts.stores.patterns.get(catalogue) ?? null;
    const d = structuredClone(before ?? emptyCatalogue(catalogue, this.now()));
    mutate(d);
    d.updatedAt = this.now();
    if (record) {
      this.undoStack.push({ id: catalogue, before: before ? structuredClone(before) : null, after: structuredClone(d) });
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
      this.redoStack = [];
    }
    this.opts.stores.patterns.save(d);
  }

  /** Edit pattern metadata. Identity (id, source, slot) is never editable. */
  updateMeta(catalogue: string, patternId: string, patch: Partial<Pick<PatternMeta, "name" | "description" | "category" | "tags" | "favourite" | "notes" | "visual" | "associations" | "thumbnail">>): void {
    if (!this.entries(catalogue).some((e) => e.id === patternId)) return;
    this.editCatalogue(catalogue, (d) => {
      const cur = d.meta[patternId] ?? emptyMeta(patternId);
      const next = { ...cur, ...patch, id: patternId, updatedAt: this.now() };
      d.meta[patternId] = { ...next, name: next.name.slice(0, 80), description: next.description.slice(0, 1000), notes: next.notes.slice(0, 4000), tags: [...new Set(next.tags.map((t) => t.trim().slice(0, 30)).filter(Boolean))].slice(0, 20) };
    });
  }

  toggleFavourite(catalogue: string, patternId: string): void {
    const cur = this.opts.stores.patterns.get(catalogue)?.meta[patternId];
    this.updateMeta(catalogue, patternId, { favourite: !cur?.favourite });
  }

  /** Recently viewed (not an undoable edit). */
  markViewed(catalogue: string, patternId: string): void {
    this.editCatalogue(catalogue, (d) => {
      d.recent = [patternId, ...d.recent.filter((x) => x !== patternId)].slice(0, 24);
      const m = d.meta[patternId] ?? emptyMeta(patternId);
      d.meta[patternId] = { ...m, lastViewedAt: this.now() };
    }, false);
  }

  /** Shape Lab: store a captured setup. A baseline capture replaces the previous baseline; the list is capped (oldest dropped). */
  addShapeCapture(catalogue: string, patternId: string, cap: Omit<ShapeCapture, "id" | "at">): void {
    this.editCatalogue(catalogue, (d) => {
      const cur = d.meta[patternId] ?? emptyMeta(patternId);
      const rest = cap.baseline ? cur.shapes.filter((c) => !c.baseline) : cur.shapes;
      const next: ShapeCapture = { ...cap, id: `cap-${this.now().toString(36)}-${rest.length}`, at: this.now(), label: cap.label.slice(0, 80), note: cap.note.slice(0, 1000), dmx: cap.dmx.slice(0, 16) };
      d.meta[patternId] = { ...cur, shapes: [...rest, next].slice(-SHAPE_CAPTURE_LIMIT), updatedAt: this.now() };
    });
  }

  /** Edit a saved look (label, note, settings, photo, traced shape). */
  updateShapeCapture(catalogue: string, patternId: string, captureId: string, patch: Partial<Pick<ShapeCapture, "label" | "note" | "dmx" | "image" | "paths">>): void {
    this.editCatalogue(catalogue, (d) => {
      const cur = d.meta[patternId];
      if (!cur) return;
      d.meta[patternId] = { ...cur, shapes: cur.shapes.map((c) => (c.id === captureId ? { ...c, ...patch, label: (patch.label ?? c.label).slice(0, 80), note: (patch.note ?? c.note).slice(0, 1000), dmx: (patch.dmx ?? c.dmx).slice(0, 16) } : c)), updatedAt: this.now() };
    });
  }

  removeShapeCapture(catalogue: string, patternId: string, captureId: string): void {
    this.editCatalogue(catalogue, (d) => {
      const cur = d.meta[patternId];
      if (cur) d.meta[patternId] = { ...cur, shapes: cur.shapes.filter((c) => c.id !== captureId), updatedAt: this.now() };
    });
  }

  /** Record what an operator observed for a fixture slot during separately authorised verification. No emission happens here. */
  recordObservation(catalogue: string, patternId: string, obs: Omit<ObservedPattern, "status"> & { status?: ObservedPattern["status"] }, evidence?: EvidenceRef): string | null {
    const e = this.entries(catalogue).find((x) => x.id === patternId);
    if (!e || e.source !== "fixture") return "Only fixture pattern slots can have observations";
    const status = obs.status === "verified" ? "verified" : "observed";
    if (status === "verified" && (!obs.mappingEvidence?.trim() || !obs.verifiedOn)) return "A verified pattern needs mapping evidence and a verification date — save it as an observation otherwise";
    this.editCatalogue(catalogue, (d) => {
      const cur = d.meta[patternId] ?? emptyMeta(patternId);
      d.meta[patternId] = { ...cur, observed: { ...obs, status, identity: obs.identity.slice(0, 200), characteristics: obs.characteristics.slice(0, 1000), supportedTransforms: obs.supportedTransforms.slice(0, 500), limitations: obs.limitations.slice(0, 1000), verifiedId: (obs.verifiedId ?? "").slice(0, 80), geometryCategory: (obs.geometryCategory ?? "").slice(0, 60), variants: (obs.variants ?? "").slice(0, 200), mappingEvidence: (obs.mappingEvidence ?? "").slice(0, 1000), referencePhoto: (obs.referencePhoto ?? "").replace(/^.*[\\/]/, "").slice(0, 200), verificationNotes: (obs.verificationNotes ?? "").slice(0, 1000), virtualApproximation: obs.virtualApproximation && VIRTUAL_DEFS.some((d) => `virtual/${d.id}` === obs.virtualApproximation) ? obs.virtualApproximation : null }, evidence: evidence ? [...cur.evidence, evidence].slice(-30) : cur.evidence, updatedAt: this.now() };
    });
    return null;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  canRedo(): boolean {
    return this.redoStack.length > 0;
  }
  undo(): void {
    const e = this.undoStack.pop();
    if (!e) return;
    this.redoStack.push(e);
    this.restore(e.id, e.before);
  }
  redo(): void {
    const e = this.redoStack.pop();
    if (!e) return;
    this.undoStack.push(e);
    this.restore(e.id, e.after);
  }
  private restore(id: string, doc: PatternCatalogueDoc | null): void {
    this.opts.stores.patterns.save(doc ? structuredClone(doc) : emptyCatalogue(id, this.now()));
  }

  // ───────────── saved previews ─────────────

  previews(): SavedPreview[] {
    return this.opts.stores.previews.all();
  }

  savePreview(p: { name: string; patternId: string; profileId: string | null; transform: PreviewTransform; accuracy: PreviewAccuracy; id?: string }): SavedPreview {
    const prof = p.profileId ? this.profile(p.profileId) : null;
    const old = p.id ? this.opts.stores.previews.get(p.id) : undefined;
    const rec: SavedPreview = { id: p.id ?? `pv-${this.newId()}`, schema: 1, createdAt: old?.createdAt ?? this.now(), updatedAt: this.now(), name: p.name.slice(0, 80) || "Untitled preview", patternId: p.patternId, profileRef: prof ? profileRef(prof) : null, transform: sanitiseTransform(p.transform), accuracy: p.accuracy };
    this.opts.stores.previews.save(rec);
    return rec;
  }

  deletePreview(id: string): Promise<void> {
    return this.opts.stores.previews.remove(id);
  }

  /** What is wrong with a saved preview's references (missing profile / pattern, changed revision). */
  previewStatus(p: SavedPreview): { ok: boolean; problems: string[] } {
    const problems: string[] = [];
    const [profileId] = p.patternId.split("#");
    if (p.patternId.startsWith("virtual/")) {
      if (!VIRTUAL_DEFS.some((d) => `virtual/${d.id}` === p.patternId)) problems.push("This virtual pattern no longer exists");
    } else {
      const prof = this.profile(profileId);
      if (!prof) problems.push("The fixture profile for this preview is missing");
      else {
        if (!this.entries(prof.id).some((e) => e.id === p.patternId)) problems.push("The pattern slot no longer exists in this profile");
        if (p.profileRef && !sameProfileRevision(p.profileRef, profileRef(prof))) problems.push(`Saved against profile revision ${p.profileRef.baseRevision}.${p.profileRef.stateRevision}; now ${prof.baseRevision}.${prof.stateRevision}`);
      }
    }
    return { ok: problems.length === 0, problems };
  }

  // ───────────── import / export ─────────────

  /** A shareable bundle: profile state, catalogues, previews and verification records (file names only; no operator identity). */
  exportBundle(): string {
    const st = this.opts.stores;
    return JSON.stringify({
      format: BUNDLE_FORMAT,
      schema: BUNDLE_SCHEMA,
      exportedAt: new Date(this.now()).toISOString(),
      profileStates: st.profiles.all(),
      catalogues: st.patterns.all(),
      previews: st.previews.all(),
      verification: st.verify.all().map(redactVerification),
    }, null, 1);
  }

  /**
   * Import a bundle. It can never raise trust: capability statuses above "provisional" are downgraded, verification
   * records are marked imported (and never count toward eligibility), and existing local pattern metadata wins.
   */
  importBundle(text: string): { ok: boolean; error?: string; profiles: number; catalogues: number; previews: number; verification: number; downgraded: number } {
    const rep = { ok: false, profiles: 0, catalogues: 0, previews: 0, verification: 0, downgraded: 0 } as { ok: boolean; error?: string; profiles: number; catalogues: number; previews: number; verification: number; downgraded: number };
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(text);
    } catch {
      return { ...rep, error: "Not a valid file" };
    }
    if (raw.format !== BUNDLE_FORMAT) return { ...rep, error: "Not a Laser Studio bundle" };
    if (typeof raw.schema !== "number" || raw.schema > BUNDLE_SCHEMA) return { ...rep, error: "Made by a newer version" };
    const arr = (v: unknown) => (Array.isArray(v) ? v.slice(0, 500) : []);
    for (const p of arr(raw.profileStates)) {
      try {
        const s = (p as { id?: string }).id && builtinProfile((p as { id: string }).id) ? this.safeProfileState(p) : null;
        if (!s) continue;
        for (const [k, v] of Object.entries(s.capabilityStatus)) if (v && STATUS_RANK[v.status] > STATUS_RANK.provisional) { s.capabilityStatus[k as CapabilityId] = { ...v, status: "provisional", note: `${v.note ?? ""} (imported — re-verify locally)`.trim() }; rep.downgraded++; }
        const local = this.opts.stores.profiles.get(s.id);
        if (!local) { this.opts.stores.profiles.save(s); rep.profiles++; }
      } catch (e) { this.opts.onError?.(e); }
    }
    for (const c of arr(raw.catalogues)) {
      try {
        const d = migrateCatalogue(c);
        const local = this.opts.stores.patterns.get(d.id);
        const merged = local ? { ...d, meta: { ...d.meta, ...local.meta }, recent: local.recent } : d;
        this.opts.stores.patterns.save(merged);
        rep.catalogues++;
      } catch (e) { this.opts.onError?.(e); }
    }
    for (const p of arr(raw.previews)) {
      try { if (!this.opts.stores.previews.get((p as { id?: string }).id ?? "")) { this.opts.stores.previews.save(migratePreview(p)); rep.previews++; } } catch (e) { this.opts.onError?.(e); }
    }
    for (const v of arr(raw.verification)) {
      try {
        const rec = migrateVerification(v);
        if (!this.opts.stores.verify.get(rec.id)) { this.opts.stores.verify.save({ ...rec, imported: true, operator: "" }); rep.verification++; }
      } catch (e) { this.opts.onError?.(e); }
    }
    this.pushEligibility();
    return { ...rep, ok: true };
  }

  private safeProfileState(p: unknown): LaserProfileState | null {
    try {
      return migrateProfileState(p);
    } catch {
      return null;
    }
  }

  allCapabilityIds(): readonly CapabilityId[] {
    return CAPABILITY_IDS;
  }
}
