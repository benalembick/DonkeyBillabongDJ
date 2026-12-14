/**
 * AI Library Assistant — provider calls run here, in the main process, so API keys (encrypted with the OS keychain via
 * safeStorage) never reach the renderer or any log. Only a validated text request goes out; nothing about the user's files.
 */
import { secureStore } from "../streaming/secureStore";

export interface AiRequest { protocol: "anthropic" | "openai"; baseUrl: string; model: string; system: string; user: string; maxTokens: number; timeoutMs: number }
export type AiResult = { ok: true; text: string; inputTokens?: number; outputTokens?: number } | { ok: false; error: string; status?: number; retryable?: boolean };

const keyName = (p: string) => `ai-key:${p === "anthropic" ? "anthropic" : "openai-compatible"}`;
export const hasKey = async (provider: string) => !!(await secureStore.get<string>(keyName(provider)));
export async function setKey(provider: string, key: string | null) {
  if (key !== null && (typeof key !== "string" || key.length < 8 || key.length > 400 || /\s/.test(key))) throw new Error("That does not look like an API key");
  await secureStore.set(keyName(provider), key);
}

const isLocal = (u: URL) => ["localhost", "127.0.0.1", "[::1]", "::1"].includes(u.hostname);
/** Strip anything key-shaped from an error before it is shown or logged. */
const scrub = (s: string) => s.replace(/(sk-[A-Za-z0-9_-]{6,}|Bearer\s+\S+|x-api-key\S*)/gi, "[redacted]").slice(0, 240);

export async function complete(req: AiRequest): Promise<AiResult> {
  try {
    if (!req || (req.protocol !== "anthropic" && req.protocol !== "openai")) return { ok: false, error: "Unsupported provider protocol" };
    const url = new URL(req.baseUrl);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal(url))) return { ok: false, error: "Remote providers must use https" };
    if (typeof req.model !== "string" || !req.model || req.model.length > 80) return { ok: false, error: "Invalid model name" };
    if (typeof req.system !== "string" || typeof req.user !== "string" || req.user.length > 600_000) return { ok: false, error: "Request too large" };
    const key = await secureStore.get<string>(keyName(req.protocol === "anthropic" ? "anthropic" : "openai-compatible"));
    if (!key && !isLocal(url)) return { ok: false, error: "No API key saved for this provider" };
    const base = req.baseUrl.replace(/\/+$/, ""), ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), Math.max(3000, Math.min(120_000, req.timeoutMs)));
    try {
      const anthropic = req.protocol === "anthropic";
      const res = await fetch(anthropic ? `${base}/v1/messages` : `${base}/chat/completions`, {
        method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", ...(anthropic ? { "x-api-key": key ?? "", "anthropic-version": "2023-06-01" } : key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify(anthropic
          ? { model: req.model, max_tokens: Math.min(8192, req.maxTokens), system: req.system, messages: [{ role: "user", content: req.user }] }
          : { model: req.model, max_tokens: Math.min(8192, req.maxTokens), messages: [{ role: "system", content: req.system }, { role: "user", content: req.user }] }),
      });
      if (!res.ok) { const retryable = res.status === 429 || res.status >= 500; return { ok: false, status: res.status, retryable, error: `Provider returned HTTP ${res.status}${res.status === 401 ? " — check the API key" : ""}` }; }
      const j = (await res.json()) as { content?: { type: string; text?: string }[]; choices?: { message?: { content?: string } }[]; usage?: { input_tokens?: number; output_tokens?: number; prompt_tokens?: number; completion_tokens?: number } };
      const text = anthropic ? j.content?.filter((c) => c.type === "text").map((c) => c.text ?? "").join("") : j.choices?.[0]?.message?.content;
      if (typeof text !== "string") return { ok: false, error: "Provider reply had no text" };
      return { ok: true, text, inputTokens: j.usage?.input_tokens ?? j.usage?.prompt_tokens, outputTokens: j.usage?.output_tokens ?? j.usage?.completion_tokens };
    } finally { clearTimeout(timer); }
  } catch (e) {
    const aborted = e instanceof Error && e.name === "AbortError";
    return { ok: false, error: aborted ? "Request timed out" : scrub(e instanceof Error ? e.message : String(e)), retryable: aborted || /fetch failed|ECONN|ENOTFOUND/i.test(String(e)) };
  }
}
