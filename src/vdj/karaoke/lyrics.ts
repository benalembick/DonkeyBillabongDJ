/** Timed lyrics: reading LRC, SRT and WebVTT (including YouTube's rolling automatic captions), and finding the line for a moment. Pure. */

export interface Word { t: number; text: string }
export interface LyricLine { t: number; end: number; text: string; words?: Word[] }

export const MAX_LINES = 3000;
const stamp = (h: string | undefined, m: string, s: string) => Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s.replace(",", "."));
const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const clean = (s: string) => decode(s.replace(/<[^>]*>/g, "").replace(/\{\\[^}]*\}/g, "")).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
/** Sound descriptions such as [Music] or (applause) are not lyrics. */
const isNoise = (s: string) => !s || /^[\[(][^\])]*[\])]$/.test(s) || /^[♪♫\s]+$/.test(s);

/** Sorts, caps and gives every line an end: the next line's start, or a few seconds. */
function finish(lines: LyricLine[]): LyricLine[] {
  const out = lines.filter((l) => !isNoise(l.text) && Number.isFinite(l.t) && l.t >= 0).sort((a, b) => a.t - b.t).slice(0, MAX_LINES);
  out.forEach((l, i) => {
    const next = out[i + 1]?.t ?? l.t + 6;
    l.end = l.end > l.t ? Math.min(l.end, next) : Math.min(next, l.t + 12);
  });
  return out;
}

export function parseLrc(text: string): LyricLine[] {
  const offset = Number(/^\[offset:\s*([+-]?\d+)\]/im.exec(text)?.[1] ?? 0) / 1000;
  const lines: LyricLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,3}):(\d\d(?:[.:]\d{1,3})?)\]/g)];
    if (!tags.length) continue;
    const body = raw.slice(tags[tags.length - 1].index + tags[tags.length - 1][0].length);
    // Enhanced LRC: <mm:ss.xx> before each word.
    const words: Word[] = [...body.matchAll(/<(\d{1,3}):(\d\d(?:\.\d{1,3})?)>([^<]*)/g)].map((m) => ({ t: Math.max(0, stamp(undefined, m[1], m[2]) - offset), text: clean(m[3]) })).filter((w) => w.text);
    for (const tag of tags) {
      // A line with nothing after its time ends the one before it.
      const t = Math.max(0, stamp(undefined, tag[1], tag[2].replace(/:(?=\d+$)/, ".")) - offset);
      const value = words.length ? words.map((w) => w.text).join(" ") : clean(body);
      lines.push({ t, end: 0, text: value, ...(words.length ? { words } : {}) });
    }
  }
  lines.sort((a, b) => a.t - b.t);
  lines.forEach((l, i) => { if (!l.text && lines[i - 1]) lines[i - 1].end = l.t; });
  return finish(lines);
}

const CUE = /^(?:(\d+):)?(\d\d):(\d\d[.,]\d{3})\s+-->\s+(?:(\d+):)?(\d\d):(\d\d[.,]\d{3})/;

/** SRT and WebVTT. */
export function parseCues(text: string): LyricLine[] {
  const rolling = /<\d\d:\d\d:\d\d\.\d{3}>/.test(text);
  const lines: LyricLine[] = [];
  const blocks = text.replace(/\r/g, "").split(/\n\n+/);
  for (const block of blocks) {
    const rows = block.split("\n");
    const at = rows.findIndex((r) => CUE.test(r.trim()));
    if (at < 0) continue;
    const m = CUE.exec(rows[at].trim())!;
    const t = stamp(m[1], m[2], m[3]), end = stamp(m[4], m[5], m[6]);
    const body = rows.slice(at + 1);
    if (rolling) {
      // Automatic captions repeat the previous line above the new one; only the line carrying word times is new.
      const fresh = body.find((r) => /<\d\d:\d\d:\d\d\.\d{3}>/.test(r));
      if (!fresh) continue;
      const words: Word[] = [];
      let when = t;
      for (const part of fresh.split(/(<\d\d:\d\d:\d\d\.\d{3}>)/)) {
        const time = /^<(\d\d):(\d\d):(\d\d\.\d{3})>$/.exec(part);
        if (time) { when = stamp(time[1], time[2], time[3]); continue; }
        const word = clean(part);
        if (word && !isNoise(word)) words.push({ t: when, text: word });
      }
      if (words.length) lines.push({ t, end, text: words.map((w) => w.text).join(" "), words });
    } else {
      const value = body.map(clean).filter((r) => !isNoise(r)).join(" ").replace(/^♪\s*|\s*♪$/g, "");
      if (value && lines[lines.length - 1]?.text !== value) lines.push({ t, end, text: value });
    }
  }
  return finish(lines);
}

export function parseLyrics(text: string): LyricLine[] {
  const body = String(text).slice(0, 500_000).replace(/^\uFEFF/, "");
  return /-->/.test(body) ? parseCues(body) : parseLrc(body);
}

const lrcTime = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(2).padStart(5, "0")}`;
export function toLrc(lines: LyricLine[]): string {
  const out: string[] = [];
  lines.forEach((l, i) => {
    out.push(`[${lrcTime(l.t)}]${l.words ? l.words.map((w) => `<${lrcTime(w.t)}>${w.text}`).join(" ") : l.text}`);
    if ((lines[i + 1]?.t ?? Infinity) - l.end > 1.5) out.push(`[${lrcTime(l.end)}]`);
  });
  return out.join("\n");
}

export interface LyricMoment {
  /** The line being sung, or -1 between lines. */
  index: number;
  /** The first line still to come. */
  next: number;
  /** 0..1 through the current line, by word times when known. */
  progress: number;
}

export function momentAt(lines: LyricLine[], t: number): LyricMoment {
  let lo = 0, hi = lines.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (lines[mid].t <= t) lo = mid + 1; else hi = mid; }
  const i = lo - 1;
  const line = lines[i];
  if (!line || t >= line.end) return { index: -1, next: lo, progress: 0 };
  let progress = (t - line.t) / Math.max(0.1, line.end - line.t);
  if (line.words) {
    const total = line.words.reduce((n, w) => n + w.text.length + 1, 0);
    let done = 0;
    for (let k = 0; k < line.words.length; k++) {
      const w = line.words[k], until = line.words[k + 1]?.t ?? line.end;
      if (t >= until) { done += w.text.length + 1; continue; }
      if (t >= w.t) done += (w.text.length + 1) * Math.min(1, (t - w.t) / Math.max(0.1, Math.min(until - w.t, 1.5)));
      break;
    }
    progress = done / total;
  }
  return { index: i, next: i + 1, progress: Math.max(0, Math.min(1, progress)) };
}
