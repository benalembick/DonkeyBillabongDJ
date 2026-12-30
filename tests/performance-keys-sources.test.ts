import { describe, expect, it } from "vitest";
import { audible, defaultStrips, faderGain, sanitiseStrips, SourceStrips, SOURCE_IDS } from "../src/performance-keys/audio/sources";

describe("per-source mixer channels", () => {
  it("everything is audible by default and mute silences only its own source", () => {
    const s = defaultStrips(); for (const id of SOURCE_IDS) expect(audible(s, id)).toBe(true);
    s.drums.muted = true; expect(audible(s, "drums")).toBe(false); expect(audible(s, "synth")).toBe(true);
  });
  it("solo silences every other source, several solos coexist, and solo beats nothing but mute", () => {
    const s = defaultStrips(); s.synth.solo = true;
    expect(audible(s, "synth")).toBe(true); expect(audible(s, "sampler")).toBe(false); expect(audible(s, "drums")).toBe(false);
    s.drums.solo = true; expect(audible(s, "drums")).toBe(true);
    s.synth.muted = true; expect(audible(s, "synth")).toBe(false);
  });
  it("fader is squared, unity at the top, and clamped", () => { expect(faderGain(1)).toBe(1); expect(faderGain(0.5)).toBe(0.25); expect(faderGain(2)).toBe(1); expect(faderGain(-1)).toBe(0); });
  it("sanitises stored prefs", () => {
    const s = sanitiseStrips({ synth: { volume: 9, muted: true, solo: "x", cue: true }, drums: "bad", extra: {} });
    expect(s.synth).toEqual({ volume: 1, muted: true, solo: false, cue: true }); expect(s.drums.volume).toBe(1); expect(Object.keys(s).sort()).toEqual([...SOURCE_IDS].sort());
  });
  it("drives real nodes: gate follows mute/solo and the cue send follows cue only when a cue output exists", () => {
    const mk = () => { const n: { gain: { value: number; setTargetAtTime(v: number): void }; connect(): void; disconnect(): void; fftSize?: number; getFloatTimeDomainData?(): void } = { gain: { value: 1, setTargetAtTime(v: number) { this.value = v; } }, connect() {}, disconnect() {} }; return n; };
    const nodes: ReturnType<typeof mk>[] = [];
    const ctx = { currentTime: 0, createGain: () => { const n = mk(); nodes.push(n); return n; }, createAnalyser: () => ({ ...mk(), fftSize: 512, getFloatTimeDomainData() {} }) } as unknown as BaseAudioContext;
    const st = new SourceStrips(ctx, {} as AudioNode, defaultStrips());
    // node order per source: fader, gate, cueSend
    const gate = (i: number) => nodes[i * 3 + 1]!.gain.value, cue = (i: number) => nodes[i * 3 + 2]!.gain.value;
    st.set("sampler", { muted: true }); expect(gate(1)).toBe(0); expect(gate(0)).toBe(1);
    st.set("sampler", { muted: false }); st.set("synth", { solo: true }); expect(gate(0)).toBe(1); expect(gate(2)).toBe(0);
    st.set("drums", { cue: true }); expect(cue(2)).toBe(0); // no cue output yet
    st.setCueNode({} as AudioNode); expect(cue(2)).toBe(1); expect(cue(0)).toBe(0);
    st.set("synth", { volume: 0.5 }); expect(nodes[0]!.gain.value).toBe(0.25);
  });
});
