/**
 * Hardware readiness (LS1C). A pure summary that keeps FOUR things apart — they are different facts and one never implies the next:
 *   1. software acceptance        (automated tests / UI checks — outside this module)
 *   2. DMX interface              (connected / sending / absent, as the app can observe it)
 *   3. fixture verification       (the verification record: identity, documentation, capabilities)
 *   4. physical operation         (assessment conditions recorded, protective measures confirmed, operator acceptance)
 * Connectivity never raises the others. Nothing here can enable output; the policy gate does that (and is closed in this build).
 */
import type { LaserFixtureProfile } from "./profile";
import type { LaserVerificationRecord } from "./verification";
import { evaluateEligibility } from "./verification";

/** Project decisions recorded verbatim so they survive in the repository. */
export const PROJECT_DECISIONS = [
  { id: "assessment-complete", date: "2026-12-20", text: "The project owner confirmed that all independent safety assessments have been completed. The assessment's restrictions and required protective measures are NOT recorded in the repository and must be entered by the operator; their absence is not evidence of no restrictions." },
  { id: "physical-in-scope", date: "2026-12-20", text: "Physical hardware integration is mandatory and is not deferred. Connecting an interface never enables emission; software authorisation and blackout are not substitutes for physical interlocks, emergency stops or independently verified protective systems." },
  { id: "variant", date: "2026-12-20", text: "The selected provisional fixture is the PES RGB variant. Colour independence, head count, pattern ranges and brightness are not assumed." },
] as const;

export type ReadinessState = "done" | "missing" | "blocked" | "info";
export interface ReadinessItem {
  id: string;
  group: "identity" | "dmx" | "assessment" | "capabilities" | "operation";
  label: string;
  state: ReadinessState;
  detail: string;
}
export interface ReadinessInput {
  profile: LaserFixtureProfile;
  record: LaserVerificationRecord | null;
  /** Observed interface state for the fixture's universe, or null if the fixture is not patched. */
  patch: { universe: number; address: number; channelCount: number; interface: string; conflicts: string[] } | null;
  emissionSupported: boolean;
}
export interface Readiness {
  items: ReadinessItem[];
  tracks: {
    software: { state: "info"; detail: string };
    interface: { state: "absent" | "observed" | "fault"; detail: string };
    fixture: { state: "unverified" | "partial" | "recorded"; missing: string[] };
    operation: { state: "blocked" | "not-started" | "in-progress" | "accepted-by-operator"; blockers: string[] };
  };
}

