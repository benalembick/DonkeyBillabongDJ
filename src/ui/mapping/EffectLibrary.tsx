/** The effect library: animated thumbnails, categories and favourites. Choosing one hands it to the caller. */
import { useEffect, useRef, useState } from "react";
import { CATEGORIES, EFFECTS, PALETTE_CHOICES, type EffectCategory } from "../../mapping/effects";
import { THUMB_SIZE, ThumbPainter } from "./thumbs";
import { VisualList } from "./VisualPicker";

const FAVOURITES = "dbdj.mapping.effectFavourites";
const loadFavourites = (): string[] => { try { const v = JSON.parse(localStorage.getItem(FAVOURITES) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };

export function EffectLibrary({ current, palette, onPalette, onPick, compact, visual, onVisual }: { current: string | null; palette: string; onPalette: (p: string) => void; onPick: (id: string) => void; compact?: boolean;
  /** The VDJ visual the target shows ("" is the live Program, null is not a VDJ source). */
  visual: string | null; onVisual: (id: string | null) => void }) {
  const [tab, setTab] = useState<"effects" | "visuals">(visual === null ? "effects" : "visuals");
  const [category, setCategory] = useState<EffectCategory | "All" | "Favourites">("All");
  const [favourites, setFavourites] = useState(loadFavourites);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const hover = useRef<string | null>(null);
  const live = useRef(palette); live.current = palette;
  useEffect(() => {
    if (tab !== "effects") return;
    const painter = new ThumbPainter(); let raf = 0, last = 0;
    const tick = (now: number) => { raf = requestAnimationFrame(tick); if (now - last < 66 || document.hidden) return; last = now; painter.paint(canvases.current, live.current, hover.current, now / 1000); };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); painter.dispose(); };
  }, [tab]);
  const toggle = (id: string) => setFavourites((f) => { const next = f.includes(id) ? f.filter((x) => x !== id) : [...f, id]; try { localStorage.setItem(FAVOURITES, JSON.stringify(next)); } catch { /* preference only */ } return next; });
  const shown = EFFECTS.filter((e) => (category === "All" ? true : category === "Favourites" ? favourites.includes(e.id) : e.category === category));
  return (
    <div className={`pm-fx ${compact ? "compact" : ""}`}>
      <div className="pm-row" role="tablist" aria-label="Library">
        <button type="button" role="tab" aria-selected={tab === "effects"} className={tab === "effects" ? "on" : ""} onClick={() => setTab("effects")}>Effects</button>
        <button type="button" role="tab" aria-selected={tab === "visuals"} className={tab === "visuals" ? "on" : ""} onClick={() => setTab("visuals")}>VDJ visuals</button>
      </div>
      {tab === "visuals" ? <VisualList current={visual} onPick={onVisual} /> : <>
      <div className="pm-row">
        <select aria-label="Effect category" value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
          <option>All</option><option value="Favourites">★ Favourites ({favourites.length})</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select aria-label="Effect palette" value={palette} onChange={(e) => onPalette(e.target.value)}>{PALETTE_CHOICES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      </div>
      <ul className="pm-fx-grid">
        {shown.map((e) => (
          <li key={e.id} className={current === e.id ? "sel" : ""} onPointerEnter={() => { hover.current = e.id; }} onPointerLeave={() => { if (hover.current === e.id) hover.current = null; }}>
            <button type="button" className="pm-fx-pick" title={`${e.name} · ${e.category}`} onClick={() => onPick(e.id)}>
              <canvas width={THUMB_SIZE.w} height={THUMB_SIZE.h} ref={(c) => { if (c) canvases.current.set(e.id, c); else canvases.current.delete(e.id); }} />
              <span>{e.name}</span>
            </button>
            <button type="button" className="pm-fx-star" aria-pressed={favourites.includes(e.id)} aria-label={`Favourite ${e.name}`} onClick={() => toggle(e.id)}>{favourites.includes(e.id) ? "★" : "☆"}</button>
          </li>
        ))}
        {!shown.length && <li className="pm-note">No favourites yet. Use ☆ on any effect.</li>}
      </ul>
      </>}
    </div>
  );
}
