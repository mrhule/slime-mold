import { describe, expect, it } from 'vitest';
import { Director } from '../../../src/audio/director';
import type { DirectorSnapshot } from '../../../src/audio/director';
import type { SimEvent } from '../../../src/sim/types';

const snap = (over: Partial<DirectorSnapshot> = {}): DirectorSnapshot => ({
  playerId: 1,
  nowMs: 0,
  playerCells: 10,
  playerGathered: 0,
  runState: 'playing',
  outcome: null,
  visibleDeaths: [],
  events: [],
  ...over,
});

const cues = (d: Director, s: DirectorSnapshot): string[] => d.update(s).map((r) => r.cue);

describe('director (contracts/audio-cues.md)', () => {
  it('plays grow when the player cell count rises, and nothing when it falls', () => {
    const d = new Director();
    d.update(snap({ playerCells: 10 })); // baseline
    expect(cues(d, snap({ playerCells: 14 }))).toContain('grow');
    expect(cues(d, snap({ playerCells: 14 }))).not.toContain('grow');
    expect(cues(d, snap({ playerCells: 9 }))).not.toContain('grow');
  });

  it('strength grows with how much changed and is capped at 1', () => {
    const d = new Director();
    d.update(snap({ playerCells: 10 }));
    const small = d.update(snap({ playerCells: 11 })).find((r) => r.cue === 'grow')!;
    const big = d.update(snap({ playerCells: 500 })).find((r) => r.cue === 'grow')!;
    expect(small.strength).toBeLessThan(big.strength);
    expect(big.strength).toBe(1);
    expect(small.strength).toBeGreaterThan(0);
  });

  it('plays squelch when nutrients gathered rise', () => {
    const d = new Director();
    d.update(snap({ playerGathered: 5 }));
    expect(cues(d, snap({ playerGathered: 5 }))).not.toContain('squelch');
    expect(cues(d, snap({ playerGathered: 6.5 }))).toContain('squelch');
  });

  it('plays warn and land from the drop events', () => {
    const d = new Director();
    d.update(snap());
    const warn: SimEvent = { type: 'dropWarning', dropId: 1, cell: 5, foodType: 'sugarCube' };
    const land: SimEvent = { type: 'dropLanded', dropId: 1, foodSourceId: 2 };
    expect(cues(d, snap({ events: [warn] }))).toEqual(['warn']);
    expect(cues(d, snap({ events: [land] }))).toEqual(['land']);
  });

  it("plays place and refuse only for the player's mold", () => {
    const d = new Director();
    d.update(snap());
    const mine: SimEvent[] = [
      { type: 'buildingPlaced', id: 0, building: 'storehouse', mold: 1, cell: 3 },
      { type: 'commandRejected', mold: 1, reason: 'cant-afford' },
    ];
    const theirs: SimEvent[] = [
      { type: 'buildingPlaced', id: 1, building: 'storehouse', mold: 2, cell: 9 },
      { type: 'commandRejected', mold: 2, reason: 'cant-afford' },
    ];
    expect(cues(d, snap({ events: mine }))).toEqual(['place', 'refuse']);
    expect(cues(d, snap({ events: theirs }))).toEqual([]);
  });

  it('plays frontWon when visible enemy deaths dominate and frontLost when own deaths dominate', () => {
    const won = new Director();
    won.update(snap());
    expect(cues(won, snap({ nowMs: 100, visibleDeaths: [{ own: false, byEnemy: true }, { own: false, byEnemy: true }, { own: true, byEnemy: true }] }))).toContain('frontWon');
    const lost = new Director();
    lost.update(snap());
    expect(cues(lost, snap({ nowMs: 100, visibleDeaths: [{ own: true, byEnemy: true }, { own: true, byEnemy: true }, { own: false, byEnemy: true }] }))).toContain('frontLost');
  });

  it('a tie or an empty visibleDeaths gives no front cue', () => {
    const d = new Director();
    d.update(snap());
    expect(cues(d, snap({ nowMs: 100, visibleDeaths: [] }))).toEqual([]);
    expect(cues(d, snap({ nowMs: 200, visibleDeaths: [{ own: true, byEnemy: true }, { own: false, byEnemy: true }] }))).toEqual([]);
  });

  it('counts deaths over the last second only', () => {
    const d = new Director();
    d.update(snap());
    d.update(snap({ nowMs: 100, visibleDeaths: [{ own: true, byEnemy: true }, { own: true, byEnemy: true }, { own: true, byEnemy: true }] }));
    // 2.5 s later a single enemy death arrives: the old own deaths no longer count
    expect(cues(d, snap({ nowMs: 2600, visibleDeaths: [{ own: false, byEnemy: true }] }))).toContain('frontWon');
  });

  it('plays roundStart, roundWin and roundLose on state transitions only, once each', () => {
    const d = new Director();
    d.update(snap({ runState: 'title' }));
    expect(cues(d, snap({ runState: 'title' }))).toEqual([]);
    expect(cues(d, snap({ runState: 'playing' }))).toEqual(['roundStart']);
    expect(cues(d, snap({ runState: 'playing' }))).toEqual([]);
    expect(cues(d, snap({ runState: 'paused' }))).toEqual([]);
    expect(cues(d, snap({ runState: 'playing' }))).toEqual([]); // resume is not a new round
    expect(cues(d, snap({ runState: 'roundEnd', outcome: 'victory' }))).toEqual(['roundWin']);
    expect(cues(d, snap({ runState: 'roundEnd', outcome: 'victory' }))).toEqual([]);
    expect(cues(d, snap({ runState: 'playing' }))).toEqual(['roundStart']);
    expect(cues(d, snap({ runState: 'roundEnd', outcome: 'defeat' }))).toEqual(['roundLose']);
  });

  it('does not play anything on the very first snapshot', () => {
    expect(cues(new Director(), snap({ playerCells: 99, playerGathered: 50 }))).toEqual([]);
  });
});

