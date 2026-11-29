import { buildingWorking, clampPools, drainStoreHouses, recomputeFeed, recomputePower, recomputeSupply } from './buildings';
import { tickAi } from './ai-driver';
import { tickDrops } from './drops';
import { tickExplore } from './explore';
import { tickSeasons } from './seasons';
import { checkEliminations, scanFronts, tickCombat } from './combat';
import { applyQueuedCommands } from './commands';
import { updateVision } from './fog';
import { evaluateOutcome } from './round';
import { solveFlow } from './flow';
import { tickFood } from './food';
import { tickGrowth } from './growth';
import { connectPieces } from './connect';
import { fadeStrays } from './fade';
import { decayOrphans } from './network';
import { tickBloom } from './bloom';
import { tickUpkeep } from './upkeep';
import { moldOf } from './world';
import { TICK_DT } from './types';
import type { Component, NutrientFlow, World } from './types';

/** EMA time constant for the HUD's net income (seconds). */
const INCOME_SMOOTHING = 2;

function tickIncome(world: World): void {
  const gain = world.balance.coreIncome * TICK_DT;
  for (const mold of world.molds) {
    if (mold.status !== 'alive') continue;
    const id = world.component[mold.core] as number;
    if (id < 0 || world.owner[mold.core] !== mold.id) continue;
    (world.components.get(id) as Component).pool += gain;
    mold.incomeTick += gain;
  }
  // collectors turn sunlight into nutrients for their piece, while it can pay their upkeep
  const sun = world.balance.buildings.collector.income * TICK_DT * world.climate.collector;
  for (const b of world.buildings) {
    if (!buildingWorking(world, b, 'collector')) continue;
    (world.components.get(world.component[b.cell] as number) as Component).pool += sun;
    moldOf(world, b.moldId).incomeTick += sun;
  }
  tickFood(world);
}

function settleNetIncome(world: World): void {
  const k = TICK_DT / INCOME_SMOOTHING;
  for (const mold of world.molds) {
    const net = (mold.incomeTick - mold.upkeepTick) / TICK_DT;
    mold.netIncome += (net - mold.netIncome) * k;
    const tick = mold.flowTick;
    tick.income = mold.incomeTick;
    for (const key of Object.keys(tick) as (keyof NutrientFlow)[]) {
      mold.flow[key] += (tick[key] / TICK_DT - mold.flow[key]) * k;
      tick[key] = 0;
    }
    mold.incomeTick = 0;
    mold.upkeepTick = 0;
  }
}

/** Advance the world by exactly one tick (dt = 0.05 s). Order matters; see research.md R10. */
export function step(world: World): void {
  world.events = [];
  applyQueuedCommands(world);
  world.supplyUse.clear();
  if (world.tick % world.balance.flowEvery === 0) {
    recomputePower(world);
    recomputeSupply(world);
    recomputeFeed(world);
    fadeStrays(world);
  }
  tickSeasons(world);
  tickDrops(world);
  tickIncome(world);
  tickUpkeep(world);
  tickBloom(world);
  scanFronts(world);
  if (world.tick % world.balance.flowEvery === 0) solveFlow(world);
  tickGrowth(world);
  if ((world.tick + 1) % world.balance.connectEvery === 0) connectPieces(world);
  drainStoreHouses(world);
  tickCombat(world);
  decayOrphans(world);
  checkEliminations(world);
  clampPools(world);
  if (world.tick % world.balance.fogEvery === 0) updateVision(world);
  if (world.tick % 10 === 0) evaluateOutcome(world);
  tickAi(world);
  tickExplore(world);
  settleNetIncome(world);
  world.tick++;
}
