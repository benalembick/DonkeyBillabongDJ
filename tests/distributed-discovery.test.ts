/** WP2: discovery advertisement, compatibility judgement, address parsing, and the discovery wrapper (fake mDNS; real multicast is opt-in). */
import { describe, expect, it } from "vitest";
import { DEFAULT_DIST_PORT, decodeTxt, encodeTxt, judge, parseManualAddress, type HostAdvert } from "../src/distributed/discovery";
import { DiscoveryService, realBonjour, type BonjourLike, type ServiceLike } from "../electron/distributed/discoveryService";

const advert = (o: Partial<HostAdvert> = {}): HostAdvert => ({ id: "host-abc", session: "Friday night", device: "Studio Mac", os: "darwin", appVersion: "0.1.70", protoMin: 2, protoMax: 2, fp: "0123456789abcdef", port: 8766, ...o });

describe("advertisement", () => {
  it("round-trips through TXT records and strips markup / control characters", () => {
    const a = advert({ session: "<b>Gig</b>\u0007" });
    const back = decodeTxt(encodeTxt(a), 8766, "192.168.1.5")!;
    expect(back).toMatchObject({ id: "host-abc", device: "Studio Mac", os: "darwin", protoMin: 2, protoMax: 2, address: "192.168.1.5" });
    expect(back.session).toBe("bGig/b"); // angle brackets and control characters removed
    expect(decodeTxt({}, 8766)).toBeNull();
    expect(decodeTxt(encodeTxt(a), 0)).toBeNull();
  });
  it("judges protocol compatibility both ways and flags junk", () => {
    expect(judge(advert()).compat).toBe("compatible");
    expect(judge(advert({ protoMin: 3, protoMax: 4 })).compat).toBe("host-newer");
    expect(judge(advert({ protoMin: 1, protoMax: 1 })).compat).toBe("host-older");
    expect(judge(advert({ protoMin: 0, protoMax: 0 })).compat).toBe("unknown");
    expect(judge(advert({ protoMin: 5, protoMax: 2 })).compat).toBe("unknown");
  });
  it("parses manual addresses and rejects anything else", () => {
    expect(parseManualAddress("192.168.1.20")).toEqual({ host: "192.168.1.20", port: DEFAULT_DIST_PORT });
    expect(parseManualAddress(" 10.0.0.4:9000 ")).toEqual({ host: "10.0.0.4", port: 9000 });
    expect(parseManualAddress("[fd00::1]:8800")).toEqual({ host: "fd00::1", port: 8800 });
    expect(parseManualAddress("studio-mac.local")).toEqual({ host: "studio-mac.local", port: DEFAULT_DIST_PORT });
    for (const bad of ["", "300.1.1.1", "1.2.3.4:99999", "http://x", "a b", "1.2.3.4:0", "x/y"]) expect(parseManualAddress(bad), bad).toBeNull();
  });
});

class FakeBonjour implements BonjourLike {
  published: { name: string; type: string; port: number; txt: Record<string, string> }[] = []; stopped = 0; destroyed = false;
  private ups: ((s: ServiceLike) => void)[] = []; private downs: ((s: ServiceLike) => void)[] = [];
  publish(cfg: FakeBonjour["published"][number]) { this.published.push(cfg); return { stop: () => { this.stopped++; } }; }
  find() { const self = this; return { on(ev: "up" | "down", cb: (s: ServiceLike) => void) { (ev === "up" ? self.ups : self.downs).push(cb); }, stop() { /* */ } }; }
  destroy() { this.destroyed = true; }
  up(s: ServiceLike) { this.ups.forEach((f) => f(s)); } down(s: ServiceLike) { this.downs.forEach((f) => f(s)); }
}
const svc = (a: HostAdvert, addresses = ["192.168.1.5"]): ServiceLike => ({ name: a.session, port: a.port, addresses, txt: encodeTxt(a) });

describe("discovery service (fake mDNS)", () => {
  it("advertises the TXT record and lists found hosts with compatibility, ignoring itself and non-LAN addresses", () => {
    const fb = new FakeBonjour();
    const d = new DiscoveryService(() => fb, { selfId: () => "me" });
    d.advertise(advert({ id: "me" }));
    expect(fb.published[0]).toMatchObject({ type: "dbdj-desk", port: 8766, txt: { id: "me", pmin: "2", pmax: "2" } });
    d.browse();
    const seen: number[] = []; d.onChange((l) => seen.push(l.length));
    fb.up(svc(advert({ id: "me" })));                                     // our own advert
    fb.up(svc(advert({ id: "pub" }), ["8.8.8.8"]));                       // public address
    fb.up(svc(advert({ id: "ll" }), ["169.254.1.1"]));                    // link-local
    fb.up(svc(advert({ id: "ok", session: "B set" })));
    fb.up(svc(advert({ id: "new", session: "A set", protoMin: 9, protoMax: 9 })));
    expect(d.list().map((h) => [h.id, h.compat, h.address])).toEqual([["new", "host-newer", "192.168.1.5"], ["ok", "compatible", "192.168.1.5"]]);
    fb.down(svc(advert({ id: "ok" })));
    expect(d.list().map((h) => h.id)).toEqual(["new"]);
    expect(seen.at(-1)).toBe(1);
    d.destroy();
    expect(fb.stopped).toBe(1); expect(fb.destroyed).toBe(true);
  });
});

describe.skipIf(process.env.DBDJ_MDNS_TEST !== "1")("real multicast on this machine (opt-in: DBDJ_MDNS_TEST=1)", () => {
  it("a host advertised by one instance is found by another", async () => {
    const pub = new DiscoveryService(() => { throw new Error("replaced"); });
    void pub;
    const a = new DiscoveryService(() => (globalThis as unknown as { __b1: BonjourLike }).__b1);
    const b = new DiscoveryService(() => (globalThis as unknown as { __b2: BonjourLike }).__b2);
    (globalThis as unknown as { __b1: BonjourLike }).__b1 = await realBonjour();
    (globalThis as unknown as { __b2: BonjourLike }).__b2 = await realBonjour();
    a.advertise(advert({ id: "real-1" }));
    b.browse();
    const t = Date.now();
    while (!b.find("real-1") && Date.now() - t < 8000) await new Promise((r) => setTimeout(r, 200));
    const found = b.find("real-1");
    a.destroy(); b.destroy();
    expect(found).toMatchObject({ session: "Friday night", compat: "compatible" });
  }, 15000);
});
