/**
 * Static output test patterns (S01). Drawn on a 2D canvas inside the audience window; never animated, never flashing, and capped well below
 * full white (peak 0.7, mean far lower) so a pattern is not a bright-flash risk. They exist to check placement (Fit/Fill/Stretch, aspect ratio, which
 * screen is which) and are NOT shown while any blackout is active (enforced by AudienceRenderer, not here).
 */
import type { TestPatternId } from "../contracts/render";

/** The brightest value any pattern uses (0..255). */
export const PATTERN_PEAK = Math.round(255 * 0.7);

type Ctx = Pick<CanvasRenderingContext2D, "fillStyle" | "strokeStyle" | "lineWidth" | "font" | "textAlign" | "textBaseline" | "fillRect" | "strokeRect" | "beginPath" | "moveTo" | "lineTo" | "stroke" | "arc" | "fillText" | "createLinearGradient">;

const g = (v: number) => { const c = Math.round(Math.min(PATTERN_PEAK, v)); return `rgb(${c},${c},${c})`; };

export function drawTestPattern(ctx: Ctx, w: number, h: number, id: TestPatternId, label: string): void {
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h);
  const u = Math.max(1, Math.round(Math.min(w, h) / 90));
  const text = (s: string, x: number, y: number, size: number, col = g(255)) => { ctx.fillStyle = col; ctx.font = `600 ${size}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); };
  const border = () => { ctx.strokeStyle = g(255); ctx.lineWidth = u * 2; ctx.strokeRect(u, u, w - u * 2, h - u * 2); };
  if (id === "identify") {
    border();
    text(label || "Audience", w / 2, h * 0.42, Math.round(h * 0.2));
    text(`${w} × ${h}`, w / 2, h * 0.62, Math.round(h * 0.06), g(200));
    text("Audience output test", w / 2, h * 0.72, Math.round(h * 0.04), g(160));
  } else if (id === "grid") {
    ctx.strokeStyle = g(120); ctx.lineWidth = Math.max(1, u / 2); ctx.beginPath();
    for (let i = 1; i < 16; i++) { ctx.moveTo((w * i) / 16, 0); ctx.lineTo((w * i) / 16, h); }
    for (let i = 1; i < 9; i++) { ctx.moveTo(0, (h * i) / 9); ctx.lineTo(w, (h * i) / 9); }
    ctx.stroke();
    ctx.strokeStyle = g(255); ctx.lineWidth = u; ctx.beginPath(); ctx.arc(w / 2, h / 2, h * 0.4, 0, Math.PI * 2); ctx.stroke(); // a circle: visibly an ellipse when the aspect is stretched
    ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
    border(); text(label || "Grid", w / 2, h * 0.08, Math.round(h * 0.05));
  } else if (id === "bars") {
    const cols = ["#b4b4b4", "#b4b400", "#00b4b4", "#00b400", "#b400b4", "#b40000", "#0000b4"]; // 75 % bars, then clipped to the peak cap
    cols.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(Math.round((w * i) / 7), 0, Math.ceil(w / 7), Math.round(h * 0.75)); });
    for (let i = 0; i < 7; i++) { ctx.fillStyle = g((255 * i) / 6); ctx.fillRect(Math.round((w * i) / 7), Math.round(h * 0.75), Math.ceil(w / 7), Math.ceil(h * 0.25)); }
    border(); text(label || "Bars", w / 2, h * 0.37, Math.round(h * 0.07), g(255));
  } else if (id === "gradient") {
    const gr = ctx.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, g(0)); gr.addColorStop(1, g(255)); ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    border(); text(label || "Gradient", w / 2, h / 2, Math.round(h * 0.07));
  } else { // frame
    border();
    ctx.strokeStyle = g(255); ctx.lineWidth = u; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w, h); ctx.moveTo(w, 0); ctx.lineTo(0, h); ctx.stroke();
    text(`${w} × ${h}`, w / 2, h / 2, Math.round(h * 0.07)); text("TOP", w / 2, h * 0.06, Math.round(h * 0.04)); text("BOTTOM", w / 2, h * 0.94, Math.round(h * 0.04));
  }
}
