/** Shared helpers for Laser Studio tests: in-memory DocPersistence and a LaserStudio on the fake-bridge lighting rig. No hardware. */
import { createLightingRig } from "./lightingHarness";
import { DocStore, type Doc, type DocKind, type DocPersistence } from "../../src/setstudio/DocStore";
import { LaserStudio, type LaserStores } from "../../src/laser/LaserStudio";
import { migrateProfileState, type LaserProfileState } from "../../src/laser/profile";
import { migrateCatalogue, type PatternCatalogueDoc } from "../../src/laser/patterns";
import { migrateVerification, type LaserVerificationRecord } from "../../src/laser/verification";
import { migratePreview, type SavedPreview } from "../../src/laser/preview";

export class MemDocs implements DocPersistence {
  data = new Map<string, Map<string, unknown>>();
  async list(kind: DocKind) { return [...(this.data.get(kind)?.values() ?? [])]; }
  async save(kind: DocKind, doc: Doc) { if (!this.data.has(kind)) this.data.set(kind, new Map()); this.data.get(kind)!.set(doc.id, JSON.parse(JSON.stringify(doc))); }
  async remove(kind: DocKind, id: string) { this.data.get(kind)?.delete(id); }
}
export const laserStores = (p: DocPersistence): LaserStores => ({
  profiles: new DocStore<LaserProfileState>("laserprofile", p, migrateProfileState),
  patterns: new DocStore<PatternCatalogueDoc>("laserpattern", p, migrateCatalogue),
  verify: new DocStore<LaserVerificationRecord>("laserverify", p, migrateVerification),
  previews: new DocStore<SavedPreview>("laserpreview", p, migratePreview),
});
export async function makeStudio(p: DocPersistence = new MemDocs()) {
  const rig = await createLightingRig({ armed: true });
  let t = 5_000;
  const s = new LaserStudio({ lighting: rig.svc, stores: laserStores(p), now: () => (t += 10), id: (() => { let i = 0; return () => `id${++i}`; })() });
  await s.load();
  return { s, rig, p };
}
