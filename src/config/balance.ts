import type { FoodType } from '../sim/types';

export interface FoodTypeSpec {
  w: number;
  h: number;
  /** total nutrients in the food */
  nutrients: number;
  /** nutrients absorbed per owned cell per second */
  absorbRate: number;
  /** a goo pool: its cells never lose nutrients, it never depletes, and it pays only with a store house (008) */
  infinite?: boolean;
}

export interface PoolConfig {
  /** contested pools away from every start (plus one per two rivals) */
  contested: number;
  /** how far from a start, in cells, its own pool sits (a ring of this width) */
  nearMin: number;
  nearMax: number;
  /** fewest cells between two pools' footprints */
  spacing: number;
}

export interface BuildingSpec {
  /** nutrients, paid up front from the pool of the piece it is placed in */
  cost: number;
  /** nutrients per second, on top of per-cell upkeep */
  upkeep: number;
  /** most a single mold may have */
  limit: number;
  /** the tier a mold must have evolved to before it can build this (1 or missing: from the start) */
  minTier?: number;
}

export interface RelaySpec extends BuildingSpec {
  /** how far along the veins it carries supply, in cells (the same falloff as a factory's reach) */
  reach: number;
  /** most levels a relay can reach (it is placed at level 1) */
  maxLevel: number;
  /** extra reach, in cells, for each level above the first */
  reachPerLevel: number;
  /** nutrients to go from level n to n + 1, at index n - 1 */
  upgradeCost: number[];
}

export interface FortressSpec extends BuildingSpec {
  /** how far along the veins the boost reaches, in cells; it tapers off linearly to nothing */
  reach: number;
  /** extra combat strength per factory right at the factory, as a fraction (0.5 = +50%) */
  bonus: number;
  /** most extra strength overlapping factories can add together */
  stackCap: number;
}

export interface CollectorSpec extends BuildingSpec {
  /** nutrients per second of sunlight it adds to its piece while it works */
  income: number;
  /** how far along the veins its power reaches, in cells; it tapers off linearly to nothing */
  reach: number;
  /** extra output right at the collector for factories, fortresses, harvesters and goo pools, as a fraction (0.4 = +40%) */
  bonus: number;
  /** most extra output overlapping collectors can add together */
  stackCap: number;
}

export interface HarvesterSpec extends BuildingSpec {
  /** smallest food item (in cells) a harvester can be placed on */
  minFoodCells: number;
  /** how much faster its owner absorbs that food */
  rateMult: number;
  /** on a goo pool (never used up), each goo cell its owner holds pays this many times more */
  gooMult: number;
}

export interface StoreHouseSpec extends BuildingSpec {
  /** extra cap its piece gets from each working store house */
  capacity: number;
  /** how many working store houses in one piece add capacity */
  perPiece: number;
  /** how far along the veins the growth/harvest boost reaches, in cells (linear taper) */
  reach: number;
  /** extra speed right at the store house, as a fraction (0.5 = +50%) */
  bonus: number;
  /** most extra speed overlapping store houses can add together */
  stackCap: number;
  /** nutrients per second drained from its piece while something in it is boosted */
  drain: number;
  /** below this stock the boost stops; it resumes at 1.25x this */
  lowStock: number;
  /** most levels a factory can reach (it is placed at level 1) */
  maxLevel: number;
  /** extra reach, in cells, for each level above the first */
  reachPerLevel: number;
  /** nutrients to go from level n to n + 1, at index n - 1 */
  upgradeCost: number[];
}

export type Season = 'spring' | 'summer' | 'fall' | 'winter';
export type Weather = 'clear' | 'rain' | 'storm' | 'fog' | 'frost' | 'snow' | 'blizzard';

/** multipliers that change how the economy runs (1 = no change) */
export interface ClimateEffects {
  /** how fast veins grow */
  growth: number;
  /** upkeep owed by veins and buildings */
  upkeep: number;
  /** what collectors earn from the sun */
  collector: number;
  /** what goo pools pay */
  pool: number;
  /** how far molds see (their vision radius) */
  vision: number;
}

/** Every tunable constant (Constitution IV). Sim code reads it through `world.balance`. */
export interface BalanceConfig {
  // economy
  coreIncome: number;
  upkeepPerCell: number;
  cellBuildCost: number;
  spendRateCap: number;
  /** extra spend rate per owned cell in a piece: bigger molds grow and fight faster */
  spendRatePerCell: number;
  playerStartNutrients: number;
  rivalStartNutrientsBase: number;

