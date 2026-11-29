import { defaultMusicState } from './director';
import type { MusicState } from './director';
import type { Season, Weather } from '../sim/types';

/**
 * Generative reactive ambient music (A5): a held drone, sparse pentatonic plucks, and reactive
 * layers (bass pulse, combat percussion, low tension, comeback triumph shimmer, and weather
 * atmosphere) driven by `MusicState` from the director. The pure parts (plan, scheduler, mix
 * calculation) are separate from Web Audio so they can be tested without audio.
 */
export const BPM = 56;
export const BEATS_PER_BAR = 4;
export const BARS = 8;
export const LOOP_SECONDS = (BARS * BEATS_PER_BAR * 60) / BPM;
export const BAR_SECONDS = (BEATS_PER_BAR * 60) / BPM;
const BEAT_SECONDS = 60 / BPM;
/** how far ahead of the audio clock notes are queued */
export const LOOKAHEAD_SECONDS = 0.4;
/** how often the scheduler wakes up */
export const TICK_MS = 100;

/** A minor pentatonic over two octaves: A C D E G, in Hz */
export const SCALE_HZ: readonly number[] = [220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 783.99];

export interface PlannedNote {
  /** seconds from the start of the bar */
  at: number;
  freq: number;
  /** seconds */
  dur: number;
  /** 0..1 */
  gain: number;
}

/** small deterministic generator (mulberry32); local so audio stays free of sim imports */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** the notes of every bar of the loop: 0 to 3 sparse plucks per bar, always on the scale */
export function planMusic(seed: number): PlannedNote[][] {
  const next = rng(seed);
  const beat = 60 / BPM;
  const bars: PlannedNote[][] = [];
  let degree = 2;
  for (let bar = 0; bar < BARS; bar++) {
    const notes: PlannedNote[] = [];
    const count = bar % 4 === 3 ? 1 + Math.floor(next() * 2) : Math.floor(next() * 4);
    // shuffle the four beats with a seeded Fisher-Yates, so the result does not depend on the engine's sort
    const beats = [0, 1, 2, 3];
    for (let i = beats.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [beats[i], beats[j]] = [beats[j] as number, beats[i] as number];
    }
    const slots = beats.slice(0, count).sort((x, y) => x - y);
    for (const slot of slots) {
      // wander by a step or two so it sounds like a tune, not random notes
      degree = Math.min(SCALE_HZ.length - 1, Math.max(0, degree + Math.floor(next() * 5) - 2));
      notes.push({ at: slot * beat + (next() < 0.3 ? beat / 2 : 0), freq: SCALE_HZ[degree] as number, dur: 1.6 + next() * 1.4, gain: 0.5 + next() * 0.5 });
    }
    bars.push(notes);
  }
  return bars;
}

export interface ScheduledNote {
  /** audio-clock time to start */
  time: number;
  freq: number;
  dur: number;
  gain: number;
}

/**
 * Hands out the notes that fall due before `now + lookahead`, looping the plan forever. It never
 * queues further ahead than the lookahead, however long it was since the last call.
 */
export class MusicScheduler {
  private bar = 0;
  private barTime: number;
  private index = 0;
  private readonly plan: PlannedNote[][];

  constructor(seed: number, startTime: number, private readonly lookahead = LOOKAHEAD_SECONDS) {
    this.plan = planMusic(seed);
    this.barTime = startTime;
  }

  advance(now: number): ScheduledNote[] {
    const out: ScheduledNote[] = [];
    const horizon = now + this.lookahead;
    // a long pause (a hidden tab): skip ahead instead of dumping a backlog of old notes
    if (this.barTime + BAR_SECONDS < now) {
      const skipped = Math.floor((now - this.barTime) / BAR_SECONDS);
      this.barTime += skipped * BAR_SECONDS;
      this.bar = (this.bar + skipped) % BARS;
      this.index = 0;
    }
    for (;;) {
      const notes = this.plan[this.bar] as PlannedNote[];
      while (this.index < notes.length) {
        const n = notes[this.index] as PlannedNote;
        const time = this.barTime + n.at;
        if (time >= horizon) return out;
        if (time >= now - 0.02) out.push({ time, freq: n.freq, dur: n.dur, gain: n.gain });
        this.index++;
      }
      if (this.barTime + BAR_SECONDS >= horizon) return out;
      this.barTime += BAR_SECONDS;
      this.bar = (this.bar + 1) % BARS;
      this.index = 0;
    }
  }
}

