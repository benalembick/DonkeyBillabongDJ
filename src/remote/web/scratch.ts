/**
 * On-screen scratch session for one deck (used by the scrolling waveform and the platter).
 * Finger movement is converted to track seconds by the caller; this batches it (about 30 messages a second), keeps the host's
 * watchdog alive while the finger rests, and always ends the session. The host is the authority: it refuses Auto DJ's decks,
 * allows one device per deck, and ends the scratch itself if this page disappears.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { RemoteDeck } from "../protocol";
import { useCan, useClient, usePrefs } from "./ui";

export interface ScratchNote { text: string; unlock?: boolean }

export function useScratch(d: RemoteDeck) {
  const c = useClient();
  const can = useCan("decks");
  const [prefs, setPrefs] = usePrefs();
  const [note, setNote] = useState<ScratchNote | null>(null);
  const run = useRef<{ acc: number; sent: number; timer: ReturnType<typeof setInterval> } | null>(null);
  const idx = useRef(d.index); idx.current = d.index;
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 4500); return () => clearTimeout(t); }, [note]);

  const end = useCallback(() => {
    const r = run.current; if (!r) return;
    run.current = null; clearInterval(r.timer);
    if (r.acc) void c.scratch(idx.current, "move", Math.max(-2, Math.min(2, r.acc)));
    void c.scratch(idx.current, "end");
  }, [c]);
  useEffect(() => end, [end]);
  useEffect(() => { const h = () => { if (document.hidden) end(); }; document.addEventListener("visibilitychange", h); return () => document.removeEventListener("visibilitychange", h); }, [end]);

  /** Starts a session if allowed; otherwise explains why on screen and returns false. */
  const begin = (): boolean => {
    if (run.current) return true;
    if (!can) { setNote({ text: "This device cannot control decks" }); return false; }
    if (d.status !== "ready" || !(d.duration > 0)) { setNote({ text: "Load a track first" }); return false; }
    if (d.autoOwned) { setNote({ text: `Auto DJ is controlling deck ${d.letter}. Pause Auto DJ to scratch.` }); return false; }
    if (d.playing && prefs.seekLock) { setNote({ text: `Deck ${d.letter} is playing. Scratching is locked.`, unlock: true }); return false; }
    const r = { acc: 0, sent: performance.now(), timer: setInterval(() => {
      const cur = run.current; if (!cur) return;
      const step = Math.max(-2, Math.min(2, cur.acc));
      if (step !== 0 || performance.now() - cur.sent > 1000) { cur.acc -= step; cur.sent = performance.now(); void c.scratch(idx.current, "move", step); }
    }, 33) };
    run.current = r;
    void c.scratch(idx.current, "begin").then((res) => { if (!res.ok && run.current === r) { clearInterval(r.timer); run.current = null; setNote({ text: res.reason ?? "The host did not allow the scratch" }); } });
    return true;
  };
  /** Track seconds moved since the last call (negative = backwards). */
  const add = (seconds: number): void => { if (run.current && Number.isFinite(seconds)) run.current.acc += seconds; };
  return { begin, add, end, note, active: () => run.current !== null, unlock: () => { setPrefs({ seekLock: false }); setNote(null); } };
}
