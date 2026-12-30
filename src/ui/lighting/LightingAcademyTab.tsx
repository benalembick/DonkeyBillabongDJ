// Lighting Academy (LUX): lessons on the left, the chosen task in the middle, progress on the right.
import { useEffect, useState } from "react";
import { useApp } from "../context";
import type { AcademyCategory } from "../../lighting/training/LightingAcademy";

const CATEGORIES: [AcademyCategory, string][] = [["fundamentals", "Fundamentals"], ["performance", "Performance"], ["show", "Show"], ["launchpad", "Launchpad"], ["challenge", "Challenge"]];
/** The screen each lesson is practised on: [navigation id, button label]. */
const PRACTICE: Record<string, [string, string]> = {
  dmx: ["fixtures", "Fixtures & Patch"],
  capabilities: ["fixtures/profiles", "Fixture profiles"],
  safety: ["desk", "DMX Desk"],
  palette: ["live/looks", "Looks"],
  scenes: ["live/looks", "Looks"],
  movement: ["live/heads", "Moving Heads"],
  reactive: ["live/music", "Music Reactive"],
  chase: ["studio", "Show Studio"],
  "build-drop": ["studio", "Show Studio"],
  record: ["dj/recording", "Rehearsal & Recording"],
  profiles: ["live/looks", "Live Performance"],
  pixel: ["pixel", "Pixel Studio"],
  stage: ["stage", "Virtual Stage"],
  transition: ["dj/integration", "DJ Integration"],
  rehearsal: ["dj/recording", "Rehearsal & Recording"],
};
const LAST = "dbdj.ui.academyLesson";

export function LightingAcademyTab() {
  const { lightingAcademy: academy, lighting } = useApp();
  const [, redraw] = useState(0);
  const [category, setCategory] = useState<AcademyCategory | "all">("all");
  const [search, setSearch] = useState("");
  const [active, setActive] = useState<string | null>(() => localStorage.getItem(LAST));
  useEffect(() => academy.on("change", () => redraw((x) => x + 1)), [academy]);
  useEffect(() => lighting.on("status", () => redraw((x) => x + 1)), [lighting]);
  const p = academy.snapshot();
  const all = academy.lessons();
  const done = (id: string) => p.completed.includes(id);
  const next = all.find((l) => !done(l.id));
  const current = all.find((l) => l.id === active) ?? next ?? all[0];
  const at = all.indexOf(current);
  const words = search.trim().toLowerCase();
  const shown = all.filter((l) => (category === "all" || l.category === category) && `${l.title} ${l.task}`.toLowerCase().includes(words));
  const open = (id: string) => {
    setActive(id);
    localStorage.setItem(LAST, id);
    academy.begin(id);
  };
  const practice = PRACTICE[current.id];
  const completed = all.filter((l) => done(l.id)).length;

  return (
    <div className="lux-ac">
      <aside className="lx-panel lux-ac-list">
        <h4>LESSONS</h4>
        <input type="search" placeholder="Search lessons" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search lessons" />
        <div className="lux-ac-filter" role="group" aria-label="Category">
          {([["all", "All"], ...CATEGORIES] as const).map(([id, label]) => (
            <button key={id} className={category === id ? "active" : ""} aria-pressed={category === id} onClick={() => setCategory(id)}>
              {label}
            </button>
          ))}
        </div>
        <nav aria-label="Lessons">
          {shown.map((l) => (
            <button key={l.id} className={`${l.id === current.id ? "active" : ""}${done(l.id) ? " done" : ""}`} aria-current={l.id === current.id ? "true" : undefined} onClick={() => open(l.id)}>
              <span aria-label={done(l.id) ? "Complete" : "Not complete"}>{done(l.id) ? "✓" : "○"}</span>
              <b>
                {all.indexOf(l) + 1}. {l.title}
              </b>
            </button>
          ))}
          {!shown.length && <p className="hint">No lessons match.</p>}
        </nav>
      </aside>

      <section className="lx-panel lux-ac-lesson">
        <p className="lux-ac-meta">
          Lesson {at + 1} of {all.length} · {CATEGORIES.find(([id]) => id === current.category)?.[1]}
          {done(current.id) && <em>✓ Complete</em>}
        </p>
        <h3>{current.title}</h3>
        <ol className="lux-ac-steps">
          <li>
            <b>Your task</b>
            <p>{current.task}</p>
          </li>
          <li>
            <b>Do it</b>
            <p>
              <button className="primary" onClick={() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: practice[0] }))}>Open {practice[1]} →</button>
              <span className="hint">Come back to the Academy tab when you have finished.</span>
            </p>
            {lighting.isArmed() && <p className="warn">Output is armed: what you do on that screen reaches your real lights. Disarm first to practise safely.</p>}
          </li>
          <li>
            <b>Check and tick off</b>
            <p>{current.criterion}.</p>
            <p>
              <button onClick={() => academy.complete(current.id, !done(current.id))}>{done(current.id) ? "Mark as not complete" : "✓ Mark complete"}</button>
              <span className="hint">You check this yourself; the app does not verify it.</span>
            </p>
          </li>
        </ol>
        <div className="lux-ac-pager">
          <button disabled={at === 0} onClick={() => open(all[at - 1].id)}>‹ Previous lesson</button>
          <button disabled={at === all.length - 1} onClick={() => open(all[at + 1].id)}>Next lesson ›</button>
        </div>
      </section>

      <aside className="lx-panel lux-ac-progress">
        <h4>YOUR PROGRESS</h4>
        <p className="lux-ac-total">
          <b>{completed}</b> of {all.length} complete
        </p>
        <progress max={all.length} value={completed} aria-label="Lessons complete" />
        {CATEGORIES.map(([id, label]) => {
          const mine = all.filter((l) => l.category === id);
          const n = mine.filter((l) => done(l.id)).length;
          return (
            <label key={id}>
              <span>{label}</span>
              <span>
                {n}/{mine.length}
              </span>
              <progress max={mine.length} value={n} />
            </label>
          );
        })}
        {next && next.id !== current.id && <button onClick={() => open(next.id)}>Go to next unfinished</button>}
        <p className="hint">Practice, not professional certification. The Academy never arms output.</p>
      </aside>
    </div>
  );
}
