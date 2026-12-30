/**
 * Laser output status bar + one-screen laser test. The status bar says whether Laser Studio can drive the patched lasers and,
 * only when it cannot, exactly why. The test panel sends a simple look (pattern, colour, rotation, position) to the real
 * lasers through the one DMX engine. Operator-managed: physical safety is provided outside the software.
 */
import { useEffect, useRef, useState } from "react";
import { useApp } from "../context";
import { useLaserChange } from "./LaserPatterns";
import { showLasersOnStage } from "./LaserShared";
import type { EvalState } from "../../laser/effects/evaluator";

function useTick(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(t); }, [ms]);
}

/** Green when Laser Studio can drive the lasers; a warning listing the problems otherwise. */
export function LaserOutputBar() {
  const { laserStudio: studio, lighting } = useApp();
  useLaserChange(studio);
  useTick();
  const s = studio.outputStatus();
  if (s.ready) return <p className="ls-ready" role="status">● Live laser output ready — {s.lasers} laser{s.lasers === 1 ? "" : "s"} patched, output armed. Use the test below or “Send to physical lasers” in Effects / Designer.</p>;
  return (
    <div className="ls-banner" role="alert">
      <b>Laser output is not ready:</b>
      <ul>{s.problems.map((p) => <li key={p}>{p}</li>)}</ul>
      {!lighting.isArmed() && s.lasers > 0 && <button onClick={() => lighting.arm()}>Arm output</button>}
    </div>
  );
}

const COLOURS: [string, string][] = [["All colours", "all"], ["Red", "#ff0000"], ["Green", "#00ff00"], ["Blue", "#0000ff"]];

export function LaserTestPanel() {
  const { laserStudio: studio, lighting, virtualStage } = useApp();
  useLaserChange(studio);
  useTick();
  const [on, setOn] = useState(false);
  const [slot, setSlot] = useState(1);
  const [colour, setColour] = useState("#00ff00");
  const [rot, setRot] = useState(0);
  const [posH, setPosH] = useState(0);
  const [posV, setPosV] = useState(0);
  const [msg, setMsg] = useState("");
  const driver = studio.liveDriver();
  const ref = useRef<EvalState | null>(null);
  const lasers = driver.fixtures();
  const state = (): EvalState => ({
    params: { pattern: "", colour, rotation: rot, flipH: false, flipV: false, posH, posV, size: 0.8, zoom: 0.5, patternAnim: 1, blackout: false } as EvalState["params"],
    pattern: `${lasers[0]?.profile.id ?? "pes"}#${slot}`, activeLayers: [], warnings: [], local: 0, phase: 0, beat: 0,
  });
  ref.current = on ? state() : null;
  useEffect(() => () => { driver.stop(); }, [driver]);

  const start = () => {
    if (lasers.length === 0) { setMsg("No PES laser is patched. Add one under Lighting → Fixtures & Patch."); return; }
    if (!lighting.isArmed()) lighting.arm();
    driver.start(() => ref.current);
    setOn(true);
    setMsg("Sending to the laser(s). Change the settings below to see them react.");
  };
  const stop = () => { driver.stop(); setOn(false); setMsg("Laser sent dark."); };

  return (
    <section className="ls-test" aria-labelledby="ls-test-h">
      <h4 id="ls-test-h">Laser test</h4>
      <div className="ls-row">
        <button onClick={() => setMsg(showLasersOnStage(virtualStage, studio))} title="Open the floating 3D stage; patched lasers are drawn from their real DMX output">Open stage window</button>
        {on ? <button onClick={stop} aria-pressed="true"><b>■ Stop — laser dark</b></button> : <button onClick={start}><b>▶ Laser ON (test)</b></button>}
        <label>Pattern slot <select value={slot} onChange={(e) => setSlot(Number(e.target.value))}>{Array.from({ length: 25 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
        <label>Colour <select value={colour} onChange={(e) => setColour(e.target.value)}>{COLOURS.map(([n, c]) => <option key={c} value={c}>{n}</option>)}</select></label>
      </div>
      <div className="ls-row">
        <label>Rotation <input type="range" min={0} max={359} value={rot} onChange={(e) => setRot(Number(e.target.value))} /> {rot}°</label>
        <label>Position H <input type="range" min={-1} max={1} step={0.05} value={posH} onChange={(e) => setPosH(Number(e.target.value))} /></label>
        <label>Position V <input type="range" min={-1} max={1} step={0.05} value={posV} onChange={(e) => setPosV(Number(e.target.value))} /></label>
      </div>
      <small className="ls-note">Sends CH1 = 96 (DMX pattern control) with the chosen pattern, colour, rotation and position, on {lasers.length} patched laser{lasers.length === 1 ? "" : "s"}{lasers.length ? ` (${lasers.map((l) => `U${l.universe}@${l.address}`).join(", ")})` : ""}. Colours use the CH9 values you observed (all / red / green / blue). Pattern slot values are an even-split estimate — use Patterns → Shape Lab to find and record the real ones.</small>
      {msg && <p className="hint" role="status">{msg}</p>}
    </section>
  );
}
