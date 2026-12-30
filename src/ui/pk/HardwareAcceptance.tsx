import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { useApp } from "../context";
import { SECTIONS, STEPS, evaluate, loadStored, saveStored, summarise, toMarkdown, type DiagInput, type DiagReading, type Stored, type Verdict } from "../../performance-keys/acceptance/steps";
import { popouts, readScreens } from "./popout";
import { usePkLayout } from "./layout";

declare const __APP_VERSION__: string;
const ICON: Record<DiagReading["status"], string> = { ok: "✔", warn: "⚠", missing: "✖", info: "ℹ" };

/**
 * Hardware Acceptance workspace (WP19). Guided tests for the real equipment, with automatic readings captured beside each one and a
 * Pass / Fail / Notes record per step. Automatic readings never tick a physical or listening step: only a person's Pass counts.
 */
export function HardwareAcceptance() {
  const app = useApp(); const { performanceKeys: pk, controllers, performanceSound: snd, keysAudio, show, lighting, lightingPerformance: lp, published } = app;
  const [stored, setStored] = useState<Stored>(() => loadStored()); const [, tick] = useReducer((x: number) => x + 1, 0);
  const snap = useSyncExternalStore((cb) => pk.subscribe(cb), () => pk.getSnapshot());
  const ports = useSyncExternalStore((cb) => controllers.on("controllers", cb), () => controllers.getControllers());
  const [screens, setScreens] = useState<DiagInput["screens"]>(null); const [msg, setMsg] = useState(""); const [open, setOpen] = useState<string | null>(null); const [pend, setPend] = useState(false);
  const [lay, store] = usePkLayout(); const popBusy = useRef(false);
  useEffect(() => { const t = setInterval(tick, 1500); return () => clearInterval(t); }, []);
  const persist = (n: Stored) => { setStored(n); saveStored(n); };

  const input = (): DiagInput => {
    const st = snd.getStatus(); void tick;
    return {
      ports: ports.map((p) => ({ name: p.portName, connected: p.connected, driverId: p.driverId, mappingName: p.mappingName })),
      keyboards: snap.devices.filter((d) => d.origin === "hardware").map((d) => ({ name: d.name, connected: d.connected, profileId: d.profileId })),
      audio: { state: st.state, sampleRate: st.sampleRate, baseLatencyMs: st.baseLatencyMs, outputLatencyMs: st.outputLatencyMs },
      loopback: snd.lastLoopback ?? stored.loopback, liveStretch: snd.liveStretch, recordingAvailable: keysAudio.available() === null, screens, popout: stored.popout,
      fixtures: lp.fixtures().length, armed: lighting.isArmed(), showControl: show.isEnabled(), published: published.list().length,
    };
  };
  const readings = useMemo(() => evaluate(input()), [ports, snap, screens, stored, stored.popout, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const byId = new Map(readings.map((r) => [r.id, r]));

  const runDiag = async () => {
    try { await snd.prepare(); } catch { /* reported by the audio reading */ }
    const sc = await readScreens(); const s2 = { count: sc.screens.length, extended: sc.extended, note: sc.note }; setScreens(s2);
    const r = evaluate({ ...input(), screens: s2 }); persist({ ...stored, loopback: snd.lastLoopback ?? stored.loopback, diag: { at: Date.now(), readings: r } });
    setMsg(`Captured ${r.length} readings.`);
  };
  /** Opens a throw-away panel window, checks it rendered and shares state, closes it. Runs on a click so the browser allows the window. */
  const testPopout = () => {
    if (popBusy.current) return; popBusy.current = true; setPend(true);
    const id = "accept-test"; const err = popouts.open(id, "Pop-out test", undefined, store);
    const done = (ok: boolean, detail: string) => { popouts.close(id); popBusy.current = false; setPend(false); persist({ ...stored, popout: { ok, detail, at: Date.now() } }); };
    if (err) { done(false, err); return; }
    setTimeout(() => {
      try {
        const w = popouts.get(id); const root = w?.document.getElementById("pkx-pop-root"); if (!w || !root) { done(false, "The window did not open or was closed at once."); return; }
        root.textContent = "pop-out test"; const text = w.document.body.innerText.includes("pop-out test"); const styled = w.document.styleSheets.length > 0 || w.document.head.querySelectorAll("style,link").length > 0;
        const before = lay.tab; // state sharing: the pop-out sees the same app object because it is the same renderer
        const same = (w as unknown as { opener?: Window }).opener === window;
        done(text && styled && same, `Window ${text ? "opened and drew content" : "opened but drew nothing"}; ${styled ? "styles copied" : "styles missing"}; ${same ? "same app (shared state)" : "not linked to the app"}; closed again (workspace ${before}).`);
      } catch (e) { done(false, `The test window failed: ${String(e).slice(0, 120)}`); }
    }, 700);
  };

  const set = (id: string, v: Partial<{ verdict: Verdict; notes: string }>) => { const cur = stored.results[id] ?? { verdict: "" as Verdict, notes: "", at: 0 }; persist({ ...stored, results: { ...stored.results, [id]: { ...cur, ...v, at: Date.now() } } }); };
  const sum = summarise(stored.results);
  const copy = async () => { const md = toMarkdown(stored, { appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "", when: new Date() }); try { await navigator.clipboard.writeText(md); setMsg("Report copied. Paste it into a message or a file."); } catch { setMsg("Could not copy automatically; use Save report."); } };
  const save = () => { const md = toMarkdown(stored, { appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "", when: new Date() }); const url = URL.createObjectURL(new Blob([md], { type: "text/markdown" })); const a = document.createElement("a"); a.href = url; a.download = "performance-keys-acceptance.md"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 4000); };
  const clear = () => { if (stored.results && Object.keys(stored.results).length === 0) return; persist({ ...stored, results: {} }); setMsg("All results cleared."); };

  return (
    <div className="pkx-accept" aria-label="Hardware acceptance">
      <div className="pkx-row"><b>{sum.pass} passed · {sum.fail} failed · {sum.skip} skipped · {sum.open} not done</b> <span className="hint">of {sum.total} tests</span>
        <button onClick={() => void runDiag()} title="Reads connected devices, audio, latency, recording, screens and lighting and saves the readings">Run diagnostics</button>
        <button onClick={testPopout} disabled={pend} title="Opens a small window, checks it, and closes it">{pend ? "Testing…" : "Test pop-out window now"}</button>
        <button onClick={() => void copy()}>Copy report</button><button onClick={save}>Save report…</button><button onClick={clear}>Clear results</button></div>
      <p className="hint">Work down the list with your equipment connected. The ✔ ⚠ ✖ readings come from the app itself and show what it can see; they never pass a test for you. Mark Pass or Fail after you have tried it, and add a note about anything odd. Lighting is never armed by this page.</p>
      {msg && <p role="status" className="hint">{msg}</p>}
      <div className="pkx-accept-diag">{readings.map((r) => <span key={r.id} className={`pkx-diag ${r.status}`} title={r.detail}>{ICON[r.status]} {r.label}</span>)}</div>
      {SECTIONS.map((sec) => {
        const steps = STEPS.filter((s) => s.section === sec.id); const done = steps.filter((s) => stored.results[s.id]?.verdict === "pass").length;
        return (
          <details key={sec.id} className="pkx-accept-sec" open={open === sec.id} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setOpen((p) => (o ? sec.id : p === sec.id ? null : p)); }}>
            <summary><b>{sec.title}</b> <span className="hint">{done}/{steps.length}</span></summary>
            {steps.map((st) => {
              const r = stored.results[st.id]; const diag = (st.diag ?? []).map((d) => byId.get(d)).filter((x): x is DiagReading => !!x);
              return (
                <div key={st.id} className={`pkx-accept-step ${r?.verdict ?? ""}`}>
                  <div><b>{st.title}</b> <small className="hint">{st.kind === "listening" ? "listen" : st.kind === "physical" ? "hardware" : "automatic"}</small></div>
                  <div><b>Do:</b> {st.how}</div><div><b>Expect:</b> {st.expect}</div>
                  {diag.length > 0 && <div className="pkx-accept-diag">{diag.map((d) => <span key={d.id} className={`pkx-diag ${d.status}`}>{ICON[d.status]} {d.label}: {d.detail}</span>)}</div>}
                  <div className="pkx-row">
                    {(["pass", "fail", "skip"] as const).map((v) => <button key={v} aria-pressed={r?.verdict === v} className={r?.verdict === v ? `on ${v}` : ""} onClick={() => set(st.id, { verdict: r?.verdict === v ? "" : v })}>{v === "pass" ? "Pass" : v === "fail" ? "Fail" : "Skip"}</button>)}
                    <input className="pkx-accept-notes" placeholder="Notes" aria-label={`Notes for ${st.title}`} value={r?.notes ?? ""} onChange={(e) => set(st.id, { notes: e.target.value })} />
                  </div>
                </div>);
            })}
          </details>);
      })}
    </div>
  );
}
