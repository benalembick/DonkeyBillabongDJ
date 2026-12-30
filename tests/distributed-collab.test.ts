/** WP8: several desktops at once: presence, attribution, isolation between clients, resilience. Automated + simulated link only. */
import { describe, expect, it } from "vitest";
import { ROLE_CAPS } from "../src/distributed/contracts";
import { HostRouter, type Session } from "../src/distributed/host";
import { RemoteAdapter } from "../src/distributed/remoteAdapter";
import { connectLoopback } from "../src/distributed/loopback";
import { OperationRegistry } from "../src/distributed/registry";
import { Executor } from "../src/distributed/service";
import { CollabHub, ACTIVITY_LIMIT } from "../src/distributed/collab/hub";

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 4000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timed out waiting for condition"); await tick(5); } }

function world() {
  const hub = new CollabHub(Date.now, 10);
  const state = { level: 0, held: 0, released: 0 };
  const registry = new OperationRegistry()
    .define<{ v: number }>({ id: "mix.set", kind: "command", idempotent: true, cap: "mixer", parse: (r) => ({ ok: true, value: { v: Number((r as { v: number }).v) } }) })
    .define<Record<string, never>>({ id: "deck.hold", kind: "command", idempotent: false, cap: "decks", parse: () => ({ ok: true, value: {} }) })
    .define<Record<string, never>>({ id: "midi.in", kind: "command", idempotent: true, cap: "decks", parse: () => ({ ok: true, value: {} }) });
  const handlers = {
    "mix.set": (i: { v: number }) => { state.level = i.v; return { ok: true }; },
    "deck.hold": (_i: unknown, ctx: { onDisconnect(f: () => void): void }) => { state.held++; ctx.onDisconnect(() => { state.released++; }); return { ok: true }; },
    "midi.in": () => ({ ok: true }),
  } as never;
  const executor = new Executor({ registry, handlers, topics: { presence: hub.topic() }, env: () => ({ deckCount: 2 }), audit: hub.note });
  const router = new HostRouter({ executor, host: { name: "Master", platform: "darwin", appVersion: "t", deckCount: 2 }, onSession: hub.session });
  return { hub, router, state };
}
async function client(w: ReturnType<typeof world>, id: string, name: string, role: keyof typeof ROLE_CAPS = "operator") {
  const session: Session = { id, name, role, kind: "desktop", caps: new Set(ROLE_CAPS[role]) };
  let conn: ReturnType<typeof connectLoopback> | null = null;
  const svc = new RemoteAdapter<never>({ connect: async () => { conn = connectLoopback(w.router, session); return conn.client; }, client: { name, kind: "desktop" } } as never);
  await svc.connect();
  return { svc, cmd: (op: string, input: unknown) => (svc as unknown as { command(o: string, i: unknown): Promise<unknown> }).command(op, input) };
}

describe("presence and attribution", () => {
  it("shows who is connected, updates on join and leave, and carries no addresses or secrets", async () => {
    const w = world(); const a = await client(w, "s1", "Alex Mac"); const b = await client(w, "s2", "Sam PC", "observer");
    await until(() => w.hub.count() === 2);
    const seen: string[][] = []; const off = a.svc.subscribe<{ clients: Record<string, { name: string }> }>("presence", (u) => { if (!u.stale && u.state) seen.push(Object.values(u.state.clients).map((c) => c.name).sort()); });
    await until(() => seen.some((s) => s.length === 2));
    b.svc.disconnect(); await until(() => w.hub.count() === 1); await until(() => seen.some((s) => s.length === 1));
    expect(JSON.stringify(w.hub.state())).not.toMatch(/token|cert|ip|port|192\./i);
    off(); a.svc.disconnect();
  });
  it("attributes commands to the computer that sent them and folds a burst into one line", async () => {
    const w = world(); const a = await client(w, "s1", "Alex Mac"); const b = await client(w, "s2", "Sam PC");
    for (let i = 0; i < 20; i++) await a.cmd("mix.set", { v: i / 20 });
    await b.cmd("deck.hold", {});
    const act = w.hub.state().activity;
    expect(act.find((e) => e.op === "mix.set")).toMatchObject({ who: "Alex Mac", session: "s1", n: 20, ok: true });
    expect(act.find((e) => e.op === "deck.hold")).toMatchObject({ who: "Sam PC", n: 1 });
    expect(w.hub.state().clients.s1.cmds).toBe(20);
    a.svc.disconnect(); b.svc.disconnect();
  });
  it("records refused commands as refused, and keeps plumbing/high-rate operations out of the list", async () => {
    const w = world(); const o = await client(w, "s3", "Viewer", "observer");
    await o.cmd("mix.set", { v: 1 }).catch(() => undefined); await o.cmd("midi.in", {}).catch(() => undefined);
    const act = w.hub.state().activity;
    expect(act.find((e) => e.op === "mix.set")).toMatchObject({ ok: false });
    expect(act.some((e) => e.op === "midi.in")).toBe(false);
    expect(w.state.level).toBe(0);
    o.svc.disconnect();
  });
  it("the activity list is bounded", () => {
    const hub = new CollabHub(() => 1, 0);
    for (let i = 0; i < 500; i++) hub.note({ at: i * 5000, caller: { session: "s", name: "N", role: "operator", kind: "desktop" }, op: `op.${i}`, kind: "command", ok: true });
    expect(hub.state().activity.length).toBe(ACTIVITY_LIMIT);
  });
});

describe("several desktops at once", () => {
  it("one computer vanishing releases only its own held controls and leaves the others working", async () => {
    const w = world(); const a = await client(w, "s1", "A"); const b = await client(w, "s2", "B");
    await a.cmd("deck.hold", {}); await b.cmd("deck.hold", {});
    (a.svc as unknown as { dropTransport(r: string, x: boolean): void }).dropTransport?.("test", false); a.svc.disconnect();
    await until(() => w.state.released === 1);
    await b.cmd("mix.set", { v: 0.7 }); expect(w.state.level).toBe(0.7);
    expect(w.state.released).toBe(1); expect(w.hub.count()).toBe(1);
    b.svc.disconnect(); await until(() => w.state.released === 2);
  });
  it("churn: clients joining, working and dropping at random never leaves presence or held controls behind", async () => {
    const w = world(); const live: Awaited<ReturnType<typeof client>>[] = []; let joined = 0;
    for (let round = 0; round < 40; round++) {
      if (live.length < 4 && (round % 3 !== 2)) { live.push(await client(w, `c${joined}`, `PC ${joined}`)); joined++; await live[live.length - 1].cmd("deck.hold", {}); }
      else if (live.length) { const c = live.splice(round % live.length, 1)[0]; c.svc.disconnect(); }
      if (live.length) await live[0].cmd("mix.set", { v: round / 40 });
    }
    for (const c of live.splice(0)) c.svc.disconnect();
    await until(() => w.hub.count() === 0 && w.router.connections() === 0);
    expect(w.state.released).toBe(w.state.held);
  });
  it("a role without any lighting/show rights still sees presence (view only)", async () => {
    const w = world(); const l = await client(w, "s9", "Library PC", "library");
    let got = 0; l.svc.subscribe("presence", (u) => { if (!u.stale) got++; });
    await until(() => got > 0); l.svc.disconnect();
  });
});
