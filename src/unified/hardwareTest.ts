/**
 * Supervised physical-test tooling (IHA-08/09/10), pure and testable. Nothing here arms output, clears a blackout, writes raw DMX or
 * sends a sweep. Identification uses the same automation pathway colour sync uses (so ownership, limits, blackout and the ARM gate all
 * apply). DMX is one-way: "requested" and "resolved" are what the software intends; whether a fixture really responded is only ever
 * what the operator confirms.
 */
export interface DiagFixture { id: string; name: string; type: string; universe: number; address: number; channelCount: number; canColour: boolean; profile?: string; mode?: string }
export interface DiagInput {
  fixtures: DiagFixture[];
  groups: { id: string; name: string; fixtureIds: string[] }[];
  /** Regions of the active map with their targets already resolved to fixture ids. */
  regions: { id: string; name: string; fixtureIds: string[] }[];
  owners: Record<string, string | null>;
  requested: Record<string, string>;
  armed: boolean; blackout: boolean; syncOn: boolean; sampleAgeMs: number | null; staleMs: number;
  universes: { universe: number; output: string; host?: string; status?: string }[];
  lastUpdate: Record<string, number>; now: number;
}
export type IssueLevel = "warn" | "fail";
export interface DiagRow {
  id: string; name: string; profile: string; mode: string; universe: number; address: number; channelCount: number; footprint: string; groups: string[]; colour: "yes" | "no";
  owner: string | null; requested: string | null; resolved: string; regions: string[]; transport: string; safety: string; lastUpdateMs: number | null;
  issues: { level: IssueLevel; text: string; fix: string }[]; physical: "unconfirmed";
}
export function diagnoseFixtures(i: DiagInput): DiagRow[] {
  const used = new Map<string, string[]>();
  for (const f of i.fixtures) for (let c = 0; c < Math.max(1, f.channelCount); c++) { const k = `${f.universe}:${f.address + c}`; used.set(k, [...(used.get(k) ?? []), f.id]); }
  const regionsOf = new Map<string, string[]>(); for (const r of i.regions) for (const id of r.fixtureIds) regionsOf.set(id, [...(regionsOf.get(id) ?? []), r.name]);
  return i.fixtures.filter((f) => f.type !== "laser").map((f) => {
    const issues: DiagRow["issues"] = []; const regs = regionsOf.get(f.id) ?? []; const out = i.universes.find((u) => u.universe === f.universe);
    if (!f.profile) issues.push({ level: "fail", text: "No fixture profile.", fix: "Choose a profile in Lighting → Fixtures & Patch." });
    if (f.address < 1 || f.address + Math.max(1, f.channelCount) - 1 > 512) issues.push({ level: "fail", text: `Runs past DMX channel 512 (address ${f.address}, ${f.channelCount} ch).`, fix: "Change the address in Lighting → Fixtures & Patch." });
    const clash = new Set<string>(); for (let c = 0; c < Math.max(1, f.channelCount); c++) for (const o of used.get(`${f.universe}:${f.address + c}`) ?? []) if (o !== f.id) clash.add(o);
    if (clash.size) issues.push({ level: "fail", text: `Address overlaps ${[...clash].map((id) => i.fixtures.find((x) => x.id === id)?.name ?? id).join(", ")}.`, fix: "Give each fixture its own channels." });
    if (!regs.length) issues.push({ level: "warn", text: "Not assigned to any screen region.", fix: "Assign it in the Unified tab → Screen regions." });
    if (regs.length > 1) issues.push({ level: "warn", text: `Assigned to ${regs.length} regions (${regs.join(", ")}): the later region wins.`, fix: "Keep each fixture in one region." });
    if (regs.length && !f.canColour) issues.push({ level: "warn", text: "In a colour region but has no colour channels (dimmer only).", fix: "Move it to a group that only follows intensity, or remove it from the region." });
    const owner = i.owners[f.id] ?? null;
    if (owner && i.syncOn && regs.length) issues.push({ level: "warn", text: `Owned by ${owner}: colour sync skips it.`, fix: "Release it in Lighting, or accept that it follows that source." });
    if (i.syncOn && regs.length && (i.sampleAgeMs === null || i.sampleAgeMs > i.staleMs)) issues.push({ level: "warn", text: "Colour samples are stale (no recent picture).", fix: "Start the visual in VDJ Studio, or keep it running in the background." });
    if (!out || out.output === "none") issues.push({ level: "warn", text: `Universe ${f.universe} has no output destination.`, fix: "Choose an output in Lighting → Fixtures & Patch → Inputs & Outputs (it stays disarmed until you arm it)." });
    else if (out.output === "artnet" && !out.host) issues.push({ level: "fail", text: `Universe ${f.universe} is Art-Net with no destination address.`, fix: "Enter the node address in Lighting → Fixtures & Patch → Inputs & Outputs." });
    const requested = i.requested[f.id] ?? null; const t = i.lastUpdate[f.id];
    return {
      id: f.id, name: f.name, profile: f.profile ?? "—", mode: f.mode ?? "—", universe: f.universe, address: f.address, channelCount: f.channelCount, footprint: `U${f.universe} ch ${f.address}–${f.address + Math.max(1, f.channelCount) - 1}`,
      groups: i.groups.filter((g) => g.fixtureIds.includes(f.id)).map((g) => g.name), colour: f.canColour ? "yes" : "no", owner, requested,
      resolved: i.blackout ? "blackout (dark)" : !requested ? "no requested colour" : i.armed ? "transmitting" : "simulated only (disarmed)",
      regions: regs, transport: out ? `${out.output}${out.status ? ` · ${out.status}` : ""}` : "none", safety: `${i.armed ? "ARMED" : "DISARMED"}${i.blackout ? " · BLACKOUT" : ""}`,
      lastUpdateMs: t === undefined ? null : Math.max(0, Math.round(i.now - t)), issues, physical: "unconfirmed",
    };
  });
}

