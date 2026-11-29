import type { Season, SimEvent, Weather } from '../sim/types';
import type { CueName, CueRequest } from './cues';

export type RunPhase = 'title' | 'playing' | 'paused' | 'roundEnd';

export type MusicMood = 'calm' | 'contact' | 'battle' | 'losing' | 'comeback' | 'lastStand' | 'victory' | 'defeat';

export interface MusicLayers {
  /** base ambient drone / bed (0..1) */
  ambient: number;
  /** melodic plucks / exploration motifs (0..1) */
  melody: number;
  /** rhythmic bass/pulse: rises on rival contact and active fights (0..1) */
  pulse: number;
  /** percussive war drive: kicks in during active fights (0..1) */
  combat: number;
  /** dark low tension: rises when losing ground, under peril, or in harsh weather (0..1) */
  tension: number;
  /** bright uplifting harmonic swell: rises when winning back ground or surging (0..1) */
  triumph: number;
  /** atmospheric texture driven by weather and season (0..1) */
  weather: number;
}

export interface MusicState {
  /** overall musical energy 0..1 */
  intensity: number;
  /** high-level mood for layers, tracks and coordination */
  mood: MusicMood;
  /** individual reactive layer levels 0..1 */
  layers: MusicLayers;
  /** territory/fight momentum: -1 (losing fast) .. 0 (steady) .. +1 (winning back ground) */
  momentum: number;
  /** true when the player is actively winning back ground (suppresses Last Stand) */
  winningBackGround: boolean;
  /** current season and weather shaping timbre and atmosphere */
  season: Season;
  weather: Weather;
  weatherIntensity: number;
}

/** everything the director reads each rendered frame: plain values, no world access */
export interface DirectorSnapshot {
  /** the player's mold id (events are filtered to it) */
  playerId: number;
  /** wall-clock milliseconds, for the one-second front window and smoothing */
  nowMs: number;
  playerCells: number;
  playerGathered: number;
  runState: RunPhase;
  /** how the round ended, once `runState` is `roundEnd` */
  outcome: 'victory' | 'defeat' | null;
  /** `cellDied` events visible to the player right now (fog already applied, A3) */
  visibleDeaths: { own: boolean; byEnemy: boolean }[];
  /** the frame's other events (drops, buildings, rejections, climate, eliminations) */
  events: readonly SimEvent[];
  /** optional: total cells held by all living rivals, for share/comeback tracking */
  enemyCells?: number;
  /** optional: player's cells currently touching a rival */
  frontCells?: number;
  /** optional: current season (also updated from `seasonChanged` events) */
  season?: Season;
  /** optional: current weather (also updated from `weatherChanged` events) */
  weather?: Weather;
  /** optional: current weather strength 0..1 */
  weatherIntensity?: number;
  /** optional: component ids owned by the player (filters `storeFull` and `capLost` against fog leaks) */
  playerComponents?: ReadonlySet<number>;
  /** optional: food source ids currently visible to the player (filters `foodDepleted` against fog leaks) */
  visibleFoodIds?: ReadonlySet<number>;
  /** optional: true while the player's stock is at its cap (rising edge triggers `storeFull`) */
  playerStockFull?: boolean;
}

const FRONT_WINDOW_MS = 1000;
const FIGHT_WINDOW_MS = 4000;
const MOMENTUM_WINDOW_MS = 10_000;
const BURST_BOOST_MS = 6000;
const ELIM_BOOST_MS = 4000;
const TAU_RISE_S = 0.8;
const TAU_FALL_S = 2.4;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const clamp11 = (v: number): number => Math.min(1, Math.max(-1, v));

const SEASON_STRENGTH: Record<Season, number> = {
  spring: 0.75,
  summer: 1,
  fall: 0.45,
  winter: 0.2,
};

const WEATHER_STRENGTH: Record<Weather, number> = {
  clear: 0.2,
  fog: 0.38,
  rain: 0.55,
  frost: 0.6,
  snow: 0.68,
  storm: 0.92,
  blizzard: 1,
};

const DEFAULT_WEATHER_INTENSITY: Record<Weather, number> = {
  clear: 0,
  fog: 0.6,
  rain: 0.7,
  frost: 0.65,
  snow: 0.7,
  storm: 0.9,
  blizzard: 1,
};

const SEASON_MODS: Record<Season, { intensity: number; melody: number; tension: number; weatherBase: number }> = {
  spring: { intensity: 0, melody: 0.1, tension: 0, weatherBase: 0 },
  summer: { intensity: 0.06, melody: 0.12, tension: 0, weatherBase: 0 },
  fall: { intensity: 0.02, melody: -0.05, tension: 0.07, weatherBase: 0.06 },
  winter: { intensity: -0.02, melody: -0.14, tension: 0.13, weatherBase: 0.14 },
};

