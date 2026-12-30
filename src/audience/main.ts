/**
 * Audience window entry (S01). Sandboxed page: it waits for the MessagePort that the main process created for this session, builds the same
 * ThreeRenderer the operator preview uses, and hands both to AudienceRenderer. It has no controls, no overlays and no text of its own; the cursor is
 * hidden by CSS. It never reads app state, files, devices or the network.
 */
import { ThreeRenderer } from "../vdj/engine/ThreeRenderer";
import { AudienceRenderer } from "../vdj/output/audienceRenderer";
import type { PortLike } from "../vdj/engine/transport";
import { drawTestPattern } from "../vdj/output/testPatterns";
import { CompositorHost } from "../vdj/layers/compositorHost";
import { ClockFollower } from "../vdj/layers/visualClock";
import { drawLyrics, validateLyricFrame, type LyricFrame } from "../vdj/karaoke/frame";

const started = performance.now();
const pic = document.getElementById("pic") as HTMLCanvasElement;
const pat = document.getElementById("pat") as HTMLCanvasElement;
const compCanvas = document.getElementById("comp") as HTMLCanvasElement;
/** VML: the audience window composes the SAME document the operator preview does (received over the link, validated here). */
let comp: CompositorHost | null = null;
/** Karaoke lines from the operator, drawn over everything except blackout and test patterns. */
const lyrCanvas = document.getElementById("lyr") as HTMLCanvasElement;
let lyrics: LyricFrame | null = null;
let lyricsDrawn = "";
function paintLyrics(black: boolean): void {
  const f = black ? null : lyrics;
  const key = `${lyrCanvas.width}x${lyrCanvas.height}:${JSON.stringify(f)}`;
  if (key === lyricsDrawn) return;
  lyricsDrawn = key;
  const g = lyrCanvas.getContext("2d");
  if (g) drawLyrics(g, lyrCanvas.width, lyrCanvas.height, f);
}
(window as unknown as { __audienceHost: () => CompositorHost | null }).__audienceHost = () => comp;
/** Creative Studio: follows the operator's shared visual transport (slideshow, video and animation positions are derived from it). */
const follower = new ClockFollower();
(window as unknown as { __audienceClock: ClockFollower }).__audienceClock = follower;
try { comp = new CompositorHost({ canvas: compCanvas }); } catch { comp = null; }
let audience: AudienceRenderer | null = null;
let renderer: ThreeRenderer | null = null;
let lastTarget = "";

window.addEventListener("message", async (ev: MessageEvent) => {
  const d = ev.data as { kind?: string; session?: string } | null;
  if (ev.source !== window || !d || d.kind !== "dbdj-audience-port" || typeof d.session !== "string" || !ev.ports[0] || audience) return;
  const port = ev.ports[0];
  try {
    renderer = new ThreeRenderer(pic);
    renderer.init();
    audience = new AudienceRenderer({
      onComposition: (rev, json, t, tr) => { comp?.setJson(rev, json, t, tr); },
      onClock: (s) => { follower.apply(s); },
      onLyrics: (f) => { lyrics = validateLyricFrame(f); },
      renderer, port: port as unknown as PortLike, session: d.session, now: () => performance.now(), startedAt: started,
      viewport: () => ({ width: window.innerWidth, height: window.innerHeight }),
      host: {
        afterFrame: (st, black) => {
          paintLyrics(black || st.blackout);
          if (!comp) return;
          if (!comp.active) { compCanvas.style.display = "none"; comp.media.pauseAll(); return; }
          compCanvas.style.display = "block";
          comp.frame({ visualiser: pic, audio: st.audio, safety: st.safety, blackout: black || st.blackout, clock: follower.view() });
        },
        layout: (p, t) => {
          const key = `${t.width}x${t.height}`;
          if (key !== lastTarget) { lastTarget = key; renderer!.resize(t.width, t.height); }
          pic.style.left = `${p.left}px`; pic.style.top = `${p.top}px`; pic.style.width = `${p.width}px`; pic.style.height = `${p.height}px`;
          compCanvas.style.left = pic.style.left; compCanvas.style.top = pic.style.top; compCanvas.style.width = pic.style.width; compCanvas.style.height = pic.style.height;
          comp?.resize(t.width, t.height);
          lyrCanvas.style.left = pic.style.left; lyrCanvas.style.top = pic.style.top; lyrCanvas.style.width = pic.style.width; lyrCanvas.style.height = pic.style.height;
          lyrCanvas.width = t.width; lyrCanvas.height = t.height;
        },
        pattern: (p) => {
          if (!p) { pat.style.display = "none"; pic.style.visibility = "visible"; compCanvas.style.visibility = "visible"; lyrCanvas.style.visibility = "visible"; return; }
          pat.width = Math.max(2, Math.round(window.innerWidth * window.devicePixelRatio)); pat.height = Math.max(2, Math.round(window.innerHeight * window.devicePixelRatio));
          const ctx = pat.getContext("2d"); if (ctx) drawTestPattern(ctx, pat.width, pat.height, p.id, p.label);
          pat.style.display = "block"; pic.style.visibility = "hidden"; compCanvas.style.visibility = "hidden"; lyrCanvas.style.visibility = "hidden";
        },
      },
    });
    window.addEventListener("resize", () => audience?.onViewportChanged());
    window.addEventListener("contextmenu", (e) => e.preventDefault());
    const loop = (t: number) => { audience?.step(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  } catch {
    // WebGL unavailable: stay black. The operator sees "waiting" and no frames.
    audience = null;
  }
});
