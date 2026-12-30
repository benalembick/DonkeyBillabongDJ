/** Effect values, colour correction and how a surface answers the music. Shared by the editor and the Live view. */
import { effectById, PALETTE_CHOICES } from "../../mapping/effects";
import { neutralColour, REACT_BANDS, REACT_TARGETS, type Colour, type ReactBand, type ReactTarget, type Surface } from "../../mapping/model";
import { Slider } from "./fields";

type Set = (change: (s: Surface) => Surface) => void;
const BAND_LABELS: Record<ReactBand, string> = { off: "Off", bass: "Bass", mid: "Midrange", treble: "Treble", level: "Overall energy", beat: "Beat", bar: "Bar (first beat)", phrase: "Phrase (counted, 16 beats)" };
const TARGET_LABELS: Record<ReactTarget, string> = { brightness: "Brightness", visibility: "Visibility", zoom: "Zoom", hue: "Colour shift" };

export function EffectControls({ s, set }: { s: Surface; set: Set }) {
  if (s.source.type !== "effect") return null;
  const def = effectById(s.source.effect);
  const src = (patch: Partial<Surface["source"]>) => set((v) => ({ ...v, source: { ...v.source, ...patch } }));
  return (
    <>
      <p className="pm-note">{def.name} · {def.category}{def.kind === "vdj" ? " · from the VDJ visual engine" : ""}</p>
      <label className="pm-field">Palette<select value={s.source.palette} onChange={(e) => src({ palette: e.target.value })}>{PALETTE_CHOICES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {s.source.palette === "custom" && <div className="pm-row">
        <label>Colour <input type="color" value={s.source.color} onChange={(e) => src({ color: e.target.value })} /></label>
        <label>Second <input type="color" value={s.source.color2} onChange={(e) => src({ color2: e.target.value })} /></label>
      </div>}
      {def.p1 && <Slider label={def.p1} value={s.source.p1} min={0} max={1} step={0.01} show={`${Math.round(s.source.p1 * 100)}`} onChange={(p1) => src({ p1 })} />}
      {def.p2 && <Slider label={def.p2} value={s.source.p2} min={0} max={1} step={0.01} show={`${Math.round(s.source.p2 * 100)}`} onChange={(p2) => src({ p2 })} />}
      <Slider label="Speed" value={s.source.speed} min={0} max={4} step={0.05} show={`${s.source.speed.toFixed(2)}×`} onChange={(speed) => src({ speed })} />
      {def.kind === "outline" && <Slider label="Line weight" value={s.source.scale} min={0.25} max={4} step={0.05} show={`${s.source.scale.toFixed(2)}×`} onChange={(scale) => src({ scale })} />}
    </>
  );
}

export function ReactControls({ s, set }: { s: Surface; set: Set }) {
  const react = (patch: Partial<Surface["react"]>) => set((v) => ({ ...v, react: { ...v.react, ...patch } }));
  return (
    <>
      <label className="pm-field">Follows<select value={s.react.band} onChange={(e) => react({ band: e.target.value as ReactBand })}>{REACT_BANDS.map((b) => <option key={b} value={b}>{BAND_LABELS[b]}</option>)}</select></label>
      {s.react.band !== "off" && <>
        <label className="pm-field">Changes<select value={s.react.target} onChange={(e) => react({ target: e.target.value as ReactTarget })}>{REACT_TARGETS.map((t) => <option key={t} value={t}>{TARGET_LABELS[t]}</option>)}</select></label>
        <Slider label="Amount" value={s.react.amount} min={0} max={1} step={0.05} show={`${Math.round(s.react.amount * 100)}%`} onChange={(amount) => react({ amount })} />
      </>}
    </>
  );
}

export function ColourControls({ s, set }: { s: Surface; set: Set }) {
  const colour = (patch: Partial<Colour>) => set((v) => ({ ...v, colour: { ...v.colour, ...patch } }));
  const c = s.colour; const pc = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <>
      <Slider label="Brightness" value={c.brightness} min={0} max={2} step={0.05} show={pc(c.brightness)} onChange={(brightness) => colour({ brightness })} />
      <Slider label="Contrast" value={c.contrast} min={0} max={2} step={0.05} show={pc(c.contrast)} onChange={(contrast) => colour({ contrast })} />
      <Slider label="Saturation" value={c.saturation} min={0} max={2} step={0.05} show={pc(c.saturation)} onChange={(saturation) => colour({ saturation })} />
      <Slider label="Hue" value={c.hue} min={-0.5} max={0.5} step={0.01} show={`${Math.round(c.hue * 360)}°`} onChange={(hue) => colour({ hue })} />
      <Slider label="Gamma" value={c.gamma} min={0.4} max={2.5} step={0.05} show={c.gamma.toFixed(2)} onChange={(gamma) => colour({ gamma })} />
      <button type="button" onClick={() => set((v) => ({ ...v, colour: neutralColour() }))}>Reset colour</button>
    </>
  );
}
