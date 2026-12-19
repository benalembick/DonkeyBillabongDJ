/**
 * Regression (found in the real Electron acceptance run): the main-process document store refused Laser Studio's
 * ids ("pv-…", "verify:pes/…", "pes/…"), so nothing persisted. This uses the REAL SQLite layer.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("electron", () => ({ app: { getPath: () => (globalThis as unknown as { __lsDir: string }).__lsDir } }));
(globalThis as unknown as { __lsDir: string }).__lsDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbdj-ls-"));
import * as db from "../electron/library/db";

afterAll(() => { try { fs.rmSync((globalThis as unknown as { __lsDir: string }).__lsDir, { recursive: true, force: true }); } catch { /* temp */ } });

describe("Laser Studio documents in the real SQLite document store", () => {
  it("accepts Laser Studio ids and round-trips them", () => {
    const docs: [string, string][] = [["laserpreview", "pv-abc123"], ["laserverify", "verify:pes/motoreightm01-multi-9ch"], ["laserpattern", "pes/motoreightm01-multi-9ch"], ["laserprofile", "profile:pes/motoreightm01-multi-9ch"]];
    for (const [kind, id] of docs) db.saveDoc(kind, { id, updatedAt: 5 } as never);
    for (const [kind, id] of docs) expect((db.loadDocs(kind) as { id: string }[]).some((d) => d.id === id)).toBe(true);
  });
  it("still refuses hostile ids", () => {
    for (const id of ["../evil", "a/../b", "", " x", "x".repeat(200), "a b", "'; drop"]) expect(() => db.saveDoc("laserpreview", { id } as never), id).toThrow();
  });
});
