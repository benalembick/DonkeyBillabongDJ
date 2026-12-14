/** Renderer glue for the AI Library Assistant: store subscriptions, cached health report, and cross-component "open the assistant here" requests. */
import { useMemo, useSyncExternalStore } from "react";
import type { AssistantService } from "../../library/assistant/service";
import { computeHealth, type HealthReport } from "../../library/assistant/health";
import { computeRecommendations, visibleRecs, type Recommendation } from "../../library/assistant/recommend";
import type { AssistantField, ClassifyMode } from "../../library/assistant/types";
import type { JobDoc } from "../../library/assistant/types";
import { useApp, useLibraryState } from "../context";
import { useCollections } from "../CollectionPanel";
import { useTrackIntelligenceState } from "../TrackIntelligence";
import { useQueryContext } from "./smartHooks";

export type AssistantTab = "overview" | "analyse" | "review" | "family" | "ask" | "crates" | "spreadsheet" | "settings";
export const ASSISTANT_TABS: { id: AssistantTab; label: string; hint: string }[] = [
  { id: "overview", label: "Overview", hint: "Library health, next actions and recommendations" },
  { id: "analyse", label: "Analyse", hint: "Classify tracks in the background" },
  { id: "review", label: "Review Suggestions", hint: "Accept, edit or reject suggested metadata" },
  { id: "family", label: "Family Review", hint: "Decide family suitability yourself, track by track" },
  { id: "ask", label: "Ask AI", hint: "Describe the music you want in plain words" },
  { id: "crates", label: "Smart Crate Assistant", hint: "Draft Smart Crates from a description" },
  { id: "spreadsheet", label: "Spreadsheet (CSV)", hint: "Download your tracks as a CSV, fill in missing details, and upload it back" },
  { id: "settings", label: "Settings", hint: "Provider, privacy, limits and preferences" },
];

/** A request to open the assistant on a tab, optionally pre-filling an analysis scope (tracks chosen elsewhere in the library). */
export interface AssistantRequest { tab: AssistantTab; refs?: string[]; label?: string; fields?: AssistantField[]; mode?: ClassifyMode; ask?: string }
const EVT = "dbdj:assistant-open";
export const openAssistant = (r: AssistantRequest) => window.dispatchEvent(new CustomEvent<AssistantRequest>(EVT, { detail: r }));
export const onAssistantOpen = (cb: (r: AssistantRequest) => void) => { const h = (e: Event) => cb((e as CustomEvent<AssistantRequest>).detail); window.addEventListener(EVT, h); return () => window.removeEventListener(EVT, h); };

export const useAssistantService = (): AssistantService => useApp().assistant;

/** Bumps whenever suggestions or jobs change. */
export function useAssistantRevision(): number {
  const a = useAssistantService();
  return useSyncExternalStore((cb) => { const u1 = a.suggestions.on("change", cb), u2 = a.jobs.on("change", cb); return () => { u1(); u2(); }; }, () => a.suggestions.revision + (a.jobs.current()?.updatedAt ?? 0) + (a.jobs.current()?.processed ?? 0));
}

export function useCurrentJob(): JobDoc | null {
  const a = useAssistantService(); useAssistantRevision();
  return a.jobs.current();
}

export function useHealth(): { health: HealthReport; recs: Recommendation[]; allRecs: Recommendation[] } {
  const a = useAssistantService(), { tracks } = useLibraryState(), intel = useTrackIntelligenceState(), { collections } = useCollections(), ctx = useQueryContext();
  const rev = useAssistantRevision();
  return useMemo(() => {
    const health = computeHealth(tracks, ctx, intel, a.suggestions);
    const allRecs = computeRecommendations(tracks, ctx, intel, collections, health);
    return { health, allRecs, recs: visibleRecs(allRecs) };
  }, [tracks, ctx, intel, collections, rev, a]); // eslint-disable-line react-hooks/exhaustive-deps
}
