import { Container, Graphics, Sprite, TilingSprite } from 'pixi.js';
import { art } from './art';
import type { ArtSprite } from './art';
import type { Season, Weather, World } from '../sim/types';

/**
 * The weather over the map, drawn in screen space from the sim's season and weather and nothing else:
 *   - a colour wash for the season (bright and green in spring, warm in summer, dark and amber in
 *     fall, dark and blue in winter), eased over a few seconds when the season turns;
 *   - rain, snow and a blizzard falling toward the ground as seen from above, fog, frost around the
 *     edges, falling leaves in fall, and lightning with a flash.
 * Each kind of weather fades in and out, so a change of weather is never a jump. It uses the painted
 * overlays and sprites (docs/art-prompts-2.md) when they loaded, and draws a plain version of the
 * same things when they did not.
 *
 * Rain and snow are drawn as if the player looks straight down: every drop has a spot on the ground
 * where it lands, and while it falls it is higher, so nearer the viewer. Higher things look bigger and
 * sit farther from the middle of the screen, so a drop starts large near the edge of the view and
 * shrinks toward its landing spot, where it splashes. The weather seems to come down around the
 * viewer's head.
 */

const SEASON_WASH: Record<Season, { color: number; alpha: number }> = {
  spring: { color: 0xb6f09a, alpha: 0.07 },
  summer: { color: 0xffe9a8, alpha: 0.06 },
  fall: { color: 0x6b3a14, alpha: 0.2 },
  winter: { color: 0x1f2f55, alpha: 0.28 },
};

const WEATHER: readonly Weather[] = ['clear', 'rain', 'storm', 'fog', 'frost', 'snow', 'blizzard'];

/** a repeatable pseudo-random number in [0, 1) for item `i` and a purpose number `k` */
const rnd = (i: number, k: number): number => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/** something falling: where it will land (as fractions of the screen), how far down it is (0 = highest, 1 = landed), and a random number for variety */
interface Faller {
  gx: number;
  gy: number;
  t: number;
  r: number;
}

/** how much nearer the viewer a thing is at the top of its fall: at its highest it is drawn this much larger and farther out from the middle */
const HEIGHT = 0.55;
/** the pools: the most rain, snow and blizzard flecks drawn at once (half at low quality) */
const RAIN_POOL = 420;
const FLAKES = 120;
const BLIZZARD_POOL = 220;
const LEAVES = 26;
const SPLASHES = 40;

/** how large and far out something looks at progress `t` of its fall */
const closer = (t: number): number => 1 / (1 - HEIGHT * (1 - t));

interface StreakStyle {
  wind: number;
  densityBase: number;
  speedBase: number;
  speedVar: number;
  speedAmountScale: boolean;
  tail: number;
  widthBase: number;
  widthScale: number;
  color: number;
  alphaBase: number;
  alphaVar: number;
  alphaScale: number;
  alphaBoost: number;
  splash: boolean;
}

/** a pooled sprite with a place and a random number */
interface Drifter {
  sprite: Sprite;
  p: { x: number; y: number; r: number };
}

export class WeatherLayer {
  readonly container = new Container();
  private readonly g = new Graphics();
  private readonly amount: Record<Weather, number> = { clear: 1, rain: 0, storm: 0, fog: 0, frost: 0, snow: 0, blizzard: 0 };
  private leafAmount = 0;
  private wash = { color: SEASON_WASH.spring.color, alpha: SEASON_WASH.spring.alpha };
  private readonly rain: Faller[] = [];
  private readonly blizzard: Faller[] = [];
  private readonly flakes: Faller[] = [];
  private flashAlpha = 0;
  private time = 0;

  /** the painted pieces, built the first time the art is there */
  private painted: {
    fog: TilingSprite;
    frost: TilingSprite;
    storm: Sprite;
    flakes: Sprite[];
    leaves: Drifter[];
    splashes: { sprite: Sprite; life: number }[];
    bolt: Sprite;
  } | null = null;
  private boltLife = 0;
  /** which spell of weather the wind was picked for */
  private spell = -1;
  /** how far the wind leans the weather now and where it is heading: negative to the left, positive to the right */
  private lean = 0.25;
  private leanTo = 0.25;
  private triedBuild = false;
  private boltSprites: ArtSprite[] = [];
  /** plain splash rings for when the painted ones are missing: where and how old */
  private readonly rings: { x: number; y: number; life: number }[] = [];

