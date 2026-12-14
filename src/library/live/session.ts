/**
 * Session lifecycle and timing (pure functions over a plain `Session`, with `now` always passed in).
 * Starting, pausing, changing stage or ending a session NEVER touches audio, decks, Auto DJ, recording or lighting, and stage
 * progression is manual: a timer that reaches its target only produces an advisory Notice.
 */
import type { EventDoc, Stage } from "../events/types";
import { emptyPlayed, type Feedback, type Notice, type Session } from "./types";

const MIN = 60_000;
export const newSession = (event: EventDoc | null, now: number, id = `ses_${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`): Session => {
  const first = event?.stages.find((s) => s.kind === "music") ?? event?.stages[0] ?? null;
  return { version: 1, id, eventId: event?.id ?? null, startedAt: now, endedAt: null, paused: false, pausedAt: null, pausedMs: 0, stageId: first?.id ?? null, clocks: first ? { [first.id]: { enteredClock: 0, accruedMs: 0 } } : {}, adjustments: {}, skipped: [], finished: [], notices: {}, feedback: [], played: emptyPlayed(), shown: [], requestLog: [], dismissedRecs: [], pinned: [] };
};

/** Session clock (ms): wall time minus paused time. Frozen while paused or after the end. */
export function clock(s: Session, now: number): number {
  const stop = s.endedAt ?? (s.paused && s.pausedAt != null ? s.pausedAt : now);
  return Math.max(0, stop - s.startedAt - s.pausedMs);
}
export const isRunning = (s: Session | null): s is Session => !!s && s.endedAt == null;

export function pause(s: Session, now: number): Session { return s.paused || s.endedAt != null ? s : { ...s, paused: true, pausedAt: now }; }
export function resume(s: Session, now: number): Session { return !s.paused || s.pausedAt == null ? s : { ...s, paused: false, pausedMs: s.pausedMs + (now - s.pausedAt), pausedAt: null }; }
export function end(s: Session, now: number): Session {
  if (s.endedAt != null) return s;
  const c = clock(s, now), cur = s.stageId ? s.clocks[s.stageId] : null;
  return { ...s, endedAt: now, paused: false, pausedAt: null, clocks: s.stageId && cur?.enteredClock != null ? { ...s.clocks, [s.stageId]: { enteredClock: null, accruedMs: cur.accruedMs + (c - cur.enteredClock) } } : s.clocks };
}

/** Time spent in a stage during this session (accrues only while that stage is current and the clock runs). */
export function stageElapsedMs(s: Session, stageId: string, now: number): number {
  const c = s.clocks[stageId]; if (!c) return 0;
  return c.accruedMs + (c.enteredClock != null ? Math.max(0, clock(s, now) - c.enteredClock) : 0);
}

/** Move to another stage (any direction). Manual only. The previous stage keeps its accrued time, so returning to it resumes the count. */
export function setStage(s: Session, event: EventDoc, stageId: string, now: number): Session {
  if (s.stageId === stageId || !event.stages.some((x) => x.id === stageId)) return s;
  const c = clock(s, now), clocks = { ...s.clocks };
  if (s.stageId) { const cur = clocks[s.stageId]; if (cur?.enteredClock != null) clocks[s.stageId] = { enteredClock: null, accruedMs: cur.accruedMs + (c - cur.enteredClock) }; }
  clocks[stageId] = { enteredClock: c, accruedMs: clocks[stageId]?.accruedMs ?? 0 };
  return { ...s, stageId, clocks, skipped: s.skipped.filter((x) => x !== stageId) };
}
export function adjacentStage(event: EventDoc, s: Session, dir: 1 | -1): Stage | null {
  const i = event.stages.findIndex((x) => x.id === s.stageId);
  for (let j = i + dir; j >= 0 && j < event.stages.length; j += dir) if (!s.skipped.includes(event.stages[j]!.id)) return event.stages[j]!;
  return null;
}
export const nextStage = (e: EventDoc, s: Session, now: number) => { const n = adjacentStage(e, s, 1); return n ? setStage(s, e, n.id, now) : s; };
export const previousStage = (e: EventDoc, s: Session, now: number) => { const n = adjacentStage(e, s, -1); return n ? setStage(s, e, n.id, now) : s; };