  // flow & veins (R2)
  flowEvery: number;
  conductivityDecay: number;
  capacityPerD: number;
  /** idle veins thin to this conductivity but are never removed */
  minConductivity: number;
  /** biomass per second lost by the leaf cell starving when upkeep cannot be paid */
  starveDecay: number;
  orphanDecay: number;
  initialConductivity: number;
  maxConductivity: number;
  /** pool is budgeted to drain over this many seconds */
  demandHorizon: number;

  // growth (R5)
  terrainCost: { open: number; rough: number; enemy: number; own: number };
  maxTargets: number;
  /** chance per built vein cell that a short side spur sprouts from it (a bit of spreading) */
  spurChance: number;
  /** longest side spur, in cells */
  spurMaxLen: number;
  targetSnapRadius: number;

  // combat (R6)
  attackEff: number;
  /**
   * How the Growth/War slider changes a mold's stance in a fight, by straight lines from the Growth end
   * (allocation 0) to the War end (1): how hard its front cells hit, and how much of the damage aimed at
   * them lands. Both read exactly 1 at the default allocation, so a mold that leaves the slider alone fights as before.
   */
  stance: { attackAtGrowth: number; attackAtWar: number; takenAtGrowth: number; takenAtWar: number };
  /** pressure every front cell exerts even with no nutrients delivered, so contact always grinds */
  basePressure: number;
  consumeRefund: number;
  biomassRegen: number;

  // vision (R7)
  visionRadius: number;
  fogEvery: number;
  fogFullEvery: number;

  // drops
  dropInterval: number;
  dropJitter: number;
  dropWarning: number;
  dropWeights: Partial<Record<FoodType, number>>;

  // mapgen (R12)
  startClearRadius: number;
  fairRadius: number;
  fairTolerance: number;
  minReachableArea: number;
  mapgenAttempts: number;
  obstacleThreshold: number;
  roughThreshold: number;
  foodSpacing: number;
  /** pieces of one mold within this many cells (2 = one free cell apart) join up on their own */
  connectGap: number;
  /** a loop closes between two cells of one piece only when the veins between them are at least this many steps long */
  loopMinSteps: number;
  /** ticks between those checks */
  connectEvery: number;
  /** one food item per this many cells at foodDensity 1 */
  foodAreaPerItem: number;
  starterFood: number;

  // rounds
  victoryControl: number;
  /** a round that drags on eases the control needed to win: after `startSeconds` it falls `perMinute` a minute, down to `floor` */
  victoryEase: { startSeconds: number; perMinute: number; floor: number };
  /** the spore burst: a once-a-round all-in that scatters seeds over the map and blooms for a while; reach `winControl` by the end or lose */
  burst: { minSeconds: number; cost: number; seeds: number; spacing: number; bloomSeconds: number; spreadEvery: number; spreadChance: number; winControl: number };
  defaultAllocation: number;
  /**
   * Four fixed seasons in a loop, each `length` seconds long, with weather picked at random inside
   * each one. A season's effects and the current weather's effects multiply. Everything here reaches
   * every mold alike, rivals included.
   */
  seasons: {
    length: number;
    effects: Record<Season, ClimateEffects>;
    weatherEffects: Record<Weather, ClimateEffects>;
    /** the weather a season can bring, with how likely each is (relative weights) */
    weather: Record<Season, { kind: Weather; weight: number }[]>;
    /** how long one spell of weather lasts, in seconds, picked at random (a new season always starts a new spell) */
    spellSeconds: { min: number; max: number };
    /**
     * how strong a spell gets at its peak (picked at random per spell), and how strong it is at its start and end as a
     * share of that peak: a spell swells to its peak in the middle and eases off again. Effects scale with strength.
     */
    strength: { min: number; max: number; edge: number };
    /** storms: mean seconds between strikes, damage to the struck cell and to its neighbours, and how often a strike lands on a mold */
    lightning: { every: number; hit: number; splash: number; onMoldChance: number };
  };
  /**
   * The ends of the Growth/War slider. At `exploreMax` or less the player's veins splinter off by
   * themselves, one new target every `exploreEvery` ticks, wandering at `exploreSpeed` of normal growth speed; once food or a goo pool has been revealed they head for it at `seekSpeed`. At
   * `warMin` or more the mold bleeds: every vein cell costs `1 + warUpkeep` times its usual upkeep.
   * Rival AIs are not affected by either end.
   */
  allocationZones: { exploreMax: number; warMin: number; exploreEvery: number; warUpkeep: number; exploreSpeed: number; seekSpeed: number };

  // AI (R8)
  aiCommandsPerThink: number;

  foodTypes: Record<FoodType, FoodTypeSpec>;

