/**
 * Fixture verification records (Phase LS1A). An operator-led, evidence-first log of what is actually known about a
 * laser: manufacturer documentation, hardware photographs, the label's classification and warnings, the independent
 * assessment's reference and restrictions, protective measures, and which capabilities / ambiguities have been
 * resolved. It can be completed WITHOUT any emission. Nothing here sends anything or enables anything by itself:
 * `evaluateEligibility` only reports what is still missing, and the output policy has the final say.
 *
 * Emission-dependent observations (e.g. "pattern 7 looks like a star") are a separate, deliberately authorised
 * activity under the assessment's conditions; this module only records the outcome — there is no automatic sweep,
 * pattern enumeration or raw-channel experiment anywhere in Laser Studio.
 */
import { CAPABILITY_IDS, type CapabilityId, type CapabilityStatus } from "./capability";
import type { LaserFixtureProfile, ProfileRef } from "./profile";
import type { Eligibility } from "./policy";

export const VERIFICATION_SCHEMA = 1;

export type EvidenceKind = "photo" | "manual" | "report" | "label" | "note";
export interface EvidenceRef {
  id: string;
  kind: EvidenceKind;
  label: string;
  /** A file NAME or a description — never a full path (records are exported and shared). */
  ref: string;
  addedAt: number;
}

export interface LaserVerificationRecord {
  id: string;
  schema: typeof VERIFICATION_SCHEMA;
  updatedAt: number;
  profileId: string;
  /** The profile revision this record was made against; a changed profile makes the record stale. */
  profileRef: ProfileRef | null;
  variant: string;
  manufacturer: string;
  model: string;
  hardware: {
    photos: EvidenceRef[];
    documentation: EvidenceRef[];
    classification: string;
    warningLabelText: string;
    dmxChannelCount: number | null;
    opticalConfiguration: string;
    supportedColours: string;
    /** LS1C hardware identity (all optional operator-entered facts; nothing is assumed). */
    serial: string;
    firmware: string;
    /** Optical head count as READ OFF THE FIXTURE — null until recorded. Never assumed from the manual's footer. */
    headCount: number | null;
    /** Which colours the operator confirmed are independently controllable (free text; never assumed). */
    controllableColours: string;
  };
  assessment: {
    reference: string;
    assessor: string;
    date: string;
    /** The restrictions / conditions exactly as stated by the assessment. */
    restrictions: string;
    permittedScope: string;
    documentRef: EvidenceRef | null;
    /** "user-confirmed": the project owner states an independent assessment is complete (2026-12-20); the conditions themselves may still be unrecorded. */
    status: AssessmentStatus;
    confirmedOn: string;
    /** Independent protective measures the assessment requires (as stated) — e.g. interlock, e-stop, key switch. */
    requiredMeasures: string;
  };
  protective: { physicalInterlock: boolean | null; independentEStop: boolean | null; notes: string };
  capabilityObservations: Partial<Record<CapabilityId, { status: CapabilityStatus; note: string; evidenceIds: string[]; at: number }>>;
  /** Safety-relevant ambiguities resolved by documentation or assessment (id → how). */
  resolvedAmbiguities: Record<string, { note: string; evidenceIds: string[] }>;
  unresolved: string[];
  verifiedOn: string | null;
  operator: string;
  notes: string;
  /** Imported from a file: never counts towards eligibility until re-confirmed locally. */
  imported: boolean;
  /** LS1C: physical-operation acceptance is tracked separately from every software check. */
  acceptance: { status: AcceptanceStatus; date: string; note: string };
}

export type AssessmentStatus = "not-recorded" | "user-confirmed" | "documented";
export type AcceptanceStatus = "not-started" | "blocked" | "in-progress" | "accepted";

const str = (v: unknown, max = 2000): string => (typeof v === "string" ? v.slice(0, max) : "");
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const fileName = (s: string): string => s.replace(/^.*[\\/]/, "").slice(0, 200);

function evidence(raw: unknown): EvidenceRef | null {
  const r = (raw && typeof raw === "object" ? raw : null) as Record<string, unknown> | null;
  if (!r || typeof r.id !== "string") return null;
  const kind: EvidenceKind = r.kind === "photo" || r.kind === "manual" || r.kind === "report" || r.kind === "label" || r.kind === "note" ? r.kind : "note";
  return { id: r.id.slice(0, 64), kind, label: str(r.label, 200), ref: fileName(str(r.ref, 400)), addedAt: Number.isFinite(r.addedAt) ? (r.addedAt as number) : 0 };
}
const evidenceList = (raw: unknown): EvidenceRef[] => (Array.isArray(raw) ? raw.map(evidence).filter((e): e is EvidenceRef => !!e).slice(0, 50) : []);

