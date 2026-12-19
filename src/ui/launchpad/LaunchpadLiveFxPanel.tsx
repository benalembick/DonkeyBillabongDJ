/**
 * Tools → Launchpad → Live FX: the control panel and combination editor behind the "Live Performance FX"
 * profile (controllers/launchpad/liveFx.ts). Target, Hold / Latch, build-up length, test buttons, Reset FX,
 * and the eight editable effect combinations. Everything here drives the same service the pads use.
 */
import { useEffect, useReducer, useRef, useState } from "react";
import { useApp } from "../context";
import { useLaunchpad } from "./hooks";
import { PITCH_SHIFT_STEPS } from "../../core/actions";
import { beatsLabel } from "../../controllers/launchpad/djActions";
import { MOTION_KINDS } from "../../core/actions";
import { COMBO_SLOTS, DEFAULT_COMBOS, LIVE_EFFECTS, LIVE_EFFECT_LABELS, LIVE_ROLL_BEATS, type LiveCombo, type LiveFx, type LiveFxStep, type LiveTarget } from "../../controllers/launchpad/liveFx";
import { PROFILE_IDS } from "../../controllers/launchpad/profiles";

const TARGETS: { value: string; label: string }[] = [
  { value: "live", label: "Live (the audible deck)" },
  { value: "master", label: "Master (every playing deck)" },
  { value: "a", label: "Deck A" },
  { value: "b", label: "Deck B" },
  { value: "c", label: "Deck C" },
  { value: "d", label: "Deck D" },
];
const targetValue = (t: LiveTarget) => (typeof t === "number" ? String.fromCharCode(97 + t) : t);
const targetFrom = (v: string): LiveTarget => (v === "live" || v === "master" ? v : ((v.charCodeAt(0) - 97) as 0 | 1 | 2 | 3));
const PITCHES = [...[...PITCH_SHIFT_STEPS].reverse().map((n) => -n), ...PITCH_SHIFT_STEPS];
const signed = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;
const STEM_NAMES = ["Vocals", "Drums", "Bass", "Instruments"];
const KINDS: Record<LiveFxStep["kind"], string> = { effect: "Effect", roll: "Beat roll", filter: "Filter", pitch: "Pitch shift", stem: "Stem", motion: "Playback trick", noise: "Noise", fade: "Fade out" };
const MOTION_LABELS: Record<string, string> = { reverse: "Reverse", brake: "Vinyl brake", tape: "Tape stop", spin: "Backspin", scratch: "Scratch" };
const DEFAULT_STEP: Record<LiveFxStep["kind"], LiveFxStep> = {
  effect: { kind: "effect", effect: "echo" },
  roll: { kind: "roll", beats: 0.25 },
  filter: { kind: "filter", side: "lp", amount: 0.5 },
  pitch: { kind: "pitch", semitones: 2 },
  stem: { kind: "stem", stem: 0, op: "isolate" },
  motion: { kind: "motion", motion: "reverse" },
  noise: { kind: "noise", level: 0.6 },
  fade: { kind: "fade" },
};

function useLiveFx(): LiveFx {
  const { launchpad } = useApp();
  const fx = launchpad.liveFx();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => fx.subscribe(bump), [fx]);
  useLaunchpad(); // deck state / frames: keeps "acting on" fresh
  return fx;
}

