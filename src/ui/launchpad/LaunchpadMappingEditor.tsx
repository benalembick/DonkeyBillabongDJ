/**
 * Mapping editor for the Virtual Launchpad: pick a button, choose an action from the registry, set its
 * parameters, modifier and long-press actions and LED colour, then Apply (validated before saving).
 * No raw MIDI numbers needed — the MK2 LED/note number is shown only for reference.
 */
import { useEffect, useMemo, useState } from "react";
import { useApp } from "../context";
import { useLaunchpad } from "./hooks";
import { actionCatalog } from "../../core/actions";
import { buttonLabel, parseButtonId, type ButtonId } from "../../controllers/launchpad/surface";
import { ledIndexOf } from "../../controllers/launchpad/mk2";
import { beatsLabel, commandChoices } from "../../controllers/launchpad/djActions";
import { samplerSlotLabel } from "../../controllers/launchpad/samplerActions";
import { defaultNavigation, factoryProfile } from "../../controllers/launchpad/profiles";
import type { ActionBinding, ActionParams, LaunchpadProfile, PadAssignment, ParamValue } from "../../controllers/launchpad/types";
import type { PadActionDef, ParamSpec } from "../../controllers/launchpad/registry";

let clipboard: PadAssignment | null = null;

const BEHAVIOUR_TEXT = { press: "Acts when pressed", momentary: "Press and release both count (hold to preview, gate pads…)" } as const;

