import { describe, expect, it } from "vitest";
import { PairingManager, RateLimiter, SessionStore, effectiveCaps, hostAllowed, originAllowed, parseCookie, parseHostHeader, PIN_TTL_MS, MAX_PIN_ATTEMPTS } from "../electron/remote/auth";
import { chooseAddress, listAddresses, urlFor } from "../electron/remote/net";

describe("PairingManager", () => {
  it("issues a 6-digit PIN that works once", () => {
    let t = 0; const p = new PairingManager(() => t);
    const c = p.create();
    expect(c.pin).toMatch(/^\d{6}$/);
    expect(p.redeem(c.pin, c.id)).toMatchObject({ ok: true });
    expect(p.redeem(c.pin, c.id)).toMatchObject({ ok: false, reason: "used" });
  });
  it("expires", () => { let t = 0; const p = new PairingManager(() => t); const c = p.create(); t += PIN_TTL_MS + 1; expect(p.redeem(c.pin)).toMatchObject({ ok: false, reason: "expired" }); expect(p.current()).toBeNull(); });
  it("burns the challenge after too many wrong PINs, even if the right PIN follows", () => {
    const p = new PairingManager(); const c = p.create(); const wrong = c.pin === "000000" ? "111111" : "000000";
    for (let i = 0; i < MAX_PIN_ATTEMPTS; i++) p.redeem(wrong);
    expect(p.redeem(c.pin, c.id)).toMatchObject({ ok: false, reason: "locked" });
  });
  it("rejects a wrong challenge id and malformed PINs", () => { const p = new PairingManager(); const c = p.create(); expect(p.redeem(c.pin, "nope").ok).toBe(false); expect(p.redeem("12ab56").ok).toBe(false); expect(p.redeem(" ").ok).toBe(false); });
  it("an old QR code is reported as stale, not as a wrong PIN, and the current PIN still works", () => {
    const p = new PairingManager(); const old = p.create(); const cur = p.create();
    const r = p.redeem(cur.pin, old.id);
    expect(r).toEqual({ ok: false, reason: "stale" });
    expect(p.redeem(cur.pin, cur.id).ok).toBe(true); // a stale scan did not burn an attempt or the challenge
  });
  it("a new challenge invalidates the previous one",() => { const p = new PairingManager(); const a = p.create(); const b = p.create(); if (a.pin !== b.pin) expect(p.redeem(a.pin).ok).toBe(false); });
  it("host approval flow", () => {
    const p = new PairingManager(); const r = p.requestApproval("Ben's iPhone", "192.168.1.9", "UA");
    expect(p.pendingApprovals()).toHaveLength(1);
    expect(p.decide(r.id, true)?.status).toBe("approved");
    expect(p.decide(r.id, false)).toBeNull(); // cannot flip a decided request
    expect(p.approval(r.id)?.status).toBe("approved");
  });
});

describe("SessionStore", () => {
  it("stores only a hash and verifies the token", () => {
    const s = new SessionStore(); const { device, token } = s.issue("iPhone", "full", "1.2.3.4", "ua");
    expect(JSON.stringify(s.records())).not.toContain(token);
    expect(s.verify(token)?.id).toBe(device.id);
    expect(s.verify(token + "x")).toBeNull(); expect(s.verify("")).toBeNull(); expect(s.verify(undefined)).toBeNull(); expect(s.verify("a".repeat(500))).toBeNull();
  });
  it("revocation and expiry end a session", () => {
    let t = 1000; const s = new SessionStore(() => t); const a = s.issue("a", "full", "ip", "ua", 1); const b = s.issue("b", "full", "ip", "ua", 30);
    expect(s.revoke(a.device.id)).toBe(true); expect(s.verify(a.token)).toBeNull();
    t += 2 * 86_400_000; expect(s.verify(b.token)).not.toBeNull();
    t += 40 * 86_400_000; expect(s.verify(b.token)).toBeNull(); expect(s.verifyId(b.device.id)).toBeNull();
  });
  it("persists across restarts and ignores corrupt records", () => {
    const s = new SessionStore(); const { token } = s.issue("a", "readonly", "ip", "ua");
    const s2 = new SessionStore(); s2.load([...s.records(), { id: "x", tokenHash: "short" }, null, 5]);
    expect(s2.records()).toHaveLength(1); expect(s2.verify(token)?.profile).toBe("readonly");
  });
  it("a custom capability list can only narrow a profile, never escalate", () => {
    const s = new SessionStore(); const { device } = s.issue("a", "readonly", "ip", "ua");
    s.setProfile(device.id, "readonly", ["decks", "mixer", "view"]);
    expect(effectiveCaps(s.get(device.id)!)).toEqual(["view"]);
    expect(s.setProfile(device.id, "root", null)).toBe(false);
  });
  it("sanitises device names", () => { const s = new SessionStore(); expect(s.issue("<script>alert(1)</script>", "full", "ip", "ua").device.name).not.toMatch(/[<>]/); });
});

