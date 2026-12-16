/** Renderer glue for Event Sets: subscriptions, cached readiness, and a window event so any part of the app can open an event. */
import { useSyncExternalStore } from "react";
import { useApp } from "../context";
import type { EventService, ActiveEvent } from "../../library/events/EventStore";
import type { EventDoc } from "../../library/events/types";
import type { ReadinessReport } from "../../library/events/readiness";
import type { StageResult } from "../../library/events/pools";

export type EventTab = "events" | "overview" | "plan" | "journey" | "tracks" | "requests" | "readiness" | "settings";
export const EVENT_TABS: { id: EventTab; label: string; icon: string; hint: string }[] = [
  { id: "events", label: "My Events", icon: "▤", hint: "All events: create, search, duplicate, archive" },
  { id: "overview", label: "Overview", icon: "◎", hint: "Event profile, audience and music requirements" },
  { id: "plan", label: "Event Plan", icon: "▥", hint: "Timeline, inherited energy, allocation, preparation and confirmed plans" },
  { id: "journey", label: "Energy Journey", icon: "∿", hint: "Stages, durations and the planned energy curve" },
  { id: "tracks", label: "Event Tracks", icon: "♪", hint: "Candidate pools, selected tracks, must-play and do-not-play" },
  { id: "requests", label: "Requests", icon: "✉", hint: "Song requests and matching" },
  { id: "readiness", label: "Readiness", icon: "✓", hint: "Is the event prepared? What still needs attention" },
  { id: "settings", label: "Event Settings", icon: "☰", hint: "Restrictions, coverage targets, status and lifecycle" },
];
const EVT = "dbdj:event-open";
export interface EventRequestOpen { tab: EventTab; eventId?: string; stageId?: string; view?: string }
export const openEvent = (r: EventRequestOpen) => window.dispatchEvent(new CustomEvent<EventRequestOpen>(EVT, { detail: r }));
export const onEventOpen = (cb: (r: EventRequestOpen) => void) => { const h = (e: Event) => cb((e as CustomEvent<EventRequestOpen>).detail); window.addEventListener(EVT, h); return () => window.removeEventListener(EVT, h); };

export const useEvents = (): EventService => useApp().events;
let rev = 0;
/** Re-renders when events, the library, intelligence, collections or playlists change. Evaluation itself is cached in the service. */
export function useEventRevision(): number {
  const app = useApp(), ev = app.events;
  return useSyncExternalStore((cb) => {
    const bump = () => { rev++; cb(); };
    const us = [ev.on("change", bump), app.trackIntelligence.on("change", bump), app.collections.on("change", bump), app.playlists.on("change", bump), app.library.on("change", bump)];
    return () => us.forEach((u) => u());
  }, () => rev);
}
export function useEventDocs(): EventDoc[] { const ev = useEvents(); useEventRevision(); return ev.all(); }
export function useEvent(id: string | null | undefined): EventDoc | undefined { const ev = useEvents(); useEventRevision(); return id ? ev.get(id) : undefined; }
export function useActiveEvent(): ActiveEvent & { event: EventDoc | undefined } { const ev = useEvents(); useEventRevision(); const a = ev.getActive(); return { ...a, event: ev.get(a.eventId) }; }
export function useReadiness(id: string | null | undefined): ReadinessReport | null { const ev = useEvents(); useEventRevision(); return id ? ev.readiness(id) : null; }
export function useStageResults(id: string | null | undefined): StageResult[] { const ev = useEvents(); useEventRevision(); return id ? ev.stageResults(id) : []; }