const WEATHER_MODS: Record<Weather, { weather: number; tension: number; intensity: number }> = {
  clear: { weather: 0, tension: 0, intensity: 0 },
  fog: { weather: 0.35, tension: 0.1, intensity: 0.02 },
  rain: { weather: 0.52, tension: 0.05, intensity: 0.06 },
  frost: { weather: 0.42, tension: 0.09, intensity: 0.03 },
  snow: { weather: 0.48, tension: 0.07, intensity: 0.02 },
  storm: { weather: 0.85, tension: 0.24, intensity: 0.22 },
  blizzard: { weather: 1, tension: 0.3, intensity: 0.26 },
};

export function defaultMusicState(): MusicState {
  return {
    intensity: 0.15,
    mood: 'calm',
    layers: { ambient: 0.55, melody: 0.5, pulse: 0, combat: 0, tension: 0, triumph: 0, weather: 0 },
    momentum: 0,
    winningBackGround: false,
    season: 'spring',
    weather: 'clear',
    weatherIntensity: 0,
  };
}

function approach(current: number, target: number, dtSec: number): number {
  if (dtSec <= 0) return current;
  const tau = target > current ? TAU_RISE_S : TAU_FALL_S;
  const alpha = 1 - Math.exp(-dtSec / tau);
  return current + (target - current) * alpha;
}

/**
 * Turns game state into cue requests (contracts/audio-cues.md) and reactive music state (intensity
 * and layers). Pure apart from the memory it keeps between frames: the previous snapshot's counters,
 * rolling combat/momentum windows, and smoothed music state. Called once per rendered frame, so 2x
 * and 3x speed do not multiply cues (A7), and it never touches the sim (Constitution I).
 */
export class Director {
  private prevCells: number | null = null;
  private prevGathered = 0;
  private prevState: RunPhase | null = null;
  private prevStockFull = false;
  private window: { t: number; own: boolean }[] = [];

  // reactive music memory
  private fightWindow: { t: number; own: boolean }[] = [];
  private trend: { t: number; cells: number; share: number | null }[] = [];
  private peakCells = 0;
  private lowShare = 1;
  private hasMetRival = false;
  private season: Season = 'spring';
  private weather: Weather = 'clear';
  private weatherIntensity = 0;
  private burstBoostUntil = -Infinity;
  private elimBoostUntil = -Infinity;
  private prevNowMs: number | null = null;
  private musicState: MusicState = defaultMusicState();

  /** current reactive music state (intensity, layers, mood, season, weather) */
  get music(): MusicState {
    return this.musicState;
  }

  /** a new round replaced the world: counters start over, so the jump in cells is not a growth sound */
  rebase(): void {
    this.prevCells = null;
    this.prevGathered = 0;
    this.prevStockFull = false;
    this.window = [];
    this.fightWindow = [];
    this.trend = [];
    this.peakCells = 0;
    this.lowShare = 1;
    this.hasMetRival = false;
    this.burstBoostUntil = -Infinity;
    this.elimBoostUntil = -Infinity;
    this.prevNowMs = null;
    this.musicState = {
      ...defaultMusicState(),
      season: this.season,
      weather: this.weather,
      weatherIntensity: this.weatherIntensity,
    };
  }

