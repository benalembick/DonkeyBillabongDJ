/** Holds each track's lyrics and, while karaoke is on, turns the playing deck's position into what the audience sees. */
import { Emitter } from "../../core/events";
import { DocStore, type DocPersistence } from "../../setstudio/DocStore";
import type { LyricFrame } from "./frame";
import { momentAt, parseLyrics, toLrc, type LyricLine } from "./lyrics";

/** id is the track's library ref. */
export interface LyricDoc { id: string; updatedAt: number; title: string; lrc: string; offsetMs: number }

export interface KaraokeSettings {
  enabled: boolean;
  /** "auto" follows the master deck, else whichever playing deck has lyrics. */
  deck: "auto" | 0 | 1 | 2 | 3;
  position: LyricFrame["position"];
  size: number;
  colour: string;
  backdrop: boolean;
}

export interface KaraokeDeck { ref: string | null; title: string; playing: boolean; position: number }
export interface KaraokeDeps {
  decks: () => KaraokeDeck[];
  master: () => number;
  send: (frame: LyricFrame | null) => void;
  persist: DocPersistence | null;
  settings: { get: () => string | null; set: (v: string) => void };
  now?: () => number;
}

export interface KaraokeState { settings: KaraokeSettings; frame: LyricFrame | null; deck: number | null; count: number }

const DEFAULTS: KaraokeSettings = { enabled: false, deck: "auto", position: "bottom", size: 0.07, colour: "#ffd54a", backdrop: true };

function validate(raw: unknown): LyricDoc {
  const d = raw as Partial<LyricDoc>;
  if (!d || typeof d.id !== "string" || typeof d.lrc !== "string") throw new Error("Not a lyrics document");
  return { id: d.id, updatedAt: Number(d.updatedAt) || 0, title: String(d.title ?? "").slice(0, 200), lrc: d.lrc.slice(0, 500_000), offsetMs: Math.max(-60_000, Math.min(60_000, Number(d.offsetMs) || 0)) };
}

export class KaraokeService extends Emitter<{ change: void }> {
  private docs: DocStore<LyricDoc>;
  private settings: KaraokeSettings;
  private parsed = new WeakMap<LyricDoc, LyricLine[]>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private state: KaraokeState;
  private last = "";
  private lastSent = 0;

  constructor(private d: KaraokeDeps) {
    super();
    this.docs = new DocStore<LyricDoc>("lyrics", d.persist, validate);
    let saved: Partial<KaraokeSettings> = {};
    try { saved = JSON.parse(d.settings.get() ?? "{}") as Partial<KaraokeSettings>; } catch { /* defaults */ }
    // Never starts switched on: lyrics must not appear on a screen by themselves.
    this.settings = { ...DEFAULTS, ...saved, enabled: false };
    this.state = { settings: this.settings, frame: null, deck: null, count: 0 };
    this.docs.on("change", () => this.publish(true));
    void this.docs.load();
  }

  getState = (): KaraokeState => this.state;
  subscribe = (cb: () => void) => this.on("change", cb);

  lyricsFor(ref: string | null): LyricDoc | undefined { return ref ? this.docs.get(ref) : undefined; }
  lines(doc: LyricDoc): LyricLine[] {
    let l = this.parsed.get(doc);
    if (!l) this.parsed.set(doc, (l = parseLyrics(doc.lrc)));
    return l;
  }

  /** Accepts LRC, SRT or WebVTT text. Returns the number of lines; throws when there are no timed lines. */
  setLyrics(ref: string, title: string, text: string): number {
    const lines = parseLyrics(text);
    if (!lines.length) throw new Error("No timed lines found. Use an .lrc, .srt or .vtt file.");
    this.docs.save({ id: ref, updatedAt: (this.d.now ?? Date.now)(), title: title.slice(0, 200), lrc: toLrc(lines), offsetMs: this.docs.get(ref)?.offsetMs ?? 0 });
    return lines.length;
  }
  setOffset(ref: string, offsetMs: number): void {
    const doc = this.docs.get(ref);
    if (doc) this.docs.save({ ...doc, offsetMs: Math.max(-60_000, Math.min(60_000, offsetMs)) });
  }
  remove(ref: string): void { void this.docs.remove(ref); }

  set(patch: Partial<KaraokeSettings>): void {
    this.settings = { ...this.settings, ...patch };
    try { this.d.settings.set(JSON.stringify(this.settings)); } catch { /* optional */ }
    if (this.settings.enabled && !this.timer) this.timer = setInterval(() => this.publish(false), 66);
    if (!this.settings.enabled && this.timer) { clearInterval(this.timer); this.timer = null; }
    this.publish(true);
  }

  private pick(decks: KaraokeDeck[]): number | null {
    if (this.settings.deck !== "auto") return this.settings.deck < decks.length ? this.settings.deck : null;
    const has = (i: number) => !!this.lyricsFor(decks[i]?.ref ?? null);
    const master = this.d.master();
    if (decks[master]?.playing && has(master)) return master;
    const playing = decks.findIndex((x, i) => x.playing && has(i));
    if (playing >= 0) return playing;
    return has(master) ? master : null;
  }

  frameAt(deck: KaraokeDeck): LyricFrame | null {
    const doc = this.lyricsFor(deck.ref);
    if (!doc) return null;
    const lines = this.lines(doc);
    const t = deck.position + doc.offsetMs / 1000;
    const m = momentAt(lines, t);
    const s = this.settings;
    const next = lines[m.next];
    const wait = next ? next.t - t : null;
    return {
      cur: m.index >= 0 ? lines[m.index].text : "",
      // Between lines the next one appears a few seconds early.
      next: next && (m.index >= 0 || (wait ?? 0) < 6) ? next.text : "",
      progress: Math.round(m.progress * 200) / 200,
      countIn: m.index < 0 && wait !== null && wait <= 3 ? Math.ceil(wait) : null,
      position: s.position, size: s.size, colour: s.colour, backdrop: s.backdrop,
    };
  }

  private publish(force: boolean): void {
    const decks = this.settings.enabled ? this.d.decks() : [];
    const deck = this.settings.enabled ? this.pick(decks) : null;
    const frame = deck === null ? null : this.frameAt(decks[deck]);
    const key = JSON.stringify([frame, deck, this.settings, this.docs.all().length]);
    const now = (this.d.now ?? Date.now)();
    const changed = key !== this.last;
    // Repeated once a second when unchanged, so a window opened later catches up.
    if (changed || force || now - this.lastSent > 1000) {
      this.last = key; this.lastSent = now;
      this.d.send(frame);
    }
    if (changed || force) {
      this.state = { settings: this.settings, frame, deck, count: this.docs.all().length };
      this.emit("change", undefined);
    }
  }
}