function StepEditor({ step, onChange, onRemove }: { step: LiveFxStep; onChange: (s: LiveFxStep) => void; onRemove: () => void }) {
  return (
    <div className="lpad-fx-step">
      <select aria-label="Step type" value={step.kind} onChange={(e) => onChange(DEFAULT_STEP[e.target.value as LiveFxStep["kind"]])}>
        {(Object.keys(KINDS) as LiveFxStep["kind"][]).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}
      </select>
      {step.kind === "effect" && (
        <select aria-label="Effect" value={step.effect} onChange={(e) => onChange({ ...step, effect: e.target.value })}>
          {LIVE_EFFECTS.map((f) => <option key={f} value={f}>{LIVE_EFFECT_LABELS[f]}</option>)}
        </select>
      )}
      {step.kind === "roll" && (
        <select aria-label="Roll length" value={step.beats} onChange={(e) => onChange({ ...step, beats: Number(e.target.value) })}>
          {LIVE_ROLL_BEATS.map((b) => <option key={b} value={b}>{beatsLabel(b)} beat{b === 1 ? "" : "s"}</option>)}
        </select>
      )}
      {step.kind === "filter" && (
        <>
          <select aria-label="Filter side" value={step.side} onChange={(e) => onChange({ ...step, side: e.target.value as "lp" | "hp" })}>
            <option value="lp">Low-pass</option>
            <option value="hp">High-pass</option>
          </select>
          <select aria-label="Filter depth" value={step.amount} onChange={(e) => onChange({ ...step, amount: Number(e.target.value) })}>
            {[0.1, 0.25, 0.5, 0.75, 0.9].map((a) => <option key={a} value={a}>{Math.round(a * 100)}%</option>)}
          </select>
        </>
      )}
      {step.kind === "pitch" && (
        <select aria-label="Semitones" value={step.semitones} onChange={(e) => onChange({ ...step, semitones: Number(e.target.value) })}>
          {PITCHES.map((n) => <option key={n} value={n}>{signed(n)} semitones</option>)}
        </select>
      )}
      {step.kind === "stem" && (
        <>
          <select aria-label="Stem" value={step.stem} onChange={(e) => onChange({ ...step, stem: Number(e.target.value) })}>
            {STEM_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
          </select>
          <select aria-label="Stem action" value={step.op} onChange={(e) => onChange({ ...step, op: e.target.value as "isolate" | "cut" | "echo" })}>
            <option value="isolate">Hear only this</option>
            <option value="cut">Cut</option>
            <option value="echo">Echo</option>
          </select>
        </>
      )}
      {step.kind === "motion" && (
        <select aria-label="Playback trick" value={step.motion} onChange={(e) => onChange({ ...step, motion: e.target.value as (typeof MOTION_KINDS)[number] })}>
          {MOTION_KINDS.map((m) => <option key={m} value={m}>{MOTION_LABELS[m]}</option>)}
        </select>
      )}
      {step.kind === "noise" && (
        <select aria-label="Noise level" value={step.level} onChange={(e) => onChange({ ...step, level: Number(e.target.value) })}>
          {[0.2, 0.4, 0.6, 0.8, 1].map((l) => <option key={l} value={l}>{Math.round(l * 100)}%</option>)}
        </select>
      )}
      {step.kind === "fade" && <span className="hint">over the build-up length</span>}
      <button className="small" onClick={onRemove} title="Remove this step" aria-label="Remove step">✕</button>
    </div>
  );
}

function ComboEditor({ fx }: { fx: LiveFx }) {
  const [slot, setSlot] = useState(0);
  const [draft, setDraft] = useState<LiveCombo>(() => structuredClone(fx.combo(0)));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const select = (i: number) => { setSlot(i); setDraft(structuredClone(fx.combo(i))); setMsg(null); };
  const dirty = JSON.stringify(draft) !== JSON.stringify(fx.combo(slot));
  const factory = JSON.stringify(fx.combo(slot)) === JSON.stringify(DEFAULT_COMBOS[slot]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); fx.stop("editor:test"); }, [fx]);
  const save = () => {
    const err = fx.setCombo(slot, { ...draft, note: undefined });
    setMsg(err ? { ok: false, text: err } : { ok: true, text: "Saved — the pad uses it now." });
    if (!err) setDraft(structuredClone(fx.combo(slot)));
  };
  const test = () => {
    if (fx.isActive("editor:test")) { fx.stop("editor:test"); return; }
    if (!fx.press("editor:test", draft.name || "Combination", draft.steps)) { setMsg({ ok: false, text: fx.getMessage() }); return; }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => fx.stop("editor:test"), 2500);
  };
  return (
    <div className="lpad-fx-combos">
      <h4>Combinations <span className="hint">row 8 of the profile · each pad runs all its steps together</span></h4>
      <div className="lpad-fx-slots" role="tablist" aria-label="Combination slot">
        {Array.from({ length: COMBO_SLOTS }, (_, i) => (
          <button key={i} role="tab" aria-selected={i === slot} className={i === slot ? "active" : ""} onClick={() => select(i)} title={fx.combo(i).name}>
            {i + 1}. {fx.combo(i).name}
          </button>
        ))}
      </div>
      <div className="row">
        <label>Name <input value={draft.name} maxLength={24} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
      </div>
      {draft.steps.map((st, i) => (
        <StepEditor key={i} step={st} onChange={(s) => setDraft({ ...draft, steps: draft.steps.map((x, j) => (j === i ? s : x)) })} onRemove={() => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })} />
      ))}
      <div className="row">
        <button disabled={draft.steps.length >= 6} onClick={() => setDraft({ ...draft, steps: [...draft.steps, { ...DEFAULT_STEP.effect }] })}>+ Add step</button>
        <button className="primary" disabled={!dirty} onClick={save}>Save</button>
        <button disabled={!dirty} onClick={() => { setDraft(structuredClone(fx.combo(slot))); setMsg(null); }}>Revert</button>
        <button disabled={factory} onClick={() => { fx.resetCombo(slot); setDraft(structuredClone(fx.combo(slot))); setMsg({ ok: true, text: "Back to the factory combination." }); }} title="Restore the factory combination for this slot">Factory</button>
        <button onClick={test} title="Run the combination for a couple of seconds on the current target">{fx.isActive("editor:test") ? "Stop test" : "Test"}</button>
      </div>
      {DEFAULT_COMBOS[slot].note && factory && <p className="hint">{DEFAULT_COMBOS[slot].note}</p>}
      {msg && <p className={`hint ${msg.ok ? "" : "warn"}`} role="status">{msg.text}</p>}
    </div>
  );
}