// ───────────── fixture identification ─────────────
export interface IdentifyHost {
  fixtures(): DiagFixture[];
  automate(plan: { fixtureIds: string[]; colours: Record<string, string>; dimmer: number; fadeMs: number }): string | null;
  releaseFixtures(ids: string[], fadeMs: number): void;
  ownedBy(id: string): string | null; isBlackout(): boolean; isArmed(): boolean;
}
export const IDENTIFY_COLOUR = "#ffb000", IDENTIFY_DIMMER = 0.35, IDENTIFY_MS = 15000;
export type IdentifyAnswer = "this-one" | "another" | "nothing";
export class FixtureIdentify {
  private activeId: string | null = null; private timer: ReturnType<typeof setTimeout> | null = null; readonly answers: { fixtureId: string; at: number; answer: IdentifyAnswer }[] = [];
  constructor(private h: IdentifyHost, private onChange: () => void = () => { /* */ }, private now: () => number = () => Date.now(), private setT: typeof setTimeout = setTimeout, private clearT: typeof clearTimeout = clearTimeout) {}
  active(): string | null { return this.activeId; }
  /** Light ONE fixture with a static, conservative colour. Operator-initiated only; refuses under blackout, ownership or lasers. Never arms. */
  start(id: string): string | null {
    const f = this.h.fixtures().find((x) => x.id === id); if (!f) return "That fixture is not patched.";
    if (f.type === "laser") return "Lasers are never driven from here.";
    if (!f.canColour) return "This fixture has no colour channels; identify it from the Lighting tab.";
    if (this.h.isBlackout()) return "Blackout is on: identification was not started.";
    const o = this.h.ownedBy(id); if (o) return `Owned by ${o}: release it first.`;
    this.stop();
    const err = this.h.automate({ fixtureIds: [id], colours: { [id]: IDENTIFY_COLOUR }, dimmer: IDENTIFY_DIMMER, fadeMs: 0 }); if (err) return err;
    this.activeId = id; this.timer = this.setT(() => this.stop(), IDENTIFY_MS); this.onChange(); return null;
  }
  /** Immediate release. Safe to call at any time. */
  stop(): void { if (this.timer) { this.clearT(this.timer); this.timer = null; } if (this.activeId) { const id = this.activeId; this.activeId = null; try { this.h.releaseFixtures([id], 0); } catch { /* release is best effort */ } this.onChange(); } }
  confirm(answer: IdentifyAnswer): void { const id = this.activeId; if (id) { this.answers.push({ fixtureId: id, at: this.now(), answer }); if (this.answers.length > 200) this.answers.shift(); } this.stop(); }
  armedNote(): string { return this.h.isArmed() ? "Output is ARMED: the real fixture is lit." : "Output is disarmed: only the Virtual Stage shows it."; }
}

