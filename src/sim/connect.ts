import { engulfFood } from './food';
import { DX, DY, isWalkable } from './grid';
import { addCell, cutCells, cutKey, linkCells } from './network';
import { moldsInOrder } from './world';
import { Terrain } from './types';
import type { CellIndex, Component, Mold, World } from './types';

/**
 * Veins of one mold that grow close to each other join up on their own, so a mold that spreads in
 * several directions stays one network instead of a handful of cut-off pieces. Every `connectEvery`
 * ticks, for each mold:
 *  - pieces whose cells touch (8-adjacent) are linked for free;
 *  - pieces separated by a single free cell are bridged with one new cell, paid for from the richer
 *    piece (and skipped when it cannot pay);
 *  - inside one piece, two cells that are close in space but at least `loopMinSteps` apart along the
 *    veins are joined the same way, closing a loop so nutrients and boosts have a second way round.
 * None of it happens near an enemy (an enemy cell within two cells): contested ground is never
 * healed, so cutting a rival's vein still works. Nor near a vein the player cut on purpose (within
 * two cells of either end) until it is rejoined.
 * Deterministic: it walks pieces and cells in their stored order and uses no randomness.
 */
export function connectPieces(world: World): void {
  const noHeal = cutZones(world);
  for (const mold of moldsInOrder(world)) {
    if (mold.status !== 'alive') continue;
    connectMold(world, mold, noHeal);
  }
}

/** cells within two of either end of a cut vein; null when nothing was cut. Also forgets cuts whose cells are gone. */
function cutZones(world: World): Uint8Array | null {
  if (world.cuts.size === 0) return null;
  const w = world.width;
  const h = world.height;
  const zone = new Uint8Array(world.owner.length);
  for (const key of [...world.cuts]) {
    const [a, b] = cutCells(world, key);
    if (world.owner[a] === 0 || world.owner[a] !== world.owner[b]) {
      world.cuts.delete(key);
      continue;
    }
    for (const c of [a, b]) {
      const cx = c % w;
      const cy = Math.floor(c / w);
      for (let y = Math.max(0, cy - 2); y <= Math.min(h - 1, cy + 2); y++) for (let x = Math.max(0, cx - 2); x <= Math.min(w - 1, cx + 2); x++) zone[y * w + x] = 1;
    }
  }
  return zone;
}

function piecesOf(world: World, mold: Mold): Component[] {
  const out: Component[] = [];
  for (const comp of world.components.values()) if (comp.moldId === mold.id) out.push(comp);
  return out;
}

function connectMold(world: World, mold: Mold, noHeal: Uint8Array | null): void {
  if (piecesOf(world, mold).length === 0) return;
  // touching pieces first (free), then one-cell gaps, so a bridge is never built where a link will do
  scan(world, mold, 1, noHeal);
  if (world.balance.connectGap >= 2) scan(world, mold, 2, noHeal);
}

/** bit in `world.edges[c]` for neighbor offset `(dx, dy)` in `-1..1`, indexed by `(dy + 1) * 3 + (dx + 1)` */
const RING1_BIT = [1 << 5, 1 << 6, 1 << 7, 1 << 4, 0, 1 << 0, 1 << 3, 1 << 2, 1 << 1] as const;

/** can a vein run from `from` to `to` in fewer than `limit` steps? A bounded search, so it stays cheap. */
function withinSteps(world: World, from: CellIndex, to: CellIndex, limit: number): boolean {
  if (limit <= 1) return false;
  const w = world.width;
  const sc = world.scratch;
  if (sc.stampN >= 0x7fffffff) {
    sc.stamp.fill(0);
    sc.stampN = 0;
  }
  const mark = ++sc.stampN;
  const stamp = sc.stamp;
  const order = sc.order;
  const edges = world.edges;
  stamp[from] = mark;
  order[0] = from;
  let head = 0;
  let tail = 1;
  for (let step = 1; step < limit && head < tail; step++) {
    const levelEnd = tail;
    while (head < levelEnd) {
      const u = order[head++] as number;
      const bits = edges[u] as number;
      for (let k = 0; k < 8; k++) {
        if (!(bits & (1 << k))) continue;
        const v = u + (DX[k] as number) + (DY[k] as number) * w;
        if (v === to) return true;
        if (stamp[v] === mark) continue;
        stamp[v] = mark;
        order[tail++] = v;
      }
    }
  }
  return false;
}

