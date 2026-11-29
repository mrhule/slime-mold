import { ColorMatrixFilter, Container, Sprite } from 'pixi.js';
import { hash2 } from '../sim/noise';
import { Terrain } from '../sim/types';
import type { Season, World } from '../sim/types';
import { art } from './art';
import type { ArtSprite } from './art';
import { CELL } from './units';

/**
 * The small things that come and go with the seasons, scattered over open ground when the round is
 * built and faded in and out as the season turns: green growth and flowers in spring, berries and
 * tall grass in summer, mushrooms, acorns and fallen leaves in fall, snow patches in winter. They
 * are only pictures; the sim knows nothing about them. Placement comes from the map's seed, so a
 * replay looks the same.
 */

/** floor-life sheet order: the first drawing is 0 */
const LIFE = { buttons: 0, tall: 1, ring: 2, bracket: 3, moss: 4, lichen: 5, fern: 6, sapling: 7, grass: 8, bramble: 9, dandelion: 10, acorns: 11, dryLeaf: 12, shells: 13, roots: 14, cone: 15 } as const;

interface SeasonKind {
  /** one in this many open cells holds an item */
  every: number;
  /** drawn size range, world pixels */
  size: [number, number];
  /** which sprites: [group in the art manifest, index or -1 for any] */
  pick: [string, number][];
}

const KINDS: Record<Season, SeasonKind> = {
  spring: { every: 55, size: [14, 24], pick: [['floor-life', LIFE.fern], ['floor-life', LIFE.sapling], ['floor-life', LIFE.grass], ['floor-life', LIFE.moss], ['floor-life', LIFE.dandelion], ['floor-life', LIFE.buttons]] },
  summer: { every: 60, size: [14, 26], pick: [['floor-life', LIFE.bramble], ['floor-life', LIFE.grass], ['floor-life', LIFE.fern], ['floor-life', LIFE.dandelion], ['floor-life', LIFE.sapling]] },
  fall: { every: 34, size: [12, 22], pick: [['leaves', -1], ['leaves', -1], ['leaves', -1], ['floor-life', LIFE.acorns], ['floor-life', LIFE.tall], ['floor-life', LIFE.ring], ['floor-life', LIFE.bracket], ['floor-life', LIFE.dryLeaf], ['floor-life', LIFE.cone]] },
  // the thin patches, the heaps on rocks and the snowy log (not the round mounds, which read as snowballs from above)
  winter: { every: 70, size: [26, 46], pick: [['snow-patches', 0], ['snow-patches', 1], ['snow-patches', 2], ['snow-patches', 6], ['snow-patches', 7], ['snow-patches', 8]] },
};

/** how the leaves of a broadleaf tree look in each season: colour turned round, made richer, made brighter (winter shows the bare tree instead) */
const LEAF_LOOK: Record<Season, { hue: number; saturation: number; brightness: number }> = {
  spring: { hue: 24, saturation: 0.35, brightness: 1.15 },
  summer: { hue: 12, saturation: 0.25, brightness: 0.95 },
  fall: { hue: -38, saturation: 0.7, brightness: 1.2 },
  winter: { hue: 12, saturation: 0.25, brightness: 0.95 },
};

/** trees: bigger than anything else on the floor, so they read as trees; sizes are world pixels across the crown */
const TREE_SIZE = { broadleaf: [96, 150], birch: [76, 112], conifer: [90, 130], dead: [80, 120] } as const;
/** how far in from the wall (in cells) a tree may stand on open ground, and how many cells apart trees keep */
const TREE_BAND = 9;
const TREE_SPACING = 7;

/** how solid a crown is, and how solid it is over the mold or food (see-through enough to play under) */
const CROWN_ALPHA = 0.96;
const SEE_THROUGH = 0.38;

interface Crown {
  x: number;
  y: number;
  reach: number;
  sprites: Sprite[];
  alpha: number;
  to: number;
}

const SEASONS: readonly Season[] = ['spring', 'summer', 'fall', 'winter'];
/** how fast a season's things fade in or out, per second */
const FADE = 0.45;

export class SeasonLayer {
  readonly container = new Container();
  private readonly groups = new Map<Season, Container>();
  private readonly amount: Record<Season, number> = { spring: 0, summer: 0, fall: 0, winter: 0 };
  /** broadleaf and birch crowns (their colour follows the season) and the bare trees that stand in for them in winter */
  /** the crowns of the trees, drawn above the veins and buildings so the mold grows under them */
  readonly canopy = new Container();
  private readonly leafy = new Container();
  private readonly bare = new Container();
  /** conifers and dead trees, which look the same all year */
  private readonly evergreen = new Container();
  private readonly leafFilter = new ColorMatrixFilter();
  private readonly crowns: Crown[] = [];
  private sinceCheck = 0;