function ParamInput({ spec, value, onChange }: { spec: ParamSpec; value: ParamValue; onChange: (v: ParamValue) => void }) {
  const snap = useLaunchpad();
  const { engine, stemPerformance } = useApp();
  const commands = useMemo(() => {
    const groups = new Map<string, { id: string; label: string }[]>();
    for (const id of commandChoices()) {
      const meta = actionCatalog().get(id)!;
      const list = groups.get(meta.group) ?? [];
      list.push({ id, label: meta.label });
      groups.set(meta.group, list);
    }
    return [...groups];
  }, []);
  const num = (v: string) => onChange(Number(v));
  switch (spec.kind) {
    case "deck":
      return (
        <select value={Number(value)} onChange={(e) => num(e.target.value)}>
          {Array.from({ length: engine.deckCount }, (_, d) => <option key={d} value={d}>Deck {String.fromCharCode(65 + d)}</option>)}
        </select>
      );
    case "hotcue":
      return (
        <select value={Number(value)} onChange={(e) => num(e.target.value)}>
          {Array.from({ length: 8 }, (_, i) => <option key={i} value={i + 1}>Hot cue {i + 1}</option>)}
        </select>
      );
    case "beats":
      return (
        <select value={Number(value)} onChange={(e) => num(e.target.value)}>
          {(spec.choices ?? []).map((b) => <option key={String(b)} value={Number(b)}>{beatsLabel(Number(b))} beat{Number(b) === 1 ? "" : "s"}</option>)}
        </select>
      );
    case "samplerPad":
      return (
        <select value={Number(value)} onChange={(e) => num(e.target.value)}>
          {Array.from({ length: 64 }, (_, i) => <option key={i} value={i + 1}>Slot {samplerSlotLabel(i + 1)}</option>)}
        </select>
      );
    case "profile":
      return (
        <select value={String(value)} onChange={(e) => onChange(e.target.value)}>
          {snap.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      );
    case "command":
      return (
        <select value={String(value)} onChange={(e) => onChange(e.target.value)}>
          {commands.map(([group, list]) => (
            <optgroup key={group} label={group}>
              {list.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </optgroup>
          ))}
        </select>
      );
    case "choice":
      return (
        <select value={String(value)} onChange={(e) => onChange((spec.choices ?? []).find((c) => String(c) === e.target.value) ?? e.target.value)}>
          {(spec.choices ?? []).map((c) => <option key={String(c)} value={String(c)}>{spec.labels?.[String(c)] ?? String(c)}</option>)}
        </select>
      );
    case "stemPreset":
      return (
        <select value={String(value)} onChange={(e) => onChange(e.target.value)}>
          {stemPerformance.presets().map((p) => <option key={p.id} value={p.id}>{p.name}{p.builtIn ? "" : " (custom)"}</option>)}
        </select>
      );
    case "text":
      return <input type="text" value={String(value)} maxLength={60} onChange={(e) => onChange(e.target.value)} />;
  }
}

/** Action picker + its parameters. `allow` filters which actions appear. */
function BindingEditor({ title, binding, onChange, allow, emptyLabel }: { title: string; binding: ActionBinding | null; onChange: (b: ActionBinding | null) => void; allow: (d: PadActionDef) => boolean; emptyLabel: string }) {
  const { launchpad } = useApp();
  const defs = launchpad.registry.list().filter(allow);
  const groups = [...new Set(defs.map((d) => d.group))];
  const def = binding ? launchpad.registry.get(binding.action) : undefined;
  const params: ActionParams = def ? launchpad.registry.resolveParams(def, binding?.params) : {};
  return (
    <div className="lpad-binding">
      <label>
        {title}
        <select
          value={binding?.action ?? ""}
          onChange={(e) => {
            const next = launchpad.registry.get(e.target.value);
            if (!next) return onChange(null);
            // Keep compatible parameters (e.g. the deck) when switching action.
            const kept: ActionParams = {};
            for (const p of next.params) if (binding?.params?.[p.key] !== undefined) kept[p.key] = binding.params[p.key];
            onChange({ action: next.id, params: launchpad.registry.resolveParams(next, kept) });
          }}
        >
          <option value="">{emptyLabel}</option>
          {groups.map((g) => (
            <optgroup key={g} label={g}>
              {defs.filter((d) => d.group === g).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {def?.params.map((spec) => (
        <label key={spec.key} className="lpad-param">
          {spec.label}
          <ParamInput spec={spec} value={params[spec.key]} onChange={(v) => onChange({ action: def.id, params: { ...params, [spec.key]: v } })} />
        </label>
      ))}
      {def && <p className="hint">{def.description}{def.planned ? " Never executes." : ""}</p>}
    </div>
  );
}

export function LaunchpadMappingEditor({ selected }: { selected: ButtonId | null }) {
  const { launchpad } = useApp();
  const snap = useLaunchpad();
  const ref = selected ? parseButtonId(selected) : null;
  const saved = selected ? launchpad.assignmentFor(selected) : null;
  const [draft, setDraft] = useState<PadAssignment | null>(saved);
  const [errors, setErrors] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const savedKey = JSON.stringify(saved);
  useEffect(() => {
    setDraft(saved ? structuredClone(saved) : null);
    setErrors([]);
    setNote(null);
  }, [selected, snap.profile.id, snap.bank, savedKey]);

  if (snap.diagnostics.active) return <p className="hint">Mappings can't be edited during Hardware Diagnostics.</p>;
  if (!selected || !ref) return <p className="hint">Switch the Virtual Launchpad to <b>Edit</b> and click a pad or button to see and change what it does.</p>;

  const isModifierButton = selected === snap.prefs.modifierButton;
  const scope = ref.kind === "top" ? "Top row (all profiles)" : `${snap.profile.name} · bank ${snap.bank + 1}`;
  const def = draft ? launchpad.registry.get(draft.action) : undefined;
  const dirty = JSON.stringify(draft) !== savedKey;

  const write = (assignment: PadAssignment | null) => {
    setNote(null);
    if (ref.kind === "top") {
      const r = launchpad.setNavigation(ref.index, assignment);
      setErrors(r.ok ? [] : r.errors);
      if (r.ok) setNote("Saved");
      return;
    }
    const p: LaunchpadProfile = structuredClone(snap.profile);
    const bank = p.banks[snap.bank];
    if (ref.kind === "pad") bank.pads[ref.index] = assignment;
    else bank.side[ref.index] = assignment;
    const r = launchpad.saveProfile(p);
    setErrors(r.ok ? [] : r.errors);
    if (r.ok) setNote(launchpad.isFactory(p.id) ? "Saved (factory profile edited — Restore defaults brings the original back)" : "Saved");
  };

  const factoryDefault = (): PadAssignment | null => {
    if (ref.kind === "top") return defaultNavigation()[ref.index];
    const f = factoryProfile(snap.profile.factory ?? snap.profile.id);
    const bank = f?.banks[snap.bank];
    if (!bank) return null;
    return (ref.kind === "pad" ? bank.pads[ref.index] : bank.side[ref.index]) ?? null;
  };

  return (
    <div className="lpad-editor">
      <div className="lpad-editor-head">
        <b>{buttonLabel(selected)}</b>
        <span className="hint"> · {scope} · MK2 {ref.kind === "top" ? "CC" : "note"} {ledIndexOf(selected)}</span>
      </div>
      {isModifierButton && <p className="hint">This is the modifier button: holding it switches pads to their modifier actions. A quick tap runs the action below.</p>}
      <BindingEditor
        title="Action"
        binding={draft}
        emptyLabel="— Unassigned —"
        allow={(d) => !d.destructive}
        onChange={(b) => setDraft(b ? { ...(draft ?? {}), ...b, params: b.params } : null)}
      />
      {draft && def && !def.planned && (
        <>
          <p className="hint lpad-behaviour">Trigger: {BEHAVIOUR_TEXT[def.behaviour]}</p>
          {ref.kind !== "top" && (
            <BindingEditor title="Modifier + press" binding={draft.modifier ?? null} emptyLabel="— Same as the action —" allow={(d) => !d.planned} onChange={(b) => setDraft({ ...draft, modifier: b })} />
          )}
          <BindingEditor title="Long press (also fires when held)" binding={draft.longPress ?? null} emptyLabel="— None —" allow={(d) => !d.planned && !d.destructive} onChange={(b) => setDraft({ ...draft, longPress: b })} />
          <div className="lpad-binding">
            <label>
              <input type="checkbox" checked={!!draft.colour} onChange={(e) => setDraft({ ...draft, colour: e.target.checked ? "#e0e0e0" : null })} />
              Own idle colour
              {draft.colour && <input type="color" value={draft.colour} onChange={(e) => setDraft({ ...draft, colour: e.target.value })} />}
            </label>
            <p className="hint">State colours (playing, active loop, set hot cue, deck colours) always come from the application; this colour is used where an action has no state of its own.</p>
            <label>
              Label
              <input type="text" maxLength={40} placeholder="(automatic)" value={draft.label ?? ""} onChange={(e) => setDraft({ ...draft, label: e.target.value || null })} />
            </label>
          </div>
        </>
      )}
      {errors.length > 0 && (
        <ul className="lpad-errors">
          {errors.map((e, i) => <li key={i}>⚠ {e}</li>)}
        </ul>
      )}
      <div className="row lpad-editor-actions">
        <button className="primary" disabled={!dirty} onClick={() => write(draft)}>Apply</button>
        <button disabled={!dirty} onClick={() => { setDraft(saved ? structuredClone(saved) : null); setErrors([]); }}>Revert</button>
        <button onClick={() => { clipboard = draft ? structuredClone(draft) : null; setNote(draft ? "Copied" : "Copied (unassigned)"); }}>Copy</button>
        <button onClick={() => setDraft(clipboard ? structuredClone(clipboard) : null)}>Paste</button>
        <button onClick={() => write(null)} disabled={!saved}>Remove</button>
        <button onClick={() => write(factoryDefault())} title="This button's factory assignment">Default</button>
      </div>
      {note && <p className="ok-text">{note}</p>}
    </div>
  );
}
