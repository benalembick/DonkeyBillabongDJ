/**
 * Hardware acceptance register (IHA-12). One record per supervised test, seeded from the hardware validation checklist so the checklist
 * stays the single source of truth. Simulated and physical results are DISTINCT statuses and software can never set a physical one:
 * only an operator entry (with a name) can. Everything starts NOT RUN. Exports mask network addresses.
 */
export const STATUSES = ["NOT_RUN", "SIMULATED_PASS", "SIMULATED_FAIL", "PHYSICAL_PASS", "PHYSICAL_FAIL", "BLOCKED", "NOT_APPLICABLE", "RETEST_REQUIRED"] as const;
export type AcceptanceStatus = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<AcceptanceStatus, string> = { NOT_RUN: "NOT RUN", SIMULATED_PASS: "SIMULATED PASS", SIMULATED_FAIL: "SIMULATED FAIL", PHYSICAL_PASS: "PHYSICAL PASS", PHYSICAL_FAIL: "PHYSICAL FAIL", BLOCKED: "BLOCKED", NOT_APPLICABLE: "NOT APPLICABLE", RETEST_REQUIRED: "RETEST REQUIRED" };
export const PHYSICAL: AcceptanceStatus[] = ["PHYSICAL_PASS", "PHYSICAL_FAIL"];
export const EQUIPMENT = ["DMX fixtures", "Launchpad MK2", "Network / Art-Net / sACN", "USB-DMX", "Display / audience", "Software only"] as const;
export type Equipment = (typeof EQUIPMENT)[number];

export interface HistoryEntry { at: string; status: AcceptanceStatus; operator: string; actual: string; notes: string; version: string; via: "operator" | "software" }
export interface AcceptanceTest {
  id: string; category: string; description: string; expected: string;
  equipment: Equipment; fixture: string; transport: string;
  status: AcceptanceStatus; version: string; at: string | null; operator: string; actual: string; notes: string; evidence: string; defect: string; retest: boolean;
  history: HistoryEntry[];
}
export interface RecordInput { status: AcceptanceStatus; operator?: string; actual?: string; notes?: string; evidence?: string; defect?: string; fixture?: string; transport?: string; equipment?: Equipment; retest?: boolean; version?: string; via?: "operator" | "software" }

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.slice(0, n) : "");
/** Network addresses are not needed in a report: mask IPv4 octets and anything that looks like a token. */
export const mask = (s: string) => s.replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, "$1.$2.x.x").replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[removed]");

/** Parse the checklist markdown into tests: "## X. Title" sections, "- [ ] text" items. */
export function parseChecklist(md: string): AcceptanceTest[] {
  const out: AcceptanceTest[] = []; let cat = "", letter = "", n = 0;
  for (const raw of md.replace(/\r/g, "").split("\n")) {
    const h = /^##\s+(?:([A-Z0-9])\.\s+)?(.+)$/.exec(raw);
    if (h) { letter = h[1] ?? (/before you start/i.test(h[2]!) ? "0" : ""); cat = h[2]!.trim(); n = 0; continue; }
    const m = /^- \[[ xX]\]\s+(.+)$/.exec(raw);
    if (!m || !letter) continue;
    n++; const description = m[1]!.replace(/\*\*/g, "").replace(/_{3,}/g, "…").trim();
    out.push({ id: `${letter}-${String(n).padStart(2, "0")}`, category: `${letter}. ${cat}`, description: description.slice(0, 400), expected: "As described in the checklist item.", equipment: /launchpad/i.test(cat + description) ? "Launchpad MK2" : /package/i.test(cat) ? "Software only" : /usb|enttec/i.test(description) ? "USB-DMX" : /art-?net|sacn|network|cable/i.test(description) ? "Network / Art-Net / sACN" : "DMX fixtures", fixture: "", transport: "", status: "NOT_RUN", version: "", at: null, operator: "", actual: "", notes: "", evidence: "", defect: "", retest: false, history: [] });
  }
  return out;
}

export interface Storage { getItem(k: string): string | null; setItem(k: string, v: string): void }
export const ACCEPTANCE_KEY = "dbdj.usc.acceptance.v1";