describe('director: evolving, upgrading, demolishing and dying back', () => {
  const ev = (e: SimEvent): DirectorSnapshot => snap({ events: [e] });

  it('plays evolve, upgrade and demolish for the player\'s own events only', () => {
    const d = new Director();
    expect(cues(d, ev({ type: 'moldEvolved', mold: 1, tier: 2 }))).toContain('evolve');
    expect(cues(d, ev({ type: 'buildingUpgraded', id: 0, building: 'storehouse', mold: 1, cell: 5, level: 2 }))).toContain('upgrade');
    expect(cues(d, ev({ type: 'buildingDestroyed', id: 0, building: 'relay', mold: 1, cell: 5 }))).toContain('demolish');
    expect(cues(d, ev({ type: 'lightning', cell: 5 }))).toContain('thunder');
    expect(cues(d, ev({ type: 'sporeBurst', mold: 1, seeds: 28 }))).toContain('burst');
    expect(cues(d, ev({ type: 'sporeBurst', mold: 2, seeds: 28 }))).not.toContain('burst');
    expect(cues(d, ev({ type: 'moldEvolved', mold: 2, tier: 2 }))).not.toContain('evolve');
    expect(cues(d, ev({ type: 'buildingUpgraded', id: 1, building: 'storehouse', mold: 2, cell: 9, level: 2 }))).not.toContain('upgrade');
    expect(cues(d, ev({ type: 'buildingDestroyed', id: 1, building: 'relay', mold: 2, cell: 9 }))).not.toContain('demolish');
  });

  it('plays a soft wither, not a front cue, when your own veins die with no enemy to blame', () => {
    const d = new Director();
    const out = cues(d, snap({ visibleDeaths: [{ own: true, byEnemy: false }, { own: true, byEnemy: false }] }));
    expect(out).toContain('wither');
    expect(out).not.toContain('frontLost');
    expect(out).not.toContain('frontWon');
  });

  it('still plays front cues for kills by an enemy, and ignores rivals withering out of sight of this rule', () => {
    const d = new Director();
    expect(cues(d, snap({ nowMs: 1000, visibleDeaths: [{ own: true, byEnemy: true }] }))).toContain('frontLost');
    expect(cues(d, snap({ nowMs: 5000, visibleDeaths: [{ own: false, byEnemy: false }] }))).not.toContain('wither');
  });
});