  constructor(world: Readonly<World>) {
    this.container.eventMode = 'none';
    const painted = art();
    for (const season of SEASONS) {
      const group = new Container();
      group.visible = false;
      group.alpha = 0;
      this.groups.set(season, group);
      this.container.addChild(group);
    }
    this.amount[world.season] = 1;
    if (!painted) return;
    const w = world.width;
    const h = world.height;
    SEASONS.forEach((season, si) => {
      const kind = KINDS[season];
      const group = this.groups.get(season) as Container;
      for (let cy = 2; cy < h - 2; cy++) {
        for (let cx = 2; cx < w - 2; cx++) {
          const t = world.terrain[cy * w + cx];
          if (t !== Terrain.Open && t !== Terrain.Rough) continue;
          if (hash2(cx, cy, world.seed + 500 + si) * kind.every >= 1) continue;
          const [name, index] = kind.pick[Math.floor(hash2(cx, cy, world.seed + 510 + si) * kind.pick.length)] as [string, number];
          const list = painted.sprites[name];
          if (!list || list.length === 0) continue;
          const entry = list[index >= 0 ? index : Math.floor(hash2(cx, cy, world.seed + 520 + si) * list.length)] as ArtSprite | undefined;
          if (!entry) continue;
          const sprite = new Sprite(entry.texture);
          sprite.anchor.set(0.5);
          const size = kind.size[0] + hash2(cx, cy, world.seed + 530 + si) * (kind.size[1] - kind.size[0]);
          sprite.scale.set(size / Math.max(entry.w, entry.h));
          sprite.position.set((cx + hash2(cx, cy, world.seed + 540 + si)) * CELL, (cy + hash2(cx, cy, world.seed + 550 + si)) * CELL);
          sprite.rotation = (hash2(cx, cy, world.seed + 560 + si) - 0.5) * Math.PI * 2;
          group.addChild(sprite);
        }
      }
    });
    this.buildTrees(world, painted);
    this.apply();
  }

  /**
   * Big trees, standing on blocked ground and along the inside of the map's wall. They are placed from the map's seed, a
   * few cells apart. A broadleaf or birch greens up in spring, turns in fall, and in winter is swapped for a bare tree.
   */
  private buildTrees(world: Readonly<World>, painted: NonNullable<ReturnType<typeof art>>): void {
    const list = painted.sprites.trees ?? [];
    const [broadleaf, conifer, dead, birch] = list;
    if (!broadleaf || !conifer || !dead || !birch) return;
    this.leafy.filters = [this.leafFilter];
    this.canopy.eventMode = 'none';
    this.canopy.addChild(this.evergreen, this.bare, this.leafy);
    const w = world.width;
    const h = world.height;
    const taken = new Set<number>();
    const add = (parent: Container, entry: ArtSprite, x: number, y: number, size: number, rotation: number, tree?: Crown): void => {
      const sprite = new Sprite(entry.texture);
      tree?.sprites.push(sprite);
      sprite.anchor.set(0.5);
      sprite.scale.set(size / Math.max(entry.w, entry.h));
      sprite.position.set(x, y);
      sprite.rotation = rotation;
      parent.addChild(sprite);
    };
    for (let cy = 2; cy < h - 2; cy++) {
      for (let cx = 2; cx < w - 2; cx++) {
        const terrain = world.terrain[cy * w + cx];
        const blocked = terrain === Terrain.Obstacle;
        const edge = Math.min(cx, cy, w - 1 - cx, h - 1 - cy) <= TREE_BAND && (terrain === Terrain.Open || terrain === Terrain.Rough);
        if (!blocked && !edge) continue;
        if (hash2(cx, cy, world.seed + 600) * (blocked ? 40 : 55) >= 1) continue;
        const slot = Math.floor(cy / TREE_SPACING) * 1000 + Math.floor(cx / TREE_SPACING);
        if (taken.has(slot)) continue;
        taken.add(slot);
        const kind = hash2(cx, cy, world.seed + 601);
        const x = (cx + hash2(cx, cy, world.seed + 602)) * CELL;
        const y = (cy + hash2(cx, cy, world.seed + 603)) * CELL;
        const turn = hash2(cx, cy, world.seed + 604) * Math.PI * 2;
        const grow = hash2(cx, cy, world.seed + 605);
        const size = (range: readonly [number, number]): number => range[0] + grow * (range[1] - range[0]);
        if (kind < 0.4) {
          const tree = this.crown(x, y, size(TREE_SIZE.broadleaf));
          add(this.leafy, broadleaf, x, y, size(TREE_SIZE.broadleaf), turn, tree);
          add(this.bare, dead, x, y, size(TREE_SIZE.broadleaf) * 0.85, turn, tree);
        } else if (kind < 0.62) {
          const tree = this.crown(x, y, size(TREE_SIZE.birch));
          add(this.leafy, birch, x, y, size(TREE_SIZE.birch), turn, tree);
          add(this.bare, dead, x, y, size(TREE_SIZE.birch) * 0.85, turn, tree);
        } else if (kind < 0.88) add(this.evergreen, conifer, x, y, size(TREE_SIZE.conifer), turn, this.crown(x, y, size(TREE_SIZE.conifer)));
        else add(this.evergreen, dead, x, y, size(TREE_SIZE.dead), turn, this.crown(x, y, size(TREE_SIZE.dead)));
      }
    }
  }