export interface MusicMix {
  droneGain: number;
  droneCutoff: number;
  tensionGain: number;
  melodyGain: number;
  pitchRatio: number;
  pulseGain: number;
  /** 1 = quarter-beat pulse, 2 = eighth-beat pulse during fights */
  pulseSubdivisions: 1 | 2;
  combatGain: number;
  triumphGain: number;
  weatherGain: number;
  weatherFilterType: BiquadFilterType;
  weatherFilterFreq: number;
  weatherFilterQ: number;
  /** filter cutoff for recorded tracks on the music bus (Hz) */
  trackCutoff: number;
  /** subtle level trim for recorded tracks (0.85..1.12) */
  trackGain: number;
}

const SEASON_COLOR: Record<Season, { pitch: number; cutoff: number }> = {
  spring: { pitch: 1, cutoff: 340 },
  summer: { pitch: 1.0595, cutoff: 430 }, // warm brighter semitone lift
  fall: { pitch: 0.9439, cutoff: 290 }, // deeper amber tone
  winter: { pitch: 0.8909, cutoff: 230 }, // stark cool whole-tone drop
};

const WEATHER_BED: Record<Weather, { type: BiquadFilterType; freq: number; q: number; trackCut: number }> = {
  clear: { type: 'bandpass', freq: 900, q: 1, trackCut: 18000 },
  fog: { type: 'lowpass', freq: 280, q: 1.2, trackCut: 5200 },
  rain: { type: 'bandpass', freq: 1450, q: 0.9, trackCut: 9500 },
  frost: { type: 'highpass', freq: 2600, q: 2.2, trackCut: 12000 },
  snow: { type: 'bandpass', freq: 1800, q: 1.3, trackCut: 7000 },
  storm: { type: 'bandpass', freq: 560, q: 2.2, trackCut: 11000 },
  blizzard: { type: 'bandpass', freq: 780, q: 3.4, trackCut: 6400 },
};

/** pure mapping from director MusicState to synth & bus parameters (testable without Web Audio) */
export function musicMixForState(state: MusicState): MusicMix {
  const sCol = SEASON_COLOR[state.season];
  const wBed = WEATHER_BED[state.weather];
  const l = state.layers;

  const droneGain = 0.035 + l.ambient * 0.065;
  const moodLift = state.mood === 'comeback' || state.mood === 'victory' ? 120 : state.mood === 'lastStand' || state.mood === 'losing' ? -45 : 0;
  const droneCutoff = Math.max(160, Math.min(900, sCol.cutoff + state.intensity * 260 + moodLift - (state.weather === 'fog' ? 70 * state.weatherIntensity : 0)));

  const pitchRatio = state.mood === 'comeback' || state.mood === 'victory' ? sCol.pitch * 1.0595 : sCol.pitch;
  const pulseSubdivisions: 1 | 2 = l.combat >= 0.35 || state.intensity >= 0.65 ? 2 : 1;

  // recorded tracks breathe gently: veiled in fog/winter calm, open and present in fights and comebacks
  const weatherCut = 18000 - (18000 - wBed.trackCut) * Math.max(0.25, state.weatherIntensity);
  const seasonCap = state.season === 'winter' ? 11000 : state.season === 'fall' ? 14000 : 18000;
  const openForAction = state.intensity * 9000;
  const trackCutoff = Math.max(3800, Math.min(20000, Math.min(weatherCut, seasonCap) + openForAction));
  const trackGain = 0.88 + state.intensity * 0.24;

  return {
    droneGain,
    droneCutoff,
    tensionGain: l.tension * 0.075,
    melodyGain: 0.04 + l.melody * 0.14,
    pitchRatio,
    pulseGain: l.pulse * 0.16,
    pulseSubdivisions,
    combatGain: l.combat * 0.19,
    triumphGain: l.triumph * 0.13,
    weatherGain: l.weather * 0.065,
    weatherFilterType: wBed.type,
    weatherFilterFreq: wBed.freq,
    weatherFilterQ: wBed.q,
    trackCutoff,
    trackGain,
  };
}

function makeNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
  if (typeof ctx.createBuffer !== 'function') return null;
  const len = Math.max(1, ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let s = 0x243f6a88;
  for (let i = 0; i < data.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    data[i] = ((s >>> 0) / 4294967296) * 2 - 1;
  }
  return buf;
}

function smoothParam(param: AudioParam, value: number, now: number, tau = 0.6): void {
  if (typeof param.setTargetAtTime === 'function') param.setTargetAtTime(value, now, tau);
  else param.value = value;
}

