import { UPGRADES } from '../../link/hero-upgrades';
import type { Envelope, Messages } from '../../link/protocol';
import type { CoopHub } from './hub';

const UPGRADE_IDS = new Set(UPGRADES.map((u) => u.id));

/**
 * What the commander does with each message from the hero. One table, one place: a new message type
 * is one more entry (and, if it needs state, a field on CoopHub). Bodies come from another machine,
 * so each handler checks what it uses.
 */
type Handlers = { [K in keyof Messages]?: (hub: CoopHub, body: Messages[K], env: Envelope) => void };

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: unknown, lo: number, hi: number, fallback = lo): number => (num(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.slice(0, max) : null);

/** upgrade levels from another machine: every level must be a known upgrade and plain number, since they end up in the panel's markup */
function cleanLevels(v: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v)) {
    if (UPGRADE_IDS.has(k) && num(n)) out[k] = Math.floor(Math.max(0, Math.min(99, n)));
  }
  return out;
}

/** rows of plain numbers from another machine: keep only the whole rows, and not too many */
const rows = (v: unknown, width: number, max = 400): number[][] =>
  Array.isArray(v) ? v.filter((r): r is number[] => Array.isArray(r) && r.length >= width && r.slice(0, width).every(num)).slice(0, max) : [];

/** a picture of the hero's arena, checked; null when it is not one */
export function cleanView(b: Partial<Messages['arena.view']> | undefined): Messages['arena.view'] | null {
  const h = b?.hero;
  if (!b || !h || !num(h.x) || !num(h.y)) return null;
  const view: Messages['arena.view'] = {
    front: text(b.front, 32),
    hero: { x: h.x, y: h.y, hp: clamp(h.hp, 0, 1_000_000), aim: num(h.aim) ? h.aim : 0 },
    maxHp: clamp(b.maxHp, 1, 1_000_000, 1),
    enemies: rows(b.enemies, 4, 150),
    strikes: rows(b.strikes, 4, 16),
    defenses: rows(b.defenses, 4, 16),
    drops: rows(b.drops, 2, 32),
    markers: rows(b.markers, 2, 32),
  };
  if (b.obstacles) view.obstacles = rows(b.obstacles, 3, 200);
  return view;
}

export const HANDLERS: Handlers = {
  'hero.state': (hub, b) => {
    if (typeof b?.mold !== 'string' || !num(b.hp) || !num(b.maxHp) || !num(b.mana) || !num(b.maxMana) || !b.levels || typeof b.levels !== 'object' || Array.isArray(b.levels)) return;
    const harvested = clamp(b.harvested, 0, 100_000);
    if (num(b.harvested) && b.harvested >= 0) hub.creditHarvest(harvested);
    hub.hero = {
      mold: b.mold.slice(0, 32),
      wave: Math.floor(clamp(b.wave, 0, 10_000)),
      harvested,
      roaming: b.roaming === true,
      hp: clamp(b.hp, 0, 1_000_000),
      maxHp: clamp(b.maxHp, 1, 1_000_000, 1),
      mana: clamp(b.mana, 0, 1_000_000),
      maxMana: clamp(b.maxMana, 1, 1_000_000, 1),
      levels: cleanLevels(b.levels),
    };
  },
  'front.progress': (hub, b) => {
    if (!hub.deployed || b?.id !== hub.deployed.id || !num(b.pressure) || !num(b.pool)) return;
    const bounty = clamp(b.bounty, 0, 100_000);
    hub.deployed.progress = {
      id: b.id,
      wave: Math.floor(clamp(b.wave, 0, 10_000)),
      kills: Math.floor(clamp(b.kills, 0, 100_000)),
      hp: clamp(b.hp, 0, 1_000_000, 1),
      pressure: clamp(b.pressure, 0, 1),
      pool: clamp(b.pool, 0, 1),
      bounty,
      bosses: Math.floor(clamp(b.bosses, 0, 100)),
    };
    if (num(b.bounty) && b.bounty >= 0) hub.creditBounty(bounty);
    hub.followPressure();
  },
  'front.result': (hub, b) => {
    if (typeof b?.id !== 'string' || (b.outcome !== 'won' && b.outcome !== 'lost' && b.outcome !== 'recalled')) return;
    const l = (b.loot && typeof b.loot === 'object' ? b.loot : {}) as Partial<Record<'nutrients' | 'tech' | 'goo', unknown>>;
    hub.resolve(b.id, b.outcome, Math.floor(clamp(b.kills, 0, 100_000)), {
      nutrients: clamp(l.nutrients, 0, 100_000),
      tech: Math.floor(clamp(l.tech, 0, 100)),
      goo: clamp(l.goo, 0, 100_000),
    });
  },
  'arena.view': (hub, b) => {
    const view = cleanView(b);
    if (view) hub.setArena(view);
  },
  'defend.result': (hub, b) => {
    if ((b?.kind !== 'turret' && b?.kind !== 'wall') || !num(b.x) || !num(b.y)) return;
    hub.defendResult({ kind: b.kind, x: b.x, y: b.y, ok: b.ok === true });
  },
  pong: () => {},
};

export function dispatch(hub: CoopHub, env: Envelope): void {
  if (!Object.hasOwn(HANDLERS, env.type)) return;
  if (env.type !== 'pong' && env.role !== 'hero') return;
  const handler = HANDLERS[env.type as keyof Messages] as ((hub: CoopHub, body: unknown, env: Envelope) => void) | undefined;
  handler?.(hub, env.body, env);
}