  update(s: DirectorSnapshot): CueRequest[] {
    const out: CueRequest[] = [];
    const add = (cue: CueName, strength = 1): void => void out.push({ cue, strength: clamp01(strength) });
    const isBaseline = this.prevCells === null;

    // growth and absorption: the player's own mold only, from state deltas
    if (!isBaseline && this.prevCells !== null && s.playerCells > this.prevCells) add('grow', (s.playerCells - this.prevCells) / 8);
    if (!isBaseline && s.playerGathered > this.prevGathered + 1e-6) add('squelch', (s.playerGathered - this.prevGathered) / 2);
    this.prevCells = s.playerCells;
    this.prevGathered = s.playerGathered;

    // sync explicit climate fields when provided
    if (s.season !== undefined) this.season = s.season;
    if (s.weather !== undefined) {
      this.weather = s.weather;
      this.weatherIntensity = s.weather === 'clear' ? 0 : clamp01(s.weatherIntensity ?? DEFAULT_WEATHER_INTENSITY[s.weather]);
    } else if (s.weatherIntensity !== undefined) {
      this.weatherIntensity = this.weather === 'clear' ? 0 : clamp01(s.weatherIntensity);
    }

    // events: drops, thunder, climate and rival eliminations are global; placements/buildings/orphans filter to player
    let emittedStoreFull = false;
    for (const e of s.events) {
      if (e.type === 'dropWarning') add('warn');
      else if (e.type === 'dropLanded') add('land');
      else if (e.type === 'buildingPlaced' && e.mold === s.playerId) add('place');
      else if (e.type === 'commandRejected' && e.mold === s.playerId) add('refuse');
      else if (e.type === 'moldEvolved' && e.mold === s.playerId) add('evolve');
      else if (e.type === 'buildingUpgraded' && e.mold === s.playerId) add('upgrade');
      else if (e.type === 'buildingDestroyed' && e.mold === s.playerId) add('demolish');
      else if (e.type === 'lightning') add('thunder');
      else if (e.type === 'sporeBurst' && e.mold === s.playerId) {
        add('burst');
        this.burstBoostUntil = s.nowMs + BURST_BOOST_MS;
      } else if (e.type === 'moldEliminated' && e.mold !== s.playerId) {
        add('rivalEliminated');
        this.elimBoostUntil = s.nowMs + ELIM_BOOST_MS;
      } else if (e.type === 'pieceOrphaned' && e.mold === s.playerId) {
        add('orphan');
      } else if (e.type === 'seasonChanged') {
        this.season = e.season;
        add('season', SEASON_STRENGTH[e.season]);
      } else if (e.type === 'weatherChanged') {
        this.weather = e.weather;
        this.weatherIntensity = e.weather === 'clear' ? 0 : clamp01(s.weatherIntensity ?? DEFAULT_WEATHER_INTENSITY[e.weather]);
        // skip the initial clear-weather setup on frame 1
        if (!(isBaseline && e.weather === 'clear')) add('weather', WEATHER_STRENGTH[e.weather]);
      } else if (e.type === 'storeFull') {
        if (s.playerComponents?.has(e.componentId)) {
          add('storeFull');
          emittedStoreFull = true;
        }
      } else if (e.type === 'capLost') {
        if (!s.playerComponents || s.playerComponents.has(e.componentId)) {
          add('capLost', Math.max(0.35, e.amount / 30));
        }
      } else if (e.type === 'foodDepleted') {
        if (s.visibleFoodIds?.has(e.foodSourceId)) add('foodDepleted');
      }
    }

    // optional fallback edge for player stock filling up when caller passes `playerStockFull`
    if (s.playerStockFull !== undefined) {
      if (!isBaseline && s.playerStockFull && !this.prevStockFull && !emittedStoreFull) add('storeFull');
      this.prevStockFull = s.playerStockFull;
    }

    // veins of your own dying back with no enemy to blame (out of reach, starved, cut off): a soft sigh, not a fight
    const withered = s.visibleDeaths.filter((d) => d.own && !d.byEnemy).length;
    if (withered > 0) add('wither', withered / 6);

    // fronts: visible deaths over the last second, only when something new died this frame; only a kill by an enemy is a fight
    const fought = s.visibleDeaths.filter((d) => d.byEnemy);
    if (fought.length > 0) {
      for (const d of fought) {
        this.window.push({ t: s.nowMs, own: d.own });
        this.fightWindow.push({ t: s.nowMs, own: d.own });
      }
      this.window = this.window.filter((d) => s.nowMs - d.t <= FRONT_WINDOW_MS);
      const own = this.window.filter((d) => d.own).length;
      const enemy = this.window.length - own;
      if (enemy > own) add('frontWon', enemy / 10);
      else if (own > enemy) add('frontLost', own / 10);
    } else {
      this.window = this.window.filter((d) => s.nowMs - d.t <= FRONT_WINDOW_MS);
    }

    // run state changes: each jingle once, on the transition only
    if (this.prevState !== null && this.prevState !== s.runState) {
      if (s.runState === 'playing' && (this.prevState === 'title' || this.prevState === 'roundEnd')) add('roundStart');
      else if (s.runState === 'roundEnd' && this.prevState === 'playing') add(s.outcome === 'victory' ? 'roundWin' : 'roundLose');
    }
    this.prevState = s.runState;

    this.updateMusic(s);
    return out;
  }

