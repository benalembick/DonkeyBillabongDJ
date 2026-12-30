/**
 * Sound-to-light level and state, shown under the enable button: OFF / LOW / MED / MAX set Sound brightness (MANUAL lights when the slider is elsewhere), and one
 * line says whether the lights it drives are being given any light, and if not, why.
 */
import { useRef, useState } from "react";
import { useApp } from "../context";
import { useAnimationFrame } from "../hooks";
import { useLightingPerformance } from "./LightingPerformanceTab";

const PRESETS = [["OFF", 0], ["LOW", 0.1], ["MED", 0.5], ["MAX", 1]] as const;

interface State {
  lit: boolean;
  text: string;
}

export function SoundStatus() {
  const { lighting } = useApp();
  const lx = useLightingPerformance();
  const [state, setState] = useState<State>({ lit: false, text: "" });
  const sampled = useRef(0);
  /** Lights flash with the beat: remember the last lit moment so the line doesn't flicker. */
  const lastLit = useRef({ at: -1e9, count: 0 });
  const s = lighting.sound.settings;

  useAnimationFrame((t) => {
    if (t - sampled.current < 200) return;
    sampled.current = t;
    const now = lighting.sound.settings;
    const driven = lx.fixtures().filter((f) => !f.excluded && now.fixtures.includes(f.id));
    const why = lighting.engine.isBlackout()
      ? "BLACKOUT is on"
      : lighting.getConfig().master === 0 || lx.maxOutput() === 0
        ? "Master or maximum output is at 0%"
        : now.brightness === 0
          ? "Sound brightness is off — choose LOW, MED or MAX"
          : !driven.length
            ? "No fixtures are ticked for sound-to-light"
            : !lighting.sound.meters.signal
              ? "No audio signal — play something"
              : null;
    let next: State;
    if (why) {
      lastLit.current.at = -1e9;
      next = { lit: false, text: why };
    } else {
      const frames = new Map(lighting.engine.getUniverses().map((u) => [u, lighting.engine.compute(u)]));
      const count = driven.filter((f) => {
        const c = lx.displayColour(f, frames, "live");
        return !!c && c.level > 0.01 && c.rgb.r + c.rgb.g + c.rgb.b > 0.01;
      }).length;
      if (count) lastLit.current = { at: t, count };
      next = t - lastLit.current.at < 2000
        ? { lit: true, text: `Lighting ${lastLit.current.count} of ${driven.length}` }
        : { lit: false, text: "No light right now — try more sensitivity or response" };
    }
    if (!lighting.isArmed()) next = { ...next, text: `${next.text} · output disarmed, nothing reaches the real lights` };
    setState((old) => (old.lit === next.lit && old.text === next.text ? old : next));
  });

  if (!s.enabled) return null;
  return (
    <div className="lux-sound-status">
      <div className="lux-presets" role="group" aria-label="Sound brightness presets">
        {PRESETS.map(([label, v]) => {
          const on = Math.abs(s.brightness - v) < 0.005;
          return (
            <button key={label} className={`tiny${on ? " on" : ""}${v === 0 ? " off" : ""}`} aria-pressed={on} title={`Sound brightness ${v * 100}%`} onClick={() => lighting.setSound({ brightness: v })}>
              {label}
            </button>
          );
        })}
        {!PRESETS.some(([, v]) => Math.abs(s.brightness - v) < 0.005) && (
          <button className="tiny manual" disabled aria-pressed title={`Set by hand: ${Math.round(s.brightness * 100)}%`}>
            MANUAL
          </button>
        )}
      </div>
      <span className={`lux-group-now${state.lit ? " lit" : " warn"}`} role="status">
        <i />
        {state.text}
      </span>
    </div>
  );
}
