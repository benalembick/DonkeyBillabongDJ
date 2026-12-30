// Overview: everything that is driving the lights right now, each with a button to the place that manages it. Read-only.
import { useApp } from "../context";
import { LAYER_DESK, LAYER_INPUT, LAYER_LASER } from "../../lighting/DmxEngine";

export const openLighting = (id: string) => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: id }));
export const openVdjUnified = () => {
  sessionStorage.setItem("dbdj.vdj.openTab", "unified");
  window.dispatchEvent(new CustomEvent("dbdj:navigate", { detail: "vdj" }));
};
export const openKeys = () => window.dispatchEvent(new CustomEvent("dbdj:navigate", { detail: "keys" }));

interface Controller {
  name: string;
  detail: string;
  where: string;
  open: () => void;
  tone?: "stop";
}

export function LightingControllers() {
  const { lighting, lightingPerformance: lx, showStudio, djLighting: dj, intelligentLighting: intel, unified, show } = useApp();
  const engine = lighting.engine;
  const universes = engine.getUniverses();
  const lit = (layer: string) => universes.reduce((n, u) => n + engine.getLayer(layer, u).reduce((c, v) => c + (v > 0 ? 1 : 0), 0), 0);
  const list: Controller[] = [];
  const add = (name: string, detail: string, where: string, open: () => void, tone?: "stop") => list.push({ name, detail, where, open, tone });

  if (engine.isBlackout()) add("Blackout", "Every fixture is held dark.", "Console", () => openLighting("live/console"), "stop");
  if (engine.isFrozen()) add("Freeze", "The current look is held; changes are not sent.", "Console", () => openLighting("live/console"), "stop");
  const sound = lighting.sound.settings;
  if (sound.enabled) add("Sound to Light", `The music is driving ${sound.fixtures.length || "the chosen"} fixture(s).`, "Sound to Light", () => openLighting("live/sound"));
  if (unified.sync.config.enabled) add("VDJ colour sync", unified.sync.status().message || "Following the VDJ screen colours.", "VDJ Studio → Unified", openVdjUnified);
  if (show.isEnabled()) add("Performance Keys show control", "Playing the keys can change the lights.", "Performance Keys", openKeys);
  const t = showStudio.transport;
  if (t.playing) add("Lighting show", `${showStudio.show(t.showId)?.name ?? "A show"} is playing${t.target === "preview" ? " (preview only)" : ""}.`, "Show Studio", () => openLighting("studio"));
  if (dj.config().enabled) {
    const accents = dj.triggers.active();
    add("DJ lighting", accents.length ? `Trigger running: ${accents.map((a) => a.trigger.name).join(", ")}.` : `On. Auto DJ lighting: ${dj.config().autoDj.mode}.`, "DJ Integration", () => openLighting("dj/integration"));
  }
  if (intel.active()) add("Lighting Director", `Choosing looks to suit the music (${intel.effectiveMode()}).`, "Director", () => openLighting("live/director"));
  const maps = intel.config.reactiveOn ? intel.mappings().filter((m) => m.enabled).length : 0;
  if (maps) add("Reactive mappings", `${maps} mapping(s) following the music.`, "Mappings", () => openLighting("live/mappings"));
  const effects = lx.runningEffects().length;
  if (effects) add("Effects", `${effects} running.`, "Effects", () => openLighting("live/effects"));
  const held = lx.overriddenFixtures().length;
  if (held || lx.manualOverride()) add("Manual looks", held ? `${held} fixture(s) held until released.` : "Manual mode is on.", "Looks", () => openLighting("live/looks"));
  const desk = lit(LAYER_DESK);
  if (desk) add("DMX Desk faders", `${desk} channel(s) above zero.`, "DMX Desk", () => openLighting("desk"));
  const input = lit(LAYER_INPUT);
  if (input) add("External Art-Net input", `${input} channel(s) coming from another controller.`, "Inputs & Outputs", () => openLighting("io"));
  if (lit(LAYER_LASER)) add("Laser Studio", "Sending to the patched laser(s).", "Laser Studio", () => openLighting("laser"));

  return (
    <section className={`lux-card lux-now${list.length ? " busy" : ""}`} aria-label="What is controlling the lights">
      <header>
        <h3>Controlling the lights now</h3>
        {!lighting.isArmed() && <small className="warn">Output is disarmed, so nothing reaches the fixtures.</small>}
      </header>
      {!list.length && <p className="hint">Nothing. No automation is on and the desk faders are at zero.</p>}
      <div className="lux-now-list">
        {list.map((c) => (
          <button key={c.name} className={c.tone ?? ""} onClick={c.open} title={`Open ${c.where}`}>
            <i aria-hidden />
            <b>{c.name}</b>
            <span>{c.detail}</span>
            <em>Manage in {c.where} →</em>
          </button>
        ))}
      </div>
    </section>
  );
}
