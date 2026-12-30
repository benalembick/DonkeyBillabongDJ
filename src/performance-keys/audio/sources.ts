/**
 * Per-source mixer channels (WP17C). Each sound source (synth instrument, sampler, drum machine, transitions) has its own
 * fader, mute, solo and headphone-cue (PFL) before the one keys channel strip (tone, pan, limiter, routing = the "master" strip).
 *
 *   source → fader gain → gate (mute/solo) → analyser tap → keys channel strip (PerformanceMixer.input)
 *                       ↘ cue send (post-fader, ignores mute/solo so a muted source can still be auditioned) → headphone cue
 *
 * Everything is a real Web Audio node. Solo follows the usual rule: when any source is soloed, only soloed sources are audible.
 */
export const SOURCE_IDS = ["synth", "sampler", "drums", "transitions"] as const;
export type SourceId = (typeof SOURCE_IDS)[number];
export const SOURCE_LABELS: Record<SourceId, string> = { synth: "Instrument", sampler: "Sampler", drums: "Drums", transitions: "Transitions" };
export interface StripPrefs { volume: number; muted: boolean; solo: boolean; cue: boolean }
export type StripPrefsMap = Record<SourceId, StripPrefs>;
export const DEFAULT_STRIP: StripPrefs = { volume: 1, muted: false, solo: false, cue: false };
export const defaultStrips = (): StripPrefsMap => ({ synth: { ...DEFAULT_STRIP }, sampler: { ...DEFAULT_STRIP }, drums: { ...DEFAULT_STRIP }, transitions: { ...DEFAULT_STRIP } });

export function sanitiseStrips(raw: unknown): StripPrefsMap {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, Partial<StripPrefs> | undefined>;
  const out = defaultStrips();
  for (const id of SOURCE_IDS) {
    const s = o[id]; if (!s || typeof s !== "object") continue;
    out[id] = { volume: typeof s.volume === "number" && Number.isFinite(s.volume) ? Math.max(0, Math.min(1, s.volume)) : 1, muted: s.muted === true, solo: s.solo === true, cue: s.cue === true };
  }
  return out;
}

/** Linear gain for a fader position (squared, so 1 = unity and the lower half has fine control). */
export const faderGain = (v: number) => Math.max(0, Math.min(1, v)) ** 2;
/** Whether a source is audible on the master given everyone's mute/solo state. */
export function audible(strips: StripPrefsMap, id: SourceId): boolean {
  const anySolo = SOURCE_IDS.some((s) => strips[s].solo);
  return !strips[id].muted && (!anySolo || strips[id].solo);
}

interface Strip { fader: GainNode; gate: GainNode; cueSend: GainNode; meter: AnalyserNode; buf: Float32Array<ArrayBuffer> }

export class SourceStrips {
  private strips = new Map<SourceId, Strip>();
  state: StripPrefsMap;
  private cue: AudioNode | null = null;

  constructor(private readonly ctx: BaseAudioContext, dest: AudioNode, initial: StripPrefsMap) {
    this.state = sanitiseStrips(initial);
    for (const id of SOURCE_IDS) {
      const fader = ctx.createGain(), gate = ctx.createGain(), cueSend = ctx.createGain(), meter = ctx.createAnalyser();
      meter.fftSize = 512; cueSend.gain.value = 0;
      fader.connect(gate); gate.connect(dest); gate.connect(meter); fader.connect(cueSend);
      this.strips.set(id, { fader, gate, cueSend, meter, buf: new Float32Array(meter.fftSize) });
    }
    this.apply();
  }

  /** Connect a source's output here. */
  input(id: SourceId): AudioNode { return this.strips.get(id)!.fader; }

  setCueNode(node: AudioNode | null): void {
    for (const s of this.strips.values()) { try { s.cueSend.disconnect(); } catch { /* ok */ } if (node) s.cueSend.connect(node); }
    this.cue = node; this.apply();
  }
  hasCue(): boolean { return this.cue !== null; }

  private apply(): void {
    const t = this.ctx.currentTime;
    for (const id of SOURCE_IDS) {
      const s = this.strips.get(id)!, p = this.state[id];
      s.fader.gain.setTargetAtTime(faderGain(p.volume), t, 0.015);
      s.gate.gain.setTargetAtTime(audible(this.state, id) ? 1 : 0, t, 0.015);
      s.cueSend.gain.setTargetAtTime(p.cue && this.cue ? 1 : 0, t, 0.015);
    }
  }

  set(id: SourceId, patch: Partial<StripPrefs>): void { this.state = { ...this.state, [id]: { ...this.state[id], ...patch } }; this.apply(); }
  clearSolo(): void { for (const id of SOURCE_IDS) this.state[id] = { ...this.state[id], solo: false }; this.apply(); }

  /** Peak 0..1 of what the source is sending to the master (0 while it is muted or another source is soloed). */
  level(id: SourceId): number {
    const s = this.strips.get(id); if (!s) return 0;
    s.meter.getFloatTimeDomainData(s.buf); let p = 0; for (let i = 0; i < s.buf.length; i++) { const a = Math.abs(s.buf[i]!); if (a > p) p = a; }
    return p;
  }

  dispose(): void { for (const s of this.strips.values()) for (const n of [s.fader, s.gate, s.cueSend, s.meter]) { try { n.disconnect(); } catch { /* ok */ } } this.strips.clear(); }
}
