import { describe, expect, it } from 'vitest';
import { hostnameOf, isPrivateHost, originAllowed, pickRelay } from '../../../link/hosts';
import { MemoryTransport } from '../../../link/memory';
import { PROTOCOL_VERSION, type ServerMsg } from '../../../link/protocol';
import { Relay, type RelayConn } from '../../../link/relay';
import { joinUrl } from '../../../src/coop/address';
import { CoopHub } from '../../../src/coop/hub';
import { dispatch } from '../../../src/coop/messages';
import { qrSvg } from '../../../src/coop/qr';
import { addMold } from '../../../src/sim/molds';
import type { Command } from '../../../src/sim/types';
import { cellOf, createOpenWorld } from '../../helpers';

describe('private hosts', () => {
  it('accepts this computer and private networks, and nothing on the public internet', () => {
    for (const h of ['localhost', 'localhost:5173', '127.0.0.1:5173', '[::1]:5173', '192.168.86.77:5175', '10.1.2.3', '172.16.0.9', '172.31.255.1', 'my-pc.local:5173', 'fd12:3456::1']) {
      expect(isPrivateHost(h), h).toBe(true);
    }
    for (const h of ['evil.com', 'evil.com:9000', '8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.1.1', '256.1.1.1', '', 'localhost.evil.com', '1.2.3.4.5', '010.1.2.3', '172.016.0.1', '127.0.0.01', '..local', '-a.local', 'fe80:evil.com']) {
      expect(isPrivateHost(h), h).toBe(false);
    }
    expect(hostnameOf('[::1]:80')).toBe('::1');
  });

  it('lets a page name a relay only on a private address, else uses its own', () => {
    expect(pickRelay('192.168.1.5:5173', 'x.github.io')).toBe('192.168.1.5:5173');
    expect(pickRelay('localhost:5173', 'x.github.io')).toBe('localhost:5173');
    expect(pickRelay('attacker.com:9000', '192.168.1.5:5175')).toBe('192.168.1.5:5175');
    expect(pickRelay('8.8.8.8', 'h:1')).toBe('h:1');
    expect(pickRelay(null, 'h:1')).toBe('h:1');
    expect(pickRelay('bad host/with spaces', 'h:1')).toBe('h:1');
    expect(pickRelay('localhost:0', 'h:1')).toBe('h:1');
    expect(pickRelay('localhost:99999', 'h:1')).toBe('h:1');
    expect(pickRelay('010.1.2.3:5173', 'h:1')).toBe('h:1');
  });

  it('refuses WebSockets opened by pages from elsewhere on the internet', () => {
    expect(originAllowed('https://evil.com', 'localhost:5173')).toBe(false);
    expect(originAllowed('http://evil.com:5173', '192.168.1.5:5173')).toBe(false);
    expect(originAllowed('null', 'localhost:5173')).toBe(false);
    expect(originAllowed('file://', 'localhost:5173')).toBe(false);
    expect(originAllowed('http://localhost:5175', 'localhost:5173')).toBe(true);
    expect(originAllowed('http://192.168.1.5:5175', '192.168.1.5:5173')).toBe(true); // the other game on the LAN
    expect(originAllowed('https://games.example.com', 'games.example.com')).toBe(true); // a page served by this very host
    expect(originAllowed(undefined, 'localhost:5173')).toBe(true); // not a browser
  });
});

