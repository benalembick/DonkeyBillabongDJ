import { useRef, useState } from "react";
import { isPhone } from "./layout";
import { Slider, useCan, useClient, useFrame, useLayoutMode, usePrefs, useRemote } from "./ui";

const deckVar = (i: number) => `var(--deck-${"abcd"[i] ?? "a"})`;

export function Meter({ get, label }: { get: () => number; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const peak = useRef(0);
  useFrame(() => {
    const v = get();
    peak.current = Math.max(v, peak.current - 0.02); // smooth fall-off
    if (el.current) el.current.style.setProperty("--lvl", String(Math.min(1, Math.sqrt(peak.current))));
  });
  return <div className="meter" ref={el} role="meter" aria-label={label}><i /></div>;
}

type KnobKey = "gain" | "eq.high" | "eq.mid" | "eq.low" | "filter";
const KNOBS: [KnobKey, string, boolean][] = [["gain", "GAIN", false], ["eq.high", "HIGH", true], ["eq.mid", "MID", true], ["eq.low", "LOW", true], ["filter", "FILTER", true]];
const knobValue = (ch: { gain: number; eqHigh: number; eqMid: number; eqLow: number; filter: number }, k: KnobKey): number => (k === "gain" ? ch.gain : k === "eq.high" ? ch.eqHigh : k === "eq.mid" ? ch.eqMid : k === "eq.low" ? ch.eqLow : ch.filter);

/**
 * Mixer. Wide screens show full channel strips. Phones show a "Faders" view (every channel fader, cue, assign and the
 * crossfader fit on one screen without scrolling, so no control hides behind the navigation) and an "EQ & filter" view
 * for one channel at a time. Same controls, same commands, same host state either way.
 */
export function Mixer({ compact }: { compact?: boolean }) {
  const s = useRemote();
  const c = useClient();
  const can = useCan("mixer");
  const canMaster = useCan("master");
  const mode = useLayoutMode();
  const [prefs, setPrefs] = usePrefs();
  const [ch, setCh] = useState(0);
  const m = s.remote?.mixer;
  if (!m || !s.remote) return <div className="empty-state">Waiting for the DJ computer…</div>;
  const quad = s.host?.features.headphoneCue;
  const phone = compact || isPhone(mode);
  const slide = (control: string) => ({ onChange: (x: number) => c.slide(control, x), onEnd: (x: number) => c.slideEnd(control, x) });
  const xfader = <div className="xfader"><small>A</small><Slider label="Crossfader" value={m.crossfader} center disabled={!can} {...slide("mixer.crossfader")} /><small>B</small></div>;
  const hp = (
    <>
      <div className="knob"><Slider label="Headphone mix" value={m.headMix} disabled={!can || !quad} {...slide("mixer.headphone.mix")} /><small>HP MIX</small></div>
      <div className="knob"><Slider label="Headphone level" value={m.headLevel} disabled={!can || !quad} {...slide("mixer.headphone.level")} /><small>HP LEVEL</small></div>
    </>
  );
  const cueBtn = (i: number) => <button className={`cuebtn ${m.channels[i].cue ? "on" : ""}`} aria-pressed={m.channels[i].cue} disabled={!can || !quad} title={quad ? "Send to the DJ's headphones (the phone plays no audio)" : "Headphone cue needs 4-channel output on the host"} onClick={() => void c.bus(`mixer.channel${i + 1}.cue`, 1)}>HP CUE</button>;
  const assign = (i: number) => (
    <div className="assign" role="group" aria-label={`Crossfader assign channel ${"ABCD"[i]}`}>
      {(["left", "thru", "right"] as const).map((a) => <button key={a} className={m.channels[i].xfader === a ? "on" : ""} aria-pressed={m.channels[i].xfader === a} disabled={!can} onClick={() => void c.bus(`mixer.channel${i + 1}.xfader.${a === "left" ? "a" : a === "right" ? "b" : "thru"}`, 1)}>{a === "left" ? "A" : a === "right" ? "B" : "THRU"}</button>)}
    </div>
  );

  if (phone) {
    const view = prefs.mixerView;
    const i = Math.min(ch, m.channels.length - 1);
    return (
      <div className="mixer phone" data-view={view}>
        <div className="seg" role="tablist" aria-label="Mixer view">
          <button role="tab" aria-selected={view === "faders"} className={view === "faders" ? "on" : ""} onClick={() => setPrefs({ mixerView: "faders" })}>Faders</button>
          <button role="tab" aria-selected={view === "eq"} className={view === "eq" ? "on" : ""} onClick={() => setPrefs({ mixerView: "eq" })}>EQ &amp; filter</button>
        </div>
        {view === "faders" ? (
          <>
            <div className="mx-faders" style={{ gridTemplateColumns: `repeat(${m.channels.length + 1}, minmax(0,1fr))` }}>
              {m.channels.map((chn, k) => (
                <div key={k} className="mx-ch" style={{ "--deck": deckVar(k) } as React.CSSProperties}>
                  <span className="letter" data-deck={"ABCD"[k]}>{"ABCD"[k]}</span>
                  <div className="fader"><Meter label={`Level channel ${"ABCD"[k]}`} get={() => s.levels[k] ?? 0} /><Slider vertical label={`Volume channel ${"ABCD"[k]}`} value={chn.volume} disabled={!can} color={deckVar(k)} {...slide(`mixer.channel${k + 1}.volume`)} /></div>
                  {cueBtn(k)}
                </div>
              ))}
              <div className="mx-ch master">
                <span className="letter">M</span>
                <div className="fader"><Meter label="Master level" get={() => s.masterLevel} /><Slider vertical label="Master volume" value={m.master} disabled={!canMaster} {...slide("mixer.master.level")} /></div>
                <small className="muted">{s.remote.meta.protectMaster ? "Protected by host" : "MASTER"}</small>
              </div>
            </div>
            {xfader}
          </>
        ) : (
          <>
            <div className="seg chans" role="group" aria-label="Channel">{m.channels.map((_, k) => <button key={k} className={k === i ? "on" : ""} aria-pressed={k === i} style={{ "--deck": deckVar(k) } as React.CSSProperties} onClick={() => setCh(k)}>{"ABCD"[k]}</button>)}</div>
            <div className="mx-knobs" style={{ "--deck": deckVar(i) } as React.CSSProperties}>
              {KNOBS.map(([key, label, centre]) => (
                <div className="mx-knob" key={key}>
                  <small>{label}</small>
                  <Slider label={`${label} channel ${"ABCD"[i]}`} value={knobValue(m.channels[i], key)} center={centre} disabled={!can} color={deckVar(i)} {...slide(`mixer.channel${i + 1}.${key}`)} />
                </div>
              ))}
            </div>
            <h4>Crossfader assign</h4>
            {assign(i)}
            <h4>Headphones</h4>
            <div className="mx-knobs">{hp}</div>
          </>
        )}
        <p className="muted small">Controls this computer's mixer. Headphone cue plays in the DJ's headphones, not on this device.</p>
      </div>
    );
  }

  return (
    <div className="mixer">
      <div className="strips">
        {m.channels.map((chn, i) => {
          const p = `mixer.channel${i + 1}`;
          return (
            <div key={i} className="strip" style={{ "--deck": deckVar(i) } as React.CSSProperties}>
              <span className="letter" data-deck={"ABCD"[i]}>{"ABCD"[i]}</span>
              <div className="trackname" title={s.remote!.decks[i]?.track?.title}>{s.remote!.decks[i]?.track?.title ?? "—"}</div>
              {KNOBS.map(([key, label, centre]) => (
                <div className="knob" key={key}>
                  <Slider label={`${label} channel ${"ABCD"[i]}`} value={knobValue(chn, key)} center={centre} disabled={!can} color={deckVar(i)} {...slide(`${p}.${key}`)} />
                  <small>{label}</small>
                </div>
              ))}
              <div className="fader">
                <Meter label={`Level channel ${"ABCD"[i]}`} get={() => s.levels[i] ?? 0} />
                <Slider vertical label={`Volume channel ${"ABCD"[i]}`} value={chn.volume} disabled={!can} color={deckVar(i)} {...slide(`${p}.volume`)} />
              </div>
              {cueBtn(i)}{assign(i)}
            </div>
          );
        })}
        <div className="strip master">
          <span className="letter">M</span>
          <div className="trackname">MASTER</div>
          {hp}
          <div className="fader">
            <Meter label="Master level" get={() => s.masterLevel} />
            <Slider vertical label="Master volume" value={m.master} disabled={!canMaster} {...slide("mixer.master.level")} />
          </div>
          {s.remote.meta.protectMaster && <small className="muted">Protected by host</small>}
        </div>
      </div>
      {xfader}
      <p className="muted small">The phone controls this computer's mixer. Headphone cue plays in the DJ's headphones, not on the phone.</p>
    </div>
  );
}
