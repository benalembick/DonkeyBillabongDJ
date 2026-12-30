import { useMemo, useState } from "react";
import { useApp } from "./context";
import { actionCatalog } from "../core/actions";
import { ALL_GLOBAL_SPECS } from "../vdj/presets/registry";
import { TARGET_GROUPS, buildTargets, claimantsOf, searchTargets, targetLabel, type TargetGroup, type TargetInfo } from "../performance-keys/targets";

/** One searchable list of everything a macro, mapping or control can move. Shows who else already drives the chosen target. */
export function useTargets(): TargetInfo[] {
  return useMemo(() => buildTargets(actionCatalog().values(), ALL_GLOBAL_SPECS.map((s) => ({ id: s.id, label: s.label }))), []);
}
export function TargetPicker({ value, onChange, kind = "continuous", self, allowEmpty = false }: { value: string | null; onChange: (target: string | null) => void; kind?: "continuous" | "any"; self?: { kind: "macro" | "mapping"; id: string }; allowEmpty?: boolean }) {
  const { macros, show } = useApp(); const all = useTargets();
  const [open, setOpen] = useState(false); const [q, setQ] = useState(""); const [group, setGroup] = useState<TargetGroup | "all">("all");
  const results = open ? searchTargets(all, q, { group, kind }) : [];
  const conflicts = value ? claimantsOf(value, macros.list(), show.maps(), self) : [];
  return (
    <span style={{ display: "inline-block" }}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} title={value ?? "Choose a target"}>{value ? targetLabel(all, value) : "Choose target…"} ▾</button>
      {conflicts.length > 0 && <span className="hint" style={{ color: "#e0b050" }} title="The first one to move it owns it until it lets go"> ⚠ also driven by {conflicts.map((c) => c.name).join(", ")}</span>}
      {open && (
        <div role="dialog" aria-label="Choose a target" style={{ border: "1px solid var(--border, #444)", borderRadius: 6, padding: 6, marginTop: 4, background: "var(--panel, #1d1d1d)", maxWidth: 440 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search (e.g. echo, filter, volume)" aria-label="Search targets" style={{ flex: 1 }} />
            <select value={group} onChange={(e) => setGroup(e.target.value as TargetGroup | "all")} aria-label="Group"><option value="all">All</option>{TARGET_GROUPS.map((g) => <option key={g}>{g}</option>)}</select>
          </div>
          <ul style={{ listStyle: "none", margin: "4px 0 0", padding: 0, maxHeight: 220, overflow: "auto" }}>
            {results.map((t) => <li key={t.target}><button type="button" style={{ width: "100%", textAlign: "left" }} onClick={() => { onChange(t.target); setOpen(false); setQ(""); }}>{t.label} <span className="hint">· {t.group}</span></button></li>)}
            {results.length === 0 && <li className="hint">Nothing matches.</li>}
          </ul>
          {allowEmpty && <button type="button" onClick={() => { onChange(null); setOpen(false); }}>Unassign</button>}
        </div>
      )}
    </span>
  );
}