/** Extend (+) or shorten (−) a stage by minutes for this session only. Never below the time already spent (rounded up) or zero. */
export function adjustStage(s: Session, event: EventDoc, stageId: string, deltaMin: number, _now?: number): Session {
  const st = event.stages.find((x) => x.id === stageId); if (!st) return s;
  const cur = s.adjustments[stageId] ?? 0, floor = -st.minutes;
  return { ...s, adjustments: { ...s.adjustments, [stageId]: Math.max(floor, cur + deltaMin) } };
}
/** Finish a stage early: its planned length becomes the time actually spent, then (manually requested) move on. */
export function finishStageEarly(s: Session, event: EventDoc, stageId: string, now: number): Session {
  const st = event.stages.find((x) => x.id === stageId); if (!st) return s;
  const spent = stageElapsedMs(s, stageId, now) / MIN;
  const next = { ...s, adjustments: { ...s.adjustments, [stageId]: Math.round((spent - st.minutes) * 10) / 10 }, finished: [...new Set([...s.finished, stageId])] };
  const n = adjacentStage(event, next, 1);
  return s.stageId === stageId && n ? setStage(next, event, n.id, now) : next;
}
/** Skip an OPTIONAL stage (a required stage cannot be skipped). */
export function skipStage(s: Session, event: EventDoc, stageId: string, now: number): Session {
  const st = event.stages.find((x) => x.id === stageId); if (!st?.optional) return s;
  const next = { ...s, skipped: [...new Set([...s.skipped, stageId])] };
  if (s.stageId !== stageId) return next;
  const n = adjacentStage(event, next, 1) ?? adjacentStage(event, next, -1);
  return n ? setStage(next, event, n.id, now) : next;
}

export const plannedMinutes = (st: Stage, s: Session) => Math.max(0, st.minutes + (s.adjustments[st.id] ?? 0));
export interface Timing {
  plannedEventMin: number; adjustedEventMin: number; elapsedMin: number; remainingMin: number; differenceMin: number;
  stage: { id: string; plannedMin: number; adjustedMin: number; elapsedMin: number; remainingMin: number } | null;
  perStage: { id: string; name: string; plannedMin: number; adjustedMin: number; actualMin: number; skipped: boolean }[];
}
/** Planned (original) versus actual/adjusted timing. The original plan figures never change. */
export function timing(s: Session, event: EventDoc | null, now: number): Timing {
  const elapsed = clock(s, now) / MIN;
  if (!event) return { plannedEventMin: 0, adjustedEventMin: 0, elapsedMin: elapsed, remainingMin: 0, differenceMin: 0, stage: null, perStage: [] };
  const per = event.stages.map((st) => ({ id: st.id, name: st.name, plannedMin: st.minutes, adjustedMin: s.skipped.includes(st.id) ? 0 : plannedMinutes(st, s), actualMin: stageElapsedMs(s, st.id, now) / MIN, skipped: s.skipped.includes(st.id) }));
  const planned = event.stages.reduce((n, x) => n + x.minutes, 0), adjusted = per.reduce((n, x) => n + x.adjustedMin, 0);
  // Remaining: unfinished time in the current stage + the adjusted length of stages not yet entered.
  let remaining = 0; const curIdx = event.stages.findIndex((x) => x.id === s.stageId);
  per.forEach((p, i) => { if (p.skipped) return; if (i === curIdx) remaining += Math.max(0, p.adjustedMin - p.actualMin); else if (!(s.clocks[p.id]) && i > curIdx) remaining += p.adjustedMin; });
  const cur = per[curIdx];
  return { plannedEventMin: planned, adjustedEventMin: adjusted, elapsedMin: elapsed, remainingMin: remaining, differenceMin: adjusted - planned, stage: cur ? { id: cur.id, plannedMin: cur.plannedMin, adjustedMin: cur.adjustedMin, elapsedMin: cur.actualMin, remainingMin: cur.adjustedMin - cur.actualMin } : null, perStage: per };
}
/** Stage lengths a DJ may explicitly choose to save into the event (never done automatically). */
export function timingPatch(s: Session, event: EventDoc): { stageId: string; minutes: number }[] {
  return event.stages.filter((st) => (s.adjustments[st.id] ?? 0) !== 0).map((st) => ({ stageId: st.id, minutes: plannedMinutes(st, s) }));
}

