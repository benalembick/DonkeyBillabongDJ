/**
 * Tools → Launchpad → Mixer: exact values behind the virtual faders (the hardware has only eight pad
 * positions per fader), channel availability and notes, mute/solo/PFL, automation ownership, FX unit
 * targeting and live meters — for the channels the current profile page uses. Read-only except the peak
 * reset; everything shown comes from the shared mixer registry (core/mixer/registry.ts).
 */
import { useEffect, useRef, useState } from "react";
import { useApp, useEngineState } from "../context";
import { useAnimationFrame } from "../hooks";
import { useLaunchpad } from "./hooks";
import { PARAM_LABELS, TOGGLE_LABELS, type MixerChannel, type MixerParam, type MixerToggle } from "../../core/mixer/registry";
import { CATEGORY_LABELS, profileCategory } from "../../controllers/launchpad/profiles";

const fmtDb = (db: number) => (db === -Infinity ? "−∞" : `${db >= 0 ? "+" : "−"}${Math.abs(db).toFixed(1)}`);

function MeterReadout({ id }: { id: string }) {
  const { meters } = useApp();
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef(0);
  useAnimationFrame((t) => {
    if (t - last.current < 100 || !ref.current) return; // 10 fps is plenty for text
    last.current = t;
    const r = meters.reading(id);
    ref.current.textContent = r ? `${fmtDb(r.db)} dBFS · peak ${fmtDb(r.peakDb)}${r.clip ? " · CLIP" : ""}` : "—";
    ref.current.dataset.clip = r?.clip ? "1" : "0";
  });
  return <span ref={ref} className="lpad-mx-meter" />;
}

function ChannelRow({ c }: { c: MixerChannel }) {
  const { mixer } = useApp();
  const s = mixer.state(c.id);
  if (!s) return null;
  const params = Object.keys(c.params) as MixerParam[];
  return (
    <tr className={s.unavailable ? "unavailable" : ""} title={[s.unavailable, c.note].filter(Boolean).join("\n")}>
      <td>
        <b>{c.label}</b>
        {s.unavailable && <div className="hint">{s.unavailable}</div>}
      </td>
      <td>
        {params.map((p) => {
          const owner = s.owners[p];
          const disabled = s.disabled?.[p];
          return (
            <div key={p} className={owner ? "owned" : disabled ? "disabled" : ""} title={owner ?? disabled ?? ""}>
              {PARAM_LABELS[p]}: <span className="mono">{c.params[p]!.describe(s.values[p] ?? c.params[p]!.neutral)}</span>
              {owner && <span className="lpad-chip auto">AUTO</span>}
            </div>
          );
        })}
      </td>
      <td>
        {c.toggles.map((t: MixerToggle) => (
          <span key={t} className={`lpad-chip${s.toggles[t] ? " on" : ""}${s.owners[t] ? " auto" : ""}`} title={s.owners[t] ?? s.disabled?.[t] ?? ""}>
            {TOGGLE_LABELS[t]}
          </span>
        ))}
      </td>
      <td>{c.meter ? <MeterReadout id={c.id} /> : <span className="hint">no meter</span>}</td>
    </tr>
  );
}

function FxUnits() {
  const state = useEngineState();
  const { autoDJ } = useApp();
  const echo = autoDJ.echoUnit();
  return (
    <table className="lpad-mx-table">
      <thead>
        <tr>
          <th>FX unit</th>
          <th>Feeds</th>
          <th>Target</th>
          <th>Slots</th>
          <th>Level · beats</th>
        </tr>
      </thead>
      <tbody>
        {state.fx.map((f, u) => (
          <tr key={u} className={echo === u ? "owned" : ""} title={echo === u ? "Auto DJ's Echo Out is using this unit — FX Mixer pads are refused until it ends (the unit is restored afterwards)" : ""}>
            <td>
              <b>FX{u + 1}</b>
              {echo === u && <span className="lpad-chip auto">AUTO DJ ECHO</span>}
            </td>
            <td>{f.decks.map((on, d) => (on ? String.fromCharCode(65 + d) : null)).filter(Boolean).join(" ") || "—"}</td>
            <td>{f.target === "deck" ? "whole deck" : `${f.target} stem only`}</td>
            <td>
              {f.slots.map((s, k) => (
                <span key={k} className={`lpad-chip${s.on ? " on" : ""}`}>
                  {k + 1}: {s.type} {Math.round(s.param * 100)}%
                </span>
              ))}
            </td>
            <td className="mono">
              {Math.round(f.mix * 100)}% · {f.beats} beat
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function LaunchpadMixerPanel() {
  const { mixer, meters } = useApp();
  const snap = useLaunchpad();
  const [, setTick] = useState(0);
  useEffect(() => mixer.on("change", () => setTick((t) => t + 1)), [mixer]);
  useEngineState();
  const bank = snap.profile.banks[snap.bank];
  const used = new Set<string>();
  let fx = false;
  for (const a of [...(bank?.pads ?? []), ...(bank?.side ?? [])]) {
    for (const b of [a, a?.modifier, a?.longPress]) {
      if (!b) continue;
      if (typeof b.params?.channel === "string") used.add(b.params.channel);
      if (b.action.startsWith("mixer.fx") || b.action === "deck.fx" || b.action === "deck.fx.off") fx = true;
    }
  }
  const all = mixer.channels();
  const shown = used.size ? all.filter((c) => used.has(c.id)) : all.filter((c) => c.group !== "looper-track");
  const category = profileCategory(snap.profile);
  return (
    <div className="lpad-mixer-panel">
      <p className="hint">
        {category === "mixer" ? `${snap.profile.name} — ${bank?.name ?? ""}.` : `Mixer channels (the current profile, ${snap.profile.name}, is a ${CATEGORY_LABELS[category]} profile).`} Exact values behind the pads; the
        Launchpad, the DDJ-SB and the software mixer all change the same state. <b>AUTO</b> = Auto DJ is driving it right now.
      </p>
      <table className="lpad-mx-table">
        <thead>
          <tr>
            <th>Channel</th>
            <th>Values</th>
            <th>Switches</th>
            <th>
              Meter <button className="small" onClick={() => meters.resetPeaks()} title="Clear every peak hold and clip light (never changes audio)">reset peaks</button>
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((c) => (
            <ChannelRow key={c.id} c={c} />
          ))}
        </tbody>
      </table>
      {(fx || category === "mixer") && <FxUnits />}
      <p className="hint">Not available as mixer controls: channel solo on the DJ decks (use CUE), EQ/filter/pan on the studio channels, filter resonance, per-channel effects (the two FX units are shared). Meter rate, scale and release: Settings → Launchpad.</p>
    </div>
  );
}
