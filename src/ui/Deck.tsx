/**
 * Deck panel (presentation only; all state lives in the DJ engine).
 *  - "full": header, overview, hot-cue pads, transport, loop section, jog display, tempo fader.
 *  - "compact": header, overview, one row of transport/pads/tempo (Classic layout).
 */
import { useEffect, useRef, useState } from "react";
import { deckLetter, STEM_LABELS, STEM_NAMES } from "../core/actions";
import { LOOP_SIZES, cueSourceFor, withCueSource } from "../core/engine/DJEngine";
import { gridReliable } from "../preparation/beatGrid";
import { tempoGapOnly, tempoLeadInTarget } from "../autodj/transition";
import { useApp, useEngineState, useSend } from "./context";
import { formatTime, useAnimationFrame } from "./hooks";
import { HOTCUE_COLORS, STEM_COLORS, useLayout } from "./layout";
import { OverviewWaveform } from "./Waveforms";
import { ArtTile } from "./ArtTile";
import { EMBEDDED_CUE_FORMATS, fileExtension } from "../library/embeddedCues";
import { useAutoDJ } from "./PlaylistPanel";
import { BeatGridEditor } from "./BeatGridEditor";
import { toggleGridEditor, useGridEditorDeck } from "./gridEditorStore";
import { gridStatus } from "../preparation/beatGrid";
import { DeckStatusChips, DensityButtons, HardwareTag, useDeckFrameClass } from "./FourDeck";

const RANGE_LABEL: Record<string, string> = { "0.06": "±6", "0.1": "±10", "0.16": "±16", "1": "WIDE" };
const SOURCE_LABEL: Record<string, string> = { "apple-music": "APPLE MUSIC" };

/** Press/release button for momentary actions (CUE, hot cues). */
function HoldButton(props: { action: string; className?: string; children: React.ReactNode; title?: string; style?: React.CSSProperties }) {
  const send = useSend();
  return (
    <button
      className={props.className}
      title={props.title}
      style={props.style}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        send(props.action, 1);
      }}
      onPointerUp={() => send(props.action, 0)}
      onPointerCancel={() => send(props.action, 0)}
    >
      {props.children}
    </button>
  );
}

function Clock({ deck, big }: { deck: number; big?: boolean }) {
  const { engine } = useApp();
  const remain = useRef<HTMLSpanElement>(null);
  const elapsed = useRef<HTMLSpanElement>(null);
  useAnimationFrame(() => {
    const d = engine.getState().decks[deck];
    const pos = engine.getPosition(deck);
    if (remain.current) remain.current.textContent = "-" + formatTime((d?.duration ?? 0) - pos);
    if (elapsed.current) elapsed.current.textContent = formatTime(pos);
  });
  return (
    <div className={`clock ${big ? "big" : ""}`}>
      <span ref={remain} className="remain">-00:00.0</span>
      <span ref={elapsed} className="elapsed">00:00.0</span>
    </div>
  );
}

/** Mouse-wheel notches in an event (trackpads give fractions); preventDefault needs a non-passive listener. */
function useWheelNotches(ref: React.RefObject<HTMLElement | null>, onNotches: (notches: number, e: WheelEvent) => void) {
  const cb = useRef(onNotches);
  cb.current = onNotches;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY || e.deltaX; // Shift+wheel scrolls horizontally in Chromium
      const notches = -delta / (e.deltaMode === 1 ? 3 : e.deltaMode === 2 ? 0.1 : 100);
      if (notches) cb.current(notches, e);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [ref]);
}

/** Ring ticks per wheel notch on the on-screen jog — the same as one A/D/J/L key press. */
const WHEEL_JOG_TICKS = 8;

/**
 * Jog display: rotates with the track (33⅓ rpm), shows BPM, pitch and touch state.
 * Without a controller it is also a jog wheel: dragging round it or scrolling over it sends
 * ring ticks (nudge while playing, fine positioning while paused) — never touch/scratch.
 */
