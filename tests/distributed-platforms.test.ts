/**
 * WP9: platform-neutrality of the distributed protocol, for BOTH pairings (macOS master + Windows remote, and Windows master +
 * macOS remote). These are automated, in-process tests of what the protocol carries; they are NOT a substitute for running two
 * real computers (firewalls, DPAPI/Keychain, mDNS and audio devices differ per OS and are on the physical checklist).
 */
import { describe, expect, it } from "vitest";
import { ROLE_CAPS } from "../src/distributed/contracts";
import { HostRouter, type Session } from "../src/distributed/host";
import { RemoteAdapter } from "../src/distributed/remoteAdapter";
import { connectLoopback } from "../src/distributed/loopback";
import { OperationRegistry } from "../src/distributed/registry";
import { Executor } from "../src/distributed/service";
import { CollabHub } from "../src/distributed/collab/hub";

const PAIRS = [
  { master: "darwin", masterName: "Studio Mac", remote: "win32", remoteName: "DESKTOP-ABC123" },
  { master: "win32", masterName: "DESKTOP-ABC123", remote: "darwin", remoteName: "Ben’s MacBook Pro" },
] as const;

for (const p of PAIRS) {
  describe(`${p.master} master + ${p.remote} remote`, () => {
    function setup() {
      const hub = new CollabHub(Date.now, 5);
      const registry = new OperationRegistry().define<{ title: string }>({ id: "bus.echo", kind: "command", idempotent: true, cap: "decks", parse: (r) => ({ ok: true, value: { title: String((r as { title: string }).title) } }) });
      const executor = new Executor({ registry, handlers: { "bus.echo": (i: { title: string }) => ({ title: i.title }) } as never, topics: { presence: hub.topic() }, env: () => ({ deckCount: 4 }), audit: hub.note });
      const router = new HostRouter({ executor, host: { name: p.masterName, platform: p.master, appVersion: "0.1.73", deckCount: 4 }, onSession: hub.session });
      const session: Session = { id: "s1", name: p.remoteName, role: "operator", kind: "desktop", caps: new Set(ROLE_CAPS.operator) };
      const svc = new RemoteAdapter<never>({ connect: async () => connectLoopback(router, session).client, client: { name: p.remoteName, kind: "desktop" } } as never);
      return { svc, hub };
    }
    it("negotiates and reports the master's platform and name unchanged", async () => {
      const { svc } = setup(); await svc.connect();
      const n = svc.negotiated(); expect(n?.host).toMatchObject({ platform: p.master, name: p.masterName, deckCount: 4 });
      expect(n?.caps).toEqual(expect.arrayContaining([...ROLE_CAPS.operator]));
      svc.disconnect();
    });
    it("carries Windows paths, macOS paths, CRLF, accents and emoji in text fields without alteration", async () => {
      const { svc } = setup(); await svc.connect();
      for (const title of ["C:\\Users\\DJ\\Music\\Café – Ünïcode ♪.mp3", "/Users/dj/Music/Café – Ünïcode ♪.mp3", "line1\r\nline2", "🎧 Set — ‘quotes’ “x”"]) {
        const r = await (svc as unknown as { command(o: string, i: unknown): Promise<{ title: string }> }).command("bus.echo", { title });
        expect(r.title).toBe(title);
      }
      svc.disconnect();
    });
    it("shows the other computer's name (with apostrophes, hyphens and uppercase hostnames) in presence", async () => {
      const { svc, hub } = setup(); await svc.connect();
      expect(Object.values(hub.state().clients).map((c) => c.name)).toEqual([p.remoteName]);
      svc.disconnect();
    });
  });
}
