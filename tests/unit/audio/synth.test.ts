import { describe, expect, it, vi } from 'vitest';
import { CUE_RULES } from '../../../src/audio/cues';
import type { CueName } from '../../../src/audio/cues';
import { playCue, recipes } from '../../../src/audio/synth';

interface RecordedOsc {
  type: string;
  startFreq: number | null;
  endFreq: number | null;
  startTime: number | null;
  stopTime: number | null;
}

function spyContext() {
  const oscs: RecordedOsc[] = [];
  const bursts: { filterType: string; freq: number | null }[] = [];
  const expTargets: number[] = [];

  const makeParam = (onSet?: (v: number) => void, onEnd?: (v: number) => void) => ({
    value: 1,
    setValueAtTime: vi.fn((v: number) => onSet?.(v)),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn((v: number) => {
      expTargets.push(v);
      onEnd?.(v);
    }),
    cancelScheduledValues: vi.fn(),
    setTargetAtTime: vi.fn(),
  });

  const ctx = {
    currentTime: 0,
    sampleRate: 8000,
    createGain: vi.fn(() => ({ gain: makeParam(), connect: vi.fn(), disconnect: vi.fn() })),
    createOscillator: vi.fn(() => {
      const rec: RecordedOsc = { type: 'sine', startFreq: null, endFreq: null, startTime: null, stopTime: null };
      oscs.push(rec);
      const o = {
        get type() {
          return rec.type;
        },
        set type(v: string) {
          rec.type = v;
        },
        frequency: makeParam(
          (v) => {
            if (rec.startFreq === null) rec.startFreq = v;
          },
          (v) => {
            rec.endFreq = v;
          },
        ),
        connect: vi.fn(),
        start: vi.fn((t = 0) => {
          rec.startTime = t;
        }),
        stop: vi.fn((t = 0) => {
          rec.stopTime = t;
        }),
      };
      return o;
    }),
    createBiquadFilter: vi.fn(() => {
      const rec = { filterType: 'lowpass', freq: null as number | null };
      bursts.push(rec);
      return {
        get type() {
          return rec.filterType;
        },
        set type(v: string) {
          rec.filterType = v;
        },
        frequency: makeParam((v) => {
          if (rec.freq === null) rec.freq = v;
        }),
        Q: { value: 1 },
        connect: vi.fn(),
      };
    }),
    createBufferSource: vi.fn(() => ({ buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn() })),
    createBuffer: vi.fn((_c: number, n: number) => ({ getChannelData: () => new Float32Array(n) })),
  };
  return { ctx: ctx as unknown as AudioContext, bus: {} as AudioNode, oscs, bursts, expTargets };
}

describe('synth recipes (sound effects)', () => {
  const allCues = Object.keys(CUE_RULES) as CueName[];

  it('every cue in CUE_RULES has a synth recipe and schedules valid positive ramp targets', () => {
    for (const cue of allCues) {
      expect(typeof recipes[cue]).toBe('function');
      for (const strength of [0, 0.5, 1]) {
        const { ctx, bus, oscs, bursts, expTargets } = spyContext();
        expect(() => playCue(ctx, bus, cue, strength, 1.0)).not.toThrow();
        expect(oscs.length + bursts.length, `${cue} produced no audio nodes`).toBeGreaterThan(0);
        for (const v of expTargets) expect(v, `${cue} had non-positive exponential ramp`).toBeGreaterThan(0);
        for (const o of oscs) {
          expect(o.startTime).not.toBeNull();
          expect(o.stopTime).not.toBeNull();
          expect(o.stopTime as number).toBeGreaterThan(o.startTime as number);
        }
      }
    }
  });

  it('keeps paired cues sonically distinct in pitch and timbre', () => {
    const capture = (cue: CueName, strength = 0.8) => {
      const s = spyContext();
      playCue(s.ctx, s.bus, cue, strength, 0);
      return s;
    };

    // place vs upgrade: upgrade reaches higher crystalline register
    const placeMax = Math.max(...capture('place').oscs.map((o) => o.startFreq ?? 0));
    const upgradeMax = Math.max(...capture('upgrade').oscs.map((o) => o.startFreq ?? 0));
    expect(upgradeMax).toBeGreaterThan(placeMax);

    // frontWon vs frontLost: won is brighter/higher, lost uses deeper sawtooth tones
    const won = capture('frontWon');
    const lost = capture('frontLost');
    expect(Math.max(...won.oscs.map((o) => o.startFreq ?? 0))).toBeGreaterThan(Math.max(...lost.oscs.map((o) => o.startFreq ?? 0)));

    // season scales pitch with strength (winter deeper than summer)
    const winter = capture('season', 0.2);
    const summer = capture('season', 1);
    expect(Math.max(...summer.oscs.map((o) => o.startFreq ?? 0))).toBeGreaterThan(Math.max(...winter.oscs.map((o) => o.startFreq ?? 0)));

    // grow scales pitch with strength
    const smallGrow = capture('grow', 0.1);
    const bigGrow = capture('grow', 1);
    expect(bigGrow.oscs[0]!.startFreq as number).toBeGreaterThan(smallGrow.oscs[0]!.startFreq as number);
  });
});