function JogDisplay({ deck, size }: { deck: number; size: number }) {
  const { engine } = useApp();
  const send = useSend();
  const root = useRef<HTMLDivElement>(null);
  const needle = useRef<SVGLineElement>(null);
  const artRef = useRef<HTMLDivElement>(null);
  const bpmRef = useRef<HTMLSpanElement>(null);
  const lastAngle = useRef<number | null>(null);
  const engineState = useEngineState();
  const d = engineState.decks[deck];
  // Track artwork as the record label (Settings → Controllers / Jog); hidden if it fails to load.
  const { jogArtwork, liteGraphics } = useLayout();
  const [artFailed, setArtFailed] = useState<string | null>(null);
  const artUrl = jogArtwork && !liteGraphics && d.track?.artworkUrl && artFailed !== d.track.artworkUrl ? d.track.artworkUrl : null;
  const auto = useAutoDJ();
  // Same checks AutoDJ.tick() itself uses, just to show a subtle "why is my tempo fader
  // moving" hint — recomputed on render (cheap), not on every animation frame.
  const leadInLive =
    auto.status === "ACTIVE" &&
    auto.settings.tempoLeadIn &&
    (deck === auto.deck || deck === 1 - auto.deck) &&
    engineState.tempoLeadInActive[deck] &&
    tempoGapOnly(engineState.decks[auto.deck], engineState.decks[1 - auto.deck], auto.settings) &&
    tempoLeadInTarget(engineState.decks[auto.deck], engineState.decks[1 - auto.deck]).feasible;
  const ring = `deck${deck + 1}.jog.ring`;
  useWheelNotches(root, (n) => send(ring, n * WHEEL_JOG_TICKS));
  /** Pointer angle in degrees (clockwise from 12 o'clock), or null too close to the centre to be stable. */
  const angleOf = (e: React.PointerEvent) => {
    const r = root.current!.getBoundingClientRect();
    const x = e.clientX - (r.left + r.width / 2);
    const y = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(x, y) < r.width * 0.12) return null;
    return (Math.atan2(x, -y) * 180) / Math.PI;
  };
  useAnimationFrame(() => {
    const pos = engine.getPosition(deck);
    const deg = ((pos / 1.8) * 360) % 360;
    needle.current?.setAttribute("transform", `rotate(${deg} 50 50)`);
    if (artRef.current) artRef.current.style.transform = `rotate(${deg}deg)`;
    const bpm = engine.getBpm(deck);
    if (bpmRef.current) bpmRef.current.textContent = bpm ? bpm.toFixed(2) : "—";
  });
  const pct = (d.rate - 1) * 100;
  return (
    <div
      ref={root}
      data-train={`jog-${deckLetter(deck)}`}
      className={`jog ${d.jogTouched ? "touched" : ""} ${d.playing ? "playing" : ""} ${d.loopOutAdjust ? "loop-adjust" : ""}${artUrl ? " has-art" : ""}`}
      style={size ? { width: size, height: size } : undefined}
      title={
        d.loopOutAdjust
          ? "Adjusting loop out — turn to move the loop's end"
          : `Drag round or scroll to nudge (playing) or fine-position (paused). Jog ticks: ${engine.getJogTicks(deck)}`
      }
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        lastAngle.current = angleOf(e);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const a = angleOf(e);
        const prev = lastAngle.current;
        lastAngle.current = a;
        if (a === null || prev === null) return;
        const deg = ((a - prev + 540) % 360) - 180; // shortest way round
        if (deg) send(ring, (deg / 360) * engine.getSettings().jog.ticksPerRevolution);
      }}
      onPointerUp={() => (lastAngle.current = null)}
      onPointerCancel={() => (lastAngle.current = null)}
    >
      {artUrl && (
        <div ref={artRef} className="jog-art" aria-hidden="true">
          <img src={artUrl} alt="" draggable={false} onError={() => setArtFailed(artUrl)} />
        </div>
      )}
      <svg viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="46" className="jog-ring" />
        <circle cx="50" cy="50" r="40" className="jog-inner" />
        <line ref={needle} x1="50" y1="5" x2="50" y2="15" className="jog-needle" />
      </svg>
      <div className="jog-text">
        <span className="label">BPM</span>
        <span ref={bpmRef} className="jog-bpm">—</span>
        <span className="jog-pct">
          {pct >= 0 ? "+" : ""}
          {pct.toFixed(1)}% <small>{RANGE_LABEL[String(d.tempoRange)]}</small>
        </span>
        {d.scratching && <span className="jog-state">SCRATCH</span>}
        {d.loopOutAdjust && <span className="jog-state loop-adjust">ADJ LOOP OUT</span>}
        {leadInLive && <span className="jog-state lead-in" title="Auto DJ is nudging this deck's tempo toward the next track so Beat Mix can work — move the tempo fader to take over">TEMPO LEAD-IN</span>}
      </div>
    </div>
  );
}