// ───────────── direct fixture colour test (bypasses colour extraction) ─────────────
export const DIRECT_COLOURS: { id: string; label: string; hex: string }[] = [
  { id: "red", label: "Red", hex: "#ff0000" }, { id: "green", label: "Green", hex: "#00ff00" }, { id: "blue", label: "Blue", hex: "#0000ff" },
  { id: "cyan", label: "Cyan", hex: "#00ffff" }, { id: "magenta", label: "Magenta", hex: "#ff00ff" }, { id: "yellow", label: "Yellow", hex: "#ffff00" },
  { id: "white", label: "White", hex: "#ffffff" }, { id: "black", label: "Black", hex: "#000000" },
];
export const DIRECT_TEST_MS = 60000;
/**
 * Steady exact colour on ONE fixture, straight to the lighting layer: no picture sampling, no smoothing, no regions. Comparing it with colour
 * sync separates a fixture / patch problem from a colour-pipeline problem. Same refusals as identification; never arms; auto-stops.
 */
export class DirectColourTest {
  private activeId: string | null = null; private hex: string | null = null; private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private h: IdentifyHost, private onChange: () => void = () => { /* */ }, private setT: typeof setTimeout = setTimeout, private clearT: typeof clearTimeout = clearTimeout) {}
  active(): { id: string; hex: string } | null { return this.activeId && this.hex ? { id: this.activeId, hex: this.hex } : null; }
  start(id: string, hex: string): string | null {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return "That is not a colour.";
    const f = this.h.fixtures().find((x) => x.id === id); if (!f) return "That fixture is not patched.";
    if (f.type === "laser") return "Lasers are never driven from here.";
    if (!f.canColour) return "This fixture has no colour channels.";
    if (this.h.isBlackout()) return "Blackout is on: the test was not started.";
    const o = this.h.ownedBy(id); if (o) return `Owned by ${o}: release it first.`;
    const err = this.h.automate({ fixtureIds: [id], colours: { [id]: hex.toLowerCase() }, dimmer: 1, fadeMs: 0 }); if (err) return err;
    if (this.activeId && this.activeId !== id) this.h.releaseFixtures([this.activeId], 0);
    if (this.timer) this.clearT(this.timer);
    this.activeId = id; this.hex = hex.toLowerCase(); this.timer = this.setT(() => this.stop(), DIRECT_TEST_MS); this.onChange(); return null;
  }
  stop(): void { if (this.timer) { this.clearT(this.timer); this.timer = null; } if (this.activeId) { const id = this.activeId; this.activeId = null; this.hex = null; try { this.h.releaseFixtures([id], 0); } catch { /* best effort */ } this.onChange(); } }
}

