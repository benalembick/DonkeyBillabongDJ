/** Shared section chrome for the VDJ Studio tabs: an icon-led, collapsible group (same look as the Controls groups) whose open state is remembered. */
import { useState, type ReactNode } from "react";

const KEY = "dbdj.vdj.sections.v1";
function read(): Record<string, boolean> { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, boolean>; } catch { return {}; } }
function write(id: string, open: boolean): void { try { const m = read(); m[id] = open; localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage unavailable */ } }

export function Sec({ id, icon, title, count, hint, defaultOpen = true, testid, children, className }: { id: string; icon: string; title: ReactNode; count?: number; hint?: ReactNode; defaultOpen?: boolean; testid?: string; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState<boolean>(() => read()[id] ?? defaultOpen);
  return (
    <details className={`vdj-group vdj-tabsec${className ? " " + className : ""}`} id={"vdj-s-" + id} open={open} data-testid={testid} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; if (o !== open) { setOpen(o); write(id, o); } }}>
      <summary><span className="vdj-ico" aria-hidden>{icon}</span><span className="vdj-sum-t">{title}</span>{!!count && <span className="vdj-count">{count}</span>}{hint && <span className="vdj-sum-hint">{hint}</span>}</summary>
      <div className="vdj-secbody">{children}</div>
    </details>
  );
}

/** Row of jump chips for a tab with several sections (opens the section, then scrolls to it). */
export function SecNav({ items }: { items: { id: string; icon: string; label: string }[] }) {
  const go = (id: string) => { const el = document.getElementById("vdj-s-" + id) as HTMLDetailsElement | null; if (!el) return; el.open = true; requestAnimationFrame(() => el.scrollIntoView({ behavior: "smooth", block: "start" })); };
  return (
    <nav className="vdj-jump vdj-tabjump" aria-label="Jump to a section">
      {items.map((x) => <button key={x.id} onClick={() => go(x.id)} title={`Jump to ${x.label}`}><span aria-hidden>{x.icon}</span> {x.label}</button>)}
    </nav>
  );
}
