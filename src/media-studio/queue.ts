/** Scheduler decisions. Pure: the main process feeds it jobs and activity and starts what it returns. */
import { ACTIVE_STATES, type Activity, type Job, type SchedulerMode } from "./types";

/** New underruns keep the queue in Live Performance mode for this long. */
export const UNDERRUN_HOLD_MS = 60_000;

export function schedulerMode(a: Activity, o: { forceLive: boolean; performanceAware: boolean; lastUnderrunAt: number; now: number }): { mode: SchedulerMode; reason: string } {
  if (o.forceLive) return { mode: "live", reason: "Live Performance mode switched on in Settings" };
  if (!o.performanceAware) return { mode: "preparation", reason: "Performance-aware processing is off" };
  if (o.lastUnderrunAt && o.now - o.lastUnderrunAt < UNDERRUN_HOLD_MS) return { mode: "live", reason: "Audio dropouts detected a moment ago" };
  if (a.programLive) return { mode: "live", reason: "VDJ Program output is running" };
  if (a.playingDecks >= 2) return { mode: "live", reason: `${a.playingDecks} decks are playing` };
  if (a.playingDecks === 1) return { mode: "background", reason: "A deck is playing" };
  return { mode: "preparation", reason: "No decks playing" };
}

export function jobsToStart(jobs: Job[], mode: SchedulerMode, paused: boolean, concurrency: number): Job[] {
  if (paused || mode === "live") return [];
  const limit = mode === "background" ? 1 : Math.max(1, Math.min(3, concurrency));
  const busy = jobs.filter((j) => ACTIVE_STATES.includes(j.state)).length;
  return jobs
    .filter((j) => j.state === "queued" || j.state === "deferred")
    .sort((a, b) => a.position - b.position)
    .slice(0, Math.max(0, limit - busy));
}
