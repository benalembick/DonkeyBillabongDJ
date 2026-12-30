/**
 * mDNS / DNS-SD discovery of DonkeyBillabongDJ masters on the local network (bonjour-service, pure JavaScript, same
 * code on Windows and macOS). Discovery only finds candidates; it authenticates nothing. Manual address entry is
 * always available because multicast is often blocked (guest Wi-Fi, client isolation, firewalls, VPN adapters).
 */
import { SERVICE_TYPE, decodeTxt, encodeTxt, judge, type HostAdvert, type Judged } from "../../src/distributed/discovery";
import { isPrivateV4 } from "../remote/net";

/** The slice of bonjour-service this wrapper uses, so tests can substitute a fake (and real multicast tests stay optional). */
export interface BonjourLike {
  publish(cfg: { name: string; type: string; port: number; txt: Record<string, string> }): { stop?: (cb?: () => void) => void };
  find(opts: { type: string }, onUp?: (s: ServiceLike) => void): { on(ev: "up" | "down", cb: (s: ServiceLike) => void): unknown; stop(): void };
  destroy(): void;
}
export interface ServiceLike { name: string; port: number; host?: string; addresses?: string[]; txt?: Record<string, unknown> }
export type BonjourFactory = (iface?: string) => BonjourLike;

export interface Discovered extends Judged { lastSeen: number }

export class DiscoveryService {
  private b: BonjourLike | null = null;
  private pub: { stop?: (cb?: () => void) => void } | null = null;
  private browser: { stop(): void } | null = null;
  private hosts = new Map<string, Discovered>();
  private cbs = new Set<(l: Discovered[]) => void>();
  constructor(private make: BonjourFactory, private o: { selfId?: () => string | null; now?: () => number } = {}) {}

  private bonjour(iface?: string): BonjourLike { return (this.b ??= this.make(iface)); }

  advertise(a: HostAdvert, iface?: string): void {
    this.stopAdvertising();
    this.pub = this.bonjour(iface).publish({ name: `${a.session} (${a.device})`.slice(0, 63), type: SERVICE_TYPE, port: a.port, txt: encodeTxt(a) });
  }
  stopAdvertising(): void { try { this.pub?.stop?.(); } catch { /* already stopped */ } this.pub = null; }

  browse(iface?: string): void {
    if (this.browser) return;
    const br = this.bonjour(iface).find({ type: SERVICE_TYPE });
    const now = () => (this.o.now ? this.o.now() : Date.now());
    br.on("up", (s) => {
      const addr = (s.addresses ?? []).find((x) => /^\d+\.\d+\.\d+\.\d+$/.test(x) && isPrivateV4(x)) ?? undefined;
      if (!addr) return; // IPv4 LAN addresses only (matches the mobile remote policy: never offer public or link-local targets)
      const a = decodeTxt(s.txt ?? {}, s.port, addr);
      if (!a || a.id === this.o.selfId?.()) return;
      this.hosts.set(a.id, { ...judge(a), lastSeen: now() });
      this.emit();
    });
    br.on("down", (s) => {
      const a = decodeTxt(s.txt ?? {}, s.port);
      if (a && this.hosts.delete(a.id)) this.emit();
    });
    this.browser = br;
  }
  stopBrowsing(): void { try { this.browser?.stop(); } catch { /* ignore */ } this.browser = null; this.hosts.clear(); this.emit(); }

  list(): Discovered[] { return [...this.hosts.values()].sort((a, b) => a.session.localeCompare(b.session)); }
  find(id: string): Discovered | null { return this.hosts.get(id) ?? null; }
  onChange(cb: (l: Discovered[]) => void): () => void { this.cbs.add(cb); return () => { this.cbs.delete(cb); }; }
  private emit(): void { const l = this.list(); for (const cb of this.cbs) { try { cb(l); } catch { /* UI */ } } }

  destroy(): void { this.stopAdvertising(); this.stopBrowsing(); try { this.b?.destroy(); } catch { /* ignore */ } this.b = null; }
}

export async function realBonjour(iface?: string): Promise<BonjourLike> {
  const mod = (await import("bonjour-service")) as unknown as { Bonjour?: new (o?: unknown) => BonjourLike; default?: new (o?: unknown) => BonjourLike };
  const Ctor = mod.Bonjour ?? mod.default!;
  return new Ctor(iface ? { interface: iface } : undefined);
}
