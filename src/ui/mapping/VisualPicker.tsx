/** Choosing which VDJ visual a shape runs: the live Program, a saved preset or a factory look. */
import { useEffect, useState } from "react";
import type { Surface } from "../../mapping/model";
import { useApp } from "../context";

function useChoices() {
  const app = useApp();
  const [saved, setSaved] = useState(() => app.vdjStudio.getState().userVariants);
  useEffect(() => app.vdjStudio.subscribe(() => setSaved(app.vdjStudio.getState().userVariants)), [app]);
  void saved; // re-read when presets are saved, renamed or deleted
  return app.vdjStudio.visualChoices();
}

/** The surface as it should be once `visual` (null: the live Program) is chosen for it. */
export function withVisual(s: Surface, visual: string | null): Surface {
  const { visual: _old, ...source } = s.source;
  return { ...s, visible: true, source: { ...source, type: "vdj", fit: "fill", ...(visual ? { visual } : {}) } };
}

export function VisualSelect({ value, onChange }: { value: string; onChange: (id: string | null) => void }) {
  const { saved, factory } = useChoices();
  const known = !value || saved.some((v) => v.id === value) || factory.some((g) => g.items.some((v) => v.id === value));
  return (
    <label className="pm-field">VDJ visual
      <select value={value} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Live Program (what VDJ Studio is showing)</option>
        {!known && <option value={value}>Unavailable visual</option>}
        {saved.length > 0 && <optgroup label="My saved visuals">{saved.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</optgroup>}
        {factory.map((g) => <optgroup key={g.name} label={g.name}>{g.items.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</optgroup>)}
      </select>
    </label>
  );
}

export function VisualList({ current, onPick }: { current: string | null; onPick: (id: string | null) => void }) {
  const { saved, factory } = useChoices();
  const item = (id: string | null, name: string) => (
    <li key={id ?? "program"} className={current === (id ?? "") ? "sel" : ""}><button type="button" onClick={() => onPick(id)}>{name}</button></li>
  );
  return (
    <ul className="pm-visuals" aria-label="VDJ visuals">
      {item(null, "Live Program")}
      <li className="pm-visual-group">My saved visuals</li>
      {saved.length ? saved.map((v) => item(v.id, v.name)) : <li className="pm-note">None yet. Save a preset in VDJ Studio and it appears here.</li>}
      {factory.flatMap((g) => [<li key={g.name} className="pm-visual-group">{g.name}</li>, ...g.items.map((v) => item(v.id, v.name))])}
    </ul>
  );
}