/** best unowned walkable cell 8-adjacent to both `(ax, ay)` and `(bx, by)`, or -1 if none exists */
function findBridgeCell(world: World, ax: number, ay: number, bx: number, by: number): CellIndex {
  const w = world.width;
  const h = world.height;
  const xMin = Math.max(0, ax - 1, bx - 1);
  const xMax = Math.min(w - 1, ax + 1, bx + 1);
  const yMin = Math.max(0, ay - 1, by - 1);
  const yMax = Math.min(h - 1, ay + 1, by + 1);
  let best = -1;
  let bestScore = Infinity;
  for (let y = yMin; y <= yMax; y++) {
    for (let x = xMin; x <= xMax; x++) {
      const m = y * w + x;
      if (world.owner[m] !== 0 || !isWalkable(world.terrain, m)) continue;
      // nearest the straight line between the two cells, ties by index
      const score = (2 * x - ax - bx) ** 2 + (2 * y - ay - by) ** 2;
      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }
  }
  return best;
}

/** visit every cell of the mold's pieces and join it to a cell of another piece (or a far part of its own) exactly `ring` cells away */
function scan(world: World, mold: Mold, ring: 1 | 2, noHeal: Uint8Array | null): void {
  const { width: w, height: h } = world;
  const loopMin = world.balance.loopMinSteps;
  // walk a snapshot of the cells: merging changes the component lists underneath us
  for (const start of piecesOf(world, mold)) {
    const cells = start.cells.slice();
    for (const c of cells) {
      if (world.owner[c] !== mold.id) continue;
      if (noHeal && noHeal[c]) continue;
      const cx = c % w;
      const cy = Math.floor(c / w);
      const cBits = world.edges[c] as number;
      for (let dy = -ring; dy <= ring; dy++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          if (ring === 1 && (cBits & (RING1_BIT[(dy + 1) * 3 + (dx + 1)] as number))) continue;
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const n = y * w + x;
          if (world.owner[n] !== mold.id || (noHeal && noHeal[n])) continue;
          const sameComp = world.component[n] === world.component[c];
          if (sameComp && n < c) continue;
          if (ring === 1) {
            if (sameComp && withinSteps(world, c, n, loopMin)) continue;
            if (!contested(world, mold, cx, cy) && !world.cuts.has(cutKey(world, c, n))) linkCells(world, c, n);
          } else {
            const mid = findBridgeCell(world, cx, cy, x, y);
            if (mid < 0) continue;
            if (sameComp && withinSteps(world, c, n, loopMin)) continue;
            bridge(world, mold, c, n, mid);
          }
        }
      }
    }
  }
}

/** a loop is only built while its piece holds this many cells' worth of nutrients */
const LOOP_RESERVE = 8;

/** build one cell between two cells of the mold that are two cells apart, if it is allowed and affordable */
function bridge(world: World, mold: Mold, a: CellIndex, b: CellIndex, best: CellIndex): void {
  const w = world.width;
  if (best < 0 || contested(world, mold, best % w, Math.floor(best / w))) return;
  const cost = world.balance.cellBuildCost * (world.terrain[best] === Terrain.Rough ? world.balance.terrainCost.rough : world.balance.terrainCost.open);
  const compA = world.components.get(world.component[a] as number) as Component;
  const compB = world.components.get(world.component[b] as number) as Component;
  const payer = compA.pool >= compB.pool ? compA : compB;
  // a loop inside one piece is a luxury: it leaves a reserve for growth and fighting
  if (payer.pool < (compA === compB ? cost * LOOP_RESERVE : cost)) return;
  payer.pool -= cost;
  addCell(world, mold.id, best, a);
  engulfFood(world, mold.id, best);
  linkCells(world, best, b); // merges the two pieces, or closes a loop inside one
}

/** is any cell within two of (x, y) held by another mold? Contested ground is never healed. */
function contested(world: World, mold: Mold, x: number, y: number): boolean {
  const w = world.width;
  const h = world.height;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const o = world.owner[ny * w + nx] as number;
      if (o !== 0 && o !== mold.id) return true;
    }
  }
  return false;
}
