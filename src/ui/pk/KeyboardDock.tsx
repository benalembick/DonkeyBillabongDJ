import { useEffect, useReducer, useRef, useSyncExternalStore } from "react";
import { useApp } from "../context";
import { isBlackKey, noteName } from "../../performance-keys";
import { scalePitchClasses, pc } from "../../performance-keys/music/theory";
import type { Zone } from "../../performance-keys/fx/zones";
import { usePkLayout } from "./layout";

const LOW: Record<number, number> = { 25: 48, 37: 48, 49: 36, 61: 36 };
const COMPUTER_KEYS = "awsedftgyhujkolp;'".split("");
const ZONE_TONES = ["#4aa3ff", "#3ddc97", "#ffb020", "#c77dff", "#ff6fae"];
const zoneColour = (z: Zone | undefined, i: number): string | null => (!z ? null : z.role === "off" ? "#555b66" : z.role === "fx" ? "#ffb020" : z.role === "show" ? "#ff6fae" : ZONE_TONES[i % ZONE_TONES.length]!);

/** Persistent on-screen keyboard: the same engine as a physical keyboard. Shows sounding notes, the followed key's scale and the split zones. */
export function KeyboardDock() {
  const { performanceKeys: pk, zones, musicalContext: mc } = useApp();
  const [lay, store] = usePkLayout();
  const snap = useSyncExternalStore((cb) => pk.subscribe(cb), () => pk.getSnapshot());
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const id = setInterval(tick, 400); return () => clearInterval(id); }, []);
  const down = useRef(new Set<string>());
  const count = lay.keyCount; const low = LOW[count] ?? 48;

  useEffect(() => {
    if (!lay.computerKeys) return;
    const map = (k: string) => { const i = COMPUTER_KEYS.indexOf(k.toLowerCase()); return i < 0 ? null : low + 12 + i; };
    const kd = (e: KeyboardEvent) => { if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || /input|textarea|select/i.test((e.target as HTMLElement)?.tagName ?? "")) return; const n = map(e.key); if (n !== null && !down.current.has(e.key)) { down.current.add(e.key); pk.virtualNote(true, n); } };
    const ku = (e: KeyboardEvent) => { const n = map(e.key); if (n !== null && down.current.delete(e.key)) pk.virtualNote(false, n); };
    window.addEventListener("keydown", kd); window.addEventListener("keyup", ku);
    const held = down.current;
    return () => { window.removeEventListener("keydown", kd); window.removeEventListener("keyup", ku); for (const k of held) { const n = map(k); if (n !== null) pk.virtualNote(false, n); } held.clear(); };
  }, [lay.computerKeys, low, pk]);

  const heldSet = new Set(snap.held.map((v) => v.outNote));
  const ctx = mc.get();
  const scale = ctx.key ? scalePitchClasses(ctx.key) : null;
  const rootPc = ctx.key ? ctx.key.root : -1;
  const zs = zones.current();
  const notes = Array.from({ length: count }, (_, i) => low + i);
  const whites = notes.filter((n) => !isBlackKey(n));
  const w = 100 / whites.length;
  const pos = (n: number) => whites.filter((x) => x < n).length;
  const hw = snap.devices.find((d) => d.origin === "hardware");
  const bend = pk.getParam("pk.bend") ?? 0.5; const mod = pk.getParam("pk.mod") ?? 0;

  const key = (n: number, black: boolean) => {
    const zi = zs.findIndex((z) => n >= z.lo && n <= z.hi); const zc = zoneColour(zs[zi], zi);
    const on = heldSet.has(n); const inKey = scale?.has(pc(n)) ?? false; const isRoot = pc(n) === rootPc && scale !== null;
    const style: React.CSSProperties = { left: `${pos(n) * w - (black ? w * 0.3 : 0)}%`, width: `${black ? w * 0.6 : w}%`, ...(zc ? { ["--zone" as string]: zc } : {}) };
    return (
      <button key={n} className={`pkx-key ${black ? "blk" : "wht"} ${on ? "on" : ""} ${inKey ? "inkey" : ""} ${isRoot ? "root" : ""} ${zc ? "zoned" : ""}`} style={style}
        aria-label={`${noteName(n)}${on ? " (sounding)" : ""}${isRoot ? " (key root)" : inKey ? " (in key)" : ""}`} aria-pressed={on}
        onPointerDown={(e) => { try { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* synthetic pointer */ } pk.virtualNote(true, n); }}
        onPointerUp={() => pk.virtualNote(false, n)} onPointerCancel={() => pk.virtualNote(false, n)} onLostPointerCapture={() => pk.virtualNote(false, n)}>
        {n % 12 === 0 ? <span>{noteName(n)}</span> : null}
      </button>
    );
  };

  return (
    <div className="pkx-dock" style={{ height: lay.keysH }}>
      <div className="pkx-dock-side">
        <div className="pkx-wheels">
          <Wheel label="Pitch" title="Pitch bend (springs back to centre)" value={bend} centre onChange={(v) => pk.setParam("pk.bend", v)} onRelease={() => pk.setParam("pk.bend", 0.5)} />
          <Wheel label="Mod" title="Modulation / expression macro" value={mod} onChange={(v) => pk.setParam("pk.mod", v)} />
        </div>
        <div className="pkx-octave" aria-label="Octave">
          <small>OCTAVE</small>
          <div><button aria-label="Octave down" disabled={!hw} onClick={() => hw && pk.setOctave(hw.id, hw.octave - 1)}>−</button><b>{hw ? (hw.octave >= 0 ? "+" : "") + hw.octave : "—"}</b><button aria-label="Octave up" disabled={!hw} onClick={() => hw && pk.setOctave(hw.id, hw.octave + 1)}>+</button></div>
        </div>
        <label className="pkx-ck" title="Play with the computer keyboard: A W S E D F T G Y H U J K O L P (opt-in so typing elsewhere is never hijacked)"><input type="checkbox" checked={lay.computerKeys} onChange={(e) => store.patch({ computerKeys: e.target.checked })} /> Computer keys</label>
        <select value={count} onChange={(e) => store.patch({ keyCount: Number(e.target.value) as 25 | 37 | 49 | 61 })} aria-label="Keys shown">{[25, 37, 49, 61].map((k) => <option key={k} value={k}>{k} keys</option>)}</select>
      </div>
      <div className="pkx-keycol"><div className="pkx-keys" role="group" aria-label="On-screen keyboard">
        {whites.map((n) => key(n, false))}
        {notes.filter(isBlackKey).map((n) => key(n, true))}
      </div>
      <div className="pkx-dock-legend" aria-hidden="true"><i className="k root" /> key root <i className="k inkey" /> in key <i className="k on" /> sounding{zs.length > 0 && <> · zones: {zs.map((z, i) => <span key={z.id + i} style={{ color: zoneColour(z, i) ?? undefined }}>■ {z.name}</span>)}</>}</div></div>
    </div>
  );
}

