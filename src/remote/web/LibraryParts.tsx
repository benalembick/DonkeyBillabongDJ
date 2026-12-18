/** Reusable library building blocks (Phase R2.2). R2.3 adds collections, folders and saved searches on top of these. */
import { useEffect, useRef, type ReactNode } from "react";
import type { CollectionSummary, RemoteTrack } from "../protocol";
import { Art, fmtTime } from "./ui";

export function SearchBox({ value, onChange, onFilters, filtersOpen }: { value: string; onChange: (v: string) => void; onFilters?: () => void; filtersOpen?: boolean }) {
  return (
    <div className="searchbar">
      <input type="search" inputMode="search" enterKeyHint="search" placeholder="Search title, artist, album, genre" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Search the library" />
      {onFilters && <button className={`ghost ${filtersOpen ? "on" : ""}`} onClick={onFilters} aria-expanded={!!filtersOpen}>Filters</button>}
    </div>
  );
}

export interface Crumb { label: string; onPick?: () => void }
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  if (items.length < 2) return null;
  return (
    <nav className="crumbs" aria-label="Where you are">
      {items.map((c, i) => <span key={i}>{i > 0 && <span aria-hidden className="muted"> › </span>}{c.onPick && i < items.length - 1 ? <button className="ghost small crumb" onClick={c.onPick}>{c.label}</button> : <b aria-current={i === items.length - 1 ? "location" : undefined}>{c.label}</b>}</span>)}
    </nav>
  );
}

export function CollectionCard({ c, active, onPick }: { c: CollectionSummary; active?: boolean; onPick: () => void }) {
  return <button className={`ccard ${active ? "on" : ""}`} onClick={onPick} aria-pressed={!!active}><b>{c.name}</b><small>{c.count.toLocaleString()} track{c.count === 1 ? "" : "s"}</small></button>;
}

export interface RowOpts { selecting?: boolean; selected?: boolean; detail?: boolean; loadedOn?: string[]; queued?: boolean }
export function trackBadges(t: RemoteTrack, detail: boolean): string[] {
  const b: string[] = [];
  if (t.analysed === false) b.push("not analysed");
  if (t.energy != null) b.push(`E${t.energy}${t.energyOrigin === "manual" ? "" : "~"}`);
  if (detail) {
    if (t.rating) b.push("★".repeat(Math.min(5, t.rating)));
    b.push(t.dance != null ? `DJ dance ${t.dance}` : "dance not rated");
    if (t.explicit === "explicit") b.push("explicit");
    else if (t.explicit === "unverified") b.push("unverified");
    if (t.family === "approved") b.push("family ✓"); else if (t.family === "unsuitable") b.push("not family");
    if (t.genre) b.push(t.genre);
    if (t.year) b.push(String(t.year));
  }
  return b;
}

export function TrackRow({ t, compact, onOpen, trailing, opts }: { t: RemoteTrack; compact?: boolean; onOpen: () => void; trailing?: ReactNode; opts?: RowOpts }) {
  const badges = compact && !opts?.detail ? [] : trackBadges(t, !!opts?.detail);
  return (
    <button className={`track ${compact ? "tight" : ""} ${t.available ? "" : "gone"} ${opts?.selected ? "picked" : ""}`} onClick={onOpen} aria-pressed={opts?.selecting ? !!opts.selected : undefined} aria-label={`${t.title} by ${t.artist || "unknown artist"}${t.available ? "" : ", unavailable"}`}>
      {opts?.selecting && <span className={`tick ${opts.selected ? "on" : ""}`} aria-hidden>{opts.selected ? "✓" : ""}</span>}
      {!compact && <Art id={t.art} size={44} />}
      <span className="ti"><b>{t.title}</b><small>{t.artist || "Unknown artist"}{t.album && !compact ? ` · ${t.album}` : ""}{t.available ? "" : " · unavailable"}</small>
        {(badges.length > 0 || opts?.loadedOn?.length || opts?.queued) && <span className="badges">{opts?.loadedOn?.map((l) => <i key={l} className="badge deckb">on {l}</i>)}{opts?.queued && <i className="badge">queued</i>}{badges.map((x) => <i key={x} className="badge">{x}</i>)}</span>}
      </span>
      <span className="nums"><b>{t.bpm ? Math.round(t.bpm) : "—"}</b><small>{t.camelot ?? t.key ?? ""}</small></span>
      <span className="dur muted small">{t.duration ? fmtTime(t.duration) : ""}</span>
      {trailing}
    </button>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) { return <div className="empty-state" role="status"><div><b>{title}</b>{hint && <div className="muted small">{hint}</div>}</div></div>; }
export function LoadingState({ text = "Loading…" }: { text?: string }) { return <div className="loading muted small" role="status" aria-live="polite">{text}</div>; }

/** Pagination with a button AND automatic loading when the end of the list scrolls into view. */
export function LoadMore({ more, busy, onMore }: { more: boolean; busy: boolean; onMore: () => void }) {
  const el = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!more || busy || !el.current || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) onMore(); }, { rootMargin: "240px" });
    io.observe(el.current);
    return () => io.disconnect();
  }, [more, busy, onMore]);
  return more ? <button ref={el} className="ghost loadmore" disabled={busy} onClick={onMore}>{busy ? "Loading…" : "Load more"}</button> : null;
}

/** Bottom sheet with a track's actions; the caller supplies the buttons so the same sheet serves R2.3 menus. */
export function TrackSheet({ t, onClose, children }: { t: RemoteTrack; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t.title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head"><Art id={t.art} size={64} /><div className="sh-text"><h3>{t.title}</h3><div>{t.artist}</div><small className="muted">{[t.album, t.year, t.genre].filter(Boolean).join(" · ")}</small></div></div>
        <div className="stats"><div><small>BPM</small><b>{t.bpm ? t.bpm.toFixed(1) : "—"}</b></div><div><small>KEY</small><b>{t.camelot ?? t.key ?? "—"}</b></div><div><small>TIME</small><b>{t.duration ? fmtTime(t.duration) : "—"}</b></div><div><small>ENERGY</small><b>{t.energy ?? "—"}</b></div></div>
        {!t.available && <p className="error">{t.unavailableReason ?? "This track is not available."}</p>}
        {children}
      </div>
    </div>
  );
}