/** the Web Audio side: reactive drone, scheduled plucks, pulse/combat/triumph layers, and weather bed */
export class Music {
  private timer: ReturnType<typeof setInterval> | null = null;
  private drone: {
    oscs: OscillatorNode[];
    gain: GainNode;
    filter: BiquadFilterNode;
    tensionGain: GainNode;
    weatherSrc: AudioBufferSourceNode | null;
    weatherFilter: BiquadFilterNode | null;
    weatherGain: GainNode | null;
  } | null = null;
  private scheduler: MusicScheduler | null = null;
  private state: MusicState = defaultMusicState();
  private mix: MusicMix = musicMixForState(this.state);
  private nextStepTime = 0;
  private stepIndex = 0;

  constructor(
    private readonly ctx: AudioContext,
    private readonly bus: AudioNode,
    private readonly seed = 0x51ed,
  ) {}

  get playing(): boolean {
    return this.timer !== null;
  }

  /** update reactive layers, tone and weather bed from the director's latest music state */
  setState(state: MusicState): void {
    this.state = state;
    this.mix = musicMixForState(state);
    this.applyMix();
  }

  private applyMix(): void {
    const d = this.drone;
    if (!d) return;
    try {
      const now = this.ctx.currentTime;
      smoothParam(d.gain.gain, this.mix.droneGain, now, 0.7);
      smoothParam(d.filter.frequency, this.mix.droneCutoff, now, 0.7);
      smoothParam(d.tensionGain.gain, Math.max(0.0001, this.mix.tensionGain), now, 0.6);
      if (d.weatherFilter && d.weatherGain) {
        d.weatherFilter.type = this.mix.weatherFilterType;
        smoothParam(d.weatherFilter.frequency, this.mix.weatherFilterFreq, now, 0.8);
        d.weatherFilter.Q.value = this.mix.weatherFilterQ;
        smoothParam(d.weatherGain.gain, Math.max(0.0001, this.mix.weatherGain), now, 0.9);
      }
    } catch {
      /* ignore */
    }
  }

  start(): void {
    if (this.timer) return;
    const ctx = this.ctx;
    // the drone: two detuned saws plus a fifth sine through a low-pass, breathing slowly
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.gain.linearRampToValueAtTime(this.mix.droneGain, ctx.currentTime + 3);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = this.mix.droneCutoff;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 90;
    lfo.connect(lfoGain);
    lfoGain.connect(lp.frequency);
    const oscs = [110, 110.7, 164.8].map((f, i) => {
      const o = ctx.createOscillator();
      o.type = i === 2 ? 'sine' : 'sawtooth';
      o.frequency.value = f;
      o.connect(lp);
      o.start();
      return o;
    });
    lfo.start();
    oscs.push(lfo);
    lp.connect(gain);
    gain.connect(this.bus);

    // dark tension layer: low dissonant minor-second/tritone sub drone that fades in when losing ground
    const tensionGain = ctx.createGain();
    tensionGain.gain.value = Math.max(0.0001, this.mix.tensionGain);
    const tensionLp = ctx.createBiquadFilter();
    tensionLp.type = 'lowpass';
    tensionLp.frequency.value = 210;
    for (const f of [77.78, 116.54]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(tensionLp);
      o.start();
      oscs.push(o);
    }
    tensionLp.connect(tensionGain);
    tensionGain.connect(this.bus);

    // continuous weather noise bed (rain/wind/fog/blizzard), silent when weather is clear
    let weatherSrc: AudioBufferSourceNode | null = null;
    let weatherFilter: BiquadFilterNode | null = null;
    let weatherGain: GainNode | null = null;
    const noise = makeNoiseBuffer(ctx);
    if (noise && typeof ctx.createBufferSource === 'function') {
      weatherSrc = ctx.createBufferSource();
      weatherSrc.buffer = noise;
      weatherSrc.loop = true;
      weatherFilter = ctx.createBiquadFilter();
      weatherFilter.type = this.mix.weatherFilterType;
      weatherFilter.frequency.value = this.mix.weatherFilterFreq;
      weatherFilter.Q.value = this.mix.weatherFilterQ;
      weatherGain = ctx.createGain();
      weatherGain.gain.value = Math.max(0.0001, this.mix.weatherGain);
      weatherSrc.connect(weatherFilter);
      weatherFilter.connect(weatherGain);
      weatherGain.connect(this.bus);
      weatherSrc.start();
    }

    this.drone = { oscs, gain, filter: lp, tensionGain, weatherSrc, weatherFilter, weatherGain };
    this.scheduler = new MusicScheduler(this.seed, ctx.currentTime + 0.1);
    this.nextStepTime = ctx.currentTime + 0.1;
    this.stepIndex = 0;
    this.timer = setInterval(() => this.pump(), TICK_MS);
    this.pump();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const d = this.drone;
    this.drone = null;
    if (d) {
      try {
        const now = this.ctx.currentTime;
        d.gain.gain.cancelScheduledValues(now);
        d.gain.gain.setTargetAtTime(0.0001, now, 0.3);
        d.tensionGain.gain.cancelScheduledValues(now);
        d.tensionGain.gain.setTargetAtTime(0.0001, now, 0.3);
        if (d.weatherGain) {
          d.weatherGain.gain.cancelScheduledValues(now);
          d.weatherGain.gain.setTargetAtTime(0.0001, now, 0.3);
        }
        for (const o of d.oscs) o.stop(now + 1.5);
        d.weatherSrc?.stop(now + 1.5);
      } catch {
        /* already stopped */
      }
    }
    this.scheduler = null;
  }