/** Tempo slider travel per wheel notch: 0.002 = 0.04% of pitch at ±10 (≈0.05 BPM at 128). */
const TEMPO_WHEEL_STEP = 0.002;
const TEMPO_WHEEL_FINE = 0.0005;
/** Just outside the engine's centre detent (|bipolar| < 0.005 → 0.0025 slider units). */
const TEMPO_DETENT = 0.0026;

function TempoFader({ deck, vertical }: { deck: number; vertical: boolean }) {
  const { engine } = useApp();
  const send = useSend();
  const d = useEngineState().decks[deck];
  const p = `deck${deck + 1}`;
  const sliderValue = (tempo: number) => 0.5 + (tempo / 2) * (engine.getSettings().tempoDownIsFaster ? 1 : -1);
  const value = sliderValue(d.tempo);
  const fader = useRef<HTMLInputElement>(null);
  // Fine control with the mouse wheel: scrolling moves the handle the same way; Shift = finer.
  useWheelNotches(fader, (n, e) => {
    const cur = sliderValue(engine.getState().decks[deck].tempo);
    let next = Math.min(1, Math.max(0, cur + n * (e.shiftKey ? TEMPO_WHEEL_FINE : TEMPO_WHEEL_STEP)));
    // Inside the engine's centre detent: step out of it going away from 0%, land on 0% coming back.
    if (Math.abs(next - 0.5) < TEMPO_DETENT && next !== 0.5) {
      next = Math.abs(next - 0.5) > Math.abs(cur - 0.5) || cur === 0.5 ? 0.5 + Math.sign(next - 0.5) * TEMPO_DETENT : 0.5;
    }
    send(`${p}.tempo`, next);
  });
  return (
    <div className={`tempo ${vertical ? "vertical" : ""}`} data-train={`tempo-${deckLetter(deck)}`}>
      <button className="tiny" onClick={() => send(`${p}.tempo.range`)} title="Pitch range">
        {RANGE_LABEL[String(d.tempoRange)]}
      </button>
      <input
        ref={fader}
        type="range"
        min={0}
        max={1}
        step={0.0005}
        value={value}
        className={vertical ? "vfader tempo-fader" : "tempo-fader"}
        onChange={(e) => send(`${p}.tempo`, Number(e.target.value))}
        onDoubleClick={() => send(`${p}.tempo.reset`)}
        title="Tempo (scroll for fine steps, Shift+scroll finer; double-click to reset)"
      />
      <button className="tiny" onClick={() => send(`${p}.tempo.reset`)} title="Reset tempo to the track's own BPM (0%)">
        ⟲0%
      </button>
    </div>
  );
}

