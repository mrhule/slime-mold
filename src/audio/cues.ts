/**
 * The cue vocabulary and its rate rules (data-model.md "Cue table"). Shared by the director (which
 * asks for cues), the limiter (which admits them) and the synth (which plays them).
 */
export type CueName =
  | 'grow'
  | 'squelch'
  | 'warn'
  | 'land'
  | 'place'
  | 'refuse'
  | 'evolve'
  | 'upgrade'
  | 'demolish'
  | 'wither'
  | 'frontWon'
  | 'frontLost'
  | 'roundStart'
  | 'roundWin'
  | 'roundLose'
  | 'thunder'
  | 'burst'
  | 'rivalEliminated'
  | 'orphan'
  | 'season'
  | 'weather'
  | 'storeFull'
  | 'capLost'
  | 'foodDepleted';

/** one thing to play; `strength` (0..1) scales volume and pitch */
export interface CueRequest {
  cue: CueName;
  strength: number;
}

export interface CueRule {
  /** fewest milliseconds between two plays of this cue */
  minIntervalMs: number;
  /** most plays in any one second */
  maxPerSecond: number;
  /** important cues skip the minimum interval (they still count toward the caps) */
  bypass: boolean;
  /** how long the sound rings, for the voice count */
  durationMs: number;
}

export const CUE_RULES: Record<CueName, CueRule> = {
  grow: { minIntervalMs: 90, maxPerSecond: 6, bypass: false, durationMs: 110 },
  squelch: { minIntervalMs: 200, maxPerSecond: 3, bypass: false, durationMs: 250 },
  warn: { minIntervalMs: 0, maxPerSecond: 2, bypass: true, durationMs: 560 },
  land: { minIntervalMs: 0, maxPerSecond: 2, bypass: true, durationMs: 460 },
  place: { minIntervalMs: 80, maxPerSecond: 4, bypass: false, durationMs: 260 },
  refuse: { minIntervalMs: 150, maxPerSecond: 3, bypass: false, durationMs: 240 },
  evolve: { minIntervalMs: 0, maxPerSecond: 1, bypass: true, durationMs: 1150 },
  upgrade: { minIntervalMs: 100, maxPerSecond: 3, bypass: false, durationMs: 460 },
  demolish: { minIntervalMs: 100, maxPerSecond: 3, bypass: false, durationMs: 440 },
  wither: { minIntervalMs: 1500, maxPerSecond: 1, bypass: false, durationMs: 680 },
  frontWon: { minIntervalMs: 550, maxPerSecond: 2, bypass: false, durationMs: 440 },
  frontLost: { minIntervalMs: 550, maxPerSecond: 2, bypass: false, durationMs: 460 },
  roundStart: { minIntervalMs: 0, maxPerSecond: 1, bypass: true, durationMs: 760 },
  roundWin: { minIntervalMs: 0, maxPerSecond: 1, bypass: true, durationMs: 1250 },
  roundLose: { minIntervalMs: 0, maxPerSecond: 1, bypass: true, durationMs: 1200 },
  thunder: { minIntervalMs: 300, maxPerSecond: 2, bypass: true, durationMs: 780 },
  burst: { minIntervalMs: 0, maxPerSecond: 1, bypass: true, durationMs: 960 },
  rivalEliminated: { minIntervalMs: 0, maxPerSecond: 2, bypass: true, durationMs: 960 },
  orphan: { minIntervalMs: 600, maxPerSecond: 2, bypass: false, durationMs: 420 },
  season: { minIntervalMs: 1000, maxPerSecond: 1, bypass: true, durationMs: 860 },
  weather: { minIntervalMs: 1000, maxPerSecond: 1, bypass: false, durationMs: 720 },
  storeFull: { minIntervalMs: 1200, maxPerSecond: 1, bypass: false, durationMs: 440 },
  capLost: { minIntervalMs: 800, maxPerSecond: 2, bypass: false, durationMs: 500 },
  foodDepleted: { minIntervalMs: 400, maxPerSecond: 2, bypass: false, durationMs: 280 },
};

/** about this many sounds may ring at once; extra requests are dropped (A4) */
export const MAX_VOICES = 12;
