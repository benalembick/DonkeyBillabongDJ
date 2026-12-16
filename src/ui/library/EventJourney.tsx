/**
 * Energy Journey Planner: an SVG timeline (x = elapsed minutes, y = DJ energy 1–10) plus accessible numeric controls.
 * Drag a stage boundary to resize neighbouring stages, drag a target handle up/down to change a stage's target energy.
 * Every visual edit has a numeric equivalent in the table below, and every change updates durations and readiness immediately.
 */
import { useRef, useState } from "react";
import { clock, layout, moveBoundary, normaliseEnergy, peakStage, recoveryStage, stageIssues, totalMinutes } from "../../library/events/journey";
import { STAGE_KINDS, type EventDoc, type Stage, type StageKind } from "../../library/events/types";
import { useEvents, useReadiness } from "./eventHooks";
import { Check, Num, fmtMin } from "./EventWidgets";

const W = 1000, H = 280, PAD = { l: 34, r: 10, t: 12, b: 34 };
const yOf = (e: number) => PAD.t + ((10 - e) / 9) * (H - PAD.t - PAD.b);

export function EventJourney({ event }: { event: EventDoc }) {
  const ev = useEvents(), rep = useReadiness(event.id);
  const [draft, setDraft] = useState<Stage[] | null>(null);       // live drag preview; committed on release
  const stages = draft ?? event.stages;
  const total = Math.max(1, totalMinutes(stages)), segs = layout(stages);
  const svg = useRef<SVGSVGElement>(null);
  const px = (min: number) => PAD.l + (min / total) * (W - PAD.l - PAD.r);
  const [dragOver, setDragOver] = useState<number | null>(null), [dragFrom, setDragFrom] = useState<number | null>(null);
  const cov = new Map(rep?.stages.map((s) => [s.stageId, s]));

  const startDrag = (kind: "boundary" | "target", index: number) => (e: React.PointerEvent) => {
    e.preventDefault(); (e.target as Element).setPointerCapture?.(e.pointerId);
    const base = event.stages, box = svg.current!.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
    const minPerPx = total / ((W - PAD.l - PAD.r) * (box.width / W)), energyPerPx = 9 / ((H - PAD.t - PAD.b) * (box.height / H));
    const move = (m: PointerEvent) => {
      if (kind === "boundary") setDraft(moveBoundary(base, index, (m.clientX - x0) * minPerPx));
      else setDraft(base.map((s, i) => (i === index ? { ...s, energy: normaliseEnergy({ ...s.energy, target: s.energy.target - (m.clientY - y0) * energyPerPx }) } : s)));
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); setDraft((d) => { if (d) ev.update(event.id, (x) => ({ ...x, stages: d })); return null; }); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const key = (kind: "boundary" | "target", index: number) => (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0; if (!d) return; e.preventDefault();
    if (kind === "boundary") ev.moveBoundary(event.id, index, d * (e.shiftKey ? 5 : 1)); else ev.setEnergy(event.id, event.stages[index]!.id, "target", event.stages[index]!.energy.target + d);
  };
  const finish = event.profile.startTime ? clock(event.profile.startTime, totalMinutes(event.stages)) : "";
  const diff = totalMinutes(event.stages) - event.targetMinutes;

  return <div className="ev-journey">
    <div className="ev-card">
      <div className="ev-row"><h3>Energy journey</h3><span className="ev-grow" />
        <span className={`ev-total${diff ? " off" : ""}`}>{fmtMin(totalMinutes(event.stages))} planned of {fmtMin(event.targetMinutes)} target{diff ? ` (${diff > 0 ? "+" : ""}${diff} min)` : ""}{finish ? ` · finishes ~${finish}` : ""}</span>
        <Num label="Target" bare suffix="min" min={5} max={1440} value={event.targetMinutes} onCommit={(v) => ev.update(event.id, (e) => ({ ...e, targetMinutes: v ?? e.targetMinutes }))} /><span className="hint">min target</span>
        <button className="lib-tool" disabled={!diff || !event.stages.length} title="Scale every stage proportionally so the journey equals the target" onClick={() => ev.fitToTarget(event.id)}>Fit stages to target</button></div>
      {event.stages.length === 0 ? <p className="ev-empty">No stages yet. Add one below, or reset to a template from Event Settings.</p> :
        <svg ref={svg} className="ev-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Energy journey: ${stages.map((s) => `${s.name} ${s.minutes} minutes, energy ${s.energy.target}`).join("; ")}`}>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <g key={n}><line x1={PAD.l} x2={W - PAD.r} y1={yOf(n)} y2={yOf(n)} className="ev-grid" /><text x={PAD.l - 6} y={yOf(n) + 4} className="ev-axis" textAnchor="end">{n}</text></g>)}
          {segs.map(({ stage: s, startMin, endMin, index }) => {
            const x1 = px(startMin), x2 = px(endMin), music = s.kind === "music", c = cov.get(s.id);
            return <g key={s.id}>
              <rect x={x1} y={PAD.t} width={Math.max(0, x2 - x1)} height={H - PAD.t - PAD.b} fill={s.color} opacity={0.07} />
              {music && <rect x={x1} y={yOf(s.energy.max)} width={Math.max(0, x2 - x1)} height={Math.max(2, yOf(s.energy.min) - yOf(s.energy.max))} fill={s.color} opacity={0.28} rx={3} />}
              {music ? <line x1={x1} x2={x2} y1={yOf(s.energy.target)} y2={yOf(s.energy.target)} stroke={s.color} strokeWidth={3} /> : <line x1={x1} x2={x2} y1={H - PAD.b - 6} y2={H - PAD.b - 6} stroke={s.color} strokeWidth={3} strokeDasharray="6 4" />}
              {music && x2 - x1 > 14 && <circle cx={(x1 + x2) / 2} cy={yOf(s.energy.target)} r={7} fill={s.color} stroke="#0b0e13" strokeWidth={2} className="ev-handle" tabIndex={0} role="slider" aria-label={`${s.name} target energy`} aria-valuemin={1} aria-valuemax={10} aria-valuenow={s.energy.target} onPointerDown={startDrag("target", index)} onKeyDown={key("target", index)} />}
              {x2 - x1 > 38 && <text x={(x1 + x2) / 2} y={H - PAD.b + 14} className="ev-stage-label" textAnchor="middle">{s.icon} {s.name.length > 16 && x2 - x1 < 110 ? s.name.slice(0, 14) + "…" : s.name}</text>}
              {x2 - x1 > 38 && <text x={(x1 + x2) / 2} y={H - PAD.b + 27} className="ev-axis" textAnchor="middle">{s.minutes} min{music && c ? ` · ${c.eligibleCount}${s.suggestedCount ? `/${s.suggestedCount}` : ""} tracks` : ""}</text>}
            </g>;
          })}
          <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} className="ev-grid strong" />
          {/* boundaries are drawn last so no stage band can cover them; the wide transparent line is the hit area */}
          {segs.slice(0, -1).map(({ stage: s, endMin, index }) => <g key={`b${s.id}`} className="ev-boundary-g" tabIndex={0} role="slider" aria-label={`Boundary after ${s.name}, minute ${endMin}`} aria-valuenow={endMin} aria-valuemin={0} aria-valuemax={total} onPointerDown={startDrag("boundary", index)} onKeyDown={key("boundary", index)}>
            <line x1={px(endMin)} x2={px(endMin)} y1={PAD.t} y2={H - PAD.b} stroke="transparent" strokeWidth={16} style={{ cursor: "ew-resize" }} /><line x1={px(endMin)} x2={px(endMin)} y1={PAD.t} y2={H - PAD.b} className="ev-boundary" /></g>)}
        </svg>}
      <p className="hint">Drag a boundary to trade minutes between neighbouring stages, or drag a dot up or down for target energy (arrow keys also work; Shift+←/→ moves 5 minutes). Bands show each stage’s minimum–maximum energy. The curve may rise, fall and peak more than once.</p>
    </div>
    <div className="ev-card">
      <div className="ev-row"><h3>Stages</h3><span className="ev-grow" />
        <button className="lib-tool" onClick={() => ev.addStage(event.id, { name: "New stage", minutes: 15, min: 4, target: 6, max: 8 })}>+ Add stage</button>
        <button className="lib-tool" onClick={() => ev.addStage(event.id, recoveryStage())}>+ Recovery</button>
        <button className="lib-tool" onClick={() => ev.addStage(event.id, peakStage())}>+ Peak</button>
        <button className="lib-tool" onClick={() => ev.addStage(event.id, { name: "Announcement", kind: "announcement", minutes: 5, min: 1, target: 1, max: 10, color: "#9aa7b4", icon: "📣" })}>+ Announcement</button>
        <button className="lib-tool" disabled={!event.templateId} title="Replace the stages with this event's template (restrictions, requests and lists are kept)" onClick={() => { if (window.confirm("Reset the energy journey to the template? Stage pools and selections will be removed.")) ev.resetJourney(event.id); }}>Reset to template</button></div>
      <table className="ev-table ev-stages"><thead><tr><th /><th>Stage</th><th>Type</th><th>Min</th><th title="Minimum energy">E min</th><th title="Target energy">E target</th><th title="Maximum energy">E max</th><th>Optional</th><th>Colour</th><th /></tr></thead>
        <tbody>{event.stages.map((s, i) => {
          const music = s.kind === "music", issues = stageIssues(s);
          return <tr key={s.id} draggable onDragStart={() => setDragFrom(i)} onDragEnd={() => { setDragFrom(null); setDragOver(null); }} onDragOver={(e) => { if (dragFrom != null) { e.preventDefault(); setDragOver(i); } }} onDrop={(e) => { e.preventDefault(); if (dragFrom != null) ev.moveStage(event.id, dragFrom, i); setDragFrom(null); setDragOver(null); }} className={dragOver === i ? "over" : ""}>
            <td className="ev-grip" title="Drag to reorder" aria-hidden>⠿</td>
            <td><input className="ev-name-input" aria-label={`Stage ${i + 1} name`} defaultValue={s.name} key={s.name} onBlur={(e) => e.target.value.trim() && e.target.value !== s.name && ev.patchStage(event.id, s.id, { name: e.target.value.trim() })} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />{issues.map((x) => <div key={x} className="ev-bad small">{x}</div>)}</td>
            <td><select aria-label="Stage type" value={s.kind} onChange={(e) => ev.patchStage(event.id, s.id, { kind: e.target.value as StageKind })}>{STAGE_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></td>
            <td><Num bare label={`${s.name} minutes`} min={0} max={1440} value={s.minutes} onCommit={(v) => ev.patchStage(event.id, s.id, { minutes: v ?? s.minutes })} /></td>
            {(["min", "target", "max"] as const).map((f) => <td key={f}>{music ? <Num bare label={`${s.name} ${f} energy`} min={1} max={10} value={s.energy[f]} onCommit={(v) => v != null && ev.setEnergy(event.id, s.id, f, v)} /> : "—"}</td>)}
            <td><Check label="" checked={s.optional} onChange={(v) => ev.patchStage(event.id, s.id, { optional: v })} title="An optional stage does not hold up readiness" /></td>
            <td><input type="color" aria-label={`${s.name} colour`} value={s.color} onChange={(e) => ev.patchStage(event.id, s.id, { color: e.target.value })} /></td>
            <td className="ev-rowbtns"><button className="tiny" disabled={i === 0} aria-label="Move stage up" onClick={() => ev.moveStage(event.id, i, i - 1)}>↑</button><button className="tiny" disabled={i === event.stages.length - 1} aria-label="Move stage down" onClick={() => ev.moveStage(event.id, i, i + 1)}>↓</button><button className="tiny" aria-label="Duplicate stage" title="Duplicate" onClick={() => ev.duplicateStage(event.id, s.id)}>⧉</button><button className="tiny" aria-label="Remove stage" title="Remove (tracks and crates are not affected)" onClick={() => ev.removeStage(event.id, s.id)}>×</button></td>
          </tr>;
        })}</tbody></table>
      <details className="ev-more"><summary>Stage details (description, limits, mood, notes, preferences)</summary>
        {event.stages.map((s) => <StageDetails key={s.id} event={event} stage={s} />)}
      </details>
    </div>
  </div>;
}

function StageDetails({ event, stage: s }: { event: EventDoc; stage: Stage }) {
  const ev = useEvents(); const patch = (p: Partial<Stage>) => ev.patchStage(event.id, s.id, p);
  const txt = (label: string, k: "description" | "mood" | "audience" | "characteristics" | "notes" | "instructions") => <label className="ev-field"><span>{label}</span><input defaultValue={s[k]} key={s[k]} onBlur={(e) => e.target.value !== s[k] && patch({ [k]: e.target.value })} /></label>;
  const list = (label: string, k: "genres" | "decades") => <label className="ev-field"><span>{label}</span><input defaultValue={s.prefs[k].join(", ")} key={s.prefs[k].join()} placeholder="comma separated" onBlur={(e) => patch({ prefs: { ...s.prefs, [k]: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) } })} /></label>;
  return <fieldset className="ev-stage-detail"><legend>{s.icon} {s.name}</legend>
    <div className="ev-row">{txt("Description", "description")}{txt("Mood", "mood")}{txt("Audience suitability", "audience")}{txt("Musical characteristics", "characteristics")}</div>
    <div className="ev-row"><Num label="Minimum length" nullable suffix="min" min={0} value={s.minMinutes} onCommit={(v) => patch({ minMinutes: v })} /><Num label="Maximum length" nullable suffix="min" min={0} value={s.maxMinutes} onCommit={(v) => patch({ maxMinutes: v })} />
      <Num label="Suggested candidates" nullable min={0} value={s.suggestedCount} onCommit={(v) => patch({ suggestedCount: v })} />
      <Check label="Family-approved only for this stage" checked={s.familyOnly} onChange={(v) => patch({ familyOnly: v })} title="Can only tighten the event rule" /></div>
    <div className="ev-row"><label className="ev-field"><span>Stage-only excluded artists</span><input value={s.restrictions.excludedArtists.join(", ")} onChange={(e) => patch({ restrictions: { ...s.restrictions, excludedArtists: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) } })} /></label><label className="ev-field"><span>Stage-only excluded genres</span><input value={s.restrictions.excludedGenres.join(", ")} onChange={(e) => patch({ restrictions: { ...s.restrictions, excludedGenres: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) } })} /></label><Check label="Require analysed BPM" checked={s.restrictions.requireBpm} onChange={(v) => patch({ restrictions: { ...s.restrictions, requireBpm: v } })} /><Check label="Require analysed key" checked={s.restrictions.requireKey} onChange={(v) => patch({ restrictions: { ...s.restrictions, requireKey: v } })} /></div>
    <div className="ev-row">{list("Preferred genres", "genres")}{list("Preferred decades", "decades")}
      <Num label="Prefer familiarity ≥" nullable min={1} max={10} value={s.prefs.minFamiliarity} onCommit={(v) => patch({ prefs: { ...s.prefs, minFamiliarity: v } })} />
      <Num label="Prefer danceability ≥" nullable min={1} max={10} value={s.prefs.minDanceability} onCommit={(v) => patch({ prefs: { ...s.prefs, minDanceability: v } })} />
      <Num label="Prefer sing-along ≥" nullable min={1} max={10} value={s.prefs.minSingalong} onCommit={(v) => patch({ prefs: { ...s.prefs, minSingalong: v } })} /></div>
    <div className="ev-row">{txt("Notes", "notes")}{txt("Special instructions", "instructions")}</div>
    <p className="hint">Preferences rank candidates and show warnings. Stage restrictions can only tighten inherited event restrictions; they never weaken family/content safety.</p>
  </fieldset>;
}