/** Switches whether hot cue pads (and edits to them) use this app's suggested cues or the track's own embedded file tag. */
function CueSourceToggle({ deck }: { deck: number }) {
  const app = useApp();
  const d = useEngineState().decks[deck];
  const [busy, setBusy] = useState(false);
  const mode = cueSourceFor(app.engine.getSettings(), deck);
  const embeddedSupported = !!app.platform.embeddedCues;
  const trackId = d.track?.trackId;
  const format = d.track ? fileExtension(d.track.ref, d.track.source) : null;
  const formatSupported = !!format && EMBEDDED_CUE_FORMATS.has(format);
  const suggestedCount = trackId ? (app.preparation.get(trackId)?.cues.filter((c) => c.type === "hotcue").length ?? 0) : 0;
  const pushToFile = () => {
    if (!trackId || !d.track) return;
    const what = suggestedCount ? `${suggestedCount} suggested hot cue${suggestedCount === 1 ? "" : "s"}` : "no suggested hot cues (this clears the file's embedded cues)";
    if (!window.confirm(`Save ${what} into "${d.track.title}"?\n\nThis overwrites any hot cues already embedded in that file.`)) return;
    void app.saveSuggestedCuesToEmbedded(deck);
  };
  const regenerate = async () => {
    if (!d.track) return;
    if (!window.confirm(`Regenerate suggested hot cues for "${d.track.title}" from a fresh analysis?\n\nAny cue you placed or edited by hand is kept; only auto-suggested ones are replaced.`)) return;
    setBusy(true);
    try { await app.regenerateSuggestedCues(deck); } finally { setBusy(false); }
  };
  return (
    <div className="cue-source-toggle" title="Where hot cue pads come from, and where edits to them are saved">
      <button className={mode === "suggested" ? "active" : ""} onClick={() => app.saveEngineSettings({ cueSource: withCueSource(app.engine.getSettings(), deck, "suggested") })}>
        Suggested
      </button>
      <button
        className={mode === "embedded" ? "active" : ""}
        disabled={!embeddedSupported}
        title={embeddedSupported ? "The track's own file tag (MP3, WAV)" : "Desktop app only"}
        onClick={() => app.saveEngineSettings({ cueSource: withCueSource(app.engine.getSettings(), deck, "embedded") })}
      >
        Embedded
      </button>
      {d.status === "ready" && (
        <button className="cue-regenerate" disabled={busy} title="Regenerate suggested hot cues from a fresh analysis (keeps any hand-placed cues)" onClick={() => void regenerate()}>
          {busy ? "…" : "↻"}
        </button>
      )}
      {embeddedSupported && d.status === "ready" && (
        <button
          className="cue-push-to-mp3"
          disabled={!formatSupported}
          title={formatSupported ? "Overwrite this file's embedded hot cues with the suggested ones" : `Embedded hot cues aren't supported for .${format ?? "this"} files (MP3, WAV only)`}
          onClick={pushToFile}
        >
          → File
        </button>
      )}
    </div>
  );
}

