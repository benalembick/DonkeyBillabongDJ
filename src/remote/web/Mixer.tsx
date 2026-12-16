import { useRef } from "react";
import { Slider, useCan, useClient, useFrame, useRemote } from "./ui";

const deckVar = (i: number) => `var(--deck-${"abcd"[i] ?? "a"})`;

function Meter({ get, label }: { get: () => number; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const peak = useRef(0);
  useFrame(() => {
    const v = get();
    peak.current = Math.max(v, peak.current - 0.02); // smooth fall-off
    if (el.current) el.current.style.setProperty("--lvl", String(Math.min(1, Math.sqrt(peak.current))));
  });
  return <div className="meter" ref={el} role="meter" aria-label={label}><i /></div>;
}

export function Mixer() {
  const s = useRemote();
  const c = useClient();
  const can = useCan("mixer");
  const canMaster = useCan("master");
  const m = s.remote?.mixer;
  if (!m || !s.remote) return <div className="empty-state">Waiting for the DJ computer…</div>;
  const quad = s.host?.features.headphoneCue;
  return (
    <div className="mixer">
      <div className="strips">
        {m.channels.map((ch, i) => {
          const p = `mixer.channel${i + 1}`;
          const knob = (key: "gain" | "eq.high" | "eq.mid" | "eq.low" | "filter", label: string, v: number, centre: boolean) => (
            <div className="knob" key={key}>
              <Slider label={`${label} channel ${"ABCD"[i]}`} value={v} center={centre} disabled={!can} color={deckVar(i)} onChange={(x) => c.slide(`${p}.${key}`, x)} onEnd={(x) => c.slideEnd(`${p}.${key}`, x)} />
              <small>{label}</small>
            </div>
          );
          return (
            <div key={i} className="strip" style={{ "--deck": deckVar(i) } as React.CSSProperties}>
              <span className="letter" data-deck={"ABCD"[i]}>{"ABCD"[i]}</span>
              <div className="trackname" title={s.remote!.decks[i]?.track?.title}>{s.remote!.decks[i]?.track?.title ?? "—"}</div>
              {knob("gain", "GAIN", ch.gain, false)}
              {knob("eq.high", "HIGH", ch.eqHigh, true)}
              {knob("eq.mid", "MID", ch.eqMid, true)}
              {knob("eq.low", "LOW", ch.eqLow, true)}
              {knob("filter", "FILTER", ch.filter, true)}
              <div className="fader">
                <Meter label={`Level channel ${"ABCD"[i]}`} get={() => s.levels[i] ?? 0} />
                <Slider vertical label={`Volume channel ${"ABCD"[i]}`} value={ch.volume} disabled={!can} color={deckVar(i)} onChange={(x) => c.slide(`${p}.volume`, x)} onEnd={(x) => c.slideEnd(`${p}.volume`, x)} />
              </div>
              <button className={`cuebtn ${ch.cue ? "on" : ""}`} disabled={!can || !quad} title={quad ? "Send to the DJ's headphones (the phone plays no audio)" : "Headphone cue needs 4-channel output on the host"} onClick={() => void c.bus(`${p}.cue`, 1)}>HP CUE</button>
              <div className="assign" role="group" aria-label={`Crossfader assign channel ${"ABCD"[i]}`}>
                {(["left", "thru", "right"] as const).map((a) => (
                  <button key={a} className={ch.xfader === a ? "on" : ""} disabled={!can} onClick={() => void c.bus(`${p}.xfader.${a === "left" ? "a" : a === "right" ? "b" : "thru"}`, 1)}>{a === "left" ? "A" : a === "right" ? "B" : "THRU"}</button>
                ))}
              </div>
            </div>
          );
        })}
        <div className="strip master">
          <span className="letter">M</span>
          <div className="trackname">MASTER</div>
          <div className="knob"><Slider label="Headphone mix" value={m.headMix} disabled={!can || !quad} onChange={(x) => c.slide("mixer.headphone.mix", x)} onEnd={(x) => c.slideEnd("mixer.headphone.mix", x)} /><small>HP MIX</small></div>
          <div className="knob"><Slider label="Headphone level" value={m.headLevel} disabled={!can || !quad} onChange={(x) => c.slide("mixer.headphone.level", x)} onEnd={(x) => c.slideEnd("mixer.headphone.level", x)} /><small>HP LEVEL</small></div>
          <div className="fader">
            <Meter label="Master level" get={() => s.masterLevel} />
            <Slider vertical label="Master volume" value={m.master} disabled={!canMaster} onChange={(x) => c.slide("mixer.master.level", x)} onEnd={(x) => c.slideEnd("mixer.master.level", x)} />
          </div>
          {s.remote.meta.protectMaster && <small className="muted">Protected by host</small>}
        </div>
      </div>
      <div className="xfader"><small>A</small><Slider label="Crossfader" value={m.crossfader} center disabled={!can} onChange={(x) => c.slide("mixer.crossfader", x)} onEnd={(x) => c.slideEnd("mixer.crossfader", x)} /><small>B</small></div>
      <p className="muted small">The phone controls this computer's mixer. Headphone cue plays in the DJ's headphones, not on the phone.</p>
    </div>
  );
}