// ───────────── latency calibration ─────────────
export type CalMethod = "software" | "manual" | "observed" | "external";
export const CAL_METHOD_LABEL: Record<CalMethod, string> = { software: "Software timing (simulated, not physical)", manual: "Manual physical offset", observed: "Operator-observed alignment", external: "External measurement (e.g. phone video)" };
export interface CalRecord {
  id: string; at: string; method: CalMethod; scope: { kind: "venue" | "transport" | "group"; id: string }; transport: "artnet" | "sacn" | "usb";
  displayMs: number | null; samplingMs: number | null; transportMs: number | null; fixtureMs: number | null; totalMs: number; appliedMs: number | null;
  equipment: string; notes: string; operator: string; status: "simulated" | "unvalidated" | "validated" | "needs-review"; imported: boolean;
}
const clampMs = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1000, Math.round(v))) : null);
export const CAL_KEY = "dbdj.usc.calibration.v1";
export class CalibrationStore {
  private recs: CalRecord[] = []; rev = 0; private l = new Set<() => void>();
  constructor(private store: { getItem(k: string): string | null; setItem(k: string, v: string): void } | null, private now: () => Date = () => new Date()) { try { const a = JSON.parse(store?.getItem(CAL_KEY) ?? "null"); if (Array.isArray(a)) this.recs = a.slice(0, 200); } catch { /* */ } }
  subscribe = (f: () => void) => { this.l.add(f); return () => { this.l.delete(f); }; };
  private save() { try { this.store?.setItem(CAL_KEY, JSON.stringify(this.recs)); } catch { /* */ } this.rev++; for (const f of [...this.l]) f(); }
  list(): CalRecord[] { return this.recs; }
  /** Add a measurement. Software timing is recorded as SIMULATED and can never be validated as a physical latency. */
  add(r: { method: CalMethod; scope?: CalRecord["scope"]; transport: CalRecord["transport"]; displayMs?: number; samplingMs?: number; transportMs?: number; fixtureMs?: number; equipment?: string; notes?: string; operator?: string }): CalRecord {
    const parts = [clampMs(r.displayMs), clampMs(r.samplingMs), clampMs(r.transportMs), clampMs(r.fixtureMs)];
    const rec: CalRecord = { id: `cal${this.now().getTime().toString(36)}${this.recs.length}`, at: this.now().toISOString(), method: r.method, scope: r.scope ?? { kind: "venue", id: "default" }, transport: r.transport, displayMs: parts[0]!, samplingMs: parts[1]!, transportMs: parts[2]!, fixtureMs: parts[3]!, totalMs: parts.reduce<number>((a, b) => a + (b ?? 0), 0), appliedMs: null, equipment: String(r.equipment ?? "").slice(0, 120), notes: String(r.notes ?? "").slice(0, 300), operator: String(r.operator ?? "").slice(0, 60), status: r.method === "software" ? "simulated" : "unvalidated", imported: false };
    this.recs.push(rec); if (this.recs.length > 200) this.recs.shift(); this.save(); return rec;
  }
  /** Operator validates a non-software measurement. Software timing cannot be validated. */
  validate(id: string, operator: string): { ok: boolean; error?: string } {
    const r = this.recs.find((x) => x.id === id); if (!r) return { ok: false, error: "Unknown record." };
    if (r.method === "software") return { ok: false, error: "Software timing is a simulation; it cannot validate physical latency." };
    if (!operator.trim()) return { ok: false, error: "Enter the operator's name." };
    r.status = "validated"; r.operator = operator.trim().slice(0, 60); this.save(); return { ok: true };
  }
  /** Apply a record's fixture+transport latency as the output latency compensation (0..250 ms). Records that were imported must be reviewed (validated) first. */
  apply(id: string, set: (p: Partial<{ artnet: number; sacn: number; usb: number }>) => void): { ok: boolean; ms?: number; error?: string } {
    const r = this.recs.find((x) => x.id === id); if (!r) return { ok: false, error: "Unknown record." };
    if (r.imported && r.status !== "validated") return { ok: false, error: "Imported calibration must be reviewed and validated before it is applied." };
    const ms = Math.max(0, Math.min(250, (r.transportMs ?? 0) + (r.fixtureMs ?? 0))); set({ [r.transport]: ms }); r.appliedMs = ms; this.save(); return { ok: true, ms };
  }
  exportJson(): string { return JSON.stringify({ schema: "dbdj.usc-calibration/1", records: this.recs }, null, 2); }
  /** Import: nothing is applied and every record is marked for review. */
  importJson(text: string): { added: number; error?: string } {
    let o: { schema?: string; records?: CalRecord[] }; try { o = JSON.parse(text); } catch { return { added: 0, error: "Not valid JSON." }; }
    if (o?.schema !== "dbdj.usc-calibration/1" || !Array.isArray(o.records)) return { added: 0, error: "Not a calibration file." };
    let added = 0; for (const r of o.records.slice(0, 50)) { if (!r || typeof r.totalMs !== "number") continue; this.recs.push({ ...r, id: `imp${this.recs.length}${Date.now().toString(36)}`, appliedMs: null, imported: true, status: "needs-review", transportMs: clampMs(r.transportMs), fixtureMs: clampMs(r.fixtureMs), displayMs: clampMs(r.displayMs), samplingMs: clampMs(r.samplingMs), totalMs: clampMs(r.totalMs) ?? 0 }); added++; }
    if (added) this.save(); return { added };
  }
}