  /** one entry per building type (002) */
  buildings: { fortress: FortressSpec; harvester: HarvesterSpec; storehouse: StoreHouseSpec; relay: RelaySpec; collector: CollectorSpec };
  /** a working factory this close to a goo pool (cells from its footprint, straight line) makes each held goo cell pay `bonus` more (a fraction) */
  gooFactory: { range: number; bonus: number };

  /** evolving: the highest tier, and what it costs in nutrients to go up from tier n (at index n - 1). The cost is fixed: it does not grow with the factories you have built. */
  tiers: { max: number; costs: number[] };

  /**
   * how far supply carries along the veins: from the core and from each working factory, in cells (a
   * factory has its own reach). Growth speed falls from 1 at supply to `trickle` at the end of the reach,
   * then to `floor` (almost nothing) half a reach further out. A vein out of every reach for `graceSeconds`
   * (time to build a factory) starts to die back, taking `fadeSeconds` to go.
   */
  feed: { coreReach: number; trickle: number; floor: number; graceSeconds: number; fadeSeconds: number };

  /** the share of a building's cost paid back into its piece when the player demolishes it */
  demolishRefund: number;

  /** nutrient storage per connected piece of vein (003) */
  pool: { baseCap: number };
  /** goo pool placement (008) */
  pools: PoolConfig;

  /** coefficients for difficultyFor(round), R14 */
  difficulty: {
    baseW: number;
    baseH: number;
    capW: number;
    capH: number;
    rivalsMax: number;
    mapGrowth: number;
    mapScaleMax: number;
    foodDecay: number;
    foodMin: number;
    aggressionBase: number;
    aggressionStep: number;
    aggressionMax: number;
    startNutrientsStep: number;
    thinkBase: number;
    thinkStep: number;
    thinkMin: number;
    buildReserveBase: number;
    buildReserveStep: number;
    buildReserveMin: number;
  };
}

/** one weather option of a season: what it is, and how likely it is against the others */
const w = (kind: Weather, weight: number): { kind: Weather; weight: number } => ({ kind, weight });

