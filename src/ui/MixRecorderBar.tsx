import { useEffect, useState } from "react";
import { useApp, useEngineState } from "./context";
import { SaveMashupIcon } from "./NavIcons";

const time = (ms: number) => `${Math.floor(ms / 3_600_000).toString().padStart(2, "0")}:${Math.floor((ms / 60_000) % 60).toString().padStart(2, "0")}:${Math.floor((ms / 1000) % 60).toString().padStart(2, "0")}`;
const size = (bytes: number | null) => bytes === null ? "unknown" : bytes > 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;

export function MixRecorderBar() {
  const { mixRecorder: recorder, platform, liveMashup, log } = useApp();
  const engine = useEngineState();
  const [saving, setSaving] = useState(false);
  const canSave = engine.decks.slice(0, 2).every((d) => d.status === "ready" && d.track);
  const saveManual = async () => {
    setSaving(true);
    try {
      const recipe = await liveMashup.saveManualMashup();
      if (recipe) log.info("mashup", `${recipe.name} saved to Mashup Projects`);
      else log.warn("mashup", "Load a track into both decks before saving a Manual Mashup");
    } catch (e) { log.error("mashup", `Could not save Manual Mashup: ${String(e)}`); }
    finally { setSaving(false); }
  };
  const [, redraw] = useState(0);
  const [name, setName] = useState("");
  const [history, setHistory] = useState(false);
  useEffect(() => {
    const bump = () => redraw((v) => v + 1);
    const offA = recorder.on("change", bump), offB = recorder.on("history", bump), timer = setInterval(bump, 250);
    return () => { offA(); offB(); clearInterval(timer); };
  }, [recorder]);
  const status = recorder.status(), active = ["recording", "paused", "stopping"].includes(status.state);
  return <div className={`mix-recorder ${active ? "active" : ""}`}>
    {!active ? <><input aria-label="Mix recording name" placeholder="Mix name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /><button className="mix-rec-start" disabled={platform.kind !== "desktop"} onClick={() => void recorder.start(name)}>● REC</button></> : <>
      <span className={`mix-rec-state ${status.state}`}>{status.state === "paused" ? "Ⅱ PAUSED" : status.state === "stopping" ? "FINALISING" : "● REC"}</span><output className="mono">{time(status.recordedMs)}</output>
      <span className="mix-rec-meter" title={`Level ${Math.round(status.level * 100)}% · peak ${Math.round(status.peak * 100)}%`}><i style={{ width: `${Math.min(100, status.level * 100)}%` }} /></span>
      {status.state === "recording" && <button className="tiny" onClick={() => recorder.pause()}>Pause</button>}{status.state === "paused" && <button className="tiny" onClick={() => recorder.resume()}>Resume</button>}<button className="tiny" disabled={status.state === "stopping"} onClick={() => void recorder.stop()}>■ Stop</button>
    </>}
    <button className="tiny" onClick={() => setHistory((v) => !v)} title="Recording history and destination">{history ? "▴" : "▾"}</button>
    {history && <div className="mix-rec-history">
      <button className="manual-mashup-save" disabled={!canSave || saving} title="Save the current tracks, positions, tempo, STEMS, mixer, filters and effects as an editable Mashup Project" onClick={() => void saveManual()}><SaveMashupIcon /><span>{saving ? "SAVING…" : "SAVE MANUAL MASHUP"}</span></button>
      <div className="mix-rec-summary"><span>{status.message}</span><span>WAV 16-bit · free {size(status.availableBytes)} · buffered {size(status.bufferedBytes)}</span><button className="tiny" onClick={() => void recorder.reveal()}>Open folder</button></div>
      {recorder.history().length === 0 ? <span className="hint">No saved mix recordings yet.</span> : recorder.history().map((entry) => <div key={entry.id} className="mix-rec-entry"><b>{entry.name}</b><span>{time(entry.durationMs)} · {size(entry.bytes)}{entry.droppedSamples ? ` · ${entry.droppedSamples} dropped samples` : ""}</span><button className="tiny" onClick={() => void recorder.reveal(entry.id)}>Show</button><button className="tiny danger" onClick={() => window.confirm(`Delete the recording “${entry.name}”? This removes its WAV file and cannot be undone.`) && void recorder.remove(entry.id)}>Delete</button></div>)}
    </div>}
  </div>;
}