describe('director: new game event cues', () => {
  const ev = (e: SimEvent, extra: Partial<DirectorSnapshot> = {}): DirectorSnapshot => snap({ events: [e], ...extra });

  it('plays rivalEliminated for rivals only and orphan for the player only', () => {
    const d = new Director();
    d.update(snap());
    expect(cues(d, ev({ type: 'moldEliminated', mold: 2 }))).toContain('rivalEliminated');
    expect(cues(d, ev({ type: 'moldEliminated', mold: 1 }))).not.toContain('rivalEliminated');
    expect(cues(d, ev({ type: 'pieceOrphaned', mold: 1, componentId: 4 }))).toContain('orphan');
    expect(cues(d, ev({ type: 'pieceOrphaned', mold: 2, componentId: 5 }))).not.toContain('orphan');
  });

  it('plays season and weather cues with strength reflecting severity, skipping initial clear setup', () => {
    const d = new Director();
    // initial clear weather on baseline frame is quiet
    expect(cues(d, ev({ type: 'weatherChanged', weather: 'clear' }))).not.toContain('weather');

    const summer = d.update(ev({ type: 'seasonChanged', season: 'summer' })).find((r) => r.cue === 'season')!;
    const winter = d.update(ev({ type: 'seasonChanged', season: 'winter' })).find((r) => r.cue === 'season')!;
    expect(summer.strength).toBeGreaterThan(winter.strength);

    const clear = d.update(ev({ type: 'weatherChanged', weather: 'clear' })).find((r) => r.cue === 'weather')!;
    const storm = d.update(ev({ type: 'weatherChanged', weather: 'storm' })).find((r) => r.cue === 'weather')!;
    expect(storm.strength).toBeGreaterThan(clear.strength);
  });

  it('filters storeFull, capLost and foodDepleted by player ownership and fog visibility', () => {
    const d = new Director();
    d.update(snap());
    const mine = new Set([10]);
    const visibleFood = new Set([7]);

    expect(cues(d, ev({ type: 'storeFull', componentId: 10 }, { playerComponents: mine }))).toContain('storeFull');
    expect(cues(d, ev({ type: 'storeFull', componentId: 99 }, { playerComponents: mine }))).not.toContain('storeFull');
    // without playerComponents, rival storeFull does not leak
    expect(cues(d, ev({ type: 'storeFull', componentId: 99 }))).not.toContain('storeFull');
    // optional rising edge via playerStockFull
    expect(cues(d, snap({ playerStockFull: true }))).toContain('storeFull');
    expect(cues(d, snap({ playerStockFull: true }))).not.toContain('storeFull');

    expect(cues(d, ev({ type: 'capLost', componentId: 10, amount: 20 }, { playerComponents: mine }))).toContain('capLost');
    expect(cues(d, ev({ type: 'capLost', componentId: 99, amount: 20 }, { playerComponents: mine }))).not.toContain('capLost');

    expect(cues(d, ev({ type: 'foodDepleted', foodSourceId: 7 }, { visibleFoodIds: visibleFood }))).toContain('foodDepleted');
    expect(cues(d, ev({ type: 'foodDepleted', foodSourceId: 8 }, { visibleFoodIds: visibleFood }))).not.toContain('foodDepleted');
    expect(cues(d, ev({ type: 'foodDepleted', foodSourceId: 7 }))).not.toContain('foodDepleted');
  });
});