// ── advisory notices (never advance a stage, interrupt playback or override a restriction) ──────────
export interface NoticeInput { event: EventDoc | null; played: ReadonlySet<string>; eligibleMustPlay?: (ref: string) => string[]; trackExists?: (ref: string) => boolean; unavailable?: (ref: string) => boolean; wallNow?: Date }
export function notices(s: Session, input: NoticeInput, now: number): Notice[] {
  const ev = input.event; if (!ev || s.endedAt != null) return [];
  const out: Notice[] = [], t = timing(s, ev, now), c = clock(s, now), stage = ev.stages.find((x) => x.id === s.stageId);
  if (stage && t.stage && !s.skipped.includes(stage.id) && stage.kind !== "break") {
    if (t.stage.adjustedMin > 0 && t.stage.remainingMin <= 0) out.push({ key: `stage-due:${stage.id}:${t.stage.adjustedMin}`, kind: t.stage.remainingMin < -5 ? "stage-overrun" : "stage-due", severity: "info", text: `“${stage.name}” has reached its ${Math.round(t.stage.adjustedMin)} min target. Move on, extend it, or dismiss this reminder.` });
  }
  if (t.plannedEventMin > 0 && t.remainingMin > 0 && t.remainingMin <= 10 && (ev.mustPlay.some((m) => !input.played.has(m.ref)))) out.push({ key: "event-ending", kind: "event-ending", severity: "warn", text: `About ${Math.max(1, Math.round(t.remainingMin))} min of the event remain and ${ev.mustPlay.filter((m) => !input.played.has(m.ref)).length} must-play track(s) are still unplayed.` });
  const wall = input.wallNow ?? new Date(now);
  for (const m of ev.mustPlay) {
    if (input.played.has(m.ref)) continue;
    const label = m.reason || m.ref;
    if (input.trackExists && !input.trackExists(m.ref)) { out.push({ key: `mp-unavail:${m.id}`, kind: "must-play-unavailable", severity: "warn", text: `Must-play track is no longer in the library (${label}).` }); continue; }
    if (input.unavailable?.(m.ref)) out.push({ key: `mp-unavail:${m.id}`, kind: "must-play-unavailable", severity: "warn", text: `A must-play track’s file is unavailable (${label}).` });
    const why = input.eligibleMustPlay?.(m.ref) ?? []; if (why.length) out.push({ key: `mp-conflict:${m.id}`, kind: "must-play-conflict", severity: "warn", text: `A must-play track conflicts with this event’s restrictions: ${why[0]}. It will not be recommended until you resolve this.` });
    if (m.stageId && m.stageId === s.stageId && t.stage && t.stage.remainingMin <= 5 && t.stage.adjustedMin > 0) out.push({ key: `mp-stage:${m.id}:${m.stageId}`, kind: "must-play-stage-ending", severity: "warn", text: `The stage this must-play track was planned for is ending in about ${Math.max(0, Math.round(t.stage.remainingMin))} min.` });
    const hm = /^(\d{1,2}):(\d{2})$/.exec(m.time.trim());
    if (hm) { const target = new Date(wall); target.setHours(Number(hm[1]), Number(hm[2]), 0, 0); const diff = (target.getTime() - wall.getTime()) / MIN; if (diff <= 10 && diff > -30) out.push({ key: `mp-time:${m.id}:${m.time}`, kind: "must-play-time", severity: "info", text: diff >= 0 ? `A must-play track was requested for ${m.time} (in about ${Math.round(diff)} min).` : `A must-play track was requested for ${m.time} and has not been played.` }); }
  }
  return out.filter((n) => { const st = s.notices[n.key]; return !st?.dismissed && !(st?.until != null && c < st.until); });
}
export const dismissNotice = (s: Session, key: string): Session => ({ ...s, notices: { ...s.notices, [key]: { dismissed: true } } });
/** Hide a reminder for `minutes` of session time. */
export const postponeNotice = (s: Session, key: string, minutes: number, now: number): Session => ({ ...s, notices: { ...s.notices, [key]: { until: clock(s, now) + minutes * MIN } } });

// ── feedback (current session only; no learning) ────────────────────────────────────────────
export function addFeedback(s: Session, ref: string, rating: 1 | 2 | 3 | 4 | 5, now: number): Session {
  const f: Feedback = { id: `fb_${now.toString(36)}${s.feedback.length}`, ref, stageId: s.stageId, rating, at: now };
  // One rating per track per stage: a new rating replaces the previous one (quick correction).
  return { ...s, feedback: [...s.feedback.filter((x) => !(x.ref === ref && x.stageId === s.stageId)), f] };
}
export const undoFeedback = (s: Session, id: string): Session => ({ ...s, feedback: s.feedback.filter((f) => f.id !== id) });
