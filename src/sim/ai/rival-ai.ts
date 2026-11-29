import { octile } from '../grid';
import type { Rng } from '../rng';
import type { AiState, BuildingType, CellIndex, Command, FoodType, MoldView } from '../types';

/** Public knowledge of what each food type is worth, for judging drops from a warning. */
const FOOD_VALUE: Record<FoodType, number> = { oatFlake: 40, breadCrumb: 120, sugarCube: 300, fruitSlice: 500, goo: 150 };
/** roughly how fast a mold grows toward something, in cells per second */
const GROW_SPEED = 5;
const MIN_SPACING = 9;
const EXPLORE_SAMPLES = 10;
/** how many own cells to try when looking for a spot to build */
const BUILD_TRIES = 80;
/** what a goo pool nobody holds is worth when scoring growth targets (an oat flake is 40, a bread crumb 120) */
const POOL_VALUE = 150;
/** a fortress this close to a front (as the crow flies) strengthens it well along the veins */
const FORTRESS_REACH = 10;
/** food worth a harvester: roughly bread crumb size and up */
const HARVEST_WORTH = 100;
/** a collector is worth building while it nets at least this much per second after upkeep, in the current climate */
const COLLECTOR_PAY = 0.3;
/** a collector goes this close (as the crow flies) to one of its own factories, which it powers */
const COLLECTOR_NEAR = 6;
/** growth this slow (winter, frost) means fewer targets at once */
const SLOW_GROWTH = 0.85;

interface Candidate {
  cell: CellIndex;
  score: number;
  kind: 'food' | 'drop' | 'attack' | 'explore';
}

/**
 * Decide whether to build something this think, using only what the view shows. A rival builds
 * only when it holds more than the building costs plus a reserve (set by difficulty: a smaller
 * reserve means it builds sooner). Same command, costs, and limits as the player (FR-019).
 */
