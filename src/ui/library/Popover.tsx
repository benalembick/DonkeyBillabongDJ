import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Small anchored popover for toolbar buttons: closes on Escape, outside click, resize or when the
 * window loses focus. The panel is `position: fixed` at the button, so the library's clipped,
 * scrolling containers can never cut it off.
 */
export function Popover({ label, title, badge, className = "", align = "left", children }: {
  label: React.ReactNode; title: string; badge?: number | string; className?: string; align?: "left" | "right"; children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties>({});
  const root = useRef<HTMLSpanElement>(null);
  const place = () => {
    const b = root.current?.querySelector("button")?.getBoundingClientRect();
    if (!b) return;
    const room = window.innerHeight - b.bottom - 10;
    setPos({ top: b.bottom + 3, maxHeight: Math.max(160, room), ...(align === "right" ? { right: Math.max(6, window.innerWidth - b.right) } : { left: Math.max(6, Math.min(b.left, window.innerWidth - 320)) }) });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const down = (e: PointerEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); (root.current?.querySelector("button") as HTMLElement | null)?.focus(); } };
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("pointerdown", down); window.removeEventListener("keydown", key); window.removeEventListener("blur", close); window.removeEventListener("resize", close); };
  }, [open]);
  return (
    <span ref={root} className={`lib-popover ${className}`}>
      <button className={`lib-tool${open ? " open" : ""}${badge ? " has-badge" : ""}`} aria-haspopup="true" aria-expanded={open} title={title} aria-label={title} onClick={() => setOpen((v) => !v)}>
        {label}{badge ? <span className="lib-badge">{badge}</span> : null}
      </button>
      {open && <div className={`lib-popover-panel align-${align}`} style={pos} role="group" aria-label={title}>{children(() => setOpen(false))}</div>}
    </span>
  );
}