export function emptyVerification(profile: Pick<LaserFixtureProfile, "id" | "manufacturer" | "model" | "selectedVariant" | "baseRevision" | "stateRevision">, id: string, now = Date.now()): LaserVerificationRecord {
  return {
    id,
    schema: VERIFICATION_SCHEMA,
    updatedAt: now,
    profileId: profile.id,
    profileRef: { id: profile.id, baseRevision: profile.baseRevision, stateRevision: profile.stateRevision },
    variant: profile.selectedVariant,
    manufacturer: profile.manufacturer,
    model: profile.model,
    hardware: { photos: [], documentation: [], classification: "", warningLabelText: "", dmxChannelCount: null, opticalConfiguration: "", supportedColours: "", serial: "", firmware: "", headCount: null, controllableColours: "" },
    assessment: { reference: "", assessor: "", date: "", restrictions: "", permittedScope: "", documentRef: null, status: "not-recorded", confirmedOn: "", requiredMeasures: "" },
    protective: { physicalInterlock: null, independentEStop: null, notes: "" },
    capabilityObservations: {},
    resolvedAmbiguities: {},
    unresolved: [],
    verifiedOn: null,
    operator: "",
    notes: "",
    imported: false,
    acceptance: { status: "not-started", date: "", note: "" },
  };
}

/** Tolerant loader (DocStore): unknown fields dropped, strings bounded, paths reduced to file names. */
export function migrateVerification(raw: unknown): LaserVerificationRecord {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.profileId !== "string") throw new Error("laser verification record without id/profile");
  const hw = (r.hardware && typeof r.hardware === "object" ? r.hardware : {}) as Record<string, unknown>;
  const as = (r.assessment && typeof r.assessment === "object" ? r.assessment : {}) as Record<string, unknown>;
  const pr = (r.protective && typeof r.protective === "object" ? r.protective : {}) as Record<string, unknown>;
  const pref = r.profileRef as Partial<ProfileRef> | null | undefined;
  const obs: LaserVerificationRecord["capabilityObservations"] = {};
  const src = r.capabilityObservations && typeof r.capabilityObservations === "object" ? (r.capabilityObservations as Record<string, Record<string, unknown>>) : {};
  for (const id of CAPABILITY_IDS) {
    const o = src[id];
    if (o && (o.status === "documented" || o.status === "provisional" || o.status === "verified" || o.status === "unsupported" || o.status === "illustrative")) {
      obs[id] = { status: o.status, note: str(o.note, 500), evidenceIds: Array.isArray(o.evidenceIds) ? o.evidenceIds.filter((e): e is string => typeof e === "string").slice(0, 20) : [], at: Number.isFinite(o.at) ? (o.at as number) : 0 };
    }
  }
  const resolved: LaserVerificationRecord["resolvedAmbiguities"] = {};
  if (r.resolvedAmbiguities && typeof r.resolvedAmbiguities === "object") {
    for (const [k, v] of Object.entries(r.resolvedAmbiguities as Record<string, Record<string, unknown>>).slice(0, 64)) {
      if (v && typeof v === "object") resolved[k.slice(0, 16)] = { note: str(v.note, 500), evidenceIds: Array.isArray(v.evidenceIds) ? v.evidenceIds.filter((e): e is string => typeof e === "string").slice(0, 20) : [] };
    }
  }
  return {
    id: r.id.slice(0, 64),
    schema: VERIFICATION_SCHEMA,
    updatedAt: Number.isFinite(r.updatedAt) ? (r.updatedAt as number) : Date.now(),
    profileId: r.profileId.slice(0, 120),
    profileRef: pref && typeof pref.id === "string" && Number.isInteger(pref.baseRevision) && Number.isInteger(pref.stateRevision) ? { id: pref.id, baseRevision: pref.baseRevision as number, stateRevision: pref.stateRevision as number } : null,
    variant: str(r.variant, 40),
    manufacturer: str(r.manufacturer, 200),
    model: str(r.model, 200),
    hardware: {
      photos: evidenceList(hw.photos),
      documentation: evidenceList(hw.documentation),
      classification: str(hw.classification, 300),
      warningLabelText: str(hw.warningLabelText, 1000),
      dmxChannelCount: Number.isInteger(hw.dmxChannelCount) ? (hw.dmxChannelCount as number) : null,
      opticalConfiguration: str(hw.opticalConfiguration, 500),
      supportedColours: str(hw.supportedColours, 500),
      serial: str(hw.serial, 120),
      firmware: str(hw.firmware, 120),
      headCount: Number.isInteger(hw.headCount) && (hw.headCount as number) >= 0 && (hw.headCount as number) <= 16 ? (hw.headCount as number) : null,
      controllableColours: str(hw.controllableColours, 300),
    },
    assessment: { reference: str(as.reference, 300), assessor: str(as.assessor, 300), date: str(as.date, 40), restrictions: str(as.restrictions, 4000), permittedScope: str(as.permittedScope, 2000), documentRef: evidence(as.documentRef), status: as.status === "user-confirmed" || as.status === "documented" ? as.status : "not-recorded", confirmedOn: str(as.confirmedOn, 40), requiredMeasures: str(as.requiredMeasures, 2000) },
    protective: { physicalInterlock: bool(pr.physicalInterlock), independentEStop: bool(pr.independentEStop), notes: str(pr.notes, 1000) },
    capabilityObservations: obs,
    resolvedAmbiguities: resolved,
    unresolved: Array.isArray(r.unresolved) ? r.unresolved.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 300)).slice(0, 100) : [],
    verifiedOn: typeof r.verifiedOn === "string" && r.verifiedOn ? r.verifiedOn.slice(0, 40) : null,
    operator: str(r.operator, 120),
    notes: str(r.notes, 4000),
    imported: r.imported === true,
    acceptance: (() => { const a = (r.acceptance && typeof r.acceptance === "object" ? r.acceptance : {}) as Record<string, unknown>; return { status: a.status === "blocked" || a.status === "in-progress" || a.status === "accepted" ? a.status : "not-started", date: str(a.date, 40), note: str(a.note, 1000) } as LaserVerificationRecord["acceptance"]; })(),
  };
}

