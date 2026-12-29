import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { AcceptanceRegister, parseChecklist, mask } from "../src/unified/acceptance";

const md = readFileSync("docs/testing/usc/HARDWARE_VALIDATION_CHECKLIST.md", "utf8");
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
describe("hardware acceptance register", () => {
  it("is seeded from the real checklist and everything starts NOT RUN", () => {
    const r = new AcceptanceRegister(mem(), "0.1.82"); const n = r.seed(md);
    expect(n).toBeGreaterThan(40); expect(r.all().every((t) => t.status === "NOT_RUN")).toBe(true);
    expect(r.summary().physicalDone).toBe(0); expect(r.seed(md)).toBe(0);       // idempotent
    expect(parseChecklist(md).some((t) => t.equipment === "Launchpad MK2")).toBe(true);
  });
  it("software can never record a physical result, and an operator must be named", () => {
    const r = new AcceptanceRegister(mem(), "0.1.82"); r.seed(md); const id = r.all()[3]!.id;
    expect(r.record(id, { status: "PHYSICAL_PASS", via: "software", operator: "x" }).ok).toBe(false);
    expect(r.record(id, { status: "PHYSICAL_PASS" }).ok).toBe(false);
    expect(r.record(id, { status: "SIMULATED_PASS", via: "software", actual: "isolated app" }).ok).toBe(true);
    expect(r.get(id)!.status).toBe("SIMULATED_PASS"); expect(r.summary().physicalDone).toBe(0);
    expect(r.record(id, { status: "PHYSICAL_PASS", operator: "Op" }).ok).toBe(true);
    expect(r.get(id)!.history.map((h) => h.status)).toEqual(["SIMULATED_PASS", "PHYSICAL_PASS"]);
  });
  it("persists, filters, reports blockers and keeps re-seeding from overwriting results", () => {
    const s = mem(); const a = new AcceptanceRegister(s, "0.1.82"); a.seed(md); const id = a.all()[0]!.id;
    a.record(id, { status: "BLOCKED", notes: "no fixtures on site" }); a.record(a.all()[5]!.id, { status: "RETEST_REQUIRED" });
    const b = new AcceptanceRegister(s, "0.1.82"); b.seed(md);
    expect(b.get(id)!.status).toBe("BLOCKED"); expect(b.summary().blockers.length).toBe(2);
    expect(b.filter({ status: "BLOCKED" })).toHaveLength(1); expect(b.filter({ equipment: "Launchpad MK2" }).length).toBeGreaterThan(0);
  });
  it("exports without network addresses or long tokens", () => {
    const r = new AcceptanceRegister(mem(), "0.1.82"); r.seed(md); const id = r.all()[0]!.id;
    r.record(id, { status: "PHYSICAL_PASS", operator: "Op", notes: "node at 192.168.1.50 key abcdefghijklmnopqrstuvwxyz0123456789", transport: "Art-Net 10.0.0.7" });
    for (const out of [r.exportJson(), r.exportCsv(), r.report()]) { expect(out).not.toMatch(/192\.168\.1\.50|10\.0\.0\.7/); expect(out).not.toMatch(/abcdefghijklmnopqrstuvwxyz0123456789/); }
    expect(mask("1.2.3.4")).toBe("1.2.x.x"); expect(r.report()).toMatch(/Physical acceptance: 1 passed/);
    expect(r.exportCsv().split("\r\n")[0]).toMatch(/^id,category/);
  });
});
