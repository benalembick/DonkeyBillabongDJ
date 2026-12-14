import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";

// The REAL main-process request path (electron/ai/complete.ts) against a LOCAL mock provider. No external service, key or cost.
const store = new Map<string, unknown>();
vi.mock("../electron/streaming/secureStore", () => ({ secureStore: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { if (v === null) store.delete(k); else store.set(k, v); } } }));
import { complete, hasKey, setKey, type AiRequest } from "../electron/ai/complete";

let server: http.Server, base = "", seen: { url: string; headers: http.IncomingHttpHeaders; body: string }[] = [], mode = "ok";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
      seen.push({ url: req.url ?? "", headers: req.headers, body });
      const send = (code: number, obj: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(typeof obj === "string" ? obj : JSON.stringify(obj)); };
      if (mode === "401") return send(401, { error: "bad key sk-SECRET123456" });
      if (mode === "429") return send(429, {});
      if (mode === "500") return send(500, {});
      if (mode === "slow") return void setTimeout(() => send(200, { choices: [{ message: { content: "late" } }] }), 4500);
      if (mode === "badjson") return send(200, "not json{");
      if (mode === "notext") return send(200, { choices: [] });
      if (req.url?.endsWith("/v1/messages")) return send(200, { content: [{ type: "text", text: "{\"ok\":true}" }], usage: { input_tokens: 11, output_tokens: 7 } });
      send(200, { choices: [{ message: { content: "{\"ok\":true}" } }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
const req = (o: Partial<AiRequest> = {}): AiRequest => ({ protocol: "openai", baseUrl: base, model: "test-model", system: "s", user: "u", maxTokens: 100, timeoutMs: 3000, ...o });

describe("provider HTTP path against a local mock (real credentials never used)", () => {
  it("OpenAI-compatible: success with usage reporting; the key is sent only as a bearer header", async () => {
    mode = "ok"; seen = []; await setKey("openai-compatible", "mock-key-12345678");
    const r = await complete(req()); expect(r).toEqual({ ok: true, text: "{\"ok\":true}", inputTokens: 5, outputTokens: 3 });
    expect(seen[0]!.url).toBe("/chat/completions"); expect(seen[0]!.headers.authorization).toBe("Bearer mock-key-12345678"); expect(seen[0]!.body).not.toContain("mock-key");
  });
  it("Anthropic protocol: x-api-key header, messages endpoint and token usage", async () => {
    mode = "ok"; seen = []; await setKey("anthropic", "mock-anthropic-key-1234");
    const r = await complete(req({ protocol: "anthropic" })); expect(r).toMatchObject({ ok: true, inputTokens: 11, outputTokens: 7 });
    expect(seen[0]!.url).toBe("/v1/messages"); expect(seen[0]!.headers["x-api-key"]).toBe("mock-anthropic-key-1234"); expect(seen[0]!.headers["anthropic-version"]).toBeTruthy();
  });
  it("authentication failure is reported without leaking the key or the provider body, and is not retryable", async () => {
    mode = "401"; const r = await complete(req()); expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.status).toBe(401); expect(r.retryable).toBe(false); expect(r.error).not.toMatch(/sk-SECRET|mock-key/); }
  });
  it("429 and 5xx are retryable; malformed JSON and an empty reply are clean failures", async () => {
    mode = "429"; expect(await complete(req())).toMatchObject({ ok: false, retryable: true });
    mode = "500"; expect(await complete(req())).toMatchObject({ ok: false, retryable: true });
    mode = "badjson"; expect((await complete(req())).ok).toBe(false);
    mode = "notext"; expect(await complete(req())).toMatchObject({ ok: false, error: "Provider reply had no text" });
  });
  it("a slow provider times out and is retryable", async () => {
    mode = "slow"; const r = await complete(req({ timeoutMs: 3000 })); expect(r).toMatchObject({ ok: false, error: "Request timed out", retryable: true });
  }, 15_000);
  it("remote http is refused; remote https needs a saved key; key shape is validated; hasKey reports without revealing", async () => {
    expect(await complete(req({ baseUrl: "http://example.com" }))).toMatchObject({ ok: false, error: "Remote providers must use https" });
    store.clear(); expect(await complete(req({ baseUrl: "https://example.invalid" }))).toMatchObject({ ok: false, error: "No API key saved for this provider" });
    await expect(setKey("anthropic", "short")).rejects.toThrow(); await expect(setKey("anthropic", "has spaces in the key!!")).rejects.toThrow();
    expect(await hasKey("anthropic")).toBe(false); await setKey("anthropic", "abcdefgh12345678"); expect(await hasKey("anthropic")).toBe(true);
  });
});