/**
 * What is still missing before a profile could be considered for physical output. Every requirement is explicit; an
 * empty list means "documentation complete" — the output policy still needs runtime conditions and an authorisation,
 * and LS1 has no emission path at all.
 */
export function evaluateEligibility(profile: LaserFixtureProfile, rec: LaserVerificationRecord | null | undefined): Eligibility {
  const missing: string[] = [];
  if (!rec) return { eligible: false, missing: ["No verification record"] };
  if (rec.imported) missing.push("Record was imported — re-confirm it locally (imported records never count)");
  if (rec.profileId !== profile.id) missing.push("Record is for a different profile");
  else if (!rec.profileRef || rec.profileRef.baseRevision !== profile.baseRevision || rec.profileRef.stateRevision !== profile.stateRevision) missing.push("The profile changed since this record was made — review and save it again");
  if (!rec.hardware.classification.trim()) missing.push("Laser classification from the product label / documentation");
  if (!rec.hardware.warningLabelText.trim()) missing.push("Warning label text");
  if (rec.hardware.documentation.length === 0) missing.push("Manufacturer documentation reference");
  if (rec.hardware.dmxChannelCount !== profile.mode.channelCount) missing.push(`DMX channel count confirmed as ${profile.mode.channelCount}`);
  if (!rec.assessment.reference.trim()) missing.push("Independent assessment reference");
  if (!rec.assessment.assessor.trim()) missing.push("Assessor");
  if (!rec.assessment.date.trim()) missing.push("Assessment date");
  if (!rec.assessment.restrictions.trim()) missing.push("Assessment restrictions / conditions (as stated)");
  if (!rec.assessment.permittedScope.trim()) missing.push("Permitted scope of operation");
  if (rec.protective.physicalInterlock !== true) missing.push("Physical interlock confirmed present");
  if (rec.protective.independentEStop !== true) missing.push("Independent emergency stop confirmed present");
  if (!rec.verifiedOn) missing.push("Verification date");
  if (!rec.operator.trim()) missing.push("Verifying operator");
  const blackout = profile.capabilities.find((c) => c.id === "blackout");
  if (!blackout || blackout.status !== "verified") missing.push("Fixture-side off (blackout) capability verified");
  for (const a of profile.ambiguities) if (a.safety && !rec.resolvedAmbiguities[a.id]) missing.push(`Safety-relevant ambiguity ${a.id} resolved: ${a.title}`);
  return { eligible: missing.length === 0, missing };
}

/** Export copy: file names only, no operator identity. */
export function redactVerification(rec: LaserVerificationRecord): LaserVerificationRecord {
  const clean = (e: EvidenceRef): EvidenceRef => ({ ...e, ref: fileName(e.ref) });
  return { ...rec, operator: "", imported: false, hardware: { ...rec.hardware, photos: rec.hardware.photos.map(clean), documentation: rec.hardware.documentation.map(clean) }, assessment: { ...rec.assessment, documentRef: rec.assessment.documentRef ? clean(rec.assessment.documentRef) : null } };
}
