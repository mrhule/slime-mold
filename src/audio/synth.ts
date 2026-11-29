import type { CueName } from './cues';

/**
 * The sound of each cue (A1): layered oscillator and filtered-noise recipes with shaped envelopes,
 * no samples. Every recipe takes `(ctx, bus, strength, when)`, schedules everything up front on the
 * audio clock, and lets the nodes clean themselves up when they stop.
 */
export type Recipe = (ctx: AudioContext, bus: AudioNode, strength: number, when: number) => void;

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

/** one second of white noise, made once per context and shared by every burst */
function noiseBuffer(ctx: AudioContext): AudioBuffer {
  let buf = noiseBuffers.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // a tiny xorshift generator: audio needs no randomness from the sim
    let s = 0x9e3779b9;
    for (let i = 0; i < data.length; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      data[i] = ((s >>> 0) / 4294967296) * 2 - 1;
    }
    noiseBuffers.set(ctx, buf);
  }
  return buf;
}

interface Tone {
  type: OscillatorType;
  freq: number;
  /** glide to this frequency over the tone's length */
  freqEnd?: number;
  start: number;
  dur: number;
  gain: number;
  /** seconds to reach full gain */
  attack?: number;
  /** optional sustain hold (seconds after attack) before exponential decay */
  hold?: number;
  /** filter cutoff in Hz (defaults to lowpass unless `filterType` is set) */
  lowpass?: number;
  /** optional filter sweep target in Hz */
  lowpassEnd?: number;
  filterType?: BiquadFilterType;
  q?: number;
}

function tone(ctx: AudioContext, bus: AudioNode, t: Tone): void {
  const osc = ctx.createOscillator();
  osc.type = t.type;
  osc.frequency.setValueAtTime(Math.max(1, t.freq), t.start);
  if (t.freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, t.freqEnd), t.start + t.dur);
  const env = ctx.createGain();
  const attack = Math.min(t.attack ?? 0.004, t.dur * 0.45);
  env.gain.setValueAtTime(0.0001, t.start);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, t.gain), t.start + attack);
  if (t.hold && t.hold > 0 && attack + t.hold < t.dur) {
    env.gain.setValueAtTime(Math.max(0.0002, t.gain), t.start + attack + t.hold);
  }
  env.gain.exponentialRampToValueAtTime(0.0001, t.start + t.dur);
  let node: AudioNode = osc;
  if (t.lowpass !== undefined) {
    const flt = ctx.createBiquadFilter();
    flt.type = t.filterType ?? 'lowpass';
    flt.frequency.setValueAtTime(Math.max(20, t.lowpass), t.start);
    if (t.lowpassEnd !== undefined) {
      flt.frequency.exponentialRampToValueAtTime(Math.max(20, t.lowpassEnd), t.start + t.dur);
    }
    if (t.q !== undefined) flt.Q.value = t.q;
    osc.connect(flt);
    node = flt;
  }
  node.connect(env);
  env.connect(bus);
  osc.start(t.start);
  osc.stop(t.start + t.dur + 0.02);
}

interface Burst {
  start: number;
  dur: number;
  gain: number;
  filter: BiquadFilterType;
  freq: number;
  freqEnd?: number;
  q?: number;
  attack?: number;
}

function burst(ctx: AudioContext, bus: AudioNode, b: Burst): void {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = b.filter;
  filter.frequency.setValueAtTime(Math.max(20, b.freq), b.start);
  if (b.freqEnd !== undefined) filter.frequency.exponentialRampToValueAtTime(Math.max(20, b.freqEnd), b.start + b.dur);
  filter.Q.value = b.q ?? 1;
  const env = ctx.createGain();
  const attack = Math.min(b.attack ?? 0.003, b.dur * 0.45);
  env.gain.setValueAtTime(0.0001, b.start);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, b.gain), b.start + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, b.start + b.dur);
  src.connect(filter);
  filter.connect(env);
  env.connect(bus);
  src.start(b.start);
  src.stop(b.start + b.dur + 0.02);
}

