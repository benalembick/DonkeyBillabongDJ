/**
 * Browser capability detection and the optional Keep-Screen-Awake helper (Phase R2.1).
 * Feature detection only: nothing here assumes a particular browser, and every control built on it is hidden or
 * disabled with an explanation when the feature is missing.
 */
import { parseBrowser, type BrowserInfo, type CapabilityMap } from "../diag";

type WL = { request(type: "screen"): Promise<{ release(): Promise<void>; addEventListener(t: "release", f: () => void): void }> };

export function detectCaps(): CapabilityMap {
  const el = typeof document !== "undefined" ? document.createElement("audio") : null;
  const nav = navigator as Navigator & { wakeLock?: WL; standalone?: boolean };
  return {
    webrtc: typeof RTCPeerConnection !== "undefined",
    audioContext: typeof AudioContext !== "undefined" || typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext !== "undefined",
    setSinkId: !!el && typeof (el as unknown as { setSinkId?: unknown }).setSinkId === "function",
    airplay: !!el && typeof (el as unknown as { webkitShowPlaybackTargetPicker?: unknown }).webkitShowPlaybackTargetPicker === "function",
    wakeLock: !!nav.wakeLock && typeof nav.wakeLock.request === "function",
    mediaSession: "mediaSession" in navigator,
    touch: navigator.maxTouchPoints > 0 || "ontouchstart" in window,
    pointer: typeof PointerEvent !== "undefined",
    standalone: isStandalone(),
    visibility: typeof document !== "undefined" && "visibilityState" in document,
    secureContext: typeof isSecureContext === "boolean" ? isSecureContext : false,
  };
}

export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || (typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches);
}

export function browserInfo(): BrowserInfo { return parseBrowser(navigator.userAgent); }

/**
 * Keeps the screen on while a performance is running, where the browser allows it. The lock is released by the
 * browser whenever the page is hidden, so it is re-requested when the page becomes visible again. Never required:
 * if it is unsupported or refused, the rest of the app is unaffected.
 */
export class KeepAwake {
  private lock: Awaited<ReturnType<WL["request"]>> | null = null;
  private want = false;
  private subs = new Set<() => void>();
  error: string | null = null;
  constructor() {
    try { this.want = localStorage.getItem("dbdj.remote.awake") === "1"; } catch { /* private mode */ }
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && this.want) void this.acquire(); });
  }
  subscribe = (cb: () => void) => { this.subs.add(cb); return () => { this.subs.delete(cb); }; };
  private emit() { for (const s of this.subs) s(); }
  /** Why wake lock is missing: browsers only offer it on secure (HTTPS) pages, and this connection is plain HTTP. */
  why(): string { return typeof isSecureContext === "boolean" && !isSecureContext ? "Browsers only allow this on secure (HTTPS) pages, and this connection is plain HTTP on your network." : "This browser cannot keep the screen awake."; }
  supported(): boolean { return !!(navigator as Navigator & { wakeLock?: WL }).wakeLock; }
  get wanted(): boolean { return this.want; }
  get active(): boolean { return !!this.lock; }
  /** Call from a tap where possible (some browsers require a user gesture). */
  async set(on: boolean): Promise<void> {
    this.want = on;
    try { localStorage.setItem("dbdj.remote.awake", on ? "1" : "0"); } catch { /* ignore */ }
    if (on) await this.acquire(); else await this.release();
    this.emit();
  }
  /** Re-acquire after a reload without a tap if the user had it on (best effort). */
  async restore(): Promise<void> { if (this.want) await this.acquire(); }
  private async acquire(): Promise<void> {
    const wl = (navigator as Navigator & { wakeLock?: WL }).wakeLock;
    if (!wl) { this.error = this.why(); this.emit(); return; }
    if (this.lock || document.visibilityState !== "visible") return;
    try {
      const l = await wl.request("screen");
      this.lock = l; this.error = null;
      l.addEventListener("release", () => { this.lock = null; this.emit(); });
    } catch (err) { this.lock = null; this.error = String((err as Error)?.name === "NotAllowedError" ? "The browser refused (low battery or power saving?)." : "Could not keep the screen awake."); }
    this.emit();
  }
  private async release(): Promise<void> { const l = this.lock; this.lock = null; try { await l?.release(); } catch { /* already released */ } this.error = null; }
}