  constructor() {
    this.container.eventMode = 'none';
    this.container.addChild(this.g);
    const seed = (list: Faller[], n: number, salt: number): void => {
      for (let i = 0; i < n; i++) list.push({ gx: rnd(i, salt) * 1.3 - 0.15, gy: rnd(i, salt + 1) * 1.3 - 0.15, t: rnd(i, salt + 2), r: rnd(i, salt + 3) });
    };
    seed(this.rain, RAIN_POOL, 20);
    seed(this.blizzard, BLIZZARD_POOL, 30);
    seed(this.flakes, FLAKES, 40);
  }

  /** a bolt of lightning struck somewhere: light the whole screen, and draw a bolt where it hit (screen position) */
  flash(sx?: number, sy?: number): void {
    this.flashAlpha = 0.55;
    const p = this.painted;
    if (p && sx !== undefined && sy !== undefined) {
      p.bolt.position.set(sx, sy);
      this.boltLife = 0.28;
    }
  }

  update(world: Readonly<World>, dt: number, width: number, height: number, low: boolean, still: boolean): void {
    if (!this.painted && !this.triedBuild) this.build();
    this.time += still ? 0 : dt;
    // ease the season wash and each kind of weather toward where the sim says they should be
    const target = SEASON_WASH[world.season];
    this.wash.color = mix(this.wash.color, target.color, Math.min(1, dt * 0.6));
    this.wash.alpha += (target.alpha - this.wash.alpha) * Math.min(1, dt * 0.6);
    for (const kind of WEATHER) {
      const want = kind === world.weather.kind ? Math.max(0.12, world.weather.intensity) : 0;
      this.amount[kind] += (want - this.amount[kind]) * Math.min(1, dt * 0.8);
    }
    this.pickWind(world);
    this.lean += (this.leanTo - this.lean) * Math.min(1, dt * 0.5);
    this.leafAmount += ((world.season === 'fall' ? 1 : 0) - this.leafAmount) * Math.min(1, dt * 0.6);
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 2.2);

    const g = this.g;
    g.clear();
    g.rect(0, 0, width, height).fill({ color: this.wash.color, alpha: this.wash.alpha });
    const storm = this.amount.storm;
    // a storm is rain, only more of it
    const rain = this.amount.rain + storm * 1.5;
    if (storm > 0.02) g.rect(0, 0, width, height).fill({ color: 0x0d1220, alpha: 0.2 * storm });