describe("RateLimiter", () => {
  it("limits per key within a window", () => { let t = 0; const r = new RateLimiter(3, 1000, () => t); expect([1, 2, 3, 4].map(() => r.take("a"))).toEqual([true, true, true, false]); expect(r.take("b")).toBe(true); t += 1001; expect(r.take("a")).toBe(true); });
});

describe("Host / Origin validation (DNS rebinding, cross-origin)", () => {
  const policy = { addresses: ["192.168.1.100"], port: 8765, names: ["donkeybillabongdj.local"] };
  it("accepts the host's own addresses and configured names", () => {
    for (const h of ["192.168.1.100:8765", "127.0.0.1:8765", "localhost:8765", "[::1]:8765", "donkeybillabongdj.local:8765"]) expect(hostAllowed(h, policy), h).toBe(true);
  });
  it("rejects rebinding hostnames, foreign IPs, wrong ports and junk", () => {
    for (const h of ["evil.example:8765", "evil.example", "192.168.1.101:8765", "192.168.1.100:9999", "192.168.1.100", "", undefined, "a b", "192.168.1.100:8765/../x", "x".repeat(200)]) expect(hostAllowed(h as string | undefined, policy), String(h)).toBe(false);
  });
  it("same-origin only", () => {
    expect(originAllowed("http://192.168.1.100:8765", "192.168.1.100:8765")).toBe(true);
    expect(originAllowed("http://evil.example", "192.168.1.100:8765")).toBe(false);
    expect(originAllowed("null", "192.168.1.100:8765")).toBe(false);
    expect(originAllowed("https://192.168.1.100:8765", "192.168.1.100:8765")).toBe(false);
    expect(originAllowed(undefined, "192.168.1.100:8765")).toBe(true);
  });
  it("parses Host headers and cookies", () => { expect(parseHostHeader("[fe80::1]:80")).toEqual({ host: "[fe80::1]", port: 80 }); expect(parseCookie("a=1; dbdj_remote=tok; b=2", "dbdj_remote")).toBe("tok"); expect(parseCookie(undefined, "x")).toBeUndefined(); });
});

describe("network interface discovery", () => {
  const ifs = {
    "Ethernet": [{ address: "192.168.1.20", family: "IPv4", internal: false } as never],
    "vEthernet (WSL)": [{ address: "172.20.0.1", family: "IPv4", internal: false } as never],
    "Wi-Fi": [{ address: "192.168.1.100", family: "IPv4", internal: false } as never, { address: "fe80::1", family: "IPv6", internal: false } as never, { address: "2001:db8::5", family: "IPv6", internal: false } as never],
    "Loopback": [{ address: "127.0.0.1", family: "IPv4", internal: true } as never],
    "Cellular": [{ address: "100.64.3.2", family: "IPv4", internal: false } as never, { address: "8.8.4.4", family: "IPv4", internal: false } as never],
  };
  it("keeps only private LAN addresses, never loopback, link-local, public or CGNAT", () => {
    const a = listAddresses(ifs);
    expect(a.map((x) => x.address).sort()).toEqual(["172.20.0.1", "192.168.1.100", "192.168.1.20"]);
  });
  it("prefers a real LAN interface over a virtual one; honours an explicit choice", () => {
    const a = listAddresses(ifs);
    expect(chooseAddress(a, null)?.virtual).toBe(false);
    expect(chooseAddress(a, "172.20.0.1")?.iface).toBe("vEthernet (WSL)");
    expect(chooseAddress(a, "gone")?.address).toBeTruthy();
    expect(chooseAddress([], null)).toBeNull();
  });
  it("formats URLs, bracketing IPv6", () => { expect(urlFor({ iface: "x", address: "192.168.1.2", family: "IPv4", private: true, virtual: false, label: "" }, 8765)).toBe("http://192.168.1.2:8765"); expect(urlFor({ iface: "x", address: "fd00::2", family: "IPv6", private: true, virtual: false, label: "" }, 80)).toBe("http://[fd00::2]:80"); });
});
