/** Small form controls shared by the mapping panels. */
import { useEffect, useState } from "react";
import { mappingStore } from "../../mapping/store";

/** A slider drag is one undo step. */
export function Slider({ label, value, min, max, step, show, onChange }: { label: string; value: number; min: number; max: number; step: number; show: string; onChange: (v: number) => void }) {
  const store = mappingStore();
  return (
    <label className="pm-slider"><span>{label}<em>{show}</em></span>
      <input type="range" min={min} max={max} step={step} value={value} onPointerDown={() => store.begin()} onPointerUp={() => store.end()} onPointerCancel={() => store.end()} onBlur={() => store.end()} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}
/** Commits on Enter or blur, so typing a name or number is one edit. */
export function NameField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return <input className="pm-text" aria-label="Name" value={text} maxLength={80} onChange={(e) => setText(e.target.value)} onBlur={() => { const v = text.trim(); if (v && v !== value) onCommit(v); else setText(value); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}
export function NumberField({ value, onCommit, disabled }: { value: number; onCommit: (v: number) => void; disabled?: boolean }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return <input type="number" disabled={disabled} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { const v = Number(text); if (Number.isFinite(v) && v !== value) onCommit(v); else setText(String(value)); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}
export function ConfirmButton({ label, confirm, onConfirm }: { label: string; confirm: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 3000); return () => clearTimeout(t); }, [armed]);
  return <button type="button" className={armed ? "danger on" : ""} onClick={() => { if (armed) onConfirm(); setArmed(!armed); }}>{armed ? confirm : label}</button>;
}
