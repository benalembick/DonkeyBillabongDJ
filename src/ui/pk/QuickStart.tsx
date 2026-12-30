import { useEffect, useReducer, useState, useSyncExternalStore } from "react";
import { useApp } from "../context";
import { usePkLayout, type PkTab } from "./layout";

const KEY = "dbdj.pk.quickstart.dismissed";
export const quickStartHidden = (): boolean => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
export function setQuickStartHidden(v: boolean): void { try { if (v) localStorage.setItem(KEY, "1"); else localStorage.removeItem(KEY); } catch { /* ok */ } window.dispatchEvent(new Event("pkx-quickstart")); }

/**
 * First-run guidance on the Live workspace: four short steps, each showing its own live state (is a keyboard found, is the sound ready)
 * and a button to the right place. Dismiss it once you know your way round; Settings brings it back.
 */
export function QuickStart() {
  const { performanceKeys: pk, performanceSound: snd } = useApp(); const [, store] = usePkLayout();
  const snap = useSyncExternalStore((cb) => pk.subscribe(cb), () => pk.getSnapshot());
  const [hidden, setHidden] = useState(quickStartHidden); const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const f = () => setHidden(quickStartHidden()); window.addEventListener("pkx-quickstart", f); const t = setInterval(tick, 1500); return () => { window.removeEventListener("pkx-quickstart", f); clearInterval(t); }; }, []);
  if (hidden) return null;
  const kb = snap.devices.find((d) => d.origin === "hardware" && d.connected); const ready = snd.getStatus().state === "ready";
  const go = (t: PkTab) => store.patch({ tab: t });
  return (
    <section className="pkx-quick" aria-label="Quick start">
      <div className="pkx-row"><b>Quick start</b><span className="hint">Four steps to your first sound. Nothing plays or changes lights until you press a key.</span><span className="pkx-grow" /><button onClick={() => setQuickStartHidden(true)} title="Hide this; Settings → Workspace shows it again">Got it, hide</button></div>
      <ol>
        <li><b>Connect your keyboard.</b> {kb ? <span className="ok">✔ {kb.name} found.</span> : <span className="hint">None found yet. Plug it in by USB, or click the on-screen keyboard at the bottom.</span>}</li>
        <li><b>Play a note.</b> {ready ? <span className="ok">✔ Sound is ready.</span> : <span className="hint">The sound starts with your first note or click.</span>} <button onClick={() => go("instruments")} title="Choose and shape the sound">Pick a sound</button></li>
        <li><b>Keep it in key.</b> Smart Play makes every key fit the track that is playing. <button onClick={() => go("smart")}>Open Smart Play</button></li>
        <li><b>Add rhythm, then save it.</b> Drums and patterns follow the deck tempo; a Session brings the whole setup back in one press. <button onClick={() => go("rhythm")}>Open Rhythm</button> <button onClick={() => go("sessions")}>Open Sessions</button></li>
      </ol>
      <div className="hint">Something not working? <button onClick={() => go("settings")}>Settings → Hardware acceptance</button> checks your equipment step by step. The red <b>Panic</b> button lets go of every note.</div>
    </section>
  );
}