/** Vertical wheel 0..1. Pointer drag or arrow keys; a centred wheel springs back on release. */
function Wheel({ label, title, value, centre, onChange, onRelease }: { label: string; title: string; value: number; centre?: boolean; onChange: (v: number) => void; onRelease?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const set = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); onChange(Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height))); };
  return (
    <div className="pkx-wheel" title={title}>
      <div ref={ref} className="track" role="slider" tabIndex={0} aria-label={label} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}
        onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); set(e); }} onPointerMove={(e) => { if (e.buttons) set(e); }}
        onPointerUp={() => onRelease?.()} onPointerCancel={() => onRelease?.()}
        onKeyDown={(e) => { const d = e.shiftKey ? 0.1 : 0.04; if (e.key === "ArrowUp") { onChange(Math.min(1, value + d)); e.preventDefault(); } else if (e.key === "ArrowDown") { onChange(Math.max(0, value - d)); e.preventDefault(); } else if (e.key === "Home" || e.key === "Escape") { onChange(centre ? 0.5 : 0); e.preventDefault(); } }}
        onKeyUp={(e) => { if (centre && (e.key === "ArrowUp" || e.key === "ArrowDown")) onRelease?.(); }}>
        {centre && <i className="mid" />}<b className="grip" style={{ bottom: `calc(${value * 100}% - 7px)` }} />
      </div>
      <span>{label}</span>
    </div>
  );
}
