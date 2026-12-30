import { useEffect, useReducer, useState } from "react";
import { useApp } from "../context";
import type { PkTab } from "./layout";

export const DND_TYPE = "application/x-dbdj-pk";
type Kind = "instrument" | "session" | "pattern" | "setup";
interface Item { id: string; label: string; sub?: string; fav?: boolean; active?: boolean; kind?: Kind; onFav?: () => void }
interface Group { id: string; title: string; items: Item[]; empty: string }

/** Picks a resource by kind: shared by clicking in the browser and dropping onto the workspace. */
export function usePickResource(): (kind: Kind, id: string) => void {
  const { performanceSound: snd, sessions, rhythm, samplerLibrary } = useApp();
  return (kind, id) => {
    if (kind === "instrument") snd.selectPreset(id);
    else if (kind === "session") sessions.activate(id, "now");
    else if (kind === "pattern") rhythm.update({ patternId: id });
    else if (kind === "setup") { samplerLibrary.select(id); snd.refreshSampler(); }
  };
}

/** Context-sensitive resource browser: which lists appear depends on the workspace. Items that can be applied are clickable and draggable onto the workspace. */
export function ResourceBrowser({ tab }: { tab: PkTab }) {
  const { performanceSound: snd, sessions, rhythm, samplerLibrary: samples, recorder, show, packs, performanceKeys: pk } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  const [q, setQ] = useState(""); const [favOnly, setFavOnly] = useState(false);
  const pick = usePickResource();
  useEffect(() => {
    const offs = [snd.library.subscribe(() => tick()), sessions.on(() => tick()), rhythm.on("change", () => tick()), recorder.on(() => tick()), show.on(() => tick()), packs.on(() => tick()), snd.on("change", () => tick())];
    return () => { for (const o of offs) o(); };
  }, [snd, sessions, rhythm, recorder, show, packs]);

  const lower = q.trim().toLowerCase(); const match = (i: Item) => (!lower || i.label.toLowerCase().includes(lower) || (i.sub ?? "").toLowerCase().includes(lower)) && (!favOnly || i.fav);
  const activeInst = snd.library.active().id;
  const instruments = (): Group => ({ id: "inst", title: "Instruments", empty: "No instruments match.", items: snd.library.all().map((p) => ({ id: p.id, label: p.name, sub: `${p.category}${p.factory ? "" : " · yours"}`, fav: p.favourite, active: p.id === activeInst, kind: "instrument" as const, onFav: () => snd.library.setFavourite(p.id, !p.favourite) })) });
  const sess = (): Group => ({ id: "sess", title: "Sessions", empty: "No sessions match.", items: sessions.list().map((s) => ({ id: s.id, label: s.name, sub: s.factory ? "factory" : "yours", fav: s.favourite, active: sessions.activeId() === s.id, kind: "session" as const, onFav: () => sessions.setFavourite(s.id, !s.favourite) })) });
  const patterns = (): Group => ({ id: "pat", title: "Patterns", empty: "No patterns match.", items: rhythm.allPatterns().map((p) => ({ id: p.id, label: p.name, sub: p.factory ? "factory" : "yours", active: rhythm.config().patternId === p.id, kind: "pattern" as const })) });
  const setups = (): Group => ({ id: "setup", title: "Sampler setups", empty: "No sampler setups yet.", items: samples.allSetups().map((s) => ({ id: s.id, label: s.name, sub: s.kind, active: samples.activeId() === s.id, kind: "setup" as const })) });
  const sampleList = (): Group => ({ id: "smp", title: "Samples", empty: "No samples yet. Capture one in Remix.", items: samples.listSamples().map((s) => ({ id: s.id, label: s.name, fav: samples.isFavourite(s.id), onFav: () => samples.setFavourite(s.id, !samples.isFavourite(s.id)) })) });
  const takes = (): Group => ({ id: "take", title: "Takes", empty: "No takes yet. Press Record.", items: recorder.list().map((t) => ({ id: t.id, label: t.name, sub: `${t.notes.length} notes${t.audio ? " · audio" : ""}` })) });
  const showPresets = (): Group => ({ id: "show", title: "Show presets", empty: "No presets.", items: show.presets().map((p) => ({ id: p.id, label: p.name })) });
  const packList = (): Group => ({ id: "pack", title: "Installed packs", empty: "No packs installed.", items: packs.list().map((p) => ({ id: p.id, label: p.name })) });
  const profiles = (): Group => ({ id: "prof", title: "Keyboard profiles", empty: "No profiles.", items: pk.getSnapshot().profiles.map((p) => ({ id: p.id, label: p.name, sub: p.factory ? "factory" : "yours", fav: p.favourite })) });

  const groups: Group[] = tab === "live" ? [sess(), instruments()]
    : tab === "smart" || tab === "instruments" ? [instruments()]
    : tab === "rhythm" ? [patterns()]
    : tab === "remix" ? [setups(), sampleList()]
    : tab === "recording" ? [takes()]
    : tab === "visuals" ? [showPresets()]
    : tab === "sessions" ? [sess()]
    : tab === "packs" ? [packList()]
    : [profiles()];

  return (
    <div className="pkx-browser" role="region" aria-label="Resource browser">
      <input className="pkx-search" placeholder="Search" aria-label="Search resources" value={q} onChange={(e) => setQ(e.target.value)} />
      <label className="pkx-favonly"><input type="checkbox" checked={favOnly} onChange={(e) => setFavOnly(e.target.checked)} /> ★ Favourites only</label>
      {groups.map((g) => {
        const items = g.items.filter(match);
        return (
          <div key={g.id} className="pkx-bgroup">
            <h4>{g.title} <small>{items.length}</small></h4>
            {items.length === 0 && <p className="hint">{g.empty}</p>}
            <ul>
              {items.slice(0, 200).map((i) => (
                <li key={i.id} className={i.active ? "active" : ""}>
                  {i.kind ? <button className="pkx-bitem" draggable onDragStart={(e) => { e.dataTransfer.setData(DND_TYPE, `${i.kind}:${i.id}`); e.dataTransfer.effectAllowed = "copy"; }} onClick={() => pick(i.kind!, i.id)} title={`${i.label}: click or drag onto the workspace to use it`}>
                    <span>{i.label}</span>{i.sub && <small>{i.sub}</small>}</button>
                    : <span className="pkx-bitem static"><span>{i.label}</span>{i.sub && <small>{i.sub}</small>}</span>}
                  {i.onFav && <button className="pkx-star" aria-pressed={!!i.fav} aria-label={i.fav ? `Remove ${i.label} from favourites` : `Add ${i.label} to favourites`} onClick={i.onFav}>{i.fav ? "★" : "☆"}</button>}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