export const defaultBalance: BalanceConfig = Object.freeze({
  coreIncome: 0.5,
  upkeepPerCell: 0.004,
  cellBuildCost: 1.0,
  spendRateCap: 6,
  spendRatePerCell: 0.01,
  playerStartNutrients: 50,
  rivalStartNutrientsBase: 30,

  flowEvery: 5,
  conductivityDecay: 0.8,
  capacityPerD: 6.0,
  minConductivity: 0.15,
  starveDecay: 0.1,
  orphanDecay: 0.25,
  initialConductivity: 0.5,
  maxConductivity: 20,
  demandHorizon: 2,

  terrainCost: { open: 1, rough: 2.5, enemy: 1.5, own: 0.2 },
  maxTargets: 3,
  spurChance: 0.3,
  spurMaxLen: 7,
  targetSnapRadius: 6,

  attackEff: 0.12,
  stance: { attackAtGrowth: 0.6, attackAtWar: 1.6, takenAtGrowth: 1.3, takenAtWar: 0.5 },
  basePressure: 0.4,
  consumeRefund: 0.4,
  biomassRegen: 0.2,

  visionRadius: 10,
  fogEvery: 5,
  fogFullEvery: 40,

  dropInterval: 35,
  dropJitter: 10,
  dropWarning: 5,
  dropWeights: { breadCrumb: 5, sugarCube: 3, fruitSlice: 2 },

  startClearRadius: 6,
  fairRadius: 25,
  fairTolerance: 0.1,
  minReachableArea: 0.55,
  mapgenAttempts: 10,
  obstacleThreshold: 0.7,
  roughThreshold: 0.6,
  foodSpacing: 12,
  connectGap: 2,
  loopMinSteps: 20,
  connectEvery: 10,
  foodAreaPerItem: 900,
  starterFood: 3,

  victoryControl: 0.75,
  victoryEase: { startSeconds: 420, perMinute: 0.025, floor: 0.5 },
  burst: { minSeconds: 240, cost: 500, seeds: 28, spacing: 9, bloomSeconds: 90, spreadEvery: 10, spreadChance: 0.03, winControl: 0.6 },
  defaultAllocation: 0.3,
  seasons: {
    length: 180,
    effects: {
      spring: { growth: 1.2, upkeep: 1, collector: 1, pool: 1, vision: 1 },
      summer: { growth: 1.1, upkeep: 1, collector: 1.35, pool: 1, vision: 1 },
      fall: { growth: 0.9, upkeep: 1, collector: 0.9, pool: 1, vision: 1 },
      winter: { growth: 0.65, upkeep: 1.5, collector: 0.6, pool: 0.9, vision: 1 },
    },
    weatherEffects: {
      clear: { growth: 1, upkeep: 1, collector: 1, pool: 1, vision: 1 },
      rain: { growth: 1.1, upkeep: 1, collector: 1, pool: 1.25, vision: 1 },
      storm: { growth: 1, upkeep: 1, collector: 1, pool: 1.15, vision: 1 },
      fog: { growth: 1, upkeep: 1, collector: 1, pool: 1, vision: 1 },
      frost: { growth: 0.8, upkeep: 1, collector: 1, pool: 1, vision: 1 },
      snow: { growth: 0.9, upkeep: 1, collector: 1, pool: 1, vision: 1 },
      blizzard: { growth: 0.8, upkeep: 1, collector: 1, pool: 1, vision: 0.5 },
    },
    weather: {
      spring: [w('clear', 3), w('rain', 5), w('fog', 2)],
      summer: [w('clear', 5), w('storm', 3), w('rain', 2)],
      fall: [w('clear', 2), w('rain', 4), w('fog', 2), w('frost', 2)],
      winter: [w('clear', 2), w('snow', 4), w('blizzard', 2), w('frost', 3)],
    },
    spellSeconds: { min: 6, max: 30 },
    strength: { min: 0.3, max: 1, edge: 0.3 },
    lightning: { every: 6, hit: 0.8, splash: 0.4, onMoldChance: 0.6 },
  },
  allocationZones: { exploreMax: 0.1, warMin: 0.9, exploreEvery: 60, warUpkeep: 5, exploreSpeed: 1 / 3, seekSpeed: 1 / 2 },

  aiCommandsPerThink: 3,

  foodTypes: {
    oatFlake: { w: 2, h: 2, nutrients: 40, absorbRate: 2.0 },
    breadCrumb: { w: 3, h: 3, nutrients: 120, absorbRate: 1.5 },
    sugarCube: { w: 4, h: 4, nutrients: 300, absorbRate: 3.0 },
    fruitSlice: { w: 6, h: 4, nutrients: 500, absorbRate: 1.0 },
    // a pool of primordial goo: 12 cells holding 1 nutrient each that are never used up; each cell a mold
    // holds pays 0.2/s while a store house is on its piece, so a fully held pool pays 2.4/s (008, S12 balance)
    goo: { w: 4, h: 3, nutrients: 12, absorbRate: 0.2, infinite: true },
  },

  buildings: {
    storehouse: { cost: 25, upkeep: 0.2, limit: 6, capacity: 300, perPiece: 3, reach: 20, bonus: 0.5, stackCap: 1.0, drain: 0.5, lowStock: 15, maxLevel: 3, reachPerLevel: 12, upgradeCost: [35, 55] },
    relay: { cost: 15, upkeep: 0.1, limit: 6, minTier: 2, reach: 16, maxLevel: 3, reachPerLevel: 8, upgradeCost: [20, 35] },
    fortress: { cost: 40, upkeep: 0.15, limit: 4, reach: 24, bonus: 0.75, stackCap: 1.0 },
    harvester: { cost: 25, upkeep: 0.1, limit: 4, minTier: 3, minFoodCells: 9, rateMult: 2, gooMult: 1.5 },
    collector: { cost: 30, upkeep: 0.1, limit: 4, minTier: 2, income: 0.6, reach: 18, bonus: 0.4, stackCap: 0.8 },
  },

  gooFactory: { range: 8, bonus: 0.25 },

  feed: { coreReach: 40, trickle: 0.5, floor: 0.04, graceSeconds: 30, fadeSeconds: 60 },

  demolishRefund: 0.5,

  tiers: { max: 3, costs: [250, 500] },

  pool: { baseCap: 300 },
  pools: { contested: 3, nearMin: 11, nearMax: 19, spacing: 8 },

  difficulty: {
    baseW: 160,
    baseH: 120,
    capW: 320,
    capH: 240,
    rivalsMax: 5,
    mapGrowth: 0.06,
    mapScaleMax: 2.0,
    foodDecay: 0.07,
    foodMin: 0.35,
    aggressionBase: 0.2,
    aggressionStep: 0.06,
    aggressionMax: 0.9,
    startNutrientsStep: 0.25,
    thinkBase: 3.0,
    thinkStep: 0.25,
    thinkMin: 0.8,
    buildReserveBase: 700,
    buildReserveStep: 70,
    buildReserveMin: 60,
  },
});