  private pump(): void {
    const sched = this.scheduler;
    if (!sched) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const mix = this.mix;

    // melodic plucks colored by season and mood
    for (const n of sched.advance(now)) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = n.freq * mix.pitchRatio;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, n.time);
      env.gain.linearRampToValueAtTime(mix.melodyGain * n.gain, n.time + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, n.time + n.dur);
      osc.connect(env);
      env.connect(this.bus);
      osc.start(n.time);
      osc.stop(n.time + n.dur + 0.05);

      // uplifting octave/fifth shimmer during comeback or victory
      if (mix.triumphGain > 0.008) {
        const hi = ctx.createOscillator();
        hi.type = 'sine';
        hi.frequency.value = n.freq * mix.pitchRatio * 1.5;
        const hEnv = ctx.createGain();
        hEnv.gain.setValueAtTime(0.0001, n.time + 0.02);
        hEnv.gain.linearRampToValueAtTime(mix.triumphGain * n.gain, n.time + 0.05);
        hEnv.gain.exponentialRampToValueAtTime(0.0001, n.time + n.dur * 0.85);
        hi.connect(hEnv);
        hEnv.connect(this.bus);
        hi.start(n.time + 0.02);
        hi.stop(n.time + n.dur + 0.04);
      }
    }

    // beat-locked pulse & combat percussion layers
    const stepDur = BEAT_SECONDS / 2; // eighth-note grid
    const horizon = now + LOOKAHEAD_SECONDS;
    if (this.nextStepTime < now - stepDur) {
      const skip = Math.floor((now - this.nextStepTime) / stepDur);
      this.nextStepTime += skip * stepDur;
      this.stepIndex += skip;
    }
    while (this.nextStepTime < horizon) {
      const t = this.nextStepTime;
      const step = this.stepIndex % 8;
      const onBeat = step % 2 === 0;

      // rhythmic bass pulse on rival contact & fights
      if (mix.pulseGain > 0.006 && (onBeat || mix.pulseSubdivisions === 2)) {
        const bassHz = (step === 0 || step === 4 ? 110 : step === 6 ? 98 : 82.41) * (this.state.mood === 'lastStand' ? 0.9439 : 1);
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(bassHz, t);
        const env = ctx.createGain();
        const peak = mix.pulseGain * (onBeat ? 1 : 0.6);
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(peak, t + 0.008);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
        osc.connect(env);
        env.connect(this.bus);
        osc.start(t);
        osc.stop(t + 0.28);
      }

      // percussive war drive during active fights
      if (mix.combatGain > 0.006 && (step === 0 || step === 3 || step === 4 || step === 6)) {
        const accent = step === 0 || step === 4 ? 1 : 0.6;
        const kick = ctx.createOscillator();
        kick.type = 'sine';
        kick.frequency.setValueAtTime(step === 0 ? 130 : 105, t);
        kick.frequency.exponentialRampToValueAtTime(42, t + 0.14);
        const kEnv = ctx.createGain();
        kEnv.gain.setValueAtTime(0.0001, t);
        kEnv.gain.linearRampToValueAtTime(mix.combatGain * accent, t + 0.003);
        kEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        kick.connect(kEnv);
        kEnv.connect(this.bus);
        kick.start(t);
        kick.stop(t + 0.2);
      }

      this.nextStepTime += stepDur;
      this.stepIndex++;
    }
  }
}
