/**
 * Local network interface discovery for Remote Access. Pure over the shape of os.networkInterfaces() so it is
 * testable and identical on Windows and macOS (the only OS-specific part is interface naming, handled by heuristics).
 */
import type { NetworkInterfaceInfo } from "node:os";

export interface HostAddress {
  /** Interface name as the OS reports it (e.g. "Wi-Fi", "en0"). */
  iface: string;
  address: string;
  family: "IPv4" | "IPv6";
  /** Private / local-network address (RFC 1918, CGNAT excluded, ULA fc00::/7). */
  private: boolean;
  /** Probably not the LAN a phone is on (VM, container, VPN, hypervisor). */
  virtual: boolean;
  label: string;
}

const VIRTUAL = /(vethernet|vmware|virtualbox|vbox|docker|hyper-v|wsl|loopback|tailscale|zerotier|utun|awdl|llw|bridge|vmnet|tap|tun|ppp|br-)/i;

export function isPrivateV4(a: string): boolean {
  const p = a.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168);
}
export const isLinkLocal = (a: string) => a.startsWith("169.254.") || /^fe[89ab]/i.test(a);

export function listAddresses(ifaces: NodeJS.Dict<NetworkInterfaceInfo[]>): HostAddress[] {
  const out: HostAddress[] = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const i of list ?? []) {
      if (i.internal) continue;
      const family = String(i.family) === "IPv6" || String(i.family) === "6" ? "IPv6" : "IPv4";
      if (isLinkLocal(i.address)) continue; // not routable on a LAN and needs a zone id
      const ula = family === "IPv6" && /^f[cd]/i.test(i.address);
      // Global IPv6 is public-routable: never offer it as a pairing address (the server is a LAN-only service).
      if (family === "IPv6" && !ula) continue;
      const priv = family === "IPv4" ? isPrivateV4(i.address) : ula;
      if (family === "IPv4" && !priv) continue; // public/CGNAT IPv4: refuse to advertise
      const virtual = VIRTUAL.test(name);
      out.push({ iface: name, address: i.address, family, private: priv, virtual, label: `${name} — ${i.address}` });
    }
  }
  // Real LAN IPv4 first, then virtual, then IPv6.
  const rank = (a: HostAddress) => (a.family === "IPv4" ? 0 : 2) + (a.virtual ? 1 : 0);
  return out.sort((a, b) => rank(a) - rank(b) || a.iface.localeCompare(b.iface));
}

/** The address a bind choice resolves to: a specific interface name/address, or the best default. */
export function chooseAddress(list: HostAddress[], selected: string | null): HostAddress | null {
  if (selected) {
    const hit = list.find((a) => a.address === selected || a.iface === selected);
    if (hit) return hit;
  }
  return list.find((a) => a.family === "IPv4" && !a.virtual) ?? list[0] ?? null;
}

export function urlFor(a: HostAddress, port: number): string {
  return `http://${a.family === "IPv6" ? `[${a.address}]` : a.address}:${port}`;
}
