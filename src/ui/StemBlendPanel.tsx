/**
 * Stem Blend panel (collapsible, in the FX / Sampler strip): for a deck pair, choose which deck supplies each
 * stem — first, second, both or neither — apply / save blend presets, set the swap quantise and see or cancel
 * queued swaps. Uses the same StemPerformance service as the Launchpad and the catalogue actions.
 */
import { useCallback, useState } from "react";
import { useApp, useEngineState } from "./context";
import { useFrameStore } from "./hooks";
import { STEM_LABELS, STEM_NAMES, deckLetter } from "../core/actions";
import { QUANTIZE_OPTIONS, type Quantize } from "../core/engine/scheduler";
import { PAIRS, STEM_SOURCES, type DeckPair, type StemSource } from "../stems/StemPerformance";
import { STEM_COLORS } from "./layout";
import { useWorkspace } from "./FourDeck";

const READINESS: Record<string, string> = { ready: "ready", partial: "separating (playhead ready)", preparing: "separating…", "not-prepared": "not prepared", failed: "failed", unsupported: "unavailable" };

export function StemBlendPanel() {
  const { stemPerformance: svc } = useApp();
  const ws = useWorkspace();
  useEngineState();
  useFrameStore(useCallback((cb) => svc.on("change", cb), [svc]), () => svc.scheduler.pending());
  const [pair, setPair] = useState<DeckPair>("ab");
  const [presetId, setPresetId] = useState("acapella-blend");
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const p = ws.deckMode === 2 ? "ab" : pair;
  const [a, b] = PAIRS[p];
  const sources = svc.pairSources(p);
  const settings = svc.getSettings();
  const presets = svc.presets();
  const preset = presets.find((x) => x.id === presetId) ?? presets[0];
  const queued = svc.scheduler.pending().filter((x) => x.key.startsWith(`swap:${p}`) || (x.type.startsWith("stem") && x.decks.some((d) => d === a || d === b)));
  const who = (s: StemSource) => (s === "a" ? deckLetter(a) : s === "b" ? deckLetter(b) : s === "both" ? "Both" : "None");
  const say = (m: string | null) => setMessage(m);

  return (
    <div className="stem-blend" role="region" aria-label="Stem blend">
      <div className="stem-blend-head">
        <b>STEM BLEND</b>
        <span className="stem-blend-pairs" role="group" aria-label="Deck pair">
          {(["ab", "cd"] as const).map((x) => (
            <button key={x} className={`tiny ${p === x ? "lit" : ""}`} disabled={x === "cd" && ws.deckMode === 2} title={x === "cd" && ws.deckMode === 2 ? "Decks C/D need 4 DECK mode" : undefined} onClick={() => setPair(x)}>
              {PAIRS[x].map(deckLetter).join(" ⇄ ")}
            </button>
          ))}
        </span>
        {[a, b].map((d) => {
          const r = svc.readiness(d);
          return (
            <span key={d} className={`stem-ready ${r}`} title={`Deck ${deckLetter(d)} stems: ${READINESS[r]}`}>
              {deckLetter(d)}: {READINESS[r]}
              {r === "not-prepared" && <button className="tiny" onClick={() => say(svc.prepare(d) ? `Preparing deck ${deckLetter(d)}…` : "Nothing to prepare (no track, or STEMS unavailable)")}>Prepare</button>}
            </span>
          );
        })}
        <label className="stem-blend-q">
          Quantise
          <select value={settings.pairQuantize[p]} onChange={(e) => svc.updateSettings({ pairQuantize: { ...settings.pairQuantize, [p]: e.target.value as Quantize } })}>
            {QUANTIZE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        <label title="When there is no beat grid / master deck, run quantised stem actions immediately instead of refusing them.">
          <input type="checkbox" checked={settings.fallbackImmediate} onChange={(e) => svc.updateSettings({ fallbackImmediate: e.target.checked })} /> no grid → now
        </label>
      </div>
      <table className="stem-blend-grid">
        <thead>
          <tr>
            <th />
            {STEM_SOURCES.map((s) => <th key={s}>{who(s)}</th>)}
            <th>Queued</th>
          </tr>
        </thead>
        <tbody>
          {STEM_NAMES.map((stem, k) => {
            const q = svc.queuedSourceFor(p, k);
            return (
              <tr key={stem}>
                <th style={{ color: STEM_COLORS[stem] }}>{STEM_LABELS[stem]}</th>
                {STEM_SOURCES.map((s) => (
                  <td key={s}>
                    <button
                      className={`tiny ${sources[stem] === s ? "lit" : ""}${q === s ? " queued" : ""}`}
                      aria-pressed={sources[stem] === s}
                      title={q === s ? "Queued — click again to cancel" : `${STEM_LABELS[stem]} from ${who(s)}`}
                      onClick={() => {
                        const r = svc.request({ op: "source", pair: p, stem: k, source: s }, { source: "ui" });
                        say(r.status === "rejected" ? r.reason : null);
                      }}
                    >
                      {sources[stem] === s ? "●" : q === s ? "…" : "○"}
                    </button>
                  </td>
                ))}
                <td className="hint">{q ? `→ ${who(q)}` : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="stem-blend-presets">
        <select value={preset?.id} onChange={(e) => setPresetId(e.target.value)} title={preset?.description}>
          {presets.map((x) => <option key={x.id} value={x.id}>{x.name}{x.builtIn ? "" : " ·"}</option>)}
        </select>
        <button className="tiny" onClick={() => { const r = svc.request({ op: "blend", pair: p, preset: preset.id }, { source: "ui" }); say(r.status === "rejected" ? r.reason : null); }}>Apply</button>
        <input className="stem-blend-name" placeholder="Preset name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <button className="tiny" disabled={!name.trim()} onClick={() => { const draft = svc.presetFromPair(p, name.trim()); const copy = svc.duplicatePreset(preset.id, name.trim()); if (copy) { svc.savePreset({ ...copy, sources: draft.sources, description: draft.description }); setPresetId(copy.id); setName(""); say(`Saved “${copy.name}” from decks ${deckLetter(a)}/${deckLetter(b)}`); } }} title="Save what the pair plays now as a new preset">Save current</button>
        <button className="tiny" disabled={!preset} onClick={() => { const c = svc.duplicatePreset(preset.id, name.trim() || undefined); if (c) { setPresetId(c.id); setName(""); } }}>Duplicate</button>
        {preset && !preset.builtIn && (
          <>
            <button className="tiny" disabled={!name.trim()} onClick={() => { svc.renamePreset(preset.id, name); setName(""); }}>Rename</button>
            <button className="tiny" onClick={() => window.confirm(`Delete the preset “${preset.name}”?`) && svc.deletePreset(preset.id) && setPresetId("acapella-blend")}>Delete</button>
          </>
        )}
        {queued.length > 0 && <button className="tiny queued" onClick={() => svc.cancelPair(p) + svc.cancelDeck(a) + svc.cancelDeck(b)}>Cancel {queued.length} queued</button>}
      </div>
      {preset && <p className="hint">{preset.description}</p>}
      {message && <p className="hint warn">{message}</p>}
    </div>
  );
}
