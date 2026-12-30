/** A live Launchpad reference that floats over the decks during a set. */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { openProfileHelp } from "../help/helpNav";
import { useLaunchpad } from "./hooks";
import { VirtualLaunchpad } from "./VirtualLaunchpad";
import "./launchpad.css";

type Point = { x: number; y: number };

const POSITION_KEY = "dbdj.ui.launchpadPopupPosition";
const DEFAULT_POSITION: Point = { x: 18, y: 76 };

function readPosition(): Point {
  try {
    const saved = JSON.parse(localStorage.getItem(POSITION_KEY) ?? "null") as Partial<Point> | null;
    if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) return { x: saved!.x!, y: saved!.y! };
  } catch {
    /* use the safe default */
  }
  return DEFAULT_POSITION;
}

function clampPosition(point: Point, element: HTMLElement | null): Point {
  const width = element?.offsetWidth ?? 480;
  const headerVisible = 170;
  return {
    x: Math.min(Math.max(0, point.x), Math.max(0, window.innerWidth - Math.min(width, headerVisible))),
    y: Math.min(Math.max(0, point.y), Math.max(0, window.innerHeight - 44)),
  };
}

export function LaunchpadPerformancePopup({ onClose, onOpenTools }: { onClose: () => void; onOpenTools: () => void }) {
  const snap = useLaunchpad();
  const popupRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(readPosition);
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const keepOnScreen = () => setPosition((p) => clampPosition(p, popupRef.current));
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    keepOnScreen();
    window.addEventListener("resize", keepOnScreen);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", keepOnScreen);
      window.removeEventListener("keydown", escape);
    };
  }, [onClose]);

  const startDrag = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    e.preventDefault();
    const start = { clientX: e.clientX, clientY: e.clientY, x: position.x, y: position.y };
    const move = (event: PointerEvent) => setPosition(clampPosition({ x: start.x + event.clientX - start.clientX, y: start.y + event.clientY - start.clientY }, popupRef.current));
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      document.body.classList.remove("launchpad-popup-dragging");
      setPosition((p) => {
        try { localStorage.setItem(POSITION_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ }
        return p;
      });
    };
    document.body.classList.add("launchpad-popup-dragging");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
  };

  const openGuide = () => {
    onClose();
    openProfileHelp(snap.profile.id);
  };

  return (
    <aside
      ref={popupRef}
      className={`launchpad-performance-popup${compact ? " is-compact" : ""}`}
      style={{ left: position.x, top: position.y }}
      role="dialog"
      aria-label="Launchpad performance reference"
    >
      <header className="lpad-popup-head" onPointerDown={startDrag} title="Drag to move">
        <span className="lpad-popup-title"><span aria-hidden>▦</span> LAUNCHPAD LIVE</span>
        <span className="lpad-popup-actions">
          <button className="tiny" onClick={() => setCompact((v) => !v)} title={compact ? "Show pad labels and row details" : "Use the smallest view"}>{compact ? "Details" : "Compact"}</button>
          <button className="tiny" onClick={onOpenTools} title="Open profiles, mappings and diagnostics">Edit</button>
          <button className="tiny" onClick={openGuide} title="Open the guide for this profile">?</button>
          <button className="tiny lpad-popup-close" onClick={onClose} aria-label="Close Launchpad popup" title="Close">×</button>
        </span>
      </header>
      <div className="lpad-popup-content">
        {/* Always two lines tall, so the Launchpad below never shifts when profiles are changed. */}
        {!compact && <p className="lpad-popup-description" title={snap.profile.description ?? ""}>{snap.profile.description ?? ""}</p>}
        <VirtualLaunchpad mode="play" compact={compact} />
        {!compact && <p className="lpad-popup-resize-hint">Drag the header to move · drag the bottom-right corner to resize · hover a pad for its exact action</p>}
      </div>
    </aside>
  );
}
