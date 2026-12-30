/**
 * Laser Studio → Patterns → "Teach this pattern". A four-step guided flow for a fixture pattern slot:
 *   1 Show it on the laser (slot + the other channels)   2 Describe it   3 Add a photo — the app traces it into a line shape
 *   4 Save the look (exact DMX values + description + photo + traced shape).
 * A slot can have several looks, because the same pattern changes shape when other channels change (e.g. circle → U).
 * The "initial look" becomes the slot's picture; every other look is listed as the channels that differ from it.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context";
import type { LaserStudio } from "../../laser/LaserStudio";
import type { LaserPath, PatternView, ShapeCapture } from "../../laser/patterns";
import { PES_COLOURS } from "../../laser/liveOutput";
import { tracePhoto, type RawImage } from "../../laser/trace";
import { showLasersOnStage } from "./LaserShared";
import { PathsSvg } from "./LaserPatterns";

const slotOf = (id: string): number => Number(/#(\d+)$/.exec(id)?.[1] ?? 1);
const estimate = (slot: number, slots: number) => Math.max(0, Math.min(255, Math.round(((slot - 0.5) / slots) * 256 - 0.5)));

interface Photo { small: string; raw: RawImage }

/** Decode an image source: a stored JPEG (≤ 90 KB, ≤ 480 px) for saving, plus an RGBA copy for tracing. */
async function decodePhoto(src: string): Promise<Photo | null> {
  const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
  const k = Math.min(1, 480 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(img, 0, 0, c.width, c.height);
  const data = g.getImageData(0, 0, c.width, c.height);
  let small: string | null = null;
  for (const q of [0.75, 0.6, 0.45, 0.3]) { const d = c.toDataURL("image/jpeg", q); if (d.length <= 90_000) { small = d; break; } }
  return small ? { small, raw: { width: data.width, height: data.height, data: data.data } } : null;
}

async function loadPhoto(file: File): Promise<Photo | null> {
  const url = URL.createObjectURL(file);
  try { return await decodePhoto(url); } finally { URL.revokeObjectURL(url); }
}

export function ShapeLab({ studio, cat, view, views, onSelect }: { studio: LaserStudio; cat: string; view: PatternView | null; views: PatternView[]; onSelect: (id: string) => void }) {
  const { lighting, virtualStage } = useApp();
  const profile = studio.profile(cat);
  const driver = studio.liveDriver();
  const channels = profile?.mode.channels ?? [];
  const slots = profile?.patternSlots ?? 25;
  const slot = view ? slotOf(view.entry.id) : 1;
  const lasers = driver.fixtures().filter((f) => f.profile.id === cat);
  const [on, setOn] = useState(false);
  const [target, setTarget] = useState("all");
  const [vals, setVals] = useState<Record<number, number>>({});
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [level, setLevel] = useState(0.5);
  const [initial, setInitial] = useState(true);
  const [msg, setMsg] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const live = useRef<Map<number, number> | null>(null);

  const patOffset = channels.find((c) => c.role === "pattern")?.offset;
  const modeOffset = channels.find((c) => c.role === "mode")?.offset;
  const captures = view?.meta.shapes ?? [];
  const baseline = captures.find((c) => c.baseline) ?? null;
  // Choosing a slot loads what is known about it: its saved initial look (exact settings, including the real pattern
  // value), otherwise the slot's estimated pattern value with the other settings left as they are.
  useEffect(() => {
    setVals((v) => {
      const next = { ...v };
      for (const c of channels) if (next[c.offset] === undefined) next[c.offset] = c.role === "mode" ? 96 : 0;
      if (baseline) channels.forEach((c) => { next[c.offset] = baseline.dmx[c.offset - 1] ?? 0; });
      else if (patOffset) next[patOffset] = estimate(slot, slots);
      return next;
    });
    setInitial(!baseline); setPhoto(null); setNote(""); setLabel(""); setEditing(null);
  }, [view?.entry.id, cat]); // eslint-disable-line react-hooks/exhaustive-deps

  const frame = useMemo(() => new Map(channels.map((c) => [c.offset, vals[c.offset] ?? (c.role === "mode" ? 96 : 0)] as [number, number])), [channels, vals]);
  live.current = on ? frame : null;
  useEffect(() => () => { driver.stop(); }, [driver]);
  const only = target === "all" ? undefined : [target];
  const start = () => {
    if (!lasers.length) { setMsg("No laser using this catalogue's profile is patched (Lighting → Fixtures & Patch)."); return; }
    if (!lighting.isArmed()) lighting.arm();
    driver.startRaw(() => live.current, only);
    setOn(true);
    setMsg(`Laser ON — slot ${slot}.`);
  };
  const stop = () => { driver.stop(); setOn(false); setMsg("Laser sent dark."); };
  useEffect(() => { if (on) driver.startRaw(() => live.current, only); }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (offset: number, v: number) => setVals((p) => ({ ...p, [offset]: Math.max(0, Math.min(255, Math.round(v))) }));
  const rangeOf = (offset: number): string => {
    const c = channels.find((x) => x.offset === offset);
    const r = c?.ranges.find((x) => (vals[offset] ?? 0) >= x.min && (vals[offset] ?? 0) <= x.max);
    return r ? r.label : "";
  };
  const trace = useMemo(() => (photo ? tracePhoto(photo.raw, { level }) : null), [photo, level]);

  const diffOf = (dmx: number[], base: ShapeCapture | null): string => {
    if (!base) return "";
    const d = channels.filter((c) => (dmx[c.offset - 1] ?? 0) !== (base.dmx[c.offset - 1] ?? 0)).map((c) => `${c.name.replace(/^CH\d+\s*/, "")} ${base.dmx[c.offset - 1] ?? 0}→${dmx[c.offset - 1] ?? 0}`);
    return d.length ? `Differs from the initial look: ${d.join(", ")}` : "Same settings as the initial look";
  };
  const save = () => {
    if (!view) { setMsg("Click a pattern card first."); return; }
    const dmx = channels.map((c) => frame.get(c.offset) ?? 0);
    if (editing) {
      const cur = captures.find((c) => c.id === editing);
      studio.updateShapeCapture(cat, view.entry.id, editing, { label: label.trim() || cur?.label || "Look", note, dmx, ...(photo ? { image: photo.small, paths: trace && trace.paths.length ? trace.paths : cur?.paths ?? null } : {}) });
      setEditing(null); setLabel(""); setNote(""); setPhoto(null);
      setMsg("Changes saved.");
      return;
    }
    const isBase = initial || !baseline;
    const auto = isBase ? "Initial look" : (diffOf(dmx, baseline).replace("Differs from the initial look: ", "") || "Variation");
    studio.addShapeCapture(cat, view.entry.id, { label: label.trim() || auto, baseline: isBase, dmx, note, image: photo?.small ?? null, paths: trace && trace.paths.length ? trace.paths : null });
    setLabel(""); setNote(""); setPhoto(null); setInitial(false);
    setMsg(isBase ? "Saved as the initial look. Now change a setting (flip, size, colour…) until the shape changes, and save that as another look." : "Look saved.");
  };
  const edit = async (c: ShapeCapture) => {
    setEditing(c.id); setLabel(c.label); setNote(c.note); setPhoto(null);
    setVals((p) => { const n = { ...p }; channels.forEach((ch) => { n[ch.offset] = c.dmx[ch.offset - 1] ?? 0; }); return n; });
    if (c.image) { try { setPhoto(await decodePhoto(c.image)); } catch { /* photo unreadable: keep the saved shape */ } }
    setMsg(`Editing “${c.label}”. Change anything, then press Save changes.`);
  };
  const recall = (c: ShapeCapture) => { setVals((p) => { const n = { ...p }; channels.forEach((ch) => { n[ch.offset] = c.dmx[ch.offset - 1] ?? 0; }); return n; }); setMsg(`Loaded “${c.label}”.`); };

  if (!profile) return null;
  const friendly = (c: (typeof channels)[number]) => c.name.replace(/^CH\d+\s*/, "");
  const others = channels.filter((c) => c.role !== "mode" && c.role !== "pattern");
  return (
    <section className="ls-test ls-lab" aria-labelledby="ls-lab-h">
      <h4 id="ls-lab-h">Teach Laser Studio this pattern {view ? `(slot ${slot})` : ""}</h4>
      {!view && <p className="ls-note"><b>Start by clicking a pattern card below</b> (or use the Slot arrows).</p>}

      <h5>1 · Show it on the laser</h5>
      <div className="ls-row">
        {on ? <button onClick={stop} aria-pressed="true"><b>■ Stop — laser dark</b></button> : <button onClick={start}><b>▶ Laser ON</b></button>}
        <button disabled={slot <= 1} onClick={() => { const v = views.find((x) => slotOf(x.entry.id) === slot - 1); if (v) onSelect(v.entry.id); }}>◀ Slot</button>
        <b>Slot {slot}</b>
        <button disabled={slot >= slots} onClick={() => { const v = views.find((x) => slotOf(x.entry.id) === slot + 1); if (v) onSelect(v.entry.id); }}>Slot ▶</button>
        <label>Laser <select value={target} onChange={(e) => setTarget(e.target.value)}><option value="all">All ({lasers.length})</option>{lasers.map((l) => <option key={l.id} value={l.id}>{l.name ?? l.id} (U{l.universe}@{l.address})</option>)}</select></label>
        <button onClick={() => setMsg(showLasersOnStage(virtualStage, studio))}>Open stage window</button>
      </div>
      <div className="ls-lab-grid">
        {others.map((c) => (
          <label key={c.offset}>{friendly(c)}
            <span className="ls-row"><input type="range" min={0} max={255} value={vals[c.offset] ?? 0} onChange={(e) => set(c.offset, Number(e.target.value))} /><input type="number" min={0} max={255} value={vals[c.offset] ?? 0} onChange={(e) => set(c.offset, Number(e.target.value))} /></span>
            {c.role === "colour" && <span className="ls-row">{PES_COLOURS.map((k) => <button key={k.id} onClick={() => set(c.offset, k.dmx)}>{k.label}</button>)}</span>}
            <small>{rangeOf(c.offset)}</small>
          </label>
        ))}
      </div>
      <details>
        <summary>Advanced — pattern value and mode channel</summary>
        {patOffset && (
          <label>Pattern value (CH{patOffset})
            <span className="ls-row"><button onClick={() => set(patOffset, (vals[patOffset] ?? 0) - 1)}>−1</button><input type="range" min={0} max={255} value={vals[patOffset] ?? 0} onChange={(e) => set(patOffset, Number(e.target.value))} /><button onClick={() => set(patOffset, (vals[patOffset] ?? 0) + 1)}>+1</button><input type="number" min={0} max={255} value={vals[patOffset] ?? 0} onChange={(e) => set(patOffset, Number(e.target.value))} /></span>
            <small>Starts at an estimate ({estimate(slot, slots)}). If the laser is not showing the pattern you expect for slot {slot}, nudge this; the value is saved with the look.</small>
          </label>
        )}
        {modeOffset && <label>Mode (CH{modeOffset}) <input type="number" min={0} max={255} value={vals[modeOffset] ?? 96} onChange={(e) => set(modeOffset, Number(e.target.value))} /> <small>96 = DMX pattern control. Leave it at 96.</small></label>}
      </details>
      <div className="ls-row"><button onClick={() => setVals((p) => { const n = { ...p }; for (const c of others) n[c.offset] = 0; return n; })}>Reset settings to 0</button></div>

      <h5>2 · Describe what you see</h5>
      <div className="ls-lab-grid">
        <label>Pattern name<input value={view?.meta.name ?? ""} placeholder={view?.entry.defaultName ?? ""} disabled={!view} maxLength={80} onChange={(e) => view && studio.updateMeta(cat, view.entry.id, { name: e.target.value })} /></label>
        <label>What does it look like?<input value={note} maxLength={1000} placeholder="e.g. a circle with a dot in the middle" onChange={(e) => setNote(e.target.value)} /></label>
        <label>Name this look (optional)<input value={label} maxLength={80} placeholder={initial || !baseline ? "Initial look" : "e.g. flipped"} onChange={(e) => setLabel(e.target.value)} /></label>
      </div>

      <h5>3 · Add a photo — the app traces it into a shape</h5>
      <div className="ls-row">
        <input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const p = await loadPhoto(f); setPhoto(p); if (!p) setMsg("That image could not be read or shrunk small enough."); }} />
        {photo && <label>Sensitivity <input type="range" min={0.1} max={0.9} step={0.02} value={level} onChange={(e) => setLevel(Number(e.target.value))} /></label>}
      </div>
      <p className="ls-note">Best results: a dark room, the beam on a plain wall, the camera square-on, the whole pattern in frame. The trace is an approximation of the photo — it is not the laser’s real geometry.</p>
      {photo && (
        <div className="ls-row ls-trace">
          <figure><img src={photo.small} alt="Your photo" height={220} /><figcaption>Your photo</figcaption></figure>
          <figure>{trace && trace.paths.length ? <PathsSvg paths={trace.paths as LaserPath[]} colour="#40ff70" fit width={360} height={220} /> : <div className="ls-unknown big" style={{ width: 220, height: 220 }}>No shape</div>}<figcaption>Traced shape</figcaption></figure>
          {trace?.warning && <p className="ls-note">{trace.warning}</p>}
        </div>
      )}

      <h5>4 · {editing ? "Save your changes" : "Save this look"}</h5>
      <div className="ls-row">
        {!editing && <label><input type="checkbox" checked={initial || !baseline} disabled={!baseline} onChange={(e) => setInitial(e.target.checked)} /> This is the initial look of the pattern{baseline ? " (replaces the current one)" : ""}</label>}
        <button disabled={!view} onClick={save}><b>{editing ? "Save changes" : "Save this look"}</b></button>
        {editing && <button onClick={() => { setEditing(null); setLabel(""); setNote(""); setPhoto(null); setMsg("Editing cancelled."); }}>Cancel editing</button>}
      </div>
      {msg && <p className="hint" role="status">{msg}</p>}
      {view && captures.length > 0 && (
        <div className="ls-captures" role="list" aria-label={`Saved looks for slot ${slot}`}>
          {[...captures].sort((a, b) => Number(b.baseline) - Number(a.baseline) || a.at - b.at).map((c) => (
            <div key={c.id} role="listitem" className={`ls-capture${c.baseline ? " base" : ""}${editing === c.id ? " editing" : ""}`}>
              {c.paths ? <PathsSvg paths={c.paths} colour="#40ff70" fit width={120} height={64} /> : <div className="ls-unknown" aria-hidden="true">{c.baseline ? "●" : "~"}</div>}
              {c.image && <img src={c.image} alt={`Photo for ${c.label}`} height={64} style={{ cursor: "pointer", borderRadius: 4 }} title="Click to view the photo and trace larger and edit this look" onClick={() => edit(c)} />}
              <div>
                <b>{c.baseline ? "Initial: " : ""}{c.label}</b>
                {c.note && <small>“{c.note}”</small>}
                {!c.baseline && <small>{diffOf(c.dmx, baseline)}</small>}
                <small>{c.paths ? "Traced shape saved" : "No traced shape"} · DMX {channels.map((ch) => `CH${ch.offset}=${c.dmx[ch.offset - 1] ?? 0}`).join(" ")}</small>
              </div>
              <button onClick={() => edit(c)} title="View the photo and traced shape, change the description, settings or photo">View / edit</button>
              <button onClick={() => recall(c)} title="Load these settings into the controls above">Recall</button>
              <button onClick={() => studio.removeShapeCapture(cat, view.entry.id, c.id)} aria-label="Delete this look">✕</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