function planBuild(view: MoldView, state: AiState): Command | null {
  const climate = view.climate.effects;
  // dearer upkeep (winter) means keeping more back before building
  const reserve = (state.buildReserve ?? 100) * Math.max(1, climate.upkeep);
  const rich = view.richestPool();
  const me = view.self.id;
  const own = view.ownCells();
  if (own.length === 0) return null;
  const w = view.width;
  const place = (type: BuildingType, cell: CellIndex): Command => ({ type: 'placeBuilding', mold: me, building: type, cell });
  const affords = (type: BuildingType, spare: number): boolean => rich >= view.buildCost(type) + reserve * spare;

  // under pressure on a front: a fortress close behind it
  if (view.self.frontCells.length > 0 && view.self.frontLoss > 0.15 && affords('fortress', 0.4)) {
    const front = view.self.frontCells[0] as CellIndex;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < Math.min(own.length, BUILD_TRIES * 4); i++) {
      const c = own[i] as CellIndex;
      const d = octile(w, c, front);
      if (d < bestD && d <= FORTRESS_REACH && view.canBuild('fortress', c)) {
        bestD = d;
        best = c;
      }
    }
    if (best >= 0) {
      return place('fortress', best);
    }
  }

  // veins stretching past their supply: a factory near the end of the reach carries it further
  if (affords('storehouse', 0.3)) {
    const edge = { trickle: view.rules.feedTrickle, near: view.rules.feedTrickle + 0.25 };
    let stretched = false;
    let best = -1;
    let bestFeed = Infinity;
    for (const c of own) {
      const f = view.feedAt(c);
      if (f <= edge.trickle + 1e-6) stretched = true;
      else if (f <= edge.near && f < bestFeed && view.canBuild('storehouse', c)) {
        bestFeed = f;
        best = c;
      }
    }
    if (stretched && best >= 0) return place('storehouse', best);
  }

  // a piece that is nearly full: another store house, so income is not wasted at the cap
  if (affords('storehouse', 0.5)) {
    const crowded = view.self.components.filter((c) => !c.orphaned && c.cap > 0 && c.pool > 0.8 * c.cap && c.storeHouses < view.rules.storeHousesPerPiece);
    for (const piece of crowded) {
      for (const s of own) {
        if (view.pieceOf(s) === piece.id && view.canBuild('storehouse', s)) return place('storehouse', s);
      }
    }
  }

  // big food within reach: a harvester to pay it out sooner
  if (affords('harvester', 0.5)) {
    for (const f of view.knownFood()) {
      if (f.stale || f.amount < HARVEST_WORTH) continue;
      for (let i = 0; i < Math.min(own.length, BUILD_TRIES * 4); i++) {
        const c = own[i] as CellIndex;
        if (octile(w, c, f.cell) <= 4 && view.canBuild('harvester', c)) {
              return place('harvester', c);
        }
      }
    }
  }

  // a held goo pool: a harvester beside it multiplies what its cells pay, for good (pools never run out)
  if (affords('harvester', 0.5)) {
    for (const pool of view.knownPools()) {
      if (pool.owned === 0) continue;
      // only once the pool pays at all: some held cell on a piece with a store house
      let paying = false;
      for (let y = 0; y < pool.h && !paying; y++) {
        for (let x = 0; x < pool.w; x++) {
          const piece = view.pieceOf(pool.cell + y * w + x);
          if (view.self.components.some((c) => c.id === piece && c.storeHouses > 0)) paying = true;
        }
      }
      if (!paying) continue;
      const px = pool.cell % w;
      const py = Math.floor(pool.cell / w);
      for (let y = Math.max(0, py - 1); y <= Math.min(view.height - 1, py + pool.h); y++) {
        for (let x = Math.max(0, px - 1); x <= Math.min(w - 1, px + pool.w); x++) {
          const c = y * w + x;
          if (view.canBuild('harvester', c)) return place('harvester', c);
        }
      }
    }
  }

  // the sun pays: a collector next to a factory, while its pay after upkeep is good in this climate
  const collectorPay = view.rules.collectorIncome * climate.collector - view.rules.collectorUpkeep * climate.upkeep;
  if (collectorPay >= COLLECTOR_PAY && affords('collector', 0.5)) {
    for (const f of view.ownFactories()) {
      for (let i = 0; i < Math.min(own.length, BUILD_TRIES * 4); i++) {
        const c = own[i] as CellIndex;
        if (octile(w, c, f.cell) <= COLLECTOR_NEAR && view.canBuild('collector', c)) return place('collector', c);
      }
    }
  }

  // a goo pool held on a piece with no store house pays nothing: build a store house on that piece
  if (affords('storehouse', 0.5)) {
    const waiting = new Set(view.self.components.filter((c) => !c.orphaned && c.storeHouses === 0).map((c) => c.id));
    for (const pool of view.knownPools()) {
      if (pool.owned === 0) continue;
      for (let y = 0; y < pool.h; y++) {
        for (let x = 0; x < pool.w; x++) {
          const piece = view.pieceOf(pool.cell + y * w + x);
          if (piece < 0 || !waiting.has(piece)) continue;
          for (const s of own) {
            if (view.pieceOf(s) === piece && view.canBuild('storehouse', s)) return place('storehouse', s);
          }
        }
      }
    }
  }
  // spare nutrients in a piece: raise its factory a level, so its reach (and so its growth) carries further
  const factories = view.ownFactories().filter((f) => f.level < view.rules.factoryMaxLevel).sort((a, b) => a.level - b.level || a.cell - b.cell);
  for (const f of factories) {
    const cost = view.rules.factoryUpgradeCost[f.level - 1] ?? Infinity;
    const piece = view.self.components.find((c) => c.id === f.piece);
    if (piece && piece.pool >= cost + reserve * 0.5) return { type: 'upgradeBuilding', mold: me, cell: f.cell };
  }
  return null;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * Utility AI (R8). It scores things worth growing toward, picks a few well-separated ones, and
 * sets the growth/fight slider from the fronts it sees. Its only inputs are `view` (fog-limited)
 * and its own `state`; its only outputs are the same commands the player has (FR-015).
 */
