/** Compact access to the active event from any library layout (embedded DJ Deck library or the full Music Library). Selecting a stage only changes context. */
import { useActiveEvent, useEvents, useStageResults } from "./eventHooks";

export function ActiveEventBar({ onBrowse, onOpen, onBack, browsing }: { onBrowse: () => void; onOpen: () => void; onBack: () => void; browsing: boolean }) {
  const ev = useEvents(), { event, stageId } = useActiveEvent(), results = useStageResults(event?.id);
  if (!event) return null;
  const res = results.find((r) => r.stage.id === stageId);
  return <div className="ev-bar" role="group" aria-label="Active event">
    <span className="ev-dot" title="Active event — planning context only. Nothing is playing because of it." aria-hidden>●</span>
    <button className="ev-bar-name" onClick={onOpen} title="Open this event">{event.name}</button>
    <select aria-label="Active stage" value={stageId ?? ""} onChange={(e) => ev.selectStage(e.target.value || null)}>
      <option value="">No stage</option>{event.stages.map((s) => <option key={s.id} value={s.id}>{s.icon} {s.name}</option>)}</select>
    {res && <span className="hint" title="Eligible candidates for the selected stage">{res.eligible.length} eligible · E{res.stage.energy.min}–{res.stage.energy.max}</span>}
    <button className={`lib-tool${browsing ? " on" : ""}`} disabled={!res} onClick={browsing ? onBack : onBrowse} title="Browse the selected stage's eligible tracks with the shared library browser">{browsing ? "Back" : "Stage tracks"}</button>
  </div>;
}
