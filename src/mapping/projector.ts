/**
 * Projector output: one window on the chosen display, opened by this page (window.open) so the finished output frame can be drawn
 * straight into it. The main process places it (electron/main.ts). Another display gets it full screen; the app's own display gets
 * an ordinary window, so the output never buries the controls. Esc in that window closes it.
 */
let win: Window | null = null;
let canvas: HTMLCanvasElement | null = null;
let size = { w: 1920, h: 1080 };
let watch = 0;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

function close(): void {
  const w = win; if (!w) return;
  win = null; canvas = null; clearInterval(watch);
  if (!w.closed) w.close();
  changed();
}

export const projector = {
  subscribe(listener: () => void): () => void { listeners.add(listener); return () => void listeners.delete(listener); },
  isOpen: (): boolean => win !== null,
  /** Pixel size of the display being sent to; frames need not be drawn any larger. */
  target: (): { w: number; h: number } => size,
  close,
  open(display: { id: number; pixelWidth: number; pixelHeight: number } | null): boolean {
    close();
    const w = window.open("about:blank", `pm-output-${display?.id ?? "window"}`);
    if (!w) return false;
    const d = w.document;
    d.title = "Donkey Billabong DJ – projector";
    d.body.style.cssText = "margin:0;background:#000;overflow:hidden;cursor:none";
    canvas = d.createElement("canvas");
    canvas.style.cssText = "display:block;width:100vw;height:100vh;object-fit:contain";
    d.body.appendChild(canvas);
    w.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    win = w;
    size = display ? { w: display.pixelWidth, h: display.pixelHeight } : { w: 1280, h: 720 };
    watch = window.setInterval(() => { if (win?.closed) close(); }, 500);
    changed();
    return true;
  },
  paint(frame: HTMLCanvasElement, black: boolean): void {
    if (!canvas || win?.closed) return;
    if (canvas.width !== frame.width || canvas.height !== frame.height) { canvas.width = frame.width; canvas.height = frame.height; }
    const x = canvas.getContext("2d"); if (!x) return;
    if (black) { x.fillStyle = "#000"; x.fillRect(0, 0, canvas.width, canvas.height); } else x.drawImage(frame, 0, 0);
  },
};

// A reload would orphan the window on the projector.
if (typeof window !== "undefined") window.addEventListener("beforeunload", close);
