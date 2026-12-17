/**
 * Browser-side remote client: session, WebSocket with reconnection, authoritative state store, command sending.
 * Rules it enforces (see docs/architecture/REMOTE_COMPANION.md):
 *  - the host is the only source of truth: nothing is optimistic except a control the user is holding;
 *  - a dropped connection never replays commands (pending ones fail locally; the next connection starts clean);
 *  - controls are unavailable until an authoritative snapshot has arrived.
 */
import { MAX_DECKS, PROTOCOL_VERSION, type CollectionSummary, type DeckTick, type HostInfo, type LibraryPage, type LibraryQuery, type RemoteCommand, type RemoteState, type ServerMsg, type Capability, type AutoDjAction } from "../protocol";
import { ParamCoalescer } from "../gate";
import { AudioListener } from "./listener";

export type Conn = "checking" | "unpaired" | "connecting" | "connected" | "poor" | "reconnecting" | "disconnected" | "expired";

export interface ClientState {
  conn: Conn;
  /** Last measured round trip (ms). */
  rtt: number | null;
  device: { id: string; name: string; profile: string } | null;
  caps: Capability[];
  host: HostInfo | null;
  remote: RemoteState | null;
  locked: boolean;
  rev: number;
  /** Why the last disconnect happened (host revoked, timeout…). */
  notice: string | null;
  levels: number[];
  masterLevel: number;
}

export interface CmdResult { ok: boolean; reason?: string; code?: string }
type Listener = () => void;

export class RemoteClient {
  private s: ClientState = { conn: "checking", rtt: null, device: null, caps: [], host: null, remote: null, locked: false, rev: 0, notice: null, levels: [], masterLevel: 0 };
  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private pending = new Map<string, (r: CmdResult) => void>();
  private seq = 0;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lastPong = 0;
  private pingN = 0;
  private pingSent = new Map<number, number>();
  private ticks: { at: number; recv: number; decks: DeckTick[] } | null = null;
  private stopped = false;
  private held = new Set<string>();
  /** Controls the user is touching right now: incoming state for them is ignored (no jumping under the finger). */
  private touching = new Map<string, number>();
  private coalescer = new ParamCoalescer((control, value) => { void this.bus(control, value); }, 40);
  layout = localStorage.getItem("dbdj.remote.layout") ?? "auto";
  /** Remote Audio Output (R2A): lives here so listening survives tab changes. */
  readonly audio = new AudioListener((m) => this.send(m));

  subscribe = (l: Listener) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  getState = () => this.s;
  private set(p: Partial<ClientState>) { this.s = { ...this.s, ...p }; for (const l of this.listeners) l(); }

  canControl(cap: Capability): boolean {
    return (this.s.conn === "connected" || this.s.conn === "poor") && !!this.s.remote && !this.s.locked && this.s.caps.includes(cap);
  }

  // ── session / pairing ────────────────────────────────────────────────────────

  async start(): Promise<void> {
    this.stopped = false;
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("online", this.onOnline);
    window.addEventListener("pagehide", this.releaseAll);
    try {
      const r = await fetch("/api/session", { cache: "no-store" });
      const j = await r.json() as { paired: boolean; device?: ClientState["device"]; caps?: Capability[] };
      if (j.paired) { this.set({ device: j.device ?? null, caps: j.caps ?? [], conn: "connecting" }); this.open(); }
      else this.set({ conn: "unpaired" });
    } catch { this.set({ conn: "disconnected", notice: "Cannot reach the DJ computer." }); this.scheduleReconnect(); }
  }

  async pair(pin: string, name: string, challenge?: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const r = await fetch("/api/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin, name, challenge }) });
      const j = await r.json() as { error?: string };
      if (!r.ok) return { ok: false, error: j.error ?? "Pairing failed" };
      await this.start();
      return { ok: true };
    } catch { return { ok: false, error: "Cannot reach the DJ computer." }; }
  }
  async requestApproval(name: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const r = await fetch("/api/pair/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      const { id } = await r.json() as { id?: string };
      if (!r.ok || !id) return { ok: false, error: "Could not send the request." };
      for (let i = 0; i < 60; i++) {
        await new Promise((res) => setTimeout(res, 2000));
        const st = await (await fetch(`/api/pair/status?id=${encodeURIComponent(id)}`, { cache: "no-store" })).json() as { status: string };
        if (st.status === "approved") { await this.start(); return { ok: true }; }
        if (st.status === "denied") return { ok: false, error: "The host declined the request." };
        if (st.status === "expired") return { ok: false, error: "The request expired." };
      }
      return { ok: false, error: "No answer from the host." };
    } catch { return { ok: false, error: "Cannot reach the DJ computer." }; }
  }
  async logout(): Promise<void> {
    this.stopped = true; this.audio.dispose(); this.close();
    try { await fetch("/api/logout", { method: "POST" }); } catch { /* offline */ }
    this.set({ conn: "unpaired", remote: null, device: null, caps: [] });
  }