  private updateMusic(s: DirectorSnapshot): void {
    const first = this.prevNowMs === null;
    const dtSec = first ? 0 : Math.max(0, Math.min(10, (s.nowMs - (this.prevNowMs as number)) / 1000));
    this.prevNowMs = s.nowMs;

    if (s.runState === 'paused') return;

    this.fightWindow = this.fightWindow.filter((d) => s.nowMs - d.t <= FIGHT_WINDOW_MS);
    const fightKills = this.fightWindow.length;
    const ownKills = this.fightWindow.filter((d) => d.own).length;
    const enemyKills = fightKills - ownKills;

    const total = s.enemyCells !== undefined ? s.playerCells + s.enemyCells : 0;
    const share = s.enemyCells !== undefined && total > 0 ? s.playerCells / total : null;

    if (s.runState === 'playing') {
      this.peakCells = Math.max(this.peakCells, s.playerCells);
      if (share !== null) this.lowShare = Math.min(this.lowShare, share);
      this.trend.push({ t: s.nowMs, cells: s.playerCells, share });
      while (this.trend.length > 1 && s.nowMs - (this.trend[1] as { t: number }).t >= MOMENTUM_WINDOW_MS) this.trend.shift();
    }

    const inContact = (s.frontCells ?? 0) > 0 || fightKills > 0;
    if (inContact) this.hasMetRival = true;

    const ago = this.trend[0] ?? { t: s.nowMs, cells: s.playerCells, share };
    const cellSlope = ago.cells > 0 ? clamp11(((s.playerCells - ago.cells) / Math.max(10, ago.cells)) * 3) : 0;
    const shareSlope = share !== null && ago.share !== null ? clamp11((share - ago.share) / 0.12) : null;
    const fightBalance = fightKills > 0 ? (enemyKills - ownKills) / fightKills : 0;

    let rawMomentum: number;
    if (shareSlope !== null) {
      rawMomentum = fightKills > 0 ? 0.55 * shareSlope + 0.25 * cellSlope + 0.2 * fightBalance : 0.65 * shareSlope + 0.35 * cellSlope;
      // if the player's own mold is actively growing and not losing fights, an unengaged rival booming elsewhere is not losing ground
      if (s.playerCells > ago.cells * 1.02 && ownKills <= enemyKills) rawMomentum = Math.max(rawMomentum, 0.05);
    } else {
      rawMomentum = fightKills > 0 ? 0.5 * cellSlope + 0.5 * fightBalance : cellSlope;
    }
    const momentum = s.runState === 'playing' ? clamp11(rawMomentum) : 0;

    // winning back ground: climbing in share without shrinking, or growing while ahead in momentum/fights
    const climbingShare = share !== null && ago.share !== null && share > ago.share + 0.01 && s.playerCells >= ago.cells;
    const growingStrong = s.playerCells > ago.cells && (momentum > 0.08 || (fightKills > 0 && enemyKills > ownKills));
    const winningBackGround = s.runState === 'playing' && (climbingShare || growingStrong || (momentum > 0.12 && ownKills <= enemyKills));

    const fightActivity = clamp01(fightKills / 10);
    const contactLevel =
      s.frontCells !== undefined
        ? s.frontCells > 0
          ? clamp01(0.35 + (s.frontCells / 16) * 0.65)
          : fightKills > 0
            ? clamp01(0.35 + fightActivity * 0.65)
            : 0
        : fightKills > 0
          ? clamp01(0.35 + fightActivity * 0.65)
          : 0;

    const shrunkBadly = this.peakCells >= 25 && s.playerCells <= this.peakCells * 0.45;
    const outgunned = this.hasMetRival && share !== null && share <= 0.32 && (s.enemyCells ?? 0) >= 25;
    const collapsing = inContact && momentum <= -0.35 && (share === null || share < 0.48);
    // Last Stand must NEVER play while the player is winning back ground
    const inLastStand = s.runState === 'playing' && !winningBackGround && (collapsing || ((shrunkBadly || outgunned) && (inContact || momentum < -0.05)));
    const wasInDanger = this.lowShare < 0.45 || (this.peakCells >= 25 && s.playerCells < this.peakCells * 0.78) || (share !== null && share < 0.48);

    const burstActive = s.nowMs <= this.burstBoostUntil;
    const elimActive = s.nowMs <= this.elimBoostUntil;

    let mood: MusicMood;
    if (s.runState === 'title') mood = 'calm';
    else if (s.runState === 'roundEnd') mood = s.outcome === 'victory' ? 'victory' : 'defeat';
    else if (inLastStand) mood = 'lastStand';
    else if (winningBackGround && (inContact || wasInDanger || fightKills > 0 || elimActive)) mood = 'comeback';
    else if (momentum <= -0.15 && (inContact || fightKills > 0 || shrunkBadly)) mood = 'losing';
    else if (fightActivity >= 0.25 || (inContact && fightKills >= 2) || burstActive) mood = 'battle';
    else if (inContact) mood = 'contact';
    else mood = 'calm';

    const sMod = SEASON_MODS[this.season];
    const wMod = WEATHER_MODS[this.weather];
    const wInt = this.weather === 'clear' ? 0 : this.weatherIntensity;

    let target: MusicLayers;
    let targetIntensity: number;

    if (mood === 'victory') {
      target = { ambient: 0.55, melody: 0.85, pulse: 0.2, combat: 0, tension: 0, triumph: 1, weather: clamp01(wMod.weather * wInt * 0.3) };
      targetIntensity = 0.65;
    } else if (mood === 'defeat') {
      target = { ambient: 0.65, melody: 0.2, pulse: 0, combat: 0, tension: 0.55, triumph: 0, weather: clamp01(sMod.weatherBase + wMod.weather * wInt * 0.6) };
      targetIntensity = 0.25;
    } else if (s.runState === 'title') {
      target = {
        ambient: 0.55,
        melody: clamp01(0.45 + sMod.melody * 0.5),
        pulse: 0,
        combat: 0,
        tension: 0,
        triumph: 0,
        weather: clamp01(sMod.weatherBase + wMod.weather * wInt * 0.5),
      };
      targetIntensity = 0.15;
    } else {
      const losingDrive = Math.max(0, -momentum);
      const gainDrive = Math.max(0, momentum);
      const rawTension =
        losingDrive * 0.72 +
        (mood === 'lastStand' ? 0.55 : 0) +
        (shrunkBadly ? 0.25 : 0) +
        (outgunned ? 0.22 : 0) +
        sMod.tension +
        wMod.tension * wInt;
      const tension = clamp01(winningBackGround ? rawTension * 0.25 : rawTension);

      const triumph = clamp01(
        (mood === 'comeback' ? 0.55 + gainDrive * 0.45 : winningBackGround ? gainDrive * 0.45 : 0) +
          (fightKills > 0 && enemyKills > ownKills ? fightBalance * 0.3 : 0) +
          (burstActive ? 0.35 : 0) +
          (elimActive ? 0.45 : 0),
      );

      const pulse = clamp01(
        Math.max(
          contactLevel * 0.68,
          fightActivity * 0.92,
          mood === 'comeback' ? 0.62 : 0,
          mood === 'losing' ? 0.55 : 0,
          mood === 'lastStand' ? 0.78 : 0,
          burstActive ? 0.85 : 0,
        ),
      );

      const combat = clamp01(
        fightActivity * 0.9 +
          (mood === 'lastStand' && inContact ? 0.3 : 0) +
          (mood === 'battle' ? 0.2 : 0) +
          (burstActive ? 0.35 : 0),
      );

      const melody = clamp01(
        0.52 +
          sMod.melody +
          (mood === 'comeback' ? 0.22 : 0) -
          (mood === 'lastStand' ? 0.25 : 0) -
          combat * 0.18,
      );

      const ambient = clamp01(0.55 + (this.season === 'winter' ? 0.12 : 0) + (this.weather === 'fog' ? 0.1 * wInt : 0) + tension * 0.12);
      const weather = clamp01(sMod.weatherBase + wMod.weather * wInt);

      target = { ambient, melody, pulse, combat, tension, triumph, weather };
      targetIntensity = clamp01(
        0.16 +
          sMod.intensity +
          wMod.intensity * wInt +
          contactLevel * 0.28 +
          fightActivity * 0.36 +
          tension * 0.24 +
          triumph * 0.2 +
          (mood === 'lastStand' ? 0.18 : 0) +
          (burstActive ? 0.22 : 0),
      );
    }

    const prev = this.musicState;
    const snapNow = first || dtSec === 0;
    const layers: MusicLayers = snapNow
      ? target
      : {
          ambient: approach(prev.layers.ambient, target.ambient, dtSec),
          melody: approach(prev.layers.melody, target.melody, dtSec),
          pulse: approach(prev.layers.pulse, target.pulse, dtSec),
          combat: approach(prev.layers.combat, target.combat, dtSec),
          tension: approach(prev.layers.tension, target.tension, dtSec),
          triumph: approach(prev.layers.triumph, target.triumph, dtSec),
          weather: approach(prev.layers.weather, target.weather, dtSec),
        };

    this.musicState = {
      intensity: snapNow ? targetIntensity : approach(prev.intensity, targetIntensity, dtSec),
      mood,
      layers,
      momentum,
      winningBackGround,
      season: this.season,
      weather: this.weather,
      weatherIntensity: wInt,
    };
  }
}
