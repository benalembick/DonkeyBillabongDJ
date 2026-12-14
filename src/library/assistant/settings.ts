/** Assistant settings. Local-only by default; nothing leaves the computer until the user turns external AI on and acknowledges what is sent. */
import { useSyncExternalStore } from "react";
import type { SimulatedMode } from "./simulated";

export type ProviderChoice = "local" | "simulated" | "anthropic" | "openai-compatible";
export interface AssistantSettings {
  provider: ProviderChoice;
  model: string;
  baseUrl: string;
  /** Offline mode blocks every network request regardless of other settings. */
  offline: boolean;
  /** The provider the user acknowledged the data-sharing notice for. Consent is per provider+model+endpoint. */
  consent: { provider: ProviderChoice; model: string; baseUrl: string; at: number } | null;
  maxTracksPerJob: number; batchSize: number; requestsPerMinute: number; timeoutMs: number; retries: number;
  pauseDuringPlayback: boolean;
  simulatedMode: SimulatedMode;
  usage: { requests: number; tracksSent: number; inputTokens: number; outputTokens: number; since: number };
}
export const DEFAULT_SETTINGS: AssistantSettings = {
  provider: "local", model: "claude-sonnet-5-5", baseUrl: "", offline: false, consent: null,
  maxTracksPerJob: 500, batchSize: 10, requestsPerMinute: 30, timeoutMs: 30_000, retries: 2, pauseDuringPlayback: false,
  simulatedMode: "ok", usage: { requests: 0, tracksSent: 0, inputTokens: 0, outputTokens: 0, since: 0 },
};
const KEY = "dbdj.assistant.settings.v1";
const clamp = (n: unknown, lo: number, hi: number, d: number) => (typeof n === "number" && Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : d);
export function sanitizeSettings(raw: unknown): AssistantSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<AssistantSettings>;
  const providers: ProviderChoice[] = ["local", "simulated", "anthropic", "openai-compatible"];
  const c = o.consent && typeof o.consent === "object" ? o.consent : null;
  return {
    provider: providers.includes(o.provider as ProviderChoice) ? (o.provider as ProviderChoice) : "local",
    model: typeof o.model === "string" && o.model.length < 80 ? o.model : DEFAULT_SETTINGS.model,
    baseUrl: typeof o.baseUrl === "string" && o.baseUrl.length < 200 ? o.baseUrl : "",
    offline: !!o.offline,
    consent: c && providers.includes(c.provider) ? { provider: c.provider, model: String(c.model ?? ""), baseUrl: String(c.baseUrl ?? ""), at: Number(c.at) || 0 } : null,
    maxTracksPerJob: clamp(o.maxTracksPerJob, 1, 100_000, 500), batchSize: clamp(o.batchSize, 1, 25, 10),
    requestsPerMinute: clamp(o.requestsPerMinute, 1, 300, 30), timeoutMs: clamp(o.timeoutMs, 3000, 120_000, 30_000), retries: clamp(o.retries, 0, 5, 2),
    pauseDuringPlayback: !!o.pauseDuringPlayback,
    simulatedMode: (["ok", "malformed", "unsafe", "fail", "rate-limit", "slow"] as const).includes(o.simulatedMode as SimulatedMode) ? (o.simulatedMode as SimulatedMode) : "ok",
    usage: { requests: clamp(o.usage?.requests, 0, 1e9, 0), tracksSent: clamp(o.usage?.tracksSent, 0, 1e9, 0), inputTokens: clamp(o.usage?.inputTokens, 0, 1e12, 0), outputTokens: clamp(o.usage?.outputTokens, 0, 1e12, 0), since: Number(o.usage?.since) || 0 },
  };
}
let state: AssistantSettings = (() => { try { return sanitizeSettings(JSON.parse(localStorage.getItem(KEY) ?? "{}")); } catch { return { ...DEFAULT_SETTINGS }; } })();
const subs = new Set<() => void>();
export const getAssistantSettings = () => state;
export function setAssistantSettings(patch: Partial<AssistantSettings>) {
  state = sanitizeSettings({ ...state, ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
  subs.forEach((f) => f());
}
export const useAssistantSettings = () => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, getAssistantSettings);

/** Is sending data to this provider currently permitted? Needs: not offline, a non-local provider chosen and consent for exactly this configuration. */
export function externalAllowed(s: AssistantSettings, networkProvider: boolean): { ok: boolean; reason?: string } {
  if (!networkProvider) return { ok: true };
  if (s.offline) return { ok: false, reason: "Offline mode is on." };
  const c = s.consent;
  if (!c || c.provider !== s.provider || c.model !== s.model || c.baseUrl !== s.baseUrl) return { ok: false, reason: "You have not approved sending data to this provider and model." };
  return { ok: true };
}
