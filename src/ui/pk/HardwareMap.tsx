import { useState, useSyncExternalStore, type ReactElement } from "react";
import { useApp } from "../context";
import { targetMeta, type ControlDef } from "../../performance-keys";
import { keysPerformanceProfile } from "../../controllers/launchpad/profiles";
import { noteLabel } from "../../controllers/launchpad/keysActions";

/**
 * Graphical hardware maps (WP17C). Both are drawn from the real data: the keyboard diagram from the selected keyboard profile (labels = what each
 * control does now, fill = its live value from the device), the Launchpad diagram from the factory "Performance Keys" profile banks. They are
 * schematic layouts arranged by control type, not photographs. Click a control on the keyboard to start MIDI Learn for it.
 */
const short = (t: string | null) => (t ? (targetMeta(t)?.label ?? t) : "unassigned").replace(/^Performance Keys\s*/i, "");

export function KeyboardDiagram() {
  const { performanceKeys: pk } = useApp();
  const snap = useSyncExternalStore((cb) => pk.subscribe(cb), () => pk.getSnapshot());
  const hardware = snap.devices.filter((d) => d.origin === "hardware");
  const sel = snap.profiles.find((p) => p.id === (hardware[0]?.profileId ?? "factory.behringer-umx25")) ?? snap.profiles[0];
  if (!sel) return null;
  const dev = hardware.find((d) => d.profileId === sel.id) ?? hardware[0];
  const val = (c: ControlDef) => (dev ? snap.values[dev.id]?.[c.id] ?? 0 : 0);
  const of = (k: ControlDef["kind"]) => sel.controls.filter((c) => c.kind === k);
  const knobs = of("knob"), buttons = of("button"), wheels = of("wheel"), sliders = of("slider"), pedals = of("pedal"), oct = of("octave");
  const learn = (c: ControlDef) => { if (snap.learn?.controlId === c.id) pk.cancelLearn(); else pk.startLearn(c.id); };
  const keys = sel.keyCount || 25; const W = 760, kx = 20, kw = W - 40, whites = Math.ceil((keys * 7) / 12); const ww = kw / whites;
  const isBlack = (i: number) => [1, 3, 6, 8, 10].includes((((sel.lowestNote || 48) + i) % 12));
  const lit = (n: number) => snap.held.some((v) => v.inNote === n);
  let wi = 0; const whiteEls: ReactElement[] = [], blackEls: ReactElement[] = [];
  for (let i = 0; i < keys; i++) {
    const n = (sel.lowestNote || 48) + i;
    if (isBlack(i)) blackEls.push(<rect key={`k${i}`} x={kx + (wi - 0.3) * ww} y={196} width={ww * 0.6} height={44} rx={2} className={`blk${lit(n) ? " hot" : ""}`} />);
    else { whiteEls.push(<rect key={`k${i}`} x={kx + wi * ww} y={196} width={ww - 1} height={74} rx={2} className={`wht${lit(n) ? " hot" : ""}`} />); wi++; }
  }
  const tip = (c: ControlDef) => `${c.label}: ${short(c.target)}${c.observed ? " (heard from the device)" : ""} — click to MIDI-Learn`;
  return (
    <svg viewBox={`0 0 ${W} 280`} className="pkx-hw" role="img" aria-label={`${sel.name} control map`}>
      <rect x={4} y={4} width={W - 8} height={272} rx={12} className="body" />
      <text x={20} y={22} className="cap">{sel.name} — {keys} keys</text>
      {[...wheels, ...sliders].map((c, i) => <g key={c.id} onClick={() => learn(c)} className={`ctl${snap.learn?.controlId === c.id ? " learning" : ""}`}><title>{tip(c)}</title><rect x={22 + i * 44} y={44} width={30} height={110} rx={6} className="slot" /><rect x={24 + i * 44} y={44 + (1 - val(c)) * 90} width={26} height={18} rx={4} className="thumb" /><text x={37 + i * 44} y={168} className="lbl" textAnchor="middle">{c.label.replace(/ wheel| \(volume\)/, "").slice(0, 8)}</text><text x={37 + i * 44} y={180} className="sub" textAnchor="middle">{short(c.target).slice(0, 10)}</text></g>)}
      {knobs.map((c, i) => { const cx = 230 + (i % 4) * 80, cy = 70 + Math.floor(i / 4) * 66; const a = (-135 + val(c) * 270) * (Math.PI / 180); return (
        <g key={c.id} onClick={() => learn(c)} className={`ctl${snap.learn?.controlId === c.id ? " learning" : ""}`}><title>{tip(c)}</title><circle cx={cx} cy={cy} r={20} className="knob" /><line x1={cx} y1={cy} x2={cx + Math.sin(a) * 16} y2={cy - Math.cos(a) * 16} className="needle" /><text x={cx} y={cy + 33} className="sub" textAnchor="middle">{short(c.target).slice(0, 14)}</text></g>); })}
      {buttons.map((c, i) => <g key={c.id} onClick={() => learn(c)} className={`ctl${snap.learn?.controlId === c.id ? " learning" : ""}`}><title>{tip(c)}</title><rect x={560 + (i % 2) * 90} y={50 + Math.floor(i / 2) * 32} width={80} height={24} rx={5} className={`btn${val(c) > 0.5 ? " on" : ""}`} /><text x={600 + (i % 2) * 90} y={66 + Math.floor(i / 2) * 32} className="sub" textAnchor="middle">{short(c.target).slice(0, 13)}</text></g>)}
      {pedals.map((c, i) => <g key={c.id}><title>{c.label}</title><text x={560} y={190 + i * 12} className="sub">{c.label}</text></g>)}
      {oct.map((c, i) => <g key={c.id}><title>{c.label}</title><rect x={22 + i * 44} y={186} width={36} height={0} /></g>)}
      <g>{whiteEls}{blackEls}</g>
    </svg>
  );
}

