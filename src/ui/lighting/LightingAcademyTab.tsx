import { useEffect, useState } from "react";
import { useApp } from "../context";
import type { AcademyCategory } from "../../lighting/training/LightingAcademy";

export function LightingAcademyTab() {
  const { lightingAcademy: academy } = useApp(); const [, redraw] = useState(0); const [category, setCategory] = useState<AcademyCategory | "all">("all"); const [active, setActive] = useState<string | null>(null);
  useEffect(() => academy.on("change", () => redraw((x) => x + 1)), [academy]); const p = academy.snapshot(); const lessons = academy.lessons().filter((x) => category === "all" || x.category === category); const current = academy.lessons().find((x) => x.id === active);
  return <div className="l6-academy"><header><div><h2>Lighting Academy</h2><p>Interactive, hardware-optional practice using virtual fixtures and isolated preview. This is training, not professional certification.</p></div><b>{p.completed.length}/{academy.lessons().length} complete</b></header><div className="l6-stage-mode">{(["all", "fundamentals", "performance", "show", "launchpad", "challenge"] as const).map((x) => <button className={category === x ? "active" : ""} onClick={() => setCategory(x)} key={x}>{x}</button>)}</div>
    <div className="l6-academy-grid"><section>{lessons.map((l) => <button className={`l6-lesson ${p.completed.includes(l.id) ? "done" : ""}`} key={l.id} onClick={() => { setActive(l.id); academy.begin(l.id); }}><span>{p.completed.includes(l.id) ? "✓" : "○"}</span><b>{l.title}</b><small>{l.category} · virtual only</small></button>)}</section><aside>{current ? <><span className="lx-badge">ISOLATED PREVIEW</span><h3>{current.title}</h3><p>{current.task}</p><h4>Completion criterion</h4><p>{current.criterion}</p><button className="primary" onClick={() => academy.complete(current.id, !p.completed.includes(current.id))}>{p.completed.includes(current.id) ? "Mark incomplete" : "Complete exercise"}</button><small>Attempts: {p.attempts[current.id] ?? 0}</small></> : <p className="hint">Choose a lesson. Exercises never arm output and moving-head work stays virtual.</p>}</aside></div>
  </div>;
}
