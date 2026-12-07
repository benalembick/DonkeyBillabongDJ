/**
 * An illustrated Launchpad MK2 for Help articles (SVG, no interaction): 8 × 8 pads, the top row of round
 * buttons, the side (scene) buttons, optional row captions, numbered markers and highlight rings.
 * Colours are plain hex values so each picture can show a profile the way the real unit lights it.
 */
import type { ReactNode } from "react";

export type Key = `pad:${number}:${number}` | `top:${number}` | `side:${number}`;

export interface DiagramProps {
  /** 64 pad colours, row-major from the top-left; null/undefined = unlit. */
  pads?: readonly (string | null | undefined)[];
  /** Short pad captions (same order); keep them to 4–5 characters. */
  padLabels?: readonly (string | null | undefined)[];
  topColours?: readonly (string | null | undefined)[];
  topLabels?: readonly string[];
  sideColours?: readonly (string | null | undefined)[];
  sideLabels?: readonly (string | null | undefined)[];
  /** Captions to the right of each row. */
  rowLabels?: readonly (string | null | undefined)[];
  /** Buttons drawn with a bright ring. */
  highlight?: readonly Key[];
  /** Numbered markers placed on buttons (explained in the text below the picture). */
  markers?: readonly { at: Key; n: number | string }[];
  /** Pads shown as unavailable (diagonal hatching), e.g. a hidden deck. */
  hatched?: readonly Key[];
  /** Pads that flash (drawn with a dashed amber ring). */
  flashing?: readonly Key[];
  caption?: ReactNode;
  /** Width in CSS pixels (the drawing scales). */
  width?: number;
  title: string;
}

export const TOP_LABELS = ["▲", "▼", "◀", "▶", "Session", "User 1", "User 2", "Mixer"];

const U = 40; // grid unit
const P = 33; // pad size
const UNLIT = "#24272e";
const BODY = "#121419";

/** Rough contrast: dark text on light colours. */
function ink(hex: string): string {
  const n = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#101114" : "#f2f4f8";
}

export function LaunchpadDiagram(p: DiagramProps) {
  const rows = p.rowLabels && p.rowLabels.some(Boolean);
  const extra = rows ? 190 : 0;
  const w = 9 * U + 16 + extra;
  const h = 9 * U + 16;
  const hl = new Set(p.highlight ?? []);
  const hatch = new Set(p.hatched ?? []);
  const flash = new Set(p.flashing ?? []);
  const pos = (k: Key): [number, number] => {
    const [kind, a, b] = k.split(":");
    if (kind === "top") return [8 + Number(a) * U + U / 2, 8 + U / 2];
    if (kind === "side") return [8 + 8 * U + U / 2, 8 + (Number(a) + 1) * U + U / 2];
    return [8 + Number(b) * U + U / 2, 8 + (Number(a) + 1) * U + U / 2];
  };
  const ring = (k: Key, round: boolean) => {
    const [x, y] = pos(k);
    const r = round ? P / 2 + 3 : 0;
    const extraRing = flash.has(k) ? <rect key={`f${k}`} x={x - P / 2 - 3} y={y - P / 2 - 3} width={P + 6} height={P + 6} rx={round ? r : 7} fill="none" stroke="#ffa000" strokeWidth={2} strokeDasharray="4 3" /> : null;
    return (
      <g key={`r${k}`}>
        {hl.has(k) && <rect x={x - P / 2 - 4} y={y - P / 2 - 4} width={P + 8} height={P + 8} rx={round ? P / 2 + 4 : 8} fill="none" stroke="#ffffff" strokeWidth={2.5} className="help-ring" />}
        {extraRing}
      </g>
    );
  };
  const roundButton = (k: Key, colour: string | null | undefined, label: string | null | undefined) => {
    const [x, y] = pos(k);
    const fill = colour ?? UNLIT;
    return (
      <g key={k}>
        <circle cx={x} cy={y} r={P / 2} fill={fill} stroke="#3a3e48" strokeWidth={1} />
        {label && (
          <text x={x} y={y + 3} textAnchor="middle" fontSize={label.length > 2 ? 7.5 : 11} fontWeight={700} fill={colour ? ink(colour) : "#aab1bf"}>
            {label}
          </text>
        )}
        {ring(k, true)}
      </g>
    );
  };
  const pads: ReactNode[] = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const k = `pad:${r}:${c}` as Key;
      const [x, y] = pos(k);
      const colour = p.pads?.[r * 8 + c] ?? null;
      const label = p.padLabels?.[r * 8 + c];
      pads.push(
        <g key={k}>
          <rect x={x - P / 2} y={y - P / 2} width={P} height={P} rx={4} fill={colour ?? UNLIT} stroke="#30343d" strokeWidth={1} />
          {hatch.has(k) && <rect x={x - P / 2} y={y - P / 2} width={P} height={P} rx={4} fill="url(#help-hatch)" />}
          {label && (
            <text x={x} y={y + 3} textAnchor="middle" fontSize={label.length > 4 ? 6.5 : 8} fontWeight={700} fill={colour ? ink(colour) : "#8a93a4"}>
              {label}
            </text>
          )}
          {ring(k, false)}
        </g>,
      );
    }
  }
  return (
    <figure className="help-figure">
      <svg viewBox={`0 0 ${w} ${h}`} width={p.width ?? Math.min(560, w)} role="img" aria-label={p.title}>
        <title>{p.title}</title>
        <defs>
          <pattern id="help-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#1a1c22" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="#3a3e48" strokeWidth="2" />
          </pattern>
        </defs>
        <rect x={2} y={2} width={9 * U + 12} height={h - 4} rx={12} fill={BODY} stroke="#2e323b" />
        {Array.from({ length: 8 }, (_, i) => roundButton(`top:${i}`, p.topColours?.[i], (p.topLabels ?? TOP_LABELS)[i]))}
        {Array.from({ length: 8 }, (_, i) => roundButton(`side:${i}`, p.sideColours?.[i], p.sideLabels?.[i] ?? String(i + 1)))}
        {pads}
        {rows &&
          p.rowLabels!.map((t, i) =>
            t ? (
              <text key={i} x={9 * U + 22} y={8 + (i + 1) * U + U / 2 + 4} fontSize={12} fill="#c9cfda">
                {t}
              </text>
            ) : null,
          )}
        {(p.markers ?? []).map((m) => {
          const [x, y] = pos(m.at);
          return (
            <g key={`m${m.at}${m.n}`}>
              <circle cx={x + P / 2 - 2} cy={y - P / 2 + 2} r={9} fill="#ffd000" stroke="#121419" strokeWidth={2} />
              <text x={x + P / 2 - 2} y={y - P / 2 + 6} textAnchor="middle" fontSize={11} fontWeight={800} fill="#121419">
                {m.n}
              </text>
            </g>
          );
        })}
      </svg>
      {p.caption && <figcaption>{p.caption}</figcaption>}
    </figure>
  );
}

/** A row of 8 colours repeated / built with a function — helpers for the article's pictures. */
export const fill = (n: number, f: (i: number) => string | null): (string | null)[] => Array.from({ length: n }, (_, i) => f(i));