/** A smooth, non-flashing calibration colour for time `tMs`: slow cycle through a few clearly different colours (never faster than every 2 s). */
export const CAL_PATTERN = ["#ff2000", "#00c040", "#2040ff", "#ffffff"] as const;
export const CAL_STEP_MS = 3000;
export const calPatternAt = (tMs: number): { index: number; hex: string; nextInMs: number } => { const i = Math.floor(Math.max(0, tMs) / CAL_STEP_MS) % CAL_PATTERN.length; return { index: i, hex: CAL_PATTERN[i]!, nextInMs: CAL_STEP_MS - (Math.max(0, tMs) % CAL_STEP_MS) }; };

// ───────────── wizard stages ─────────────
export interface WizardStage { n: number; title: string; kind: "automatic" | "supervised"; description: string; checklist: string[]; }
/** The nine stages. "automatic" ones are computed from the readiness and diagnostics; "supervised" ones are performed by you and recorded in the acceptance register (all NOT RUN until then). */
export const WIZARD_STAGES: WizardStage[] = [
  { n: 1, title: "Equipment and transport", kind: "automatic", description: "Which interface each universe uses and whether it is configured. Supported: Art-Net, sACN, Enttec USB (as implemented in Lighting).", checklist: ["0"] },
  { n: 2, title: "Fixture configuration", kind: "automatic", description: "Names, profiles, addresses, overlaps, groups and colour capability.", checklist: ["0"] },
  { n: 3, title: "Virtual rehearsal", kind: "automatic", description: "See the intended colours on the Virtual Stage and the region test pattern with output disarmed.", checklist: ["A"] },
  { n: 4, title: "Physical test readiness", kind: "supervised", description: "Venue and equipment checks, then arm output yourself in Lighting. This wizard never arms.", checklist: ["0", "A"] },
  { n: 5, title: "Individual fixture validation", kind: "supervised", description: "Identify each fixture (one static, low-intensity colour) and confirm which one lit.", checklist: ["J"] },
  { n: 6, title: "Visual synchronisation", kind: "supervised", description: "Whole-screen, left/right and multi-region matching with smooth calibration colours.", checklist: ["B", "K"] },
  { n: 7, title: "Coordinated scenes", kind: "supervised", description: "Combined scene recall, prepare/TAKE, musical triggers and manual overrides.", checklist: ["E", "F"] },
  { n: 8, title: "Failure and safety validation", kind: "supervised", description: "Blackout, disarm, restart, disconnect, reconnect, stale visuals and automation ownership. Nothing re-arms by itself.", checklist: ["D"] },
  { n: 9, title: "Acceptance summary", kind: "supervised", description: "Record results in the acceptance register. Everything stays NOT RUN until you enter it.", checklist: ["Z"] },
];
