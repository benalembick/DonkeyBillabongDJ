import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DistStore, sanitiseSettings, type SecureBox } from "../electron/distributed/store";
import { DesktopDeviceStore } from "../electron/distributed/devices";

/** A reversible fake of the OS secure store: obviously not plaintext on disk. */
const box = (available = true): SecureBox => ({ isEncryptionAvailable: () => available, encryptString: (s) => Buffer.from(`ENC:${Buffer.from(s).reverse().toString("hex")}`), decryptString: (b) => Buffer.from(b.toString().slice(4), "hex").reverse().toString() });
let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), "dbdj-dist-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const host = { hostId: "h1", name: "Friday night", device: "Studio Mac", os: "darwin", certPem: "PEM", endpoint: { host: "192.168.1.5", port: 8766 }, role: "operator" as const, pairedAt: 1, expiresAt: 2 };

describe("settings", () => {
  it("remembers the operating mode and sanitises junk", () => {
    const s = new DistStore(dir, box());
    expect(s.loadSettings().mode).toBe("standalone");
    s.saveSettings({ ...s.loadSettings(), mode: "master", sessionName: "Gig" });
    expect(new DistStore(dir, box()).loadSettings()).toMatchObject({ mode: "master", sessionName: "Gig" });
    expect(sanitiseSettings({ mode: "slave", port: 5, sessionDays: 9999, sessionName: "<x>" })).toMatchObject({ mode: "standalone", port: 8766, sessionDays: 30, sessionName: "x" });
    expect(sanitiseSettings(null).hostId).toMatch(/^h/);
  });
});

describe("trusted hosts and secrets", () => {
  it("stores the session token encrypted, never as plaintext, and returns it only on request", () => {
    const s = new DistStore(dir, box());
    expect(s.saveHost(host, "super-secret-token-value-123")).toEqual({ remembered: true });
    expect(readFileSync(path.join(dir, "hosts.json"), "utf8")).not.toContain("super-secret-token-value-123");
    expect(s.hosts()[0]).toMatchObject({ hostId: "h1", remembered: true, role: "operator" });
    expect(JSON.stringify(s.hosts())).not.toContain("tokenEnc");
    expect(s.token("h1")).toBe("super-secret-token-value-123");
    s.forgetHost("h1");
    expect(s.hosts()).toEqual([]); expect(s.token("h1")).toBeNull();
  });
  it("without a secure store the token is not persisted at all", () => {
    const s = new DistStore(dir, box(false));
    expect(s.saveHost(host, "tok-tok-tok-tok-tok-tok")).toEqual({ remembered: false });
    expect(readFileSync(path.join(dir, "hosts.json"), "utf8")).not.toContain("tok-tok");
    expect(s.token("h1")).toBeNull();
    expect(s.hosts()[0].remembered).toBe(false);
  });
  it("updates a host's address (IP change) without touching the credential", () => {
    const s = new DistStore(dir, box());
    s.saveHost(host, "t".repeat(40));
    s.updateEndpoint("h1", { host: "192.168.1.99", port: 8800 });
    expect(s.hosts()[0].endpoint).toEqual({ host: "192.168.1.99", port: 8800 });
    expect(s.token("h1")).toBe("t".repeat(40));
  });
});

describe("master identity and trusted-device persistence", () => {
  it("creates the identity once, protects the key when it can, and reuses it (remotes pin it)", () => {
    const a = new DistStore(dir, box()).loadIdentity("Studio");
    expect(a.keyProtected).toBe(true);
    expect(readFileSync(path.join(dir, "identity.json"), "utf8")).not.toContain("PRIVATE KEY");
    const b = new DistStore(dir, box()).loadIdentity("Studio");
    expect(b.fingerprint).toBe(a.fingerprint); expect(b.keyPem).toBe(a.keyPem);
    const dir2 = mkdtempSync(path.join(os.tmpdir(), "dbdj-dist-"));
    try { expect(new DistStore(dir2, box(false)).loadIdentity("x").keyProtected).toBe(false); } finally { rmSync(dir2, { recursive: true, force: true }); }
  });
  it("trusted devices survive a restart, and revocation persists", () => {
    const s = new DistStore(dir, box());
    const devs = new DesktopDeviceStore(Date.now, (r) => s.saveDevices(r));
    const { device, token } = devs.issue("Windows PC", "operator", "1.2.3.4", "win32", "0.1.70");
    const again = new DesktopDeviceStore(); again.load(s.loadDevices());
    expect(again.verify(token)?.id).toBe(device.id);
    expect(readFileSync(path.join(dir, "devices.json"), "utf8")).not.toContain(token);
    devs.revoke(device.id);
    const after = new DesktopDeviceStore(); after.load(s.loadDevices());
    expect(after.verify(token)).toBeNull();
  });
});
