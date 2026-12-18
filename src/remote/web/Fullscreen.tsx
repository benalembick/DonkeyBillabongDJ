/**
 * Full screen. A web page cannot hide Safari's address bar and tab bar on iPhone: Apple provides no API for it.
 *   - iPad, Android and desktop browsers: the Fullscreen API works, so the button toggles it.
 *   - iPhone Safari: the button explains the one way that works (Add to Home Screen, which opens this page without any browser bars).
 *   - Already opened from the Home Screen (standalone): nothing to do, so no button.
 */
import { useEffect, useState } from "react";

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => Promise<void> | void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

export const isStandalone = (): boolean => (typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches) || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const apiAvailable = (): boolean => { const d = document as FsDoc; return !!(d.fullscreenEnabled || d.webkitFullscreenEnabled); };
const isFull = (): boolean => { const d = document as FsDoc; return !!(d.fullscreenElement || d.webkitFullscreenElement); };

export function FullscreenButton() {
  const [full, setFull] = useState(isFull());
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const f = () => setFull(isFull());
    document.addEventListener("fullscreenchange", f); document.addEventListener("webkitfullscreenchange", f);
    return () => { document.removeEventListener("fullscreenchange", f); document.removeEventListener("webkitfullscreenchange", f); };
  }, []);
  useEffect(() => { if (!help) return; const t = setTimeout(() => setHelp(false), 9000); return () => clearTimeout(t); }, [help]);
  if (isStandalone()) return null;
  const toggle = () => {
    const d = document as FsDoc, el = document.documentElement as FsEl;
    if (!apiAvailable()) { setHelp((h) => !h); return; }
    if (isFull()) void (d.exitFullscreen?.() ?? d.webkitExitFullscreen?.());
    else void (el.requestFullscreen?.() ?? el.webkitRequestFullscreen?.());
  };
  return (
    <>
      <button className="fsbtn ghost small" onClick={toggle} aria-pressed={full} aria-label={full ? "Exit full screen" : "Full screen"} title={full ? "Exit full screen" : "Full screen"}>{full ? "⤡" : "⤢"}</button>
      {help && <div className="fshelp small" role="status" onClick={() => setHelp(false)}>iPhone Safari cannot hide its address bar from a web page. For full screen: tap Share, then “Add to Home Screen”, and open DBDJ Remote from your Home Screen.</div>}
    </>
  );
}
