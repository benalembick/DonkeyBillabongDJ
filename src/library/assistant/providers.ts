/**
 * Provider abstraction. A provider is just "text in, text out" — prompts, privacy filtering and validation are the same
 * for every provider, so a simulated provider exercises exactly the code a real one would.
 */
import { cleanText } from "./validate";

export interface CompletionRequest { system: string; user: string; maxTokens: number; timeoutMs: number; signal?: AbortSignal }
export interface AssistantProvider { id: string; label: string; model: string; /** Data leaves this computer. */ remote: boolean; /** Not a real model. */ simulated?: boolean; complete(req: CompletionRequest): Promise<string> }

export class ProviderError extends Error { constructor(message: string, readonly retryable: boolean, readonly status?: number) { super(message); } }

/** The IPC surface exposed by the Electron main process (keys never reach the renderer). */
export interface AiBridge {
  complete(req: { protocol: "anthropic" | "openai"; baseUrl: string; model: string; system: string; user: string; maxTokens: number; timeoutMs: number }): Promise<{ ok: true; text: string; inputTokens?: number; outputTokens?: number } | { ok: false; error: string; status?: number; retryable?: boolean }>;
  hasKey(provider: string): Promise<boolean>;
  setKey(provider: string, key: string | null): Promise<void>;
  /** MusicBrainz text lookup (artist + title only), rate-limited in the main process. Absent in the browser build. */
  lookup?(q: { artist: string; title: string }): Promise<{ ok: true; recordings: { score: number; title: string; artist: string; year: number | null; tags: { name: string; count: number }[] }[]; artistTags?: { name: string; count: number }[] } | { ok: false; error: string; retryable?: boolean }>;
}

export interface RemoteConfig { id: "anthropic" | "openai-compatible"; baseUrl: string; model: string }
export function remoteProvider(cfg: RemoteConfig, bridge: AiBridge, usage?: (inTok: number, outTok: number) => void): AssistantProvider {
  return {
    id: cfg.id, label: cfg.id === "anthropic" ? "Anthropic" : "OpenAI-compatible endpoint", model: cfg.model, remote: !isLocalUrl(cfg.baseUrl),
    async complete(req) {
      if (req.signal?.aborted) throw new ProviderError("Cancelled", false);
      const r = await bridge.complete({ protocol: cfg.id === "anthropic" ? "anthropic" : "openai", baseUrl: cfg.baseUrl, model: cfg.model, system: req.system, user: req.user, maxTokens: req.maxTokens, timeoutMs: req.timeoutMs });
      if (!r.ok) throw new ProviderError(cleanText(r.error, 200) || "Provider error", r.retryable ?? (r.status === 429 || (r.status ?? 0) >= 500), r.status);
      usage?.(r.inputTokens ?? 0, r.outputTokens ?? 0);
      return r.text;
    },
  };
}
export const isLocalUrl = (u: string) => { try { const h = new URL(u).hostname; return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1"; } catch { return false; } };
export const DEFAULT_BASE_URL: Record<RemoteConfig["id"], string> = { anthropic: "https://api.anthropic.com", "openai-compatible": "http://localhost:11434/v1" };
