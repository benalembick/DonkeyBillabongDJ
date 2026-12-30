import { useEffect, useReducer, useSyncExternalStore } from "react";
import { useApp } from "../context";
import type { FollowMode } from "../../performance-keys/music/context";
import { toCamelot } from "../../performance-keys/music/theory";
import { useInterval } from "./widgets";

/** The persistent musical-context bar: what the performer is following, the clock, connected devices, the active session and Panic. All values come from the existing services. */
export function ContextBar() {
  const { musicalContext: mc, performanceKeys: pk, controllers, sessions, rhythm } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const off = sessions.on(() => tick()); return off; }, [sessions]);
  useInterval(250);
  const snap = useSyncExternalStore((cb) => pk.subscribe(cb), () => pk.getSnapshot());
  const ports = useSyncExternalStore((cb) => controllers.on("controllers", cb), () => controllers.getControllers());
  const c = mc.tick(); const f = mc.getFollow(); const decks = mc.availableDecks();
  const followValue = f.kind === "deck" ? `deck:${f.deck}` : f.kind;
  const setFollow = (v: string) => { const m: FollowMode = v.startsWith("deck:") ? { kind: "deck", deck: Number(v.slice(5)) } : ({ kind: v } as FollowMode); mc.setFollow(m); };
  const beat = rhythm.beatInBar();
  const active = sessions.activeId() ? sessions.get(sessions.activeId()!)?.name : null;
  const connected = ports.filter((p) => p.connected);
  const keyText = c.key ? `${c.keyLabel}` : "—";
  const conf = c.originalConfidence !== null ? `${Math.round(c.originalConfidence * 100)}%` : c.certainty === "unknown" ? "unknown" : c.certainty;
  return (
    <div className="pkx-ctx" role="region" aria-label="Musical context">
      <span className="pkx-ctx-follow" title={c.following}><small>FOLLOWING</small> <b>{c.following}</b></span>
      <span className="pkx-ctx-i"><small>EFFECTIVE KEY</small> <b>{keyText}</b>{c.key && <em> ({toCamelot(c.key)})</em>}</span>
      <span className="pkx-ctx-i" title={c.origin === "none" ? "No key information" : `Key source: ${c.origin}`}><small>CONFIDENCE</small> <b>{conf}</b></span>
      <span className="pkx-ctx-i"><small>TEMPO</small> <b>{c.bpm ? `${c.bpm.toFixed(1)} BPM` : "—"}</b></span>
      <span className="pkx-ctx-i" aria-label={beat ? `Beat ${beat} of 4` : "No beat clock"}><small>BEAT</small><span className="pkx-beats">{[1, 2, 3, 4].map((b) => <i key={b} className={`pkx-beat ${beat === b ? "on" : ""}`}>{b}</i>)}</span></span>
      <span className="pkx-ctx-i"><small>KEY SOURCE</small>
        <select value={followValue} onChange={(e) => setFollow(e.target.value)} aria-label="Which music to follow">
          <option value="master">Follow Master</option>
          {decks.map((d) => <option key={d} value={`deck:${d}`}>Deck {String.fromCharCode(65 + d)}</option>)}
          <option value="manual">Manual</option><option value="free">Free</option>
        </select></span>
      <span className="pkx-grow" />
      <span className="pkx-ctx-i pkx-devs"><small>DEVICES</small>{connected.length ? connected.map((p) => <b key={p.portName} className="pkx-chip ok" title={p.driverName ?? p.mappingName ?? "connected"}>● {p.portName}</b>) : <b className="pkx-chip">none connected</b>}</span>
      <span className="pkx-ctx-i"><small>SESSION</small> <b>{active ?? "none"}</b></span>
      <button className="pkx-panic" onClick={() => pk.panic()} title="Release every note and held action started by Performance Keys. Decks and other controllers are not affected.">PANIC</button>
      {snap.loadIssues.map((m, i) => <span key={i} className="pkx-chip warn" role="alert">⚠ {m}</span>)}
    </div>
  );
}