describe('relay limits', () => {
  const conn = (): RelayConn & { out: ServerMsg[]; closed: boolean } => {
    const c = { out: [] as ServerMsg[], closed: false, send(m: ServerMsg) { c.out.push(m); }, close() { c.closed = true; } };
    return c;
  };

  it('stops opening rooms at the cap and never takes over an existing room', () => {
    const relay = new Relay({ maxRooms: 3 });
    for (let i = 0; i < 3; i++) relay.handle(conn(), { k: 'host', role: 'hero', name: 'h' });
    const extra = conn();
    relay.handle(extra, { k: 'host', role: 'hero', name: 'h' });
    expect(extra.out).toEqual([{ k: 'error', reason: 'busy' }]);
    expect(relay.rooms.size).toBe(3);

    // a random source that always gives the same code: the second host must be refused, not overwrite the first
    const same = new Relay({ rng: () => 0.5 });
    const a = conn();
    const b = conn();
    same.handle(a, { k: 'host', role: 'hero', name: 'a' });
    same.handle(b, { k: 'host', role: 'cmd', name: 'b' });
    expect(a.out[0]!.k).toBe('hosted');
    expect(b.out).toEqual([{ k: 'error', reason: 'busy' }]);
    expect(same.rooms.size).toBe(1);
  });

  it('cuts off a connection that keeps guessing room codes', () => {
    const relay = new Relay({ maxBadJoins: 4 });
    const c = conn();
    for (let i = 0; i < 4; i++) relay.handle(c, { k: 'join', code: 'ZZZ' + i, role: 'cmd', name: 'x' });
    expect(c.out.slice(0, 3).every((m) => m.k === 'error' && m.reason === 'no-room')).toBe(true);
    expect(c.out[3]).toEqual({ k: 'error', reason: 'busy' });
    expect(c.closed).toBe(true);
  });

  it('still lets a normal player join their room', async () => {
    const relay = new Relay();
    const host = new MemoryTransport(relay);
    const got: ServerMsg[] = [];
    host.onmessage = (m) => got.push(m);
    await host.open();
    host.send({ k: 'host', role: 'hero', name: 'h' });
    await new Promise((r) => setTimeout(r, 5));
    expect(got[0]!.k).toBe('hosted');
  });

  it('refuses rejoin by an already-seated connection and cross-role rejoin', () => {
    const relay = new Relay();
    const host = conn();
    const guest = conn();
    relay.handle(host, { k: 'host', role: 'cmd', name: 'c' });
    const code = (host.out[0] as Extract<ServerMsg, { k: 'hosted' }>).code;
    relay.handle(guest, { k: 'join', code, role: 'hero', name: 'h' });
    const heroId = (guest.out[0] as Extract<ServerMsg, { k: 'joined' }>).me.id;
    relay.disconnect(guest);

    // an already-seated connection cannot hijack the dropped seat
    relay.handle(host, { k: 'join', code, role: 'hero', name: 'h', peer: heroId });
    expect(host.out[host.out.length - 1]).toEqual({ k: 'error', reason: 'busy' });
    expect(relay.rooms.get(code)?.members.get(heroId)?.conn).toBeNull();

    // a new connection with the wrong role cannot hijack the dropped seat either
    const imposter = conn();
    relay.handle(imposter, { k: 'join', code, role: 'cmd', name: 'x', peer: heroId });
    expect(imposter.out).toEqual([{ k: 'error', reason: 'busy' }]);
    expect(relay.rooms.get(code)?.members.get(heroId)?.conn).toBeNull();
  });
});

