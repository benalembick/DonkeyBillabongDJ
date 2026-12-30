import { useEffect, useReducer, useState } from "react";
import { useApp } from "../context";
import { FACETS, FACET_LABEL, sessionCard } from "../../performance-keys/packs/sessionCard";
import type { Activation } from "../../performance-keys/packs/sessions";

/** Session thumbnail cards: each card draws what the session really contains (nine facets lit or dark), plus recall / favourite. */
export function SessionCards() {
  const { sessions: lib } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0); useEffect(() => lib.on(() => tick()), [lib]);
  const [q, setQ] = useState(""); const [when, setWhen] = useState<Activation>("now"); const [msg, setMsg] = useState("");
  const list = lib.search(q, { favourites: false });
  const recall = (id: string) => { const r = lib.activate(id, when); setMsg(r.scheduled ? `Will switch on the next ${when}.` : r.ok ? (r.warnings.join(" ") || "Session recalled.") : r.warnings.join(" ")); };
  return (
    <div>
      <div className="pkx-row"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sessions" aria-label="Search session cards" />
        <label>Switch <select value={when} onChange={(e) => setWhen(e.target.value as Activation)} aria-label="When to switch cards"><option value="now">immediately</option><option value="beat">on the next beat</option><option value="bar">on the next bar</option></select></label>
        {msg && <span className="hint" role="status">{msg}</span>}</div>
      <div className="pkx-cards">
        {list.map((s) => {
          const c = sessionCard(s); const active = lib.activeId() === s.id; const v = lib.validate(s.id);
          return (
            <div key={s.id} className={`pkx-card tone-${c.tone}${active ? " active" : ""}`} role="group" aria-label={`Session ${s.name}`}>
              <svg viewBox="0 0 90 54" className="pkx-card-art" aria-hidden="true">
                {FACETS.map((f, i) => <rect key={f} x={3 + (i % 3) * 29} y={3 + Math.floor(i / 3) * 17} width={26} height={14} rx={3} className={c.facets[f] ? "lit" : "dark"}><title>{FACET_LABEL[f]}{c.facets[f] ? " (included)" : " (not in this session)"}</title></rect>)}
              </svg>
              <div className="pkx-card-body">
                <button className="pkx-card-star" aria-label={s.favourite ? "Remove favourite" : "Make favourite"} onClick={() => lib.setFavourite(s.id, !s.favourite)}>{s.favourite ? "★" : "☆"}</button>
                <b>{s.name}</b>{active && <span className="hint"> · active</span>}
                <div className="hint">{c.headline} · {c.count}/9 parts</div>
                {!v.ok && <div className="warn">missing {v.missing.length} resource{v.missing.length === 1 ? "" : "s"}</div>}
                <div className="hint">{c.details.slice(1, 4).join(" · ")}</div>
                <button onClick={() => recall(s.id)}>Recall</button>
              </div>
            </div>
          );
        })}
        {list.length === 0 && <div className="hint">No sessions match.</div>}
      </div>
    </div>
  );
}