export function hardwareReadiness(inp: ReadinessInput): Readiness {
  const { profile, record: r, patch, emissionSupported } = inp;
  const it: ReadinessItem[] = [];
  const add = (id: string, group: ReadinessItem["group"], label: string, ok: boolean | null, detail: string, whenMissing: ReadinessState = "missing") => it.push({ id, group, label, state: ok === null ? "info" : ok ? "done" : whenMissing, detail });
  add("manufacturer", "identity", "Manufacturer and model recorded", !!r && !!r.manufacturer && !!r.model, `${profile.manufacturer} ${profile.model}`);
  add("serial", "identity", "Serial number (where appropriate)", r ? !!r.hardware.serial.trim() : false, r?.hardware.serial || "Not recorded");
  add("variant", "identity", "Fixture variant read from the label", null, `Provisional: ${profile.selectedVariant} (a heading match only — confirm from the label)`);
  add("heads", "identity", "Optical head count read from the fixture", r?.hardware.headCount != null, r?.hardware.headCount != null ? String(r.hardware.headCount) : "Unknown — not assumed from the manual's footer");
  add("colours", "identity", "Independently controllable colours confirmed", !!r?.hardware.controllableColours.trim(), r?.hardware.controllableColours || "Not recorded — not assumed");
  add("classification", "identity", "Classification and warning label text", !!r && !!r.hardware.classification.trim() && !!r.hardware.warningLabelText.trim(), r?.hardware.classification || "Not recorded");
  add("docs", "identity", "Manufacturer documentation and photographs referenced", !!r && r.hardware.documentation.length > 0, `${r?.hardware.documentation.length ?? 0} document(s), ${r?.hardware.photos.length ?? 0} photo(s)`);
  add("patched", "dmx", "Fixture patched", !!patch, patch ? `Universe ${patch.universe}, address ${patch.address}, ${patch.channelCount} ch` : "Not patched (Lighting → Fixtures & Patch)");
  add("footprint", "dmx", "Channel footprint matches the profile", !!patch && patch.channelCount === profile.mode.channelCount, `Profile needs ${profile.mode.channelCount}`);
  add("conflicts", "dmx", "No address conflicts", !!patch && patch.conflicts.length === 0, patch?.conflicts.join(", ") || "None");
  const ifaceOk = !!patch && (patch.interface === "connected" || patch.interface === "sending");
  add("interface", "dmx", "Interface connected or sending (as observed by the app)", ifaceOk, patch ? patch.interface : "No universe", patch?.interface === "error" ? "blocked" : "missing");
  add("assessment-status", "assessment", "Independent assessment recorded", r ? r.assessment.status !== "not-recorded" : false, r ? (r.assessment.status === "user-confirmed" ? "User-confirmed complete; conditions still to be entered" : r.assessment.status) : "Not recorded");
  add("assessment-ref", "assessment", "Assessment reference, assessor and date", !!r && !!r.assessment.reference.trim() && !!r.assessment.assessor.trim() && !!r.assessment.date.trim(), r?.assessment.reference || "Not recorded");
  add("restrictions", "assessment", "Operating restrictions entered as stated", !!r && !!r.assessment.restrictions.trim() && !!r.assessment.permittedScope.trim(), "Entered by the operator; never inferred");
  add("measures", "assessment", "Required independent protective measures listed", !!r?.assessment.requiredMeasures.trim(), r?.assessment.requiredMeasures ? "Listed" : "Not recorded");
  add("interlock", "assessment", "Physical interlock confirmed", r?.protective.physicalInterlock === true, "Independent of this software");
  add("estop", "assessment", "Independent emergency stop confirmed", r?.protective.independentEStop === true, "Independent of this software");
  const verified = profile.capabilities.filter((c) => c.status === "verified").length;
  add("capabilities", "capabilities", "Capabilities verified", verified > 0, `${verified} of ${profile.capabilities.length} verified`);
  const unresolved = profile.ambiguities.filter((a) => a.safety && !r?.resolvedAmbiguities[a.id]).length;
  add("ambiguities", "capabilities", "Safety-relevant manual ambiguities resolved", unresolved === 0, `${unresolved} unresolved`);
  add("emission-path", "operation", "Emission path enabled in this build", emissionSupported, emissionSupported ? "Present" : "Not enabled — a separate, explicitly approved phase", "blocked");
  add("acceptance", "operation", "Operator physical-operation acceptance", r?.acceptance.status === "accepted", r ? r.acceptance.status : "not-started");
  const elig = evaluateEligibility(profile, r);
  const blockers: string[] = [];
  if (!emissionSupported) blockers.push("No emission path is enabled in this build");
  if (!r || r.assessment.status === "not-recorded") blockers.push("Assessment conditions are not recorded in the application");
  else if (!r.assessment.restrictions.trim()) blockers.push("Assessment restrictions have not been entered");
  if (!r || r.protective.physicalInterlock !== true || r.protective.independentEStop !== true) blockers.push("Physical interlock / emergency stop not confirmed");
  if (verified === 0) blockers.push("No capability is verified");
  if (!elig.eligible) blockers.push(`${elig.missing.length} eligibility requirement(s) outstanding`);
  const ifaceState = patch?.interface === "error" ? "fault" : ifaceOk ? "observed" : "absent";
  const filled = it.filter((x) => (x.group === "identity" || x.group === "capabilities") && x.state === "done").length;
  return {
    items: it,
    tracks: {
      software: { state: "info", detail: "Software acceptance is recorded in the acceptance documents, not here." },
      interface: { state: ifaceState, detail: ifaceOk ? "The app can send to this interface. That does not show the fixture is responding." : patch ? `Interface ${patch.interface}` : "Not patched" },
      fixture: { state: elig.eligible ? "recorded" : filled > 1 ? "partial" : "unverified", missing: elig.missing },
      operation: { state: blockers.length ? "blocked" : r?.acceptance.status === "accepted" ? "accepted-by-operator" : r?.acceptance.status === "in-progress" ? "in-progress" : "not-started", blockers },
    },
  };
}
