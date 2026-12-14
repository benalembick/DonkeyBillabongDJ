/** Small controlled inputs shared by the Event Set screens. Text and numbers commit on blur / Enter so a document is not rewritten on every keystroke. */
import { useEffect, useState } from "react";

export function Txt({ label, value, onCommit, multi, placeholder, wide }: { label: string; value: string; onCommit: (v: string) => void; multi?: boolean; placeholder?: string; wide?: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { if (v !== value) onCommit(v); };
  return <label className={`ev-field${wide ? " wide" : ""}`}><span>{label}</span>
    {multi ? <textarea rows={3} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} />
      : <input value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />}</label>;
}
export function Num({ label, value, onCommit, min, max, step = 1, nullable, suffix, bare }: { label: string; value: number | null; onCommit: (v: number | null) => void; min?: number; max?: number; step?: number; nullable?: boolean; suffix?: string; bare?: boolean }) {
  const [v, setV] = useState(value == null ? "" : String(value));
  useEffect(() => setV(value == null ? "" : String(value)), [value]);
  const commit = () => {
    if (v.trim() === "") { if (nullable && value !== null) onCommit(null); else setV(value == null ? "" : String(value)); return; }
    let n = Number(v); if (!Number.isFinite(n)) { setV(value == null ? "" : String(value)); return; }
    if (min != null) n = Math.max(min, n); if (max != null) n = Math.min(max, n);
    if (n !== value) onCommit(n); else setV(String(n));
  };
  const input = <input type="number" aria-label={label} value={v} min={min} max={max} step={step} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />;
  return bare ? input : <label className="ev-field"><span>{label}{suffix ? ` (${suffix})` : ""}</span>{input}</label>;
}
export function Check({ label, checked, onChange, title }: { label: string; checked: boolean; onChange: (v: boolean) => void; title?: string }) {
  return <label className="ev-check" title={title}><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>;
}
export function ListInput({ label, value, onCommit, placeholder }: { label: string; value: string[]; onCommit: (v: string[]) => void; placeholder?: string }) {
  return <Txt label={label} value={value.join(", ")} placeholder={placeholder ?? "comma separated"} onCommit={(s) => onCommit(s.split(",").map((x) => x.trim()).filter(Boolean))} />;
}
export const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m)} min`);