/** crisp micro-transient for tactile attack clarity */
function click(ctx: AudioContext, bus: AudioNode, start: number, freq: number, gain: number, dur = 0.018): void {
  burst(ctx, bus, { start, dur, gain, filter: 'bandpass', freq, q: 2.2, attack: 0.001 });
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const recipes: Record<CueName, Recipe> = {
  // organic bubble-pop chirp: quick upward sine pop + soft upper harmonic tick, scaled by growth amount
  grow(ctx, bus, strength, when) {
    const f0 = lerp(340, 520, strength);
    const f1 = lerp(620, 980, strength);
    tone(ctx, bus, { type: 'sine', freq: f0, freqEnd: f1, start: when, dur: 0.075, gain: 0.12 + 0.07 * strength, attack: 0.002 });
    tone(ctx, bus, { type: 'triangle', freq: f1 * 1.5, freqEnd: f1 * 1.9, start: when + 0.01, dur: 0.05, gain: 0.05 + 0.04 * strength, attack: 0.002 });
    click(ctx, bus, when, lerp(1600, 2600, strength), 0.06 + 0.04 * strength, 0.014);
  },

  // juicy wet slurp: double resonant formant sweep + organic liquid pitch dip
  squelch(ctx, bus, strength, when) {
    const g = 0.16 + 0.14 * strength;
    burst(ctx, bus, { start: when, dur: 0.14, gain: g, filter: 'bandpass', freq: 1500, freqEnd: 340, q: 5.5, attack: 0.004 });
    burst(ctx, bus, { start: when + 0.055, dur: 0.16, gain: g * 0.7, filter: 'lowpass', freq: 950, freqEnd: 200, q: 7, attack: 0.006 });
    tone(ctx, bus, { type: 'sine', freq: 310, freqEnd: 135, start: when, dur: 0.13, gain: 0.1 + 0.05 * strength, attack: 0.003 });
    tone(ctx, bus, { type: 'sine', freq: 440, freqEnd: 680, start: when + 0.07, dur: 0.07, gain: 0.06 + 0.04 * strength, attack: 0.003 });
  },

  // urgent incoming-drop sonar: tight filtered dual-pulse with rising top ping on the last beat
  warn(ctx, bus, _strength, when) {
    const notes: [number, number][] = [
      [660, 0],
      [990, 0.11],
      [660, 0.24],
      [1175, 0.35],
    ];
    for (const [f, off] of notes) {
      tone(ctx, bus, { type: 'square', freq: f, start: when + off, dur: 0.095, gain: 0.11, attack: 0.002, lowpass: 2800, lowpassEnd: 1100, q: 1.8 });
      tone(ctx, bus, { type: 'sine', freq: f * 2, start: when + off, dur: 0.07, gain: 0.05, attack: 0.002 });
    }
    click(ctx, bus, when, 3200, 0.1, 0.015);
  },

  // weighty food drop impact: deep sub thump + crisp crunch + wet bounce tail
  land(ctx, bus, _strength, when) {
    tone(ctx, bus, { type: 'sine', freq: 165, freqEnd: 34, start: when, dur: 0.34, gain: 0.56, attack: 0.002 });
    tone(ctx, bus, { type: 'triangle', freq: 240, freqEnd: 65, start: when, dur: 0.14, gain: 0.24, attack: 0.002, lowpass: 700 });
    burst(ctx, bus, { start: when, dur: 0.08, gain: 0.28, filter: 'bandpass', freq: 1700, freqEnd: 520, q: 1.4, attack: 0.002 });
    burst(ctx, bus, { start: when + 0.04, dur: 0.2, gain: 0.16, filter: 'bandpass', freq: 900, freqEnd: 280, q: 4.5, attack: 0.005 });
  },

  // tactile structure lock-in: woody knock + crisp harmonic fifth chime (distinct from upgrade)
  place(ctx, bus, _strength, when) {
    tone(ctx, bus, { type: 'sine', freq: 230, freqEnd: 115, start: when, dur: 0.09, gain: 0.28, attack: 0.002 });
    click(ctx, bus, when, 2400, 0.18, 0.016);
    tone(ctx, bus, { type: 'triangle', freq: 523.25, start: when + 0.02, dur: 0.14, gain: 0.17, attack: 0.003, lowpass: 2600 });
    tone(ctx, bus, { type: 'triangle', freq: 783.99, start: when + 0.075, dur: 0.17, gain: 0.19, attack: 0.003, lowpass: 3400 });
    tone(ctx, bus, { type: 'sine', freq: 1567.98, start: when + 0.075, dur: 0.11, gain: 0.06, attack: 0.002 });
  },

  // unmistakably clear "nope!": double gritty low-mid wooden buzzer descending
  refuse(ctx, bus, _strength, when) {
    tone(ctx, bus, { type: 'sawtooth', freq: 165, freqEnd: 145, start: when, dur: 0.085, gain: 0.18, attack: 0.002, lowpass: 680, lowpassEnd: 320, q: 2 });
    tone(ctx, bus, { type: 'sawtooth', freq: 123, freqEnd: 96, start: when + 0.095, dur: 0.13, gain: 0.2, attack: 0.002, lowpass: 560, lowpassEnd: 240, q: 2 });
    click(ctx, bus, when, 900, 0.1, 0.012);
  },

  // monumental biological evolution: swelling sub-fifth + brassy rising cascade + air shimmer
  evolve(ctx, bus, _strength, when) {
    tone(ctx, bus, { type: 'sine', freq: 130.8, freqEnd: 261.6, start: when, dur: 0.85, gain: 0.24, attack: 0.04, hold: 0.2 });
    tone(ctx, bus, { type: 'sawtooth', freq: 196, freqEnd: 261.6, start: when + 0.06, dur: 0.78, gain: 0.12, attack: 0.05, lowpass: 520, lowpassEnd: 2200, q: 1.5 });
    for (const [i, f] of [392, 523.25, 659.25, 783.99, 1046.5].entries()) {
      const t = when + i * 0.095;
      tone(ctx, bus, { type: 'triangle', freq: f, start: t, dur: 0.45, gain: 0.16, attack: 0.004, hold: 0.06 });
      tone(ctx, bus, { type: 'sawtooth', freq: f * 1.004, start: t, dur: 0.38, gain: 0.065, attack: 0.008, lowpass: 2400, lowpassEnd: 900 });
    }
    burst(ctx, bus, { start: when + 0.42, dur: 0.48, gain: 0.11, filter: 'highpass', freq: 2800, freqEnd: 5200, attack: 0.03 });
  },

  // sparkling 3-step level-up arpeggio with crystalline octave overtones
  upgrade(ctx, bus, _strength, when) {
    const steps = [783.99, 987.77, 1174.66, 1567.98];
    for (const [i, f] of steps.entries()) {
      const t = when + i * 0.065;
      tone(ctx, bus, { type: 'triangle', freq: f, start: t, dur: 0.19, gain: 0.15, attack: 0.002 });
      tone(ctx, bus, { type: 'sine', freq: f * 2, start: t, dur: 0.14, gain: 0.075, attack: 0.002 });
      click(ctx, bus, t, 3600 + i * 500, 0.07, 0.012);
    }
    burst(ctx, bus, { start: when + 0.18, dur: 0.22, gain: 0.08, filter: 'highpass', freq: 4200, attack: 0.01 });
  },

  // heavy structural collapse: sharp snap + staggered woody rubble crunches + deep sub drop
  demolish(ctx, bus, _strength, when) {
    click(ctx, bus, when, 2100, 0.24, 0.018);
    tone(ctx, bus, { type: 'sine', freq: 185, freqEnd: 42, start: when, dur: 0.3, gain: 0.4, attack: 0.002 });
    tone(ctx, bus, { type: 'sawtooth', freq: 130, freqEnd: 52, start: when, dur: 0.22, gain: 0.14, attack: 0.003, lowpass: 620, lowpassEnd: 160 });
    burst(ctx, bus, { start: when, dur: 0.18, gain: 0.25, filter: 'bandpass', freq: 900, freqEnd: 240, q: 1.1 });
    burst(ctx, bus, { start: when + 0.09, dur: 0.24, gain: 0.18, filter: 'lowpass', freq: 650, freqEnd: 160, q: 1.5 });
  },

  // dry hollow sigh for veins dying back: intentionally gentle and distinct from wet squelch
  wither(ctx, bus, strength, when) {
    burst(ctx, bus, { start: when, dur: 0.52, gain: 0.07 + 0.05 * strength, filter: 'bandpass', freq: 820, freqEnd: 210, q: 3.2, attack: 0.03 });
    tone(ctx, bus, { type: 'sine', freq: 215, freqEnd: 105, start: when, dur: 0.46, gain: 0.075, attack: 0.035 });
    tone(ctx, bus, { type: 'triangle', freq: 203, freqEnd: 98, start: when + 0.04, dur: 0.38, gain: 0.035, attack: 0.04, lowpass: 420 });
  },

  // punchy victorious clash: tight kick + crisp snare snap + bright rising major stab
  frontWon(ctx, bus, strength, when) {
    const g = 0.2 + 0.22 * strength;
    tone(ctx, bus, { type: 'sine', freq: 225, freqEnd: 52, start: when, dur: 0.21, gain: g * 1.45, attack: 0.002 });
    burst(ctx, bus, { start: when, dur: 0.095, gain: g * 0.9, filter: 'highpass', freq: 2400, attack: 0.001 });
    for (const [i, f] of [329.63, 392, 523.25].entries()) {
      tone(ctx, bus, { type: 'triangle', freq: f, freqEnd: f * 1.015, start: when + 0.015 + i * 0.018, dur: 0.3, gain: g * 0.38, attack: 0.003 });
      tone(ctx, bus, { type: 'sawtooth', freq: f, start: when + 0.015 + i * 0.018, dur: 0.22, gain: g * 0.12, attack: 0.004, lowpass: 2200, lowpassEnd: 900 });
    }
  },

  // heavy ominous blow: bruising sub-drop + dark crunch + gritty descending minor stab
  frontLost(ctx, bus, strength, when) {
    const g = 0.2 + 0.22 * strength;
    tone(ctx, bus, { type: 'sine', freq: 165, freqEnd: 38, start: when, dur: 0.3, gain: g * 1.55, attack: 0.002 });
    burst(ctx, bus, { start: when, dur: 0.15, gain: g * 0.8, filter: 'bandpass', freq: 720, freqEnd: 240, q: 1.1, attack: 0.002 });
    for (const [i, f] of [246.94, 220, 185].entries()) {
      tone(ctx, bus, { type: 'sawtooth', freq: f, freqEnd: f * 0.94, start: when + 0.015 + i * 0.02, dur: 0.33, gain: g * 0.24, attack: 0.004, lowpass: 780, lowpassEnd: 260, q: 1.6 });
    }
  },

  // brisk organic start call: warm bass anchor + lively ascending major fanfare
  roundStart(ctx, bus, _strength, when) {
    tone(ctx, bus, { type: 'sine', freq: 130.8, start: when, dur: 0.62, gain: 0.2, attack: 0.015, hold: 0.2 });
    for (const [i, f] of [523.25, 659.25, 783.99, 1046.5].entries()) {
      const t = when + i * 0.1;
      tone(ctx, bus, { type: 'triangle', freq: f, start: t, dur: 0.26, gain: 0.17, attack: 0.003 });
      tone(ctx, bus, { type: 'sine', freq: f * 1.5, start: t, dur: 0.14, gain: 0.05, attack: 0.003 });
      click(ctx, bus, t, 2800, 0.06, 0.012);
    }
  },

  // full celebratory victory cadence: warm bass fifth + brassy rising fanfare + sparkling resolution
  roundWin(ctx, bus, _strength, when) {
    tone(ctx, bus, { type: 'sine', freq: 130.8, start: when, dur: 1.1, gain: 0.22, attack: 0.02, hold: 0.5 });
    tone(ctx, bus, { type: 'triangle', freq: 196, start: when + 0.05, dur: 1.0, gain: 0.14, attack: 0.03, hold: 0.45 });
    for (const [i, f] of [523.25, 659.25, 783.99, 1046.5].entries()) {
      const t = when + i * 0.12;
      const last = i === 3;
      tone(ctx, bus, { type: 'triangle', freq: f, start: t, dur: last ? 0.65 : 0.32, gain: 0.19, attack: 0.004, hold: last ? 0.18 : 0.03 });
      tone(ctx, bus, { type: 'sawtooth', freq: f * 1.003, start: t, dur: last ? 0.55 : 0.26, gain: 0.08, attack: 0.006, lowpass: 2800, lowpassEnd: 1100 });
    }
    burst(ctx, bus, { start: when + 0.36, dur: 0.42, gain: 0.09, filter: 'highpass', freq: 3800, attack: 0.02 });
  },

  // weighty somber defeat: deep minor drone + slow falling sawtooth brass with closing filter
  roundLose(ctx, bus, _strength, when) {
    tone(ctx, bus, { type: 'sine', freq: 98, freqEnd: 65.4, start: when, dur: 1.05, gain: 0.24, attack: 0.03 });
    for (const [i, f] of [392, 311.13, 261.63, 196].entries()) {
      const t = when + i * 0.18;
      tone(ctx, bus, { type: 'sawtooth', freq: f, freqEnd: f * 0.985, start: t, dur: 0.46, gain: 0.14, attack: 0.01, lowpass: 1100, lowpassEnd: 280, q: 1.4 });
      tone(ctx, bus, { type: 'triangle', freq: f * 0.5, start: t, dur: 0.44, gain: 0.1, attack: 0.015 });
    }
  },

  // electric lightning crack + deep double-rolling thunder rumble
  thunder(ctx, bus, _strength, when) {
    click(ctx, bus, when, 4600, 0.36, 0.022);
    tone(ctx, bus, { type: 'sawtooth', freq: 1400, freqEnd: 160, start: when, dur: 0.08, gain: 0.16, attack: 0.001, lowpass: 3800 });
    burst(ctx, bus, { start: when, dur: 0.15, gain: 0.32, filter: 'highpass', freq: 1500, attack: 0.001 });
    burst(ctx, bus, { start: when + 0.04, dur: 0.58, gain: 0.34, filter: 'lowpass', freq: 440, freqEnd: 85, q: 1.4, attack: 0.01 });
    burst(ctx, bus, { start: when + 0.24, dur: 0.5, gain: 0.22, filter: 'lowpass', freq: 280, freqEnd: 65, q: 1.2, attack: 0.04 });
    tone(ctx, bus, { type: 'sine', freq: 105, freqEnd: 32, start: when, dur: 0.52, gain: 0.38, attack: 0.004 });
  },

  // explosive spore pod rupture + upward whoosh + scattering crystalline spore chimes
  burst(ctx, bus, _strength, when) {
    tone(ctx, bus, { type: 'sine', freq: 135, freqEnd: 36, start: when, dur: 0.32, gain: 0.42, attack: 0.002 });
    click(ctx, bus, when, 1900, 0.22, 0.02);
    burst(ctx, bus, { start: when + 0.02, dur: 0.48, gain: 0.22, filter: 'bandpass', freq: 520, freqEnd: 3400, q: 1.8, attack: 0.01 });
    for (const [i, f] of [523.25, 659.25, 783.99, 1046.5, 1318.5].entries()) {
      const t = when + 0.07 + i * 0.07;
      tone(ctx, bus, { type: 'triangle', freq: f, start: t, dur: 0.36, gain: 0.14, attack: 0.003 });
      tone(ctx, bus, { type: 'sine', freq: f * 2, start: t + 0.015, dur: 0.24, gain: 0.06, attack: 0.003 });
    }
  },

  // rival eaten / eliminated: heavy crushing impact blooming into a bold conquest fanfare
  rivalEliminated(ctx, bus, _strength, when) {
    tone(ctx, bus, { type: 'sine', freq: 190, freqEnd: 46, start: when, dur: 0.28, gain: 0.42, attack: 0.002 });
    burst(ctx, bus, { start: when, dur: 0.14, gain: 0.22, filter: 'bandpass', freq: 1200, freqEnd: 320, q: 1.6, attack: 0.002 });
    for (const [i, f] of [587.33, 739.99, 880, 1174.66].entries()) {
      const t = when + 0.06 + i * 0.085;
      const last = i === 3;
      tone(ctx, bus, { type: 'triangle', freq: f, start: t, dur: last ? 0.5 : 0.26, gain: 0.18, attack: 0.003, hold: last ? 0.12 : 0.02 });
      tone(ctx, bus, { type: 'sawtooth', freq: f * 1.003, start: t, dur: last ? 0.42 : 0.2, gain: 0.07, attack: 0.005, lowpass: 2600, lowpassEnd: 1000 });
    }
    burst(ctx, bus, { start: when + 0.3, dur: 0.32, gain: 0.08, filter: 'highpass', freq: 3600, attack: 0.015 });
  },

  // vein piece cut off from supply: sharp tearing snap + hollow falling minor-sixth warning
  orphan(ctx, bus, _strength, when) {
    click(ctx, bus, when, 3000, 0.2, 0.018);
    burst(ctx, bus, { start: when, dur: 0.09, gain: 0.15, filter: 'bandpass', freq: 1400, freqEnd: 450, q: 3.5, attack: 0.002 });
    tone(ctx, bus, { type: 'triangle', freq: 466.16, freqEnd: 440, start: when + 0.02, dur: 0.15, gain: 0.16, attack: 0.003, lowpass: 1600 });
    tone(ctx, bus, { type: 'sine', freq: 293.66, freqEnd: 246.94, start: when + 0.13, dur: 0.26, gain: 0.18, attack: 0.004 });
  },

  // atmospheric turning of the season: warm fifth swell + resonant bell overtone (strength colors brightness)
  season(ctx, bus, strength, when) {
    const root = lerp(220, 329.63, strength); // winter/fall deeper, spring/summer brighter
    const lp = lerp(900, 2600, strength);
    tone(ctx, bus, { type: 'sine', freq: root, start: when, dur: 0.78, gain: 0.14, attack: 0.08, hold: 0.18 });
    tone(ctx, bus, { type: 'triangle', freq: root * 1.5, start: when + 0.06, dur: 0.72, gain: 0.12, attack: 0.06, lowpass: lp, lowpassEnd: lp * 0.45 });
    tone(ctx, bus, { type: 'sine', freq: root * 2, start: when + 0.14, dur: 0.56, gain: 0.08, attack: 0.04 });
    burst(ctx, bus, { start: when, dur: 0.6, gain: 0.06, filter: 'bandpass', freq: lerp(500, 1800, strength), freqEnd: lerp(300, 2400, strength), q: 2, attack: 0.08 });
  },

  // shifting sky/weather gust: filtered wind sweep scaled by severity (clear=airy, storm/blizzard=howling)
  weather(ctx, bus, strength, when) {
    const fStart = lerp(1100, 320, strength);
    const fEnd = lerp(2200, 1450, strength);
    burst(ctx, bus, { start: when, dur: 0.65, gain: 0.07 + 0.16 * strength, filter: 'bandpass', freq: fStart, freqEnd: fEnd, q: lerp(1.5, 4.5, strength), attack: 0.09 });
    if (strength >= 0.55) {
      tone(ctx, bus, { type: 'sine', freq: lerp(140, 82, strength), freqEnd: lerp(110, 52, strength), start: when + 0.04, dur: 0.55, gain: 0.1 + 0.14 * strength, attack: 0.06 });
    } else {
      tone(ctx, bus, { type: 'sine', freq: lerp(660, 440, strength), freqEnd: lerp(880, 523, strength), start: when + 0.05, dur: 0.35, gain: 0.07, attack: 0.04 });
    }
  },

  // storage reached cap: clean glassy vessel-filled bell chime
  storeFull(ctx, bus, _strength, when) {
    tone(ctx, bus, { type: 'sine', freq: 587.33, start: when, dur: 0.16, gain: 0.14, attack: 0.003 });
    tone(ctx, bus, { type: 'sine', freq: 880, start: when + 0.075, dur: 0.3, gain: 0.16, attack: 0.003 });
    tone(ctx, bus, { type: 'triangle', freq: 1760, start: when + 0.075, dur: 0.22, gain: 0.06, attack: 0.002 });
  },

  // stock spilled from lost cap: hollow descending spill + pouring noise
  capLost(ctx, bus, strength, when) {
    const g = 0.14 + 0.1 * strength;
    tone(ctx, bus, { type: 'triangle', freq: 440, freqEnd: 175, start: when, dur: 0.34, gain: g, attack: 0.004, lowpass: 1400, lowpassEnd: 340 });
    tone(ctx, bus, { type: 'sawtooth', freq: 220, freqEnd: 110, start: when + 0.04, dur: 0.3, gain: g * 0.55, attack: 0.005, lowpass: 650, lowpassEnd: 200 });
    burst(ctx, bus, { start: when + 0.02, dur: 0.38, gain: g * 0.75, filter: 'bandpass', freq: 1300, freqEnd: 380, q: 2.2, attack: 0.01 });
  },

  // food source finished: subtle dry hollow pop + falling pluck
  foodDepleted(ctx, bus, _strength, when) {
    click(ctx, bus, when, 1500, 0.09, 0.015);
    tone(ctx, bus, { type: 'triangle', freq: 392, freqEnd: 233.08, start: when + 0.01, dur: 0.18, gain: 0.12, attack: 0.003, lowpass: 1200, lowpassEnd: 400 });
  },
};

/** play one cue on `bus` at audio-clock time `when` */
export function playCue(ctx: AudioContext, bus: AudioNode, cue: CueName, strength: number, when: number): void {
  recipes[cue](ctx, bus, Math.min(1, Math.max(0, strength)), when);
}
