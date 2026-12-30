// Pixel Studio (LUX): library on the left, the 8×8 editor and animation frames in the middle, Launchpad and music on the right.
import { useEffect, useRef, useState } from "react";
import { useApp } from "../context";
import type { PixelAnimation, PixelSnapshot } from "../../lighting/pixel/types";

const PALETTE = ["#000000", "#ffffff", "#ff3040", "#ff8a20", "#ffe020", "#30e060", "#20d8ff", "#3060ff", "#b040ff", "#ff40b0"];
const OFF = "#000000";
const TOOLS = [["pencil", "✎", "Pencil"], ["eraser", "⌫", "Eraser"], ["picker", "⦿", "Pick colour"]] as const;
const REACTIVE = [["spectrum", "8-band spectrum"], ["vu", "VU meter"], ["beat", "Beat"], ["energy", "Energy"]] as const;
const OWNER: Record<PixelSnapshot["owner"], string> = {
  off: "Showing its normal controls",
  editor: "Showing your drawing",
  animation: "Playing an animation",
  reactive: "Following the music",
  show: "Used by a lighting show",
};

type Tool = (typeof TOOLS)[number][0];
type Reactive = (typeof REACTIVE)[number][0];

function Thumb({ pixels }: { pixels: string[] }) {
  return (
    <span className="lux-px-thumb" aria-hidden>
      {pixels.map((c, i) => (
        <i key={i} style={c === OFF ? undefined : { background: c }} />
      ))}
    </span>
  );
}