  // ── socket ───────────────────────────────────────────────────────────────────

  private open(): void {
    if (this.stopped) return;
    this.close(true);
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0; this.lastPong = performance.now();
      ws.send(JSON.stringify({ t: "hello", v: PROTOCOL_VERSION, now: Date.now(), layout: this.layout }));
      this.pingTimer = setInterval(() => this.ping(), 2000);
      this.audio.onSocketOpen();
    };
    ws.onmessage = (e) => { try { this.onMsg(JSON.parse(String(e.data)) as ServerMsg); } catch { /* ignore malformed */ } };
    ws.onclose = (e) => this.onClose(e.code, e.reason);
    ws.onerror = () => { /* onclose follows */ };
  }
  private close(quiet = false): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    const ws = this.ws; this.ws = null;
    if (ws) { ws.onclose = null; ws.onmessage = null; try { ws.close(); } catch { /* closed */ } }
    this.failPending("Connection lost");
    if (!quiet) this.coalescer.dispose();
  }
  private failPending(reason: string): void { for (const [, cb] of this.pending) cb({ ok: false, reason, code: "unavailable" }); this.pending.clear(); }

  private onClose(code: number, reason: string): void {
    this.audio.onSocketClosed();
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null; this.ws = null;
    this.failPending("Connection lost");
    if (this.stopped) return;
    // 4003 = revoked/expired, 4001 = host disconnected us, 1008/401 = no session.
    if (code === 4003) { this.set({ conn: "expired", remote: null, notice: reason || "This device's access was removed." }); return; }
    this.set({ conn: this.s.remote ? "reconnecting" : "disconnected", notice: code === 4001 ? reason || "Disconnected by the host." : this.s.notice });
    this.scheduleReconnect();
  }
  private scheduleReconnect(): void {
    if (this.timer) return;
    const wait = Math.min(5000, 400 * 2 ** Math.min(this.attempt++, 4));
    this.timer = setTimeout(() => { this.timer = null; void this.reconnect(); }, wait);
  }
  private async reconnect(): Promise<void> {
    if (this.stopped) return;
    try {
      const j = await (await fetch("/api/session", { cache: "no-store" })).json() as { paired: boolean; device?: ClientState["device"]; caps?: Capability[] };
      if (!j.paired) { this.set({ conn: "expired", remote: null, notice: "This device is no longer paired." }); return; }
      this.set({ device: j.device ?? this.s.device, caps: j.caps ?? this.s.caps, conn: this.s.remote ? "reconnecting" : "connecting" });
      this.open();
    } catch { this.set({ conn: this.s.remote ? "reconnecting" : "disconnected" }); this.scheduleReconnect(); }
  }
  private onVisibility = () => {
    if (document.visibilityState === "hidden") { this.releaseAll(); return; }
    // Back from the lock screen / another app: the socket may be dead without telling us.
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || performance.now() - this.lastPong > 5000) { this.attempt = 0; if (this.timer) { clearTimeout(this.timer); this.timer = null; } void this.reconnect(); }
    else this.send({ t: "resync" });
  };
  private onOnline = () => { this.attempt = 0; if (this.timer) { clearTimeout(this.timer); this.timer = null; } void this.reconnect(); };

  private ping(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const age = performance.now() - this.lastPong;
    if (age > 9000) { this.ws.close(); this.onClose(1006, ""); return; }
    const n = ++this.pingN; this.pingSent.set(n, performance.now());
    if (this.pingSent.size > 8) this.pingSent.delete(this.pingSent.keys().next().value as number);
    this.send({ t: "ping", n, now: Date.now() });
    if (age > 5000 && this.s.conn === "connected") this.set({ conn: "poor" });
  }
  private send(m: object): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m)); return true;
  }

  private onMsg(m: ServerMsg): void {
    switch (m.t) {
      case "welcome": this.set({ caps: m.caps as Capability[], host: m.host, locked: m.locked, notice: null, device: { id: m.session, name: this.s.device?.name ?? "This device", profile: m.profile } }); break;
      case "state": this.set({ remote: m.state, rev: m.rev, conn: this.s.rtt !== null && this.s.rtt > 300 ? "poor" : "connected" }); break;
      case "patch":
        if (!this.s.remote || m.base !== this.s.rev) { this.send({ t: "resync" }); break; }
        this.set({ remote: { ...this.s.remote, ...m.patch }, rev: m.rev });
        break;
      case "tick": this.ticks = { at: m.at, recv: performance.now(), decks: m.decks }; this.set({ levels: m.levels, masterLevel: m.master }); break;
      case "pong": {
        const sent = this.pingSent.get(m.n); this.pingSent.delete(m.n);
        this.lastPong = performance.now();
        if (sent !== undefined) { const rtt = performance.now() - sent; this.set({ rtt: Math.round(rtt), conn: this.s.remote ? (rtt > 300 ? "poor" : "connected") : this.s.conn }); }
        break;
      }
      case "ack": { const cb = this.pending.get(m.id); if (cb) { this.pending.delete(m.id); cb({ ok: m.ok, reason: m.reason, code: m.code }); } break; }
      case "locked": this.set({ locked: m.locked }); if (m.locked) this.releaseAll(); break;
      case "audio": this.audio.onServer(m.a); break;
      case "bye": this.set({ notice: m.reason }); break;
    }
  }

  // ── position interpolation ───────────────────────────────────────────────────

  /** Smooth playhead (seconds) for a deck: last host tick + local elapsed time at the host's playback rate. */
  position(i: number): number {
    const t = this.ticks?.decks.find((d) => d.i === i);
    if (!t || !this.ticks) return 0;
    if (!t.playing) return t.pos;
    return t.pos + ((performance.now() - this.ticks.recv) / 1000) * t.rate;
  }

  // ── commands ─────────────────────────────────────────────────────────────────

  command(c: RemoteCommand): Promise<CmdResult> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || (this.s.conn !== "connected" && this.s.conn !== "poor")) return Promise.resolve({ ok: false, reason: "Not connected", code: "unavailable" });
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      setTimeout(() => { if (this.pending.delete(id)) resolve({ ok: false, reason: "No answer from the host", code: "unavailable" }); }, 5000);
      this.send({ t: "cmd", id, seq: ++this.seq, ts: Date.now(), c });
    });
  }
  bus(a: string, v: number, confirm = false): Promise<CmdResult> { return this.command({ k: "bus", a, v, confirm }); }
  tap(a: string): Promise<CmdResult> { return this.bus(a, 1); }
  /** Press / release for hold-style controls (CUE, hot cues). Released automatically if the page hides. */
  press(a: string): void { this.held.add(a); void this.bus(a, 1); }
  release(a: string): void { if (this.held.delete(a)) void this.bus(a, 0); }
  private releaseAll = () => { for (const a of [...this.held]) this.release(a); };
  /** Continuous control: coalesced while dragging, exact final value on release. */
  slide(a: string, v: number): void { this.touching.set(a, performance.now()); this.coalescer.set(a, v); }
  slideEnd(a: string, v: number): void { this.coalescer.release(a, v); setTimeout(() => this.touching.delete(a), 350); }
  isTouching(a: string): boolean { const t = this.touching.get(a); return t !== undefined && performance.now() - t < 1500; }
  load(deck: number, track: string, confirm = false): Promise<CmdResult> { return this.command({ k: "load", deck, track, confirm }); }
  autodj(a: AutoDjAction, extra: { playlist?: string; track?: string; index?: number; to?: number; expect?: string; confirm?: boolean } = {}): Promise<CmdResult> { return this.command({ k: "autodj", a, ...extra }); }

  // ── library ──────────────────────────────────────────────────────────────────

  private searchAbort: AbortController | null = null;
  async search(q: LibraryQuery): Promise<LibraryPage> {
    this.searchAbort?.abort();
    const ac = this.searchAbort = new AbortController();
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
    const r = await fetch(`/api/library/search?${p}`, { signal: ac.signal, cache: "no-store" });
    if (!r.ok) throw new Error(r.status === 403 ? "This device cannot browse the library." : "Search unavailable");
    return await r.json() as LibraryPage;
  }
  async collections(): Promise<CollectionSummary[]> {
    const r = await fetch("/api/collections", { cache: "no-store" });
    return r.ok ? await r.json() as CollectionSummary[] : [];
  }
  setLayout(l: string): void { this.layout = l; try { localStorage.setItem("dbdj.remote.layout", l); } catch { /* private mode */ } this.set({}); }
  deckCount(): number { return Math.min(MAX_DECKS, this.s.remote?.decks.length ?? this.s.host?.deckCount ?? 2); }
}
