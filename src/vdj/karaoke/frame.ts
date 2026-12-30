/** What the audience is shown of the lyrics at one moment, and how it is drawn. Shared by the preview and the audience window. */

export interface LyricFrame {
  cur: string;
  next: string;
  progress: number;
  /** Seconds until the next line, for a count-in; null when a line is showing or there is no next one. */
  countIn: number | null;
  position: "bottom" | "middle" | "top";
  /** Text height as a fraction of the picture height. */
  size: number;
  colour: string;
  backdrop: boolean;
}

const text = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").slice(0, 200) : "");
const unit = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

/** The audience window receives this over a message port, so it is checked like any other input. null = show nothing. */
export function validateLyricFrame(raw: unknown): LyricFrame | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Record<string, unknown>;
  return {
    cur: text(f.cur), next: text(f.next), progress: unit(f.progress, 0, 1, 0),
    countIn: typeof f.countIn === "number" && Number.isFinite(f.countIn) ? Math.max(0, f.countIn) : null,
    position: f.position === "top" || f.position === "middle" ? f.position : "bottom",
    size: unit(f.size, 0.03, 0.14, 0.07),
    colour: typeof f.colour === "string" && /^#[0-9a-fA-F]{6}$/.test(f.colour) ? f.colour : "#ffd54a",
    backdrop: f.backdrop !== false,
  };
}

/** Draws one line shrunk to fit; the first `progress` of it takes the highlight colour. */
function line(g: CanvasRenderingContext2D, value: string, cx: number, y: number, px: number, max: number, fill: string, highlight: string | null, progress: number): void {
  g.font = `bold ${px}px "Segoe UI", system-ui, sans-serif`;
  let width = g.measureText(value).width;
  if (width > max) { px *= max / width; g.font = `bold ${px}px "Segoe UI", system-ui, sans-serif`; width = max; }
  const x = cx - width / 2;
  g.lineJoin = "round"; g.lineWidth = px * 0.16; g.strokeStyle = "rgba(0,0,0,0.85)";
  g.strokeText(value, x, y);
  g.fillStyle = fill; g.fillText(value, x, y);
  if (highlight && progress > 0) {
    g.save(); g.beginPath(); g.rect(x, y - px, width * progress, px * 2); g.clip();
    g.fillStyle = highlight; g.fillText(value, x, y); g.restore();
  }
}

export function drawLyrics(g: CanvasRenderingContext2D, w: number, h: number, f: LyricFrame | null): void {
  g.clearRect(0, 0, w, h);
  if (!f || (!f.cur && !f.next)) return;
  const px = h * f.size;
  const block = px * 2.4;
  const top = f.position === "top" ? h * 0.05 : f.position === "middle" ? (h - block) / 2 : h - block - h * 0.05;
  g.save();
  g.textBaseline = "middle"; g.textAlign = "left";
  if (f.backdrop) { g.fillStyle = "rgba(0,0,0,0.55)"; g.fillRect(0, top - px * 0.3, w, block + px * 0.6); }
  const first = f.cur || (f.countIn !== null && f.countIn <= 3 ? "●".repeat(Math.max(1, Math.ceil(f.countIn))) : "");
  if (first) line(g, first, w / 2, top + px * 0.65, px, w * 0.94, "#ffffff", f.cur ? f.colour : null, f.progress);
  if (f.next) line(g, f.next, w / 2, top + px * 1.85, px * 0.7, w * 0.94, "#b9c4d6", null, 0);
  g.restore();
}