const PAD_TXT: Record<string, (p: Record<string, unknown>) => string> = {
  "pk.note": (p) => noteLabel(Number(p.note)), "pk.smartmode": (p) => String(p.value ?? ""), "pk.rhythmmode": (p) => String(p.value ?? ""), "pk.arpmode": (p) => String(p.value ?? ""),
  "pk.sample": (p) => `S${p.index}`, "pk.session": (p) => `Ses ${p.index}`, "pk.instrument": (p) => `Ins ${p.index}`, "pk.macro": (p) => `M${p.index}`, "pk.fill": (p) => String(p.fill ?? "fill"), "pk.drums": () => "Drums", "pk.panic": () => "PANIC",
  "pk.drum": (p) => `D${p.note ?? ""}`, "pk.style": (p) => `St ${p.index ?? ""}`,
};
export function LaunchpadDiagram() {
  const prof = useState(() => keysPerformanceProfile())[0]; const [bank, setBank] = useState(0); const b = prof.banks[bank]!;
  const colourFor = (a: string) => (a === "pk.panic" ? "#c0392b" : a === "pk.note" ? "#3d7be0" : a.startsWith("pk.drum") || a === "pk.fill" ? "#e0a030" : a === "pk.sample" ? "#d0488a" : "#4cc27a");
  return (
    <div>
      <div className="pkx-row"><b>Launchpad MK2 · {prof.name}</b>
        <span role="tablist" aria-label="Launchpad banks">{prof.banks.map((x, i) => <button key={i} role="tab" aria-selected={i === bank} className={i === bank ? "on" : ""} onClick={() => setBank(i)}>{i + 1}. {x.name}</button>)}</span></div>
      <svg viewBox="0 0 430 400" className="pkx-hw pkx-lp" role="img" aria-label={`Launchpad bank ${b.name}`}>
        {b.pads.map((pad, i) => { const r = Math.floor(i / 8), c = i % 8; const t = pad ? (PAD_TXT[pad.action]?.(pad.params ?? {}) ?? pad.action.replace(/^pk\./, "")) : ""; return (
          <g key={i}><title>{pad ? `${pad.action} ${JSON.stringify(pad.params ?? {})}` : "unassigned"}</title><rect x={8 + c * 44} y={8 + r * 44} width={40} height={40} rx={6} fill={pad ? colourFor(pad.action) : "rgba(255,255,255,.06)"} opacity={pad ? 0.85 : 1} /><text x={28 + c * 44} y={32 + r * 44} textAnchor="middle" className="padtxt">{t.slice(0, 7)}</text></g>); })}
        {b.side.map((s, i) => <g key={i}><rect x={366} y={8 + i * 44} width={40} height={40} rx={20} fill={s ? "#c0392b" : "rgba(255,255,255,.06)"} /><text x={386} y={32 + i * 44} textAnchor="middle" className="padtxt">{s ? "PANIC" : ""}</text></g>)}
      </svg>
      <div className="hint">{(b.rows ?? []).map((r, i) => r ? <span key={i}>Row {i + 1}: {r}. </span> : null)}</div>
      <div className="hint">Factory layout, drawn from the real profile (your own edits are in the Launchpad workspace). Colours: blue notes, amber drums, pink samples, green modes, red panic.</div>
    </div>
  );
}
