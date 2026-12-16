/// <reference lib="webworker" />
import { CompactPlanningIndex, type PlanningQuery, type PlanningTrack } from "./planningIndexCore";
const index = new CompactPlanningIndex();
type Request = { id: number; op: "build"; rows: PlanningTrack[]; revision: number } | { id: number; op: "update"; rows: PlanningTrack[]; removed: string[]; revision: number } | { id: number; op: "query"; query: PlanningQuery };
self.onmessage = (event: MessageEvent<Request>) => {
  const m = event.data;
  try {
    if (m.op === "build") { index.build(m.rows, m.revision); self.postMessage({ id: m.id, ok: true, result: { size: index.size, revision: index.revision } }); }
    else if (m.op === "update") { index.update(m.rows, m.removed, m.revision); self.postMessage({ id: m.id, ok: true, result: { size: index.size, revision: index.revision } }); }
    else self.postMessage({ id: m.id, ok: true, result: index.query(m.query) });
  } catch (error) { self.postMessage({ id: m.id, ok: false, error: error instanceof Error ? error.message : String(error) }); }
};