  /** a tree's crown: where it is (world pixels), how far it reaches, its pictures, and how see-through it is now and is heading to be */
  private crown(x: number, y: number, size: number): Crown {
    const crown: Crown = { x, y, reach: size * 0.4, sprites: [], alpha: CROWN_ALPHA, to: CROWN_ALPHA };
    this.crowns.push(crown);
    return crown;
  }

  /** true when the player's mold, or food, is under the crown, so it should let the view through */
  private covers(world: Readonly<World>, c: Crown): boolean {
    const w = world.width;
    const owner = world.molds[0]?.id ?? 1;
    const cx = c.x / CELL;
    const cy = c.y / CELL;
    const r = c.reach / CELL;
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(world.height - 1, Math.ceil(cy + r)); y++) {
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        const i = y * w + x;
        if (world.owner[i] === owner) return true;
        const food = world.foodSourceId[i] as number;
        if (food >= 0 && !world.foodSources[food]?.depleted) return true;
      }
    }
    return false;
  }

  update(world: Readonly<World>, dt: number, still: boolean): void {
    // crowns let the view through while the mold or food is beneath them, and close up again after
    this.sinceCheck += dt;
    if (this.sinceCheck >= 0.25) {
      this.sinceCheck = 0;
      for (const c of this.crowns) c.to = this.covers(world, c) ? SEE_THROUGH : CROWN_ALPHA;
    }
    for (const c of this.crowns) {
      if (c.alpha === c.to) continue;
      c.alpha = still ? c.to : c.alpha + Math.sign(c.to - c.alpha) * Math.min(Math.abs(c.to - c.alpha), dt * 1.6);
      for (const sprite of c.sprites) sprite.alpha = c.alpha;
    }
    let changed = false;
    for (const season of SEASONS) {
      const want = season === world.season ? 1 : 0;
      const now = this.amount[season];
      if (now === want) continue;
      const next = still ? want : now + Math.sign(want - now) * Math.min(Math.abs(want - now), dt * FADE);
      this.amount[season] = next;
      changed = true;
    }
    if (changed) this.apply();
  }

  private apply(): void {
    // the broadleaf crowns take the look of the season (blended while one turns into the next); winter swaps them for bare trees
    let hue = 0;
    let saturation = 0;
    let brightness = 0;
    for (const season of SEASONS) {
      const a = this.amount[season];
      hue += a * LEAF_LOOK[season].hue;
      saturation += a * LEAF_LOOK[season].saturation;
      brightness += a * LEAF_LOOK[season].brightness;
    }
    this.leafFilter.reset();
    this.leafFilter.hue(hue, true);
    this.leafFilter.saturate(saturation, true);
    this.leafFilter.brightness(brightness || 1, true);
    this.leafy.alpha = 1 - this.amount.winter;
    this.leafy.visible = this.leafy.alpha > 0.01;
    this.bare.alpha = this.amount.winter;
    this.bare.visible = this.bare.alpha > 0.01;
    for (const season of SEASONS) {
      const group = this.groups.get(season) as Container;
      const a = this.amount[season];
      group.alpha = a;
      group.visible = a > 0.01;
    }
  }
}