function Pads({ deck, columns }: { deck: number; columns: number }) {
  const send = useSend();
  const d = useEngineState().decks[deck];
  const p = `deck${deck + 1}`;
  return (
    <div className="pads" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {d.hotcues.map((hc, i) => (
        <div key={i} className="pad-wrap">
          <HoldButton
            action={`${p}.hotcue.${i + 1}`}
            className={`pad ${hc != null ? "set" : ""}`}
            style={hc != null ? { borderColor: HOTCUE_COLORS[i], background: `${HOTCUE_COLORS[i]}33` } : undefined}
            title={hc != null ? `Hot cue ${String.fromCharCode(65 + i)} @ ${formatTime(hc)}` : `Set hot cue ${String.fromCharCode(65 + i)}`}
          >
            {String.fromCharCode(65 + i)}
            {hc != null && <small>{formatTime(hc)}</small>}
          </HoldButton>
          {hc != null && (
            <button className="pad-clear" onClick={() => send(`${p}.hotcue.${i + 1}.clear`)} title="Delete hot cue">
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

const sizeLabel = (b: number) => (b < 1 ? `1/${Math.round(1 / b)}` : String(Math.round(b * 100) / 100));

/**
 * Loop controls: ‹ › pick the auto-loop size (or halve/double an active loop), AUTO sets a
 * beat-aligned loop of that size, IN/OUT make a manual loop, EXIT leaves it (RELOOP re-enters).
 * ◀ n ▶ beat-jump n beats (click n to change it: 1 → 32), SLIP makes loops / hot cue jumps temporary.
 */
function LoopSection({ deck }: { deck: number }) {
  const send = useSend();
  const { engine } = useApp();
  const d = useEngineState().decks[deck];
  const p = `deck${deck + 1}`;
  const [size, setSize] = useState(4);
  const lp = d.loop;
  const active = !!lp?.active;
  const shown = active && lp?.beats ? lp.beats : size;
  const step = (dir: 1 | -1) => {
    if (active) send(`${p}.loop.${dir > 0 ? "double" : "halve"}`);
    const i = LOOP_SIZES.indexOf(size as (typeof LOOP_SIZES)[number]);
    setSize(LOOP_SIZES[Math.max(0, Math.min(LOOP_SIZES.length - 1, i + dir))]);
  };
  const noGrid = d.status === "ready" && !d.beatGrid && !d.track?.bpm;
  const gridShaky = d.status === "ready" && !noGrid && !gridReliable(d.beatGrid);
  const jump = d.beatJumpSize;
  return (
    <div className={`loops ${active ? "looping" : ""}`} title={noGrid ? "No BPM yet — loops assume 120 BPM until analysis finishes" : "Beat-aligned loops"}>
      <div className="loop-size">
        <button className="tiny" onClick={() => step(-1)} title={active ? "Halve loop" : "Shorter"}>‹</button>
        <span>{active && !lp?.beats ? "MAN" : sizeLabel(shown)}</span>
        <button className="tiny" onClick={() => step(1)} title={active ? "Double loop" : "Longer"}>›</button>
      </div>
      <button className={`tiny ${active && lp?.beats === size ? "lit" : ""}`} onClick={() => send(`${p}.beatloop.${size}`)} disabled={d.status !== "ready"}>
        AUTO
      </button>
      <button className={`tiny ${d.loopIn != null ? "lit" : ""}`} onClick={() => send(`${p}.loop.in`)} disabled={d.status !== "ready"}>IN</button>
      <button
        className={`tiny ${d.loopOutAdjust ? "lit adjusting" : ""}`}
        onClick={() => send(`${p}.loop.out`)}
        disabled={d.status !== "ready" || (d.loopIn == null && !lp)}
        title={d.loopOutAdjust ? "Adjusting loop out — turn the jog wheel, press OUT again to finish" : active && d.loopIn == null ? "Press again to adjust the loop's end with the jog wheel" : "Set loop out"}
      >
        OUT
      </button>
      <button className={`tiny ${active ? "lit" : ""}`} onClick={() => send(`${p}.loop.exit`)} disabled={!lp}>
        {lp && !active ? "RELOOP" : "EXIT"}
      </button>
      <span className="beat-jump" role="group" aria-label="Beat jump" title={noGrid ? "No BPM yet — beat jump needs a beat grid" : gridShaky ? "Beat grid is estimated or unreliable — jumps may land off the beat (fix it in the Beat grid editor)" : "Beat jump: whole beats on the grid, keeping the phase"}>
        <button className="tiny" onClick={() => send(`${p}.beatjump.back`)} disabled={d.status !== "ready" || noGrid} aria-label={`Beat jump back ${jump} beats`}>◀</button>
        <button className={`tiny bj-size${gridShaky ? " shaky" : ""}`} onClick={() => engine.setBeatJumpSize(deck, jump >= 32 ? 1 : jump * 2)} aria-label={`Beat jump size ${jump} beats — click to change`}>{sizeLabel(jump)}</button>
        <button className="tiny" onClick={() => send(`${p}.beatjump.forward`)} disabled={d.status !== "ready" || noGrid} aria-label={`Beat jump forward ${jump} beats`}>▶</button>
      </span>
      <button
        className={`tiny ${d.slip ? "lit" : ""}${d.slipping ? " slipping" : ""}`}
        onClick={() => send(`${p}.slip`)}
        aria-pressed={d.slip}
        title={d.slipping ? "SLIP: running — the track returns to where it would be when the loop / roll / hot cue ends" : "SLIP: loops, hot cue jumps and scratches become temporary — the track carries on underneath"}
      >
        SLIP
      </button>
    </div>
  );
}

const STEM_STATUS: Record<string, string> = {
  off: "",
  waiting: "READY TO ANALYSE",
  loading: "LOADING STEMS…",
  analysing: "ANALYSING STEMS",
  ready: "STEMS READY",
  error: "STEMS ERROR",
  unavailable: "STEMS UNAVAILABLE",
};

/** Short, actionable reason shown in the strip (full text in the tooltip). */
function unavailableLabel(msg?: string): string {
  const m = msg ?? "";
  if (/install the separation model/i.test(m)) return "STEMS: INSTALL MODEL IN SETTINGS";
  if (/switched off/i.test(m)) return "STEMS OFF IN SETTINGS";
  if (/desktop app/i.test(m)) return "STEMS: DESKTOP APP ONLY";
  if (/Apple Silicon|Windows and macOS/i.test(m)) return "STEMS NOT SUPPORTED HERE";
  if (/source/i.test(m)) return "NO STEMS FOR THIS SOURCE";
  return "STEMS UNAVAILABLE";
}

/**
 * STEMS strip: on/off, then one control per stem (click = mute/unmute,
 * Shift+click or right-click = isolate, slider = stem volume). Separated audio
 * plays only where the worker has finished; elsewhere the deck plays the original.
 */
function StemStrip({ deck }: { deck: number }) {
  const send = useSend();
  const d = useEngineState().decks[deck];
  const p = `deck${deck + 1}`;
  const st = d.stems;
  if (!d.track) return null;
  const unavailable = st.status === "unavailable";
  const pct = Math.round(st.progress * 100);
  const label =
    st.status === "analysing" ? `ANALYSING STEMS… ${pct}%` : st.status === "loading" ? `LOADING STEMS… ${pct}%` : unavailable ? unavailableLabel(st.message) : STEM_STATUS[st.status];
  return (
    <div className={`stem-strip ${st.enabled ? "on" : ""} ${unavailable ? "disabled" : ""}`}>
      <button
        className={`tiny stems-btn ${st.enabled ? "lit" : ""}`}
        disabled={unavailable}
        onClick={() => send(`${p}.stems`)}
        title={unavailable ? st.message ?? "STEMS unavailable" : "STEMS on/off — the original track is always available"}
      >
        STEMS
      </button>
      {STEM_NAMES.map((s, k) => {
        const muted = st.muted[k] || st.volume[k] === 0;
        return (
          <div key={s} className={`stem ${muted ? "muted" : ""}`} style={{ "--stem": STEM_COLORS[s] } as React.CSSProperties}>
            <button
              className="stem-btn"
              disabled={unavailable}
              onClick={(e) => send(`${p}.stem.${s}.${e.shiftKey ? "isolate" : "toggle"}`)}
              onContextMenu={(e) => {
                e.preventDefault();
                send(`${p}.stem.${s}.isolate`);
              }}
              title={`${STEM_LABELS[s]}: click to mute/unmute, Shift+click or right-click to solo`}
            >
              {STEM_LABELS[s].slice(0, 3).toUpperCase()}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={st.volume[k]}
              disabled={unavailable}
              onChange={(e) => send(`${p}.stem.${s}.volume`, Number(e.target.value))}
              onDoubleClick={() => send(`${p}.stem.${s}.volume`, 1)}
              title={`${STEM_LABELS[s]} volume (double-click to reset)`}
            />
          </div>
        );
      })}
      <span className={`stem-status ${st.status}`} title={st.message}>
        {label}
        {(st.status === "analysing" || st.status === "loading") && (
          <span className="stem-progress">
            <span style={{ width: `${pct}%` }} />
          </span>
        )}
      </span>
    </div>
  );
}

function StateButtons({ deck }: { deck: number }) {
  const send = useSend();
  const s = useEngineState();
  const d = s.decks[deck];
  const isMaster = s.masterDeck === deck;
  const p = `deck${deck + 1}`;
  return (
    <div className="state-buttons">
      <button className={`tiny ${d.vinyl ? "lit" : ""}`} onClick={() => send(`${p}.vinyl`)} title="Vinyl (scratch) mode">VINYL</button>
      <button className={`tiny ${d.keylock ? "lit" : ""}`} onClick={() => send(`${p}.keylock`)} title="Key lock: change tempo without changing the key (pitch). Scratching still sounds like vinyl.">KEY LOCK</button>
      <button
        className={`tiny ${d.sync ? "lit" : ""}`}
        data-train={`sync-${deckLetter(deck)}`}
        onClick={() => send(`${p}.sync`)}
        disabled={d.status !== "ready"}
        title="Beat sync: match BPM and keep beats aligned with the master deck"
      >
        SYNC
      </button>
      <button
        className={`tiny ${isMaster ? "lit master-lit" : ""}`}
        onClick={() => send(`${p}.master`)}
        disabled={d.status !== "ready"}
        title="Tempo master: synced decks follow this deck"
      >
        MASTER
      </button>
    </div>
  );
}

/**
 * `fourDeck`: shown in 4 DECK mode — adds the status chips (ON AIR, SYNC, MASTER, controller side…),
 * hardware/keyboard focus framing and, on decks C/D, the expand/collapse buttons. Without it the deck
 * renders exactly as in two-deck mode.
 */
export function Deck({ deck, variant = "full", fourDeck = false }: { deck: number; variant?: "full" | "compact"; fourDeck?: boolean }) {
  const state = useEngineState();
  const app = useApp();
  const frame = useDeckFrameClass(deck);
  const { platform, log, engine } = app;
  const send = useSend();
  const d = state.decks[deck];
  const L = deckLetter(deck);
  const p = `deck${deck + 1}`;
  const [dragOver, setDragOver] = useState(false);
  const [showLyrics, setShowLyrics] = useState(false);
  const bpm = engine.getBpm(deck);
  const bpmRef = useRef<HTMLButtonElement>(null);
  const gridEditorOpen = useGridEditorDeck() === deck;
  const gStatus = d.track ? gridStatus(d.beatGrid) : "none";

  const pickAndLoad = async () => {
    try {
      const refs = await platform.pickAudioFiles();
      if (refs.length) await app.addFiles(refs, deck);
    } catch (err) {
      log.error("library", `Could not open files: ${String(err)}`);
    }
  };

  const src = d.track ? SOURCE_LABEL[d.track.source] ?? d.track.source.toUpperCase() : "";

  return (
    <section
      // deck-a / deck-b scope the deck colour identity (CSS variables from deckTheme.ts); is-playing raises its intensity.
      className={`deck ${fourDeck ? frame : `deck-${L.toLowerCase()} ${d.playing ? "is-playing" : ""}`} ${variant} ${dragOver ? "drag-over" : ""}`}
      onPointerDown={fourDeck ? () => app.bus.send(`workspace.focus.deck${deck + 1}`, 1, "ui") : undefined}
      onDragOver={(e) => {
        const types = e.dataTransfer.types;
        if (types.includes("application/x-dbdj-track") || types.includes("Files")) {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "copy";
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDragOver(false);
        const raw = e.dataTransfer.getData("application/x-dbdj-track");
        if (raw) {
          // Streaming tracks are resolved to a playable source (Smart Match); local ones load directly.
          void app.matching.loadToDeck(deck, JSON.parse(raw));
          return;
        }
        const files = [...e.dataTransfer.files];
        if (files.length) {
          void platform
            .refsFromDrop(files)
            .then((refs) => app.addFiles(refs, deck))
            .catch((err) => log.error("library", `Drop failed: ${String(err)}`));
        }
      }}
    >
      <header className="deck-head">
        <div className="deck-letter" aria-label={`Deck ${L}`}>{L}</div>
        <div className="art">{d.track && <ArtTile track={d.track} size={40} />}</div>
        <div className="deck-meta">
          <div
            className={`deck-title ${d.status === "empty" ? "clickable" : ""}`}
            onClick={d.status === "empty" ? () => void pickAndLoad() : undefined}
            title={d.track?.title ?? "Click to choose a file"}
          >
            {d.track?.title ?? "Empty — click, drop a file or press LOAD"}
          </div>
          <div className="deck-artist">
            <span className="artist">{d.track?.artist || (d.status === "error" ? `⚠ ${d.error}` : "")}</span>
            {d.track && <span className={`source-badge ${d.track.source}`}>{src}</span>}
            {d.track?.resolvedFrom && (
              <span
                className="via-badge"
                title={`Metadata: ${d.track.resolvedFrom.metadataSource} — "${d.track.resolvedFrom.requestedTitle}" by ${d.track.resolvedFrom.requestedArtist}\nAudio: ${d.track.resolvedFrom.audioSource}\nMatch: ${d.track.resolvedFrom.confidence}% (${d.track.resolvedFrom.method})`}
              >
                {d.track.resolvedFrom.metadataSource === "apple-music" ? "APPLE MUSIC" : d.track.resolvedFrom.metadataSource.toUpperCase()} →{" "}
                {d.track.resolvedFrom.audioSource.toUpperCase()} · {d.track.resolvedFrom.confidence}%
              </span>
            )}
          </div>
        </div>
        <button
          ref={bpmRef}
          className={`deck-bpm grid-${gStatus}${gridEditorOpen ? " open" : ""}`}
          disabled={!d.track}
          aria-haspopup="dialog"
          aria-expanded={gridEditorOpen}
          title={!d.track ? "" : !d.beatGrid ? "No beat grid — click to set one (BPM, tap tempo, downbeat)" : `Beat grid ${gStatus === "manual" ? "set by hand" : gStatus === "unreliable" ? "UNRELIABLE" : "analysed"} · ${d.beatGrid.source}, confidence ${d.beatGrid.confidence.toFixed(1)} — click to check or edit`}
          onClick={() => toggleGridEditor(deck)}
        >
          <span className="big">{bpm ? bpm.toFixed(1) : "—"}</span>
          <span className="key">{gStatus === "unreliable" ? <span className="grid-flag warn">⚠ GRID</span> : gStatus === "manual" ? <span className="grid-flag ok" aria-label="Beat grid set by hand">✎</span> : null}{d.track?.key ?? ""}</span>
        </button>
        {gridEditorOpen && <BeatGridEditor deck={deck} anchor={bpmRef.current} />}
        <Clock deck={deck} big={variant === "full"} />
        <button className="load-btn" onClick={() => void pickAndLoad()} disabled={d.playing} title={d.playing ? "Pause the deck to load another track" : "Choose an audio file for this deck"}>
          LOAD
        </button>
        {d.track?.lyrics && <button className="load-btn" onClick={() => setShowLyrics(true)} title="Show embedded lyrics">LYRICS</button>}
      </header>
      {fourDeck && (
        <div className="deck-status-line">
          <HardwareTag deck={deck} />
          <DeckStatusChips deck={deck} />
          {deck >= 2 && <DensityButtons deck={deck} density="full" />}
        </div>
      )}
      {showLyrics && d.track?.lyrics && <div className="lyrics-overlay" role="dialog" aria-label={`Lyrics for ${d.track.title}`}><div className="lyrics-panel"><header><div><b>{d.track.title}</b><small>{d.track.artist}</small></div><button onClick={() => setShowLyrics(false)} aria-label="Close lyrics">×</button></header><pre>{d.track.lyrics}</pre></div></div>}

      {(d.status === "loading" || d.status === "error") && (
        <div className={`deck-load ${d.loadMessage || d.status === "error" ? "warn" : ""}`}>
          {d.status === "error" ? (
            <>⛔ ERROR — {d.error}</>
          ) : (
            <>
              <span>
                {d.track?.source === "audius" ? "BUFFERING" : "LOADING"}
                {d.loadProgress != null ? ` ${Math.round(d.loadProgress * 100)}%` : "…"}
              </span>
              {d.loadMessage && <span> · {d.loadMessage}</span>}
              <div className="load-bar">
                <div style={{ width: `${Math.round((d.loadProgress ?? 0) * 100)}%` }} />
              </div>
            </>
          )}
        </div>
      )}

      <OverviewWaveform deck={deck} />
      <StemStrip deck={deck} />

      {variant === "full" ? (
        <div className="deck-body">
          <div className="deck-left">
            <div className="section-label hotcue-label">
              HOT CUE
              <CueSourceToggle deck={deck} />
            </div>
            <Pads deck={deck} columns={4} />
            <LoopSection deck={deck} />
          </div>
          <div className="deck-center">
            <div className="transport" data-train={`transport-${L}`}>
              <HoldButton action={`${p}.cue`} className={`round cue ${engine.getFeedback(`${p}.cue`) ? "lit" : ""}`}>CUE</HoldButton>
              <button className={`round play ${d.playing ? "lit" : ""}`} onClick={() => send(`${p}.play`)} aria-label="Play/Pause">
                {d.playing ? "❚❚" : "▶"}
              </button>
            </div>
            <StateButtons deck={deck} />
          </div>
          <JogDisplay deck={deck} size={0} />
          <TempoFader deck={deck} vertical />
        </div>
      ) : (
        <div className="deck-row">
          <HoldButton action={`${p}.cue`} className={`round small cue ${engine.getFeedback(`${p}.cue`) ? "lit" : ""}`}>CUE</HoldButton>
          <button className={`round small play ${d.playing ? "lit" : ""}`} onClick={() => send(`${p}.play`)} aria-label="Play/Pause">
            {d.playing ? "❚❚" : "▶"}
          </button>
          <div className="compact-hotcues">
            <div className="section-label hotcue-label">
              HOT CUE
              <CueSourceToggle deck={deck} />
            </div>
            <Pads deck={deck} columns={4} />
          </div>
          <JogDisplay deck={deck} size={78} />
          <div className="compact-side">
            <StateButtons deck={deck} />
            <TempoFader deck={deck} vertical={false} />
          </div>
        </div>
      )}
    </section>
  );
}