export function PixelStudioTab() {
  const { pixelStudio: pixel, intelligentLighting } = useApp();
  const [, redraw] = useState(0);
  const [colour, setColour] = useState("#20d8ff");
  const [tool, setTool] = useState<Tool>("pencil");
  const [name, setName] = useState("My pixel art");
  const [filter, setFilter] = useState<"all" | "art" | "anim">("all");
  const [animId, setAnimId] = useState<string | null>(null);
  const [frameAt, setFrameAt] = useState(0);
  const drawing = useRef<string[] | null>(null); // what was on the canvas before the music took it over
  useEffect(() => pixel.on("change", () => redraw((x) => x + 1)), [pixel]);
  const s = pixel.snapshot();
  const anim = s.animations.find((a) => a.id === animId);
  const at = anim ? Math.min(frameAt, anim.frames.length - 1) : 0;
  const reacting = pixel.reactivePreset();

  const paint = (i: number) => {
    if (tool === "picker") {
      if (s.frame[i] !== OFF) setColour(s.frame[i]);
      setTool("pencil");
    } else if (s.frame[i] !== (tool === "eraser" ? OFF : colour)) pixel.setPixel(i, tool === "eraser" ? OFF : colour);
  };
  const reactive = (kind: Reactive) => {
    if (reacting === kind) return drawing.current ? pixel.loadPixels(drawing.current) : pixel.setOwner("editor");
    if (!reacting) drawing.current = s.frame;
    const f = intelligentLighting.analysis.frame;
    const bands = f ? Object.values(f.bands).map((b) => b.level) : [];
    pixel.reactive(kind, kind === "beat" ? [f?.timing.beatCrossed ? 1 : 0] : kind === "energy" ? [f?.energy.smoothed ?? 0] : kind === "vu" ? [f?.level ?? 0] : bands, colour);
  };
  const openAnimation = (a: PixelAnimation) => {
    setAnimId(a.id);
    setFrameAt(0);
    setName(a.name);
    pixel.loadPixels(a.frames[0].pixels);
  };
  const changeFrames = (a: PixelAnimation, frames: PixelAnimation["frames"], select: number) => {
    pixel.updateAnimation({ ...a, frames });
    setFrameAt(select);
  };
  const newAnimation = () => {
    const a = pixel.createAnimation(name);
    setAnimId(a.id);
    setFrameAt(0);
  };

  return (
    <div className="lux-px">
      <aside className="lx-panel lux-px-library">
        <h4>LIBRARY</h4>
        <div className="lux-px-filter" role="group" aria-label="Show">
          {([["all", "All"], ["art", "Artwork"], ["anim", "Animations"]] as const).map(([id, label]) => (
            <button key={id} className={filter === id ? "active" : ""} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="lux-px-items">
          {filter !== "anim" &&
            s.artwork.map((a) => (
              <div className="lux-px-item" key={a.id}>
                <button onClick={() => (pixel.loadArtwork(a.id), setName(a.name), setAnimId(null))} title="Load onto the canvas">
                  <Thumb pixels={a.pixels} />
                  <b>{a.name}</b>
                  <small>Artwork</small>
                </button>
                <button className="del" aria-label={`Delete ${a.name}`} onClick={() => window.confirm(`Delete "${a.name}"?`) && pixel.deleteArtwork(a.id)}>
                  ×
                </button>
              </div>
            ))}
          {filter !== "art" &&
            s.animations.map((a) => (
              <div className={`lux-px-item${a.id === animId ? " active" : ""}`} key={a.id}>
                <button onClick={() => openAnimation(a)} title="Show its frames">
                  <Thumb pixels={a.frames[0].pixels} />
                  <b>{a.name}</b>
                  <small>
                    Animation · {a.frames.length} frame{a.frames.length === 1 ? "" : "s"}
                  </small>
                </button>
                <button className="del" aria-label={`Delete ${a.name}`} onClick={() => window.confirm(`Delete "${a.name}"?`) && pixel.deleteAnimation(a.id)}>
                  ×
                </button>
              </div>
            ))}
        </div>
        {!(filter !== "anim" && s.artwork.length) && !(filter !== "art" && s.animations.length) && <p className="hint">Nothing saved yet. Draw something, then Save artwork or New animation.</p>}
      </aside>

      <div className="lux-px-main">
        <section className="lx-panel">
          <h4>8×8 EDITOR</h4>
          <div className="lux-px-editor">
            <div className="lux-px-canvas">
              <div className="lux-px-grid">
                {s.frame.map((c, i) => (
                  <button key={i} className={c === OFF ? "" : "on"} style={c === OFF ? undefined : { ["--c" as string]: c }} onPointerDown={(e) => (e.currentTarget.releasePointerCapture(e.pointerId), paint(i))} onPointerEnter={(e) => e.buttons === 1 && tool !== "picker" && paint(i)} onClick={(e) => e.detail === 0 && paint(i)} aria-label={`Pixel row ${Math.floor(i / 8) + 1} column ${(i % 8) + 1}`} />
                ))}
              </div>
              <div className="lux-px-palette">
                {PALETTE.map((c) => (
                  <button key={c} className={colour === c ? "active" : ""} style={{ background: c }} aria-label={`Colour ${c}`} aria-pressed={colour === c} onClick={() => (setColour(c), setTool("pencil"))} />
                ))}
                <input type="color" value={colour} onChange={(e) => (setColour(e.target.value), setTool("pencil"))} aria-label="Any colour" />
              </div>
            </div>
            <div className="lux-px-tools">
              <span>Draw</span>
              <div>
                {TOOLS.map(([id, icon, label]) => (
                  <button key={id} className={tool === id ? "active" : ""} aria-pressed={tool === id} onClick={() => setTool(id)}>
                    <b>{icon}</b>
                    {label}
                  </button>
                ))}
                <button onClick={() => pixel.fill(colour)}><b>▦</b>Fill all</button>
              </div>
              <span>Change</span>
              <div>
                <button onClick={() => pixel.transform("flipH")}><b>⇋</b>Flip H</button>
                <button onClick={() => pixel.transform("flipV")}><b>⇵</b>Flip V</button>
                <button onClick={() => pixel.transform("rotate")}><b>↻</b>Rotate</button>
                <button onClick={() => pixel.clear()}><b>✕</b>Clear</button>
                <button onClick={() => pixel.transform("left")}><b>←</b>Left</button>
                <button onClick={() => pixel.transform("right")}><b>→</b>Right</button>
                <button onClick={() => pixel.transform("up")}><b>↑</b>Up</button>
                <button onClick={() => pixel.transform("down")}><b>↓</b>Down</button>
                <button onClick={() => pixel.undoEdit()}><b>↶</b>Undo</button>
                <button onClick={() => pixel.redoEdit()}><b>↷</b>Redo</button>
              </div>
              <span>Keep</span>
              <label>
                Name <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <div className="keep">
                <button className="primary" onClick={() => pixel.saveArtwork(name)}>Save artwork</button>
                <button onClick={newAnimation}>New animation</button>
              </div>
            </div>
          </div>
        </section>

        <section className="lx-panel">
          <h4>ANIMATION FRAMES</h4>
          {!anim ? (
            <p className="hint">Pick an animation in the library, or press New animation to start one from the drawing.</p>
          ) : (
            <>
              <div className="lux-px-frames">
                {anim.frames.map((f, i) => (
                  <button key={i} className={i === at ? "active" : ""} onClick={() => (setFrameAt(i), pixel.loadPixels(f.pixels))}>
                    <Thumb pixels={f.pixels} />
                    {i + 1}
                  </button>
                ))}
              </div>
              <div className="lux-px-framebar">
                <button onClick={() => changeFrames(anim, [...anim.frames, { ...anim.frames[at], pixels: s.frame }], anim.frames.length)} disabled={anim.frames.length >= 256}>
                  + Add drawing as frame
                </button>
                <button onClick={() => changeFrames(anim, anim.frames.map((f, i) => (i === at ? { ...f, pixels: s.frame } : f)), at)}>Replace frame {at + 1}</button>
                <button disabled={anim.frames.length < 2} onClick={() => changeFrames(anim, anim.frames.filter((_, i) => i !== at), Math.max(0, at - 1))}>
                  Delete frame {at + 1}
                </button>
                <label>
                  Frame time{" "}
                  <input key={`${anim.id}:${anim.frames[0].durationMs}`} type="number" min={50} max={10000} step={25} defaultValue={anim.frames[0].durationMs} onBlur={(e) => changeFrames(anim, anim.frames.map((f) => ({ ...f, durationMs: Number(e.target.value) })), at)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />{" "}
                  ms
                </label>
                <span className="lx-spacer" />
                <button className="primary" onClick={() => pixel.play(anim.id)}>▶ Play</button>
              </div>
            </>
          )}
        </section>
      </div>

      <aside className="lux-px-side">
        <section className="lx-panel">
          <h4>LAUNCHPAD</h4>
          <p className={`lux-px-owner${s.owner === "off" ? "" : " on"}`}>{OWNER[s.owner]}</p>
          {s.owner === "off" ? (
            <button className="primary" onClick={() => pixel.setOwner("editor")}>Show on Launchpad</button>
          ) : (
            <button onClick={() => pixel.setOwner("off")}>Give the pads back</button>
          )}
          {s.playing && (
            <div className="lux-px-framebar">
              <button onClick={() => pixel.pause()}>Pause</button>
              <button onClick={() => pixel.stop(true)}>Stop &amp; restore</button>
            </div>
          )}
          <p className="hint">Pixel Studio only lights the Launchpad pads. It never drives your DMX fixtures.</p>
        </section>
        <section className="lx-panel">
          <h4>MUSIC REACTIVE</h4>
          <div className="lux-px-react">
            {REACTIVE.map(([id, label]) => (
              <button key={id} className={reacting === id ? "active" : ""} aria-pressed={reacting === id} onClick={() => reactive(id)}>
                {label}
              </button>
            ))}
          </div>
          <p className="hint">Uses the chosen colour and the shared lighting analysis, at up to 20 fps. No strobe preset.</p>
        </section>
      </aside>
    </div>
  );
}