export function LaunchpadLiveFxPanel() {
  const { launchpad } = useApp();
  const fx = useLiveFx();
  const snap = useLaunchpad();
  const onProfile = snap.profile.id === PROFILE_IDS.liveFx;
  const decks = fx.targetDecks();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const test = (key: string, label: string, steps: LiveFxStep[]) => {
    if (fx.isActive(key)) { fx.stop(key); return; }
    if (fx.press(key, label, steps)) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => fx.stop(key), 1500);
    }
  };
  return (
    <div className="lpad-fx-panel">
      <div className="row">
        <b>Live Performance FX</b>
        {!onProfile && <button onClick={() => launchpad.selectProfile(PROFILE_IDS.liveFx)} title="Make this the active Launchpad profile">Show profile on the Launchpad</button>}
        {onProfile && <span className="lpad-chip ok">ACTIVE PROFILE</span>}
      </div>

      <div className="lpad-fx-controls">
        <label>Effect target
          <select value={targetValue(fx.getTarget())} onChange={(e) => fx.setTarget(targetFrom(e.target.value))}>
            {TARGETS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
        <div>
          <span className="lpad-fx-label">Activation mode</span>
          <div className="history-tabs" role="group" aria-label="Activation mode">
            <button className={fx.getMode() === "hold" ? "active" : ""} onClick={() => fx.setMode("hold")} title="On while the pad is held (default)">Hold</button>
            <button className={fx.getMode() === "latch" ? "active" : ""} onClick={() => fx.setMode("latch")} title="Press once to start, again to stop">Latch</button>
          </div>
        </div>
        <label>Build-up length
          <select value={fx.getBuildBeats()} onChange={(e) => fx.setBuildBeats(Number(e.target.value))}>
            {[4, 8, 16, 32].map((n) => <option key={n} value={n}>{n} beats</option>)}
          </select>
        </label>
      </div>

      <p className="hint">
        Acting on: {decks.length ? decks.map((d) => `Deck ${String.fromCharCode(65 + d)}`).join(" + ") : "nothing right now"}
        {fx.getTarget() === "live" && " (the playing deck with the loudest channel fader)"}
      </p>

      <div className="row lpad-fx-actions">
        <button onClick={() => test("panel:flanger", "Flanger", [{ kind: "effect", effect: "flanger" }])}>Test flanger</button>
        <button onClick={() => test("panel:pitch", "Pitch +12", [{ kind: "pitch", semitones: 12 }])}>Test pitch +12</button>
        <button className="danger" onClick={() => fx.panic()} title="Clears every effect, roll, filter, pitch shift, stem hold and build-up this panel and the pads started">Reset FX</button>
      </div>
      <p className={`lpad-fx-status${fx.activeLabels().length ? " on" : ""}`} role="status">{fx.status()}</p>

      <ComboEditor fx={fx} />
    </div>
  );
}
