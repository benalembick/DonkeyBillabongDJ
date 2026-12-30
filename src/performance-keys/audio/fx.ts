/** Performance Keys effects: all procedural (no impulse files). Built once per instrument; sends are smoothed so nothing clicks. */

/** Synthetic hall impulse response: decaying stereo noise. */
export function makeReverbIR(ctx: BaseAudioContext, seconds = 1.9, decay = 3.2): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  let seed = 22222;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff * 2 - 1; };
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = rnd() * Math.pow(1 - i / len, decay) * (i < ctx.sampleRate * 0.01 ? i / (ctx.sampleRate * 0.01) : 1);
  }
  return buf;
}

export function makeNoiseBuffer(ctx: BaseAudioContext, seconds = 2): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let seed = 987654321;
  for (let i = 0; i < len; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; d[i] = seed / 0xffffffff * 2 - 1; }
  return buf;
}

export interface FxChain {
  /** Connect the instrument sum here. */
  input: GainNode;
  /** The processed result (dry + effects) to send onwards. */
  output: GainNode;
  tone: BiquadFilterNode;
  reverbSend: GainNode;
  delaySend: GainNode;
  chorusSend: GainNode;
  /** Stop and release everything created here. */
  dispose(): void;
}

export function buildFxChain(ctx: BaseAudioContext): FxChain {
  const input = ctx.createGain();
  const tone = ctx.createBiquadFilter(); tone.type = "lowpass"; tone.frequency.value = 18000; tone.Q.value = 0.7;
  const output = ctx.createGain();
  input.connect(tone); tone.connect(output);

  const reverbSend = ctx.createGain(); reverbSend.gain.value = 0;
  const conv = ctx.createConvolver(); conv.buffer = makeReverbIR(ctx);
  const revOut = ctx.createGain(); revOut.gain.value = 0.8;
  tone.connect(reverbSend); reverbSend.connect(conv); conv.connect(revOut); revOut.connect(output);

  const delaySend = ctx.createGain(); delaySend.gain.value = 0;
  const delay = ctx.createDelay(1.5); delay.delayTime.value = 0.34;
  const fb = ctx.createGain(); fb.gain.value = 0.38;
  const damp = ctx.createBiquadFilter(); damp.type = "lowpass"; damp.frequency.value = 3200;
  tone.connect(delaySend); delaySend.connect(delay); delay.connect(damp); damp.connect(fb); fb.connect(delay); damp.connect(output);

  const chorusSend = ctx.createGain(); chorusSend.gain.value = 0;
  const lfos: OscillatorNode[] = [];
  const chorusNodes: AudioNode[] = [];
  [[0.017, 0.42, -0.7], [0.024, 0.57, 0.7]].forEach(([base, rate, pan]) => {
    const d = ctx.createDelay(0.1); d.delayTime.value = base!;
    const lfo = ctx.createOscillator(); lfo.frequency.value = rate!;
    const depth = ctx.createGain(); depth.gain.value = 0.004;
    const p = ctx.createStereoPanner(); p.pan.value = pan!;
    lfo.connect(depth); depth.connect(d.delayTime); lfo.start();
    tone.connect(chorusSend); chorusSend.connect(d); d.connect(p); p.connect(output);
    lfos.push(lfo); chorusNodes.push(d, depth, p);
  });

  return {
    input, output, tone, reverbSend, delaySend, chorusSend,
    dispose() {
      for (const l of lfos) { try { l.stop(); } catch { /* already stopped */ } l.disconnect(); }
      for (const n of [input, tone, output, reverbSend, conv, revOut, delaySend, delay, fb, damp, chorusSend, ...chorusNodes]) { try { n.disconnect(); } catch { /* ok */ } }
    },
  };
}