export function think(view: MoldView, state: AiState, rng: Rng, maxCommands: number): Command[] {
  const me = view.self.id;
  const commands: Command[] = [];
  if (view.self.cellCount === 0) return commands;
  const aggression = state.aggression;
  const climate = view.climate.effects;

  // growth/fight allocation from the fronts it can see
  let want = 0;
  if (view.self.frontCells.length > 0) {
    want = 0.25 + 0.55 * aggression + (view.self.frontLoss > 0.4 ? 0.15 : 0);
  }
  want = Math.round(Math.min(0.95, clamp01(want)) * 20) / 20;
  if (Math.abs(want - view.self.allocation) >= 0.1) commands.push({ type: 'setAllocation', mold: me, value: want });

  const w = view.width;
  const h = view.height;
  const score = (cell: CellIndex, value: number): number => {
    const from = view.nearestOwn(cell);
    if (from < 0) return 0;
    return value / (view.pathCost(from, cell) + 8);
  };

  const candidates: Candidate[] = [];
  for (const f of view.knownFood()) {
    if (view.ownerAt(f.cell) === me) continue;
    candidates.push({ cell: f.cell, kind: 'food', score: score(f.cell, f.amount * (f.stale ? 0.6 : 1)) });
  }
  // goo pools are terrain every mold knows about; worth growing to, and worth more the less of one is held
  for (const p of view.knownPools()) {
    if (p.owned >= p.cells) continue;
    candidates.push({ cell: p.cell, kind: 'food', score: score(p.cell, POOL_VALUE * climate.pool * (1 - p.owned / p.cells)) });
  }
  for (const d of view.dropWarnings()) {
    const from = view.nearestOwn(d.cell);
    if (from < 0) continue;
    const arrivesIn = view.pathCost(from, d.cell) / GROW_SPEED;
    const lands = d.landsInTicks * 0.05;
    // worth racing for if we can be there soon after it lands
    const urgency = arrivesIn <= lands + 20 ? 1.2 : 0.4;
    candidates.push({ cell: d.cell, kind: 'drop', score: score(d.cell, FOOD_VALUE[d.type] * urgency) });
  }
  const enemies = view.visibleEnemyCells();
  const stride = Math.max(1, Math.floor(enemies.length / 60));
  for (let i = 0; i < enemies.length; i += stride) {
    const cell = enemies[i] as CellIndex;
    const bio = view.biomassAt(cell) ?? 1;
    candidates.push({ cell, kind: 'attack', score: score(cell, 120 * aggression * (1.3 - bio)) });
  }
  // poor vision (a blizzard): explore less, since it reveals little
  const exploreSamples = Math.round(EXPLORE_SAMPLES * Math.min(1, climate.vision));
  for (let i = 0; i < exploreSamples; i++) {
    const cell = (1 + rng.int(h - 2)) * w + 1 + rng.int(w - 2);
    if ((view.terrain[cell] as number) >= 2) continue;
    const v = view.visibility(cell);
    candidates.push({ cell, kind: 'explore', score: score(cell, v === 0 ? 45 : v === 1 ? 10 : 4) });
  }
  candidates.sort((a, b) => b.score - a.score || a.cell - b.cell);

  // pick a few well-separated targets; with all slots full, replace at most one, and only for a good one
  const taken: CellIndex[] = view.self.targets.map((t) => t.cell);
  // slow growth (winter): hold fewer targets at once, so the veins it does grow arrive
  const maxTargets = climate.growth < SLOW_GROWTH ? 2 : 3;
  const free = Math.max(0, maxTargets - view.self.targets.length);
  // replacing only works at the sim's cap of 3 (it drops the oldest); below it a new target would just add one
  const slots = free > 0 ? Math.min(free, 2) : view.self.targets.length >= 3 ? 1 : 0;
  const picks: Candidate[] = [];
  for (const c of candidates) {
    if (picks.length >= slots) break;
    if (c.score < (free > 0 ? 0.15 : 1.0)) break;
    if (taken.some((t) => octile(w, t, c.cell) < MIN_SPACING)) continue;
    picks.push(c);
    taken.push(c.cell);
  }
  for (const c of picks) commands.push({ type: 'setTarget', mold: me, cell: c.cell });

  const build = planBuild(view, state);
  if (build) commands.splice(Math.min(1, commands.length), 0, build);

  state.debug = candidates.slice(0, 3).map((c) => `${c.kind}@${c.cell % w},${Math.floor(c.cell / w)} ${c.score.toFixed(2)}`);
  if (build && build.type === 'placeBuilding') state.debug.unshift(`build ${build.building}`);
  return commands.slice(0, maxCommands);
}
