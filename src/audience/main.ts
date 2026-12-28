/**
 * Audience window entry (S01). Sandboxed page: it waits for the MessagePort that the main process created for this session, builds the same
 * ThreeRenderer the operator preview uses, and hands both to AudienceRenderer. It has no controls, no overlays and no text of its own; the cursor is
 * hidden by CSS. It never reads app state, files, devices or the network.
 */
import { ThreeRenderer } from "../vdj/engine/ThreeRenderer";
import { AudienceRenderer } from "../vdj/output/audienceRenderer";
import type { PortLike } from "../vdj/engine/transport";
import { drawTestPattern } from "../vdj/output/testPatterns";

const started = performance.now();
const pic = document.getElementById("pic") as HTMLCanvasElement;
const pat = document.getElementById("pat") as HTMLCanvasElement;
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
      renderer, port: port as unknown as PortLike, session: d.session, now: () => performance.now(), startedAt: started,
      viewport: () => ({ width: window.innerWidth, height: window.innerHeight }),
      host: {
        layout: (p, t) => {
          const key = `${t.width}x${t.height}`;
          if (key !== lastTarget) { lastTarget = key; renderer!.resize(t.width, t.height); }
          pic.style.left = `${p.left}px`; pic.style.top = `${p.top}px`; pic.style.width = `${p.width}px`; pic.style.height = `${p.height}px`;
        },
        pattern: (p) => {
          if (!p) { pat.style.display = "none"; pic.style.visibility = "visible"; return; }
          pat.width = Math.max(2, Math.round(window.innerWidth * window.devicePixelRatio)); pat.height = Math.max(2, Math.round(window.innerHeight * window.devicePixelRatio));
          const ctx = pat.getContext("2d"); if (ctx) drawTestPattern(ctx, pat.width, pat.height, p.id, p.label);
          pat.style.display = "block"; pic.style.visibility = "hidden";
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