describe('director: reactive music state', () => {
  it('raises intensity and pulse on rival contact, and adds combat layer during active fights', () => {
    const d = new Director();
    d.update(snap({ nowMs: 0, playerCells: 80, enemyCells: 80, frontCells: 0 }));
    const calm = { ...d.music, layers: { ...d.music.layers } };
    expect(calm.mood).toBe('calm');
    expect(calm.layers.pulse).toBe(0);
    expect(calm.layers.combat).toBe(0);

    // contact with rivals (no deaths yet)
    d.update(snap({ nowMs: 3000, playerCells: 80, enemyCells: 80, frontCells: 6 }));
    const contact = { ...d.music, layers: { ...d.music.layers } };
    expect(contact.mood).toBe('contact');
    expect(contact.intensity).toBeGreaterThan(calm.intensity);
    expect(contact.layers.pulse).toBeGreaterThan(0.3);

    // active fight
    const deaths = Array.from({ length: 6 }, (_, i) => ({ own: i % 2 === 0, byEnemy: true }));
    d.update(snap({ nowMs: 6000, playerCells: 80, enemyCells: 80, frontCells: 10, visibleDeaths: deaths }));
    const battle = d.music;
    expect(battle.mood).toBe('battle');
    expect(battle.intensity).toBeGreaterThan(contact.intensity);
    expect(battle.layers.combat).toBeGreaterThan(0.4);
  });

  it('enters losing/lastStand when collapsing, but switches to comeback and NEVER Last Stand when winning back ground', () => {
    const d = new Director();
    d.update(snap({ nowMs: 0, playerCells: 100, enemyCells: 100, frontCells: 5 }));
    // collapsing badly: loses half its cells and share drops to 0.25
    d.update(snap({ nowMs: 4000, playerCells: 40, enemyCells: 120, frontCells: 5, visibleDeaths: [{ own: true, byEnemy: true }, { own: true, byEnemy: true }] }));
    expect(d.music.mood).toBe('lastStand');
    expect(d.music.winningBackGround).toBe(false);
    expect(d.music.layers.tension).toBeGreaterThan(0.5);

    // now the player turns the tide and starts winning back ground (still behind at 33% share!)
    d.update(snap({ nowMs: 9000, playerCells: 55, enemyCells: 110, frontCells: 6, visibleDeaths: [{ own: false, byEnemy: true }, { own: false, byEnemy: true }] }));
    d.update(snap({ nowMs: 14_500, playerCells: 68, enemyCells: 102, frontCells: 6, visibleDeaths: [{ own: false, byEnemy: true }] }));
    expect(d.music.winningBackGround).toBe(true);
    expect(d.music.mood).not.toBe('lastStand');
    expect(d.music.mood).toBe('comeback');
    expect(d.music.layers.triumph).toBeGreaterThan(0.4);
    expect(d.music.layers.tension).toBeLessThan(0.4);
  });

  it('does not treat growing own cells as losing ground when an unengaged rival booms elsewhere', () => {
    const d = new Director();
    d.update(snap({ nowMs: 0, playerCells: 60, enemyCells: 60, frontCells: 4 }));
    d.update(snap({ nowMs: 4000, playerCells: 72, enemyCells: 150, frontCells: 4 }));
    expect(d.music.mood).not.toBe('lastStand');
    expect(d.music.mood).not.toBe('losing');
  });

  it('reacts to season and weather changes via snapshot fields and sim events', () => {
    const d = new Director();
    d.update(snap({ nowMs: 0, season: 'summer', weather: 'clear', weatherIntensity: 0 }));
    const clearSummer = { ...d.music, layers: { ...d.music.layers } };
    expect(clearSummer.season).toBe('summer');
    expect(clearSummer.layers.weather).toBe(0);

    // storm hits via event
    d.update(snap({ nowMs: 4000, events: [{ type: 'weatherChanged', weather: 'storm' }], weatherIntensity: 0.9 }));
    expect(d.music.weather).toBe('storm');
    expect(d.music.layers.weather).toBeGreaterThan(0.6);
    expect(d.music.intensity).toBeGreaterThan(clearSummer.intensity);
    expect(d.music.layers.tension).toBeGreaterThan(clearSummer.layers.tension);

    // winter blizzard
    d.update(snap({ nowMs: 9000, events: [{ type: 'seasonChanged', season: 'winter' }, { type: 'weatherChanged', weather: 'blizzard' }], weatherIntensity: 1 }));
    expect(d.music.season).toBe('winter');
    expect(d.music.weather).toBe('blizzard');
    expect(d.music.layers.weather).toBeGreaterThan(0.8);
    expect(d.music.layers.melody).toBeLessThan(clearSummer.layers.melody);
  });

  it('shifts to victory and defeat moods on round end and resets cleanly on rebase', () => {
    const d = new Director();
    d.update(snap({ nowMs: 0, runState: 'playing', playerCells: 50 }));
    d.update(snap({ nowMs: 4000, runState: 'roundEnd', outcome: 'victory', playerCells: 120 }));
    expect(d.music.mood).toBe('victory');
    expect(d.music.layers.triumph).toBeGreaterThan(0.6);

    d.rebase();
    d.update(snap({ nowMs: 5000, runState: 'playing', playerCells: 10 }));
    expect(d.music.mood).toBe('calm');
    expect(d.music.layers.combat).toBe(0);
  });
});