describe('co-op URLs, QR and message dispatch', () => {
  it('only accepts http/https URLs within size limits in joinUrl, and handles oversized QR strings safely', () => {
    expect(joinUrl('192.168.1.5:5175', 'ABCD', '192.168.1.5:5173')).toBe('http://192.168.1.5:5175/?join=ABCD&relay=192.168.1.5%3A5173');
    expect(joinUrl('http://192.168.1.5:5175/', 'ABCD', '192.168.1.5:5173')).toBe('http://192.168.1.5:5175/?join=ABCD&relay=192.168.1.5%3A5173');
    expect(joinUrl('my-pc.local:5175', 'ABCD', 'my-pc.local:5173')).toBe('http://my-pc.local:5175/?join=ABCD&relay=my-pc.local%3A5173');
    expect(joinUrl('javascript:alert(1)', 'ABCD', 'h:1')).toBeNull();
    expect(joinUrl('javascript://alert(1)', 'ABCD', 'h:1')).toBeNull();
    expect(joinUrl('file:///etc/passwd', 'ABCD', 'h:1')).toBeNull();
    expect(joinUrl('data:text/html,x', 'ABCD', 'h:1')).toBeNull();
    expect(joinUrl('http://192.168.1.5/' + 'a'.repeat(600), 'ABCD', 'h:1')).toBeNull();
    expect(qrSvg('a'.repeat(5000))).toBe('');
  });

  it('guards dispatch against prototype keys, non-hero senders, and huge or negative totals', () => {
    const world = createOpenWorld(30, 30);
    const me = addMold(world, 'player', cellOf(world, 5, 5), 100);
    const commands: Command[] = [];
    const relay = new Relay();
    const hub = new CoopHub({ world: () => world, playerId: me.id, enqueue: (c) => commands.push(c), transport: () => new MemoryTransport(relay) });

    // prototype property names and non-hero roles must be ignored
    for (const type of ['toString', 'constructor', '__proto__']) {
      expect(() => dispatch(hub, { v: PROTOCOL_VERSION, room: 'ABCD', from: 'p', role: 'hero', seq: 1, type, body: {} })).not.toThrow();
    }
    dispatch(hub, { v: PROTOCOL_VERSION, room: 'ABCD', from: 'p', role: 'cmd', seq: 1, type: 'hero.state', body: { mold: 'goo', wave: 1, harvested: 50, roaming: true, hp: 10, maxHp: 10, mana: 10, maxMana: 10, levels: {} } });
    expect(hub.hero).toBeNull();

    // unknown upgrade keys and prototype-polluting keys are stripped from levels; negative/huge values are ignored/clamped
    const evilLevels = JSON.parse('{"__proto__":{"polluted":1},"weapon":2.9,"unknown":5}') as Record<string, unknown>;
    dispatch(hub, { v: PROTOCOL_VERSION, room: 'ABCD', from: 'p', role: 'hero', seq: 2, type: 'hero.state', body: { mold: 'goo', wave: 1, harvested: -50, roaming: true, hp: 10, maxHp: 10, mana: 10, maxMana: 10, levels: evilLevels } });
    expect(hub.hero?.levels).toEqual({ weapon: 2 });
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
    expect(commands).toHaveLength(0);

    dispatch(hub, { v: PROTOCOL_VERSION, room: 'ABCD', from: 'p', role: 'hero', seq: 3, type: 'hero.state', body: { mold: 'goo', wave: 1, harvested: 1e308, roaming: true, hp: 10, maxHp: 10, mana: 10, maxMana: 10, levels: {} } });
    // first non-negative report sets baseline harvestedSeen without minting; next clamped check still bounded <= 100_000
    expect(hub.hero?.harvested).toBe(100_000);

    hub.deployed = { id: 'F1', rival: 2, progress: null, bounty: 0, steps: 0 };
    dispatch(hub, { v: PROTOCOL_VERSION, room: 'ABCD', from: 'p', role: 'hero', seq: 4, type: 'front.progress', body: { id: 'F1', wave: 1, kills: 1, hp: 1, pressure: 0.5, pool: 0.5, bounty: -10, bosses: 0 } });
    expect(commands).toHaveLength(0);
    dispatch(hub, { v: PROTOCOL_VERSION, room: 'ABCD', from: 'p', role: 'hero', seq: 5, type: 'front.progress', body: { id: 'F1', wave: 1, kills: 1, hp: 1, pressure: 0.5, pool: 0.5, bounty: 1e308, bosses: 0 } });
    expect(commands).toEqual([{ type: 'gain', mold: me.id, amount: 100_000 }]);

    commands.length = 0;
    dispatch(hub, { v: PROTOCOL_VERSION, room: 'ABCD', from: 'p', role: 'hero', seq: 6, type: 'front.result', body: { id: 'F1', outcome: 'won', kills: 1, loot: { nutrients: 0, tech: 9999, goo: 1e308 } } });
    expect(hub.tech).toBe(100);
    expect(commands).toContainEqual({ type: 'gain', mold: me.id, amount: 100_000 });
  });
});
