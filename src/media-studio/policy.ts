/**
 * URL validation, provider recognition, network address checks and eligibility. Pure.
 * Decision D1 = B: sources without a declared open licence may be acquired only after the user confirms
 * they have permission. Private, paid, sign-in-only, DRM and live items are never acquired.
 */
import type { Eligibility, ProviderId } from "./types";

export const PROVIDERS: Record<ProviderId, { name: string; hosts: string[]; search: boolean; searchPage: (q: string) => string }> = {
  youtube: { name: "YouTube", hosts: ["youtube.com", "youtu.be"], search: true, searchPage: (q) => `https://www.youtube.com/results?search_query=${q}` },
  soundcloud: { name: "SoundCloud", hosts: ["soundcloud.com"], search: true, searchPage: (q) => `https://soundcloud.com/search?q=${q}` },
  vimeo: { name: "Vimeo", hosts: ["vimeo.com"], search: false, searchPage: (q) => `https://vimeo.com/search?q=${q}` },
  bandcamp: { name: "Bandcamp", hosts: ["bandcamp.com"], search: false, searchPage: (q) => `https://bandcamp.com/search?q=${q}` },
  archive: { name: "Internet Archive", hosts: ["archive.org"], search: true, searchPage: (q) => `https://archive.org/search?query=${q}` },
};

export function providerForHost(host: string): ProviderId | null {
  const h = host.toLowerCase().replace(/\.$/, "");
  for (const [id, p] of Object.entries(PROVIDERS) as [ProviderId, (typeof PROVIDERS)[ProviderId]][]) {
    if (p.hosts.some((x) => h === x || h.endsWith(`.${x}`))) return id;
  }
  return null;
}

export interface CheckedUrl {
  provider: ProviderId;
  /** Canonical form: only the query parameters that identify the item are kept. */
  url: string;
  /** True when the link names a playlist / set / album rather than one item. */
  isCollection: boolean;
}

export function checkUrl(raw: string): CheckedUrl {
  const text = String(raw ?? "").trim();
  if (!text) throw new Error("Paste a link first.");
  if (text.length > 2000) throw new Error("That link is too long.");
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new Error("That isn't a valid link.");
  }
  if (u.protocol !== "https:") throw new Error("Only https:// links are accepted.");
  if (u.username || u.password) throw new Error("Links containing a user name or password aren't accepted.");
  if (u.port) throw new Error("Links with a custom port aren't accepted.");
  const provider = providerForHost(u.hostname);
  if (!provider) throw new Error(`Unsupported source. Supported: ${Object.values(PROVIDERS).map((p) => p.name).join(", ")}.`);

  const keep = new URLSearchParams();
  let isCollection = false;
  if (provider === "youtube") {
    const v = u.searchParams.get("v");
    const list = u.searchParams.get("list");
    if (v) keep.set("v", v);
    if (u.pathname === "/playlist" && list) {
      keep.set("list", list);
      isCollection = true;
    }
    if (/^\/(@|channel\/|c\/|user\/)/.test(u.pathname)) throw new Error("Channel links aren't supported yet. Use a video or playlist link.");
  } else if (provider === "soundcloud") {
    isCollection = /\/sets\//.test(u.pathname);
  } else if (provider === "bandcamp") {
    isCollection = /^\/album\//.test(u.pathname);
  }
  const q = keep.toString();
  return { provider, url: `https://${u.hostname.toLowerCase()}${u.pathname}${q ? `?${q}` : ""}`, isCollection };
}

/** True for any address that must never be reached on behalf of a remote site (loopback, private, link-local, reserved). */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v.includes(":")) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPrivateAddress(mapped[1]);
    // Only global unicast (2000::/3) is allowed; 2001:db8::/32 and 6to4 are not real destinations.
    return !/^[23][0-9a-f]{3}:/.test(v) || v.startsWith("2001:db8:") || v.startsWith("2002:");
  }
  const p = v.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0)) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0)
  );
}

export function isOpenLicence(url: string | null | undefined): boolean {
  return /^https?:\/\/(www\.)?creativecommons\.org\/(licenses|publicdomain)\//i.test(url ?? "");
}

export interface EligibilityFacts {
  licenceUrl?: string | null;
  availability?: string | null;
  isLive?: boolean;
  hasDrm?: boolean;
  formatCount: number;
}

export function assessEligibility(f: EligibilityFacts): Eligibility {
  if (f.hasDrm) return { state: "blocked", reason: "This item is DRM protected." };
  if (f.isLive) return { state: "blocked", reason: "Live streams and premieres aren't captured." };
  if (f.availability && /^(private|premium_only|subscriber_only|needs_auth)$/.test(f.availability)) {
    return { state: "blocked", reason: "This item is private, paid or needs a sign-in." };
  }
  if (!f.formatCount) return { state: "blocked", reason: "The source offers no downloadable format." };
  if (isOpenLicence(f.licenceUrl)) return { state: "open-licence", reason: "The source declares an open licence.", licenceUrl: f.licenceUrl! };
  return { state: "needs-statement", reason: "No open licence is declared. Confirm you have permission before adding it." };
}