    const move = still ? 0 : dt;
    if (!this.painted) {
      if (this.amount.fog > 0.02) this.drawFog(g, width, height, this.amount.fog);
      if (this.amount.frost > 0.02) this.drawFrost(g, width, height, this.amount.frost);
    }
    if (rain > 0.02) {
      this.fallStreaks(g, this.rain, width, height, rain, move, low, {
        wind: this.lean * 520,
        densityBase: 0.2,
        speedBase: 1.05,
        speedVar: 0.5,
        speedAmountScale: true,
        tail: 0.34,
        widthBase: 1.0,
        widthScale: 1.1,
        color: 0xd6e6f6,
        alphaBase: 0.3,
        alphaVar: 0.7,
        alphaScale: 0.95,
        alphaBoost: 0.25,
        splash: true,
      });
    }
    if (this.amount.blizzard > 0.02) {
      this.fallStreaks(g, this.blizzard, width, height, this.amount.blizzard, move, low, {
        wind: (this.lean >= 0 ? 1 : -1) * 620,
        densityBase: 0.3,
        speedBase: 0.7,
        speedVar: 0.5,
        speedAmountScale: false,
        tail: 0.22,
        widthBase: 0.8,
        widthScale: 1.2,
        color: 0xffffff,
        alphaBase: 0.25,
        alphaVar: 0.55,
        alphaScale: 1,
        alphaBoost: 0,
        splash: false,
      });
    }
    this.fallSnow(g, width, height, this.amount.snow + this.amount.blizzard * 0.7, move, low);
    if (this.painted) this.updatePainted(this.painted, width, height, dt, move, low, still, rain);
    this.drawRings(g, move);
    if (this.amount.blizzard > 0.02) g.rect(0, 0, width, height).fill({ color: 0xe8eef8, alpha: 0.32 * this.amount.blizzard });
    if (this.flashAlpha > 0.01 && !still) g.rect(0, 0, width, height).fill({ color: 0xfff6d8, alpha: this.flashAlpha });
  }

  /** every new spell of weather gets its own wind: left or right, a little or a lot, and never the same twice running */
  private pickWind(world: Readonly<World>): void {
    if (world.weather.untilTick === this.spell) return;
    this.spell = world.weather.untilTick;
    const side = Math.random() < 0.5 ? -1 : 1;
    this.leanTo = side * (0.1 + Math.random() * 0.5);
  }

  /** the screen spot of something falling, its size on screen compared with when landed, and where it landed (pixels) */
  private spot(f: Faller, width: number, height: number, wind: number, t = f.t): [number, number, number] {
    const s = closer(t);
    const vx = width * 0.5;
    const vy = height * 0.5;
    const lx = f.gx * width;
    const ly = f.gy * height;
    // higher things are nearer the viewer: bigger, and farther from the middle; the wind has pushed them across
    return [vx + (lx - vx) * s + wind * (1 - t), vy + (ly - vy) * s, s];
  }

  private land(f: Faller): void {
    f.gx = Math.random() * 1.3 - 0.15;
    f.gy = Math.random() * 1.3 - 0.15;
    f.t = 0;
    f.r = Math.random();
  }

  /** falling streaks (rain or blizzard) coming down toward their landing spots, shrinking as they fall */
  private fallStreaks(g: Graphics, pool: Faller[], width: number, height: number, amount: number, move: number, low: boolean, cfg: StreakStyle): void {
    const active = Math.min(pool.length, Math.round(pool.length * (low ? 0.5 : 1) * Math.min(1, cfg.densityBase + (1 - cfg.densityBase) * amount)));
    const amountSpeed = cfg.speedAmountScale ? 0.75 + 0.5 * Math.min(1, amount) : 1;
    for (let i = 0; i < active; i++) {
      const f = pool[i] as Faller;
      f.t += move * (cfg.speedBase + cfg.speedVar * f.r) * amountSpeed;
      if (f.t >= 1) {
        if (cfg.splash) this.splash(f.gx * width, f.gy * height, width, height);
        this.land(f);
        continue;
      }
      const [x, y, s] = this.spot(f, width, height, cfg.wind);
      const [tx, ty] = this.spot(f, width, height, cfg.wind, Math.max(0, f.t - cfg.tail));
      const alpha = Math.min(1, cfg.alphaBase + cfg.alphaVar * f.t) * cfg.alphaScale * Math.min(1, amount + cfg.alphaBoost);
      g.moveTo(tx, ty).lineTo(x, y).stroke({ width: cfg.widthBase + cfg.widthScale * s, color: cfg.color, alpha });
    }
  }

  /** snow: flakes drifting down from near the viewer, large and soft up high, small and sharp on landing */
  private fallSnow(g: Graphics, width: number, height: number, amount: number, move: number, low: boolean): void {
    const p = this.painted;
    const active = amount < 0.02 ? 0 : Math.round(FLAKES * (low ? 0.5 : 1) * Math.min(1, 0.25 + 0.75 * amount));
    const wind = this.lean * 220 + (this.amount.blizzard > 0.02 ? (this.lean >= 0 ? 1 : -1) * 320 * this.amount.blizzard : 0);
    for (let i = 0; i < FLAKES; i++) {
      const sprite = p?.flakes[i];
      const f = this.flakes[i] as Faller;
      if (i >= active) {
        if (sprite) sprite.visible = false;
        continue;
      }
      f.t += move * (0.17 + 0.16 * f.r) * (this.amount.blizzard > 0.02 ? 2.2 : 1);
      if (f.t >= 1) this.land(f);
      const sway = Math.sin(this.time * (0.8 + f.r) + f.r * 30) * 16 * (1 - f.t);
      const [x, y, s] = this.spot(f, width, height, wind);
      // blurred and faint close to the viewer, crisp when it lands, and gone in the last moment
      const alpha = Math.min(1, amount + 0.15) * (0.35 + 0.65 * f.t) * (f.t > 0.93 ? (1 - f.t) / 0.07 : 1);
      if (sprite) {
        sprite.visible = true;
        sprite.position.set(x + sway, y);
        sprite.scale.set((0.5 + 0.7 * f.r) * s);
        sprite.alpha = alpha;
        sprite.rotation = this.time * (0.3 + f.r) * (i % 2 ? 1 : -1) + f.r * 6;
      } else {
        g.circle(x + sway, y, (1.1 + 1.8 * f.r) * s).fill({ color: 0xf4f8ff, alpha: alpha * 0.9 });
      }
    }
  }

  /** a drop has landed at (x, y): a splash ring there, if it is on screen */
  private splash(x: number, y: number, width: number, height: number): void {
    if (x < -10 || y < -10 || x > width + 10 || y > height + 10) return;
    const p = this.painted;
    if (p && p.splashes.length > 0) {
      const free = p.splashes.find((s) => !s.sprite.visible);
      if (free) {
        free.sprite.position.set(x, y);
        free.sprite.visible = true;
        free.life = 0;
        return;
      }
      return;
    }
    if (this.rings.length < SPLASHES) this.rings.push({ x, y, life: 0 });
  }

  /** the plain splash rings, for when the painted ones are missing */
  private drawRings(g: Graphics, move: number): void {
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i] as { x: number; y: number; life: number };
      r.life += move * 2.4;
      if (r.life >= 1) {
        this.rings.splice(i, 1);
        continue;
      }
      g.ellipse(r.x, r.y, 2 + r.life * 9, 1 + r.life * 4).stroke({ width: 1.2, color: 0xdbe8f6, alpha: (1 - r.life) * 0.7 });
    }
  }

  /** make the painted pieces once the art has loaded */
  private build(): void {
    this.triedBuild = true;
    const a = art();
    const o = a?.overlays;
    if (!a || !o || !o['overlay-fog'] || !o['overlay-frost'] || !o['overlay-storm']) return;
    const tile = (name: string): TilingSprite => {
      const t = new TilingSprite({ texture: o[name] as NonNullable<typeof o[string]>, width: 100, height: 100 });
      t.visible = false;
      t.eventMode = 'none';
      this.container.addChild(t);
      return t;
    };
    const fog = tile('overlay-fog');
    const frost = tile('overlay-frost');
    const storm = new Sprite(o['overlay-storm']);
    storm.visible = false;
    this.container.addChild(storm);
    const sprites = (group: string, n: number): Sprite[] => {
      const list = a.sprites[group] ?? [];
      if (list.length === 0) return [];
      return Array.from({ length: n }, (_, i) => {
        const entry = list[i % list.length] as ArtSprite;
        const sprite = new Sprite(entry.texture);
        sprite.anchor.set(0.5);
        sprite.visible = false;
        this.container.addChild(sprite);
        return sprite;
      });
    };
    const flakes = sprites('snowflakes', FLAKES);
    const leaves: Drifter[] = sprites('leaves', LEAVES).map((sprite, i) => ({ sprite, p: { x: rnd(i, 1), y: rnd(i, 2), r: rnd(i, 3) } }));
    const splashes = sprites('rain-splash', SPLASHES).map((sprite) => ({ sprite, life: 1 }));
    const bolts = a.sprites.lightning ?? [];
    const bolt = new Sprite(bolts[0]?.texture);
    bolt.anchor.set(0.5, 1);
    bolt.visible = false;
    this.container.addChild(bolt);
    this.boltSprites = bolts;
    this.painted = { fog, frost, storm, flakes, leaves, splashes, bolt };
  }

  private updatePainted(p: NonNullable<WeatherLayer['painted']>, width: number, height: number, dt: number, move: number, low: boolean, still: boolean, rain: number): void {
    // fog drifting across
    p.fog.visible = this.amount.fog > 0.02;
    if (p.fog.visible) {
      p.fog.width = width;
      p.fog.height = height;
      p.fog.tileScale.set(1.5);
      p.fog.tint = 0xe3eadf;
      p.fog.alpha = this.amount.fog * 0.6;
      p.fog.tilePosition.x += 16 * move;
    }
    // frost creeping in from the edges
    p.frost.visible = this.amount.frost > 0.02;
    if (p.frost.visible) {
      p.frost.width = width;
      p.frost.height = height;
      p.frost.tileScale.set(1.2);
      p.frost.tint = 0xdff0fb;
      p.frost.alpha = this.amount.frost * 0.55;
    }
    // a stormy darkness at the edges, with cracks
    p.storm.visible = this.amount.storm > 0.02;
    if (p.storm.visible) {
      p.storm.width = width;
      p.storm.height = height;
      p.storm.tint = 0x9fb4d8;
      p.storm.alpha = this.amount.storm * 0.75;
    }
    // splashes where the rain lands: each grows and fades, then frees its sprite
    for (const s of p.splashes) {
      if (!s.sprite.visible) continue;
      s.life += move * 2.2;
      if (s.life >= 1 || low) {
        s.sprite.visible = false;
        continue;
      }
      s.sprite.scale.set(0.45 + s.life * 0.75);
      s.sprite.alpha = (1 - s.life) * 0.8 * Math.min(1, rain + 0.2);
    }
    // fallen leaves blowing across in fall
    p.leaves.forEach((l, i) => {
      l.sprite.visible = this.leafAmount > 0.05;
      if (!l.sprite.visible) return;
      this.blow(l, i, width, height, move, rain);
      l.sprite.alpha = 0.95 * this.leafAmount;
    });
    // the bolt
    this.boltLife = Math.max(0, this.boltLife - dt);
    p.bolt.visible = this.boltLife > 0 && !still && this.boltSprites.length > 0;
    if (p.bolt.visible) {
      const pick = this.boltSprites[Math.floor(this.boltLife * 97) % this.boltSprites.length] as ArtSprite;
      p.bolt.texture = pick.texture;
      p.bolt.scale.set(1.1);
      p.bolt.alpha = Math.min(1, this.boltLife * 6);
    }
  }

  /**
   * A leaf on the wind. A slow gust swings the wind round the compass, and each leaf answers it its own way: its own
   * speed that rises and falls, its own heading off the wind, a flutter from side to side, and a tumble that speeds up
   * and slows down. Nothing is in step, so the leaves scatter instead of streaming in lines.
   */
  private blow(l: Drifter, i: number, width: number, height: number, dt: number, rain: number): void {
    const t = this.time;
    const r2 = rnd(i, 11);
    const r3 = rnd(i, 12);
    const r4 = rnd(i, 13);
    const wind = 0.5 + 1.1 * Math.sin(t * 0.13) + 0.5 * Math.sin(t * 0.37 + 2);
    const heading = wind + (l.p.r - 0.5) * 2.6 + Math.sin(t * (0.5 + r2) + r3 * 30) * 0.9;
    const gust = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * (0.3 + r4 * 0.5) + r2 * 20));
    const speed = (28 + 95 * r3 + 50 * rain) * gust;
    const flutter = Math.sin(t * (2 + r4 * 3) + l.p.r * 40) * 22 * (0.4 + r2);
    const vx = Math.cos(heading) * speed - Math.sin(heading) * flutter;
    const vy = Math.sin(heading) * speed + Math.cos(heading) * flutter;
    l.p.x = (((l.p.x + (vx * dt) / width) % 1) + 1) % 1;
    l.p.y = (((l.p.y + (vy * dt) / height) % 1) + 1) % 1;
    l.sprite.position.set(l.p.x * width, l.p.y * height);
    // tumbling: a spin that changes pace, and a leaf turning edge-on now and then
    l.sprite.rotation += dt * (1.2 + 3.2 * r2) * (r3 > 0.5 ? 1 : -1) * (0.4 + gust);
    const turn = Math.abs(Math.cos(t * (0.9 + r4 * 1.6) + r2 * 9));
    l.sprite.scale.set((0.75 + l.p.r * 0.6) * (0.55 + 0.45 * turn), 0.75 + l.p.r * 0.6);
  }

  private drawFog(g: Graphics, width: number, height: number, amount: number): void {
    for (let i = 0; i < 7; i++) {
      const phase = this.time * (6 + i * 2) + i * 140;
      const x = (((phase % (width + 400)) + width + 400) % (width + 400)) - 200;
      const y = ((i + 0.5) / 7) * height;
      g.ellipse(x, y, 260 + i * 20, 46).fill({ color: 0xdfe6dc, alpha: 0.13 * amount });
    }
  }

  private drawFrost(g: Graphics, width: number, height: number, amount: number): void {
    for (let i = 0; i < 4; i++) {
      const inset = 4 + i * 9;
      g.rect(inset, inset, width - inset * 2, height - inset * 2).stroke({ width: 5 - i, color: 0xcfe6f6, alpha: (0.2 - i * 0.04) * amount });
    }
    for (const [cx, cy, sx, sy] of [[0, 0, 1, 1], [width, 0, -1, 1], [0, height, 1, -1], [width, height, -1, -1]] as const) {
      for (let k = 1; k <= 5; k++) g.moveTo(cx, cy + sy * k * 16).lineTo(cx + sx * k * 22, cy).stroke({ width: 1.2, color: 0xe6f3fb, alpha: 0.35 * amount });
    }
  }
}

/** blend two 0xRRGGBB colours */
function mix(a: number, b: number, t: number): number {
  const ch = (v: number, shift: number): number => (v >> shift) & 255;
  const lerp = (shift: number): number => Math.round(ch(a, shift) + (ch(b, shift) - ch(a, shift)) * t);
  return (lerp(16) << 16) | (lerp(8) << 8) | lerp(0);
}