export class AcceptanceRegister {
  private tests: AcceptanceTest[] = []; private listeners = new Set<() => void>(); rev = 0;
  constructor(private store: Storage | null, private version: string, private now: () => Date = () => new Date()) { this.load(); }
  private load(): void { try { const t = JSON.parse(this.store?.getItem(ACCEPTANCE_KEY) ?? "null"); if (Array.isArray(t)) this.tests = t.map((x) => AcceptanceRegister.clean(x)).filter((x): x is AcceptanceTest => !!x).slice(0, 500); } catch { this.tests = []; } }
  private save(): void { try { this.store?.setItem(ACCEPTANCE_KEY, JSON.stringify(this.tests)); } catch { /* storage full: the in-memory register still works */ } this.rev++; for (const l of [...this.listeners]) l(); }
  subscribe = (l: () => void): (() => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  static clean(x: unknown): AcceptanceTest | null {
    const q = (x && typeof x === "object" ? x : null) as Record<string, unknown> | null; if (!q || typeof q.id !== "string" || !/^[A-Z0-9]-\d{2,3}$/.test(q.id)) return null;
    const status = (STATUSES as readonly string[]).includes(String(q.status)) ? (q.status as AcceptanceStatus) : "NOT_RUN";
    const hist = (Array.isArray(q.history) ? q.history : []).slice(-50).map((h: Record<string, unknown>) => ({ at: clip(h?.at, 40), status: ((STATUSES as readonly string[]).includes(String(h?.status)) ? h.status : "NOT_RUN") as AcceptanceStatus, operator: clip(h?.operator, 60), actual: clip(h?.actual, 600), notes: clip(h?.notes, 600), version: clip(h?.version, 20), via: h?.via === "software" ? "software" as const : "operator" as const }));
    return { id: q.id, category: clip(q.category, 80), description: clip(q.description, 400), expected: clip(q.expected, 400), equipment: ((EQUIPMENT as readonly string[]).includes(String(q.equipment)) ? q.equipment : "DMX fixtures") as Equipment, fixture: clip(q.fixture, 80), transport: clip(q.transport, 60), status, version: clip(q.version, 20), at: typeof q.at === "string" ? q.at.slice(0, 40) : null, operator: clip(q.operator, 60), actual: clip(q.actual, 600), notes: clip(q.notes, 600), evidence: clip(q.evidence, 200), defect: clip(q.defect, 80), retest: q.retest === true, history: hist };
  }
  /** Add tests that are not in the register yet; never touches an existing result. */
  seed(md: string): number {
    const have = new Set(this.tests.map((t) => t.id)); let added = 0;
    for (const t of parseChecklist(md)) if (!have.has(t.id)) { this.tests.push(t); added++; }
    if (added) this.save(); return added;
  }
  all(): AcceptanceTest[] { return this.tests; }
  get(id: string): AcceptanceTest | undefined { return this.tests.find((t) => t.id === id); }
  /** Record a result. Software (`via: "software"`) may only record SIMULATED_*, BLOCKED or NOT_RUN; a physical result needs an operator name. */
  record(id: string, r: RecordInput): { ok: boolean; error?: string } {
    const t = this.get(id); if (!t) return { ok: false, error: "Unknown test." };
    if (!(STATUSES as readonly string[]).includes(r.status)) return { ok: false, error: "Unknown status." };
    const via = r.via ?? "operator";
    if (PHYSICAL.includes(r.status) && via !== "operator") return { ok: false, error: "A physical result can only be entered by a supervised operator, never by software." };
    if (PHYSICAL.includes(r.status) && !(r.operator ?? "").trim()) return { ok: false, error: "Enter the operator's name for a physical result." };
    const at = this.now().toISOString(), version = clip(r.version ?? this.version, 20);
    t.status = r.status; t.at = at; t.version = version; t.operator = clip(r.operator ?? t.operator, 60);
    if (r.actual !== undefined) t.actual = clip(r.actual, 600); if (r.notes !== undefined) t.notes = clip(r.notes, 600); if (r.evidence !== undefined) t.evidence = clip(r.evidence, 200); if (r.defect !== undefined) t.defect = clip(r.defect, 80);
    if (r.fixture !== undefined) t.fixture = clip(r.fixture, 80); if (r.transport !== undefined) t.transport = clip(r.transport, 60); if (r.equipment && (EQUIPMENT as readonly string[]).includes(r.equipment)) t.equipment = r.equipment;
    t.retest = r.status === "RETEST_REQUIRED" || r.retest === true;
    t.history.push({ at, status: r.status, operator: t.operator, actual: t.actual, notes: t.notes, version, via }); if (t.history.length > 50) t.history.shift();
    this.save(); return { ok: true };
  }
  /** After a code change the physical results may no longer hold: flag them for retest without erasing them. */
  flagRetest(ids: string[]): void { for (const t of this.tests) if (ids.includes(t.id) && t.status !== "NOT_RUN") { t.retest = true; } this.save(); }
  filter(f: { category?: string; equipment?: Equipment | ""; status?: AcceptanceStatus | "" }): AcceptanceTest[] {
    return this.tests.filter((t) => (!f.category || t.category === f.category) && (!f.equipment || t.equipment === f.equipment) && (!f.status || t.status === f.status));
  }
  categories(): string[] { return [...new Set(this.tests.map((t) => t.category))]; }
  summary(): { total: number; byStatus: Record<AcceptanceStatus, number>; physicalDone: number; physicalPassed: number; simulatedOnly: number; blockers: AcceptanceTest[] } {
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<AcceptanceStatus, number>; for (const t of this.tests) byStatus[t.status]++;
    return { total: this.tests.length, byStatus, physicalDone: byStatus.PHYSICAL_PASS + byStatus.PHYSICAL_FAIL, physicalPassed: byStatus.PHYSICAL_PASS, simulatedOnly: byStatus.SIMULATED_PASS + byStatus.SIMULATED_FAIL, blockers: this.tests.filter((t) => t.status === "BLOCKED" || t.status === "PHYSICAL_FAIL" || t.status === "RETEST_REQUIRED" || t.retest) };
  }
  exportJson(): string { return JSON.stringify({ schema: "dbdj.usc-acceptance/1", version: this.version, exported: this.now().toISOString(), tests: this.tests.map((t) => ({ ...t, actual: mask(t.actual), notes: mask(t.notes), transport: mask(t.transport), history: t.history.map((h) => ({ ...h, actual: mask(h.actual), notes: mask(h.notes) })) })) }, null, 2); }
  exportCsv(): string {
    const cols = ["id", "category", "description", "equipment", "fixture", "transport", "status", "version", "at", "operator", "actual", "notes", "evidence", "defect", "retest"] as const;
    const esc = (v: unknown) => { const s = mask(String(v ?? "")); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return [cols.join(","), ...this.tests.map((t) => cols.map((c) => esc(t[c])).join(","))].join("\r\n");
  }
  /** A human-readable report. Physical and simulated results are never merged into one number. */
  report(): string {
    const s = this.summary(); const L: string[] = [];
    L.push(`# Unified Show Control: hardware acceptance report`, ``, `Software version: ${this.version}. Generated ${this.now().toISOString()}.`, ``,
      `**Physical acceptance: ${s.physicalPassed} passed, ${s.byStatus.PHYSICAL_FAIL} failed, ${s.byStatus.NOT_RUN} not run, of ${s.total}.** Simulated results (${s.simulatedOnly}) are listed separately and do not count as physical acceptance.`, ``);
    L.push(`| Status | Count |`, `|---|---|`, ...STATUSES.map((x) => `| ${STATUS_LABEL[x]} | ${s.byStatus[x]} |`), ``);
    if (s.blockers.length) { L.push(`## Outstanding blockers and retests`, ``, ...s.blockers.map((t) => `- ${t.id} (${STATUS_LABEL[t.status]}${t.retest ? ", retest" : ""}): ${t.description}${t.defect ? ` [defect ${t.defect}]` : ""}`), ``); }
    for (const c of this.categories()) { L.push(`## ${c}`, ``); for (const t of this.tests.filter((x) => x.category === c)) L.push(`- **${t.id}** ${STATUS_LABEL[t.status]}${t.at ? ` (${t.at.slice(0, 10)}${t.operator ? `, ${t.operator}` : ""})` : ""}: ${t.description}${t.actual ? ` — actual: ${mask(t.actual)}` : ""}${t.notes ? ` — notes: ${mask(t.notes)}` : ""}`); L.push(``); }
    return L.join("\n");
  }
}
