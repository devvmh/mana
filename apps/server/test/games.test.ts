import { MATCH_BOTS } from '@mana/ai';
import { PLAY_BOTS } from '@mana/shared';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type MatchState, parseReplay, ReplayCursor, spawnHexes } from '@mana/engine';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { GameStore } from '../src/store.ts';

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

function twoPlayers(store: GameStore) {
  const a = store.createPlayer('Ana');
  const b = store.createPlayer('Bo');
  const { gameId, invite } = store.createGame(a);
  return { a, b, gameId, invite };
}

describe('GameStore', () => {
  it('creates players, games and seats; joins with the invite', () => {
    const store = new GameStore(':memory:');
    const { a, b, gameId, invite } = twoPlayers(store);
    expect(store.playerByToken(a.token)?.id).toBe(a.id);
    expect(store.playerByToken('nope')).toBeNull();
    expect(store.summary(gameId, a)?.status).toBe('waiting');
    expect(store.join(gameId, 'wrong', b)).toEqual({ ok: false, error: 'invalid invite' });
    expect(store.join(gameId, invite, b)).toEqual({ ok: true, seat: 'p2' });
    const sum = store.summary(gameId, b)!;
    expect(sum.status).toBe('playing');
    expect(sum.seats.map((s) => s.name)).toEqual(['Ana', 'Bo']);
    expect(sum.yourTurn).toBe(false);
    expect(store.summary(gameId, a)!.yourTurn).toBe(true);
  });

  it('enforces seat, turn and version, then applies through the engine', () => {
    const store = new GameStore(':memory:');
    const { a, b, gameId, invite } = twoPlayers(store);
    expect(store.apply(gameId, a, 0, { type: 'enterHell' })).toMatchObject({
      ok: false,
      error: 'waiting for an opponent to join',
    });
    store.join(gameId, invite, b);
    expect(store.apply(gameId, b, 0, { type: 'enterHell' })).toMatchObject({
      ok: false,
      error: "it's not your turn",
    });
    expect(store.apply(gameId, a, 5, { type: 'enterHell' })).toMatchObject({
      ok: false,
      error: 'out of date, resyncing',
    });
    expect(
      store.apply(gameId, a, 0, { type: 'hell', cmd: { type: 'move', unitId: 'x', to: { q: 0, r: 0 } } }).ok,
    ).toBe(false);
    const r = store.apply(gameId, a, 0, { type: 'enterHell' });
    expect(r.ok).toBe(true);
    expect(store.apply(gameId, a, 1, { type: 'endTurn' }).ok).toBe(true);
    expect(store.summary(gameId, b)!.yourTurn).toBe(true);
  });

  it('resigning works out of turn, for your own seat only, and ends the game', () => {
    const store = new GameStore(':memory:');
    const { a, b, gameId, invite } = twoPlayers(store);
    store.join(gameId, invite, b);
    // Bo resigns on Ana's turn, with a stale version, claiming to be Ana: it counts for Bo.
    const r = store.apply(gameId, b, 99, { type: 'resign', player: 'p1' });
    expect(r.ok).toBe(true);
    expect(store.summary(gameId, a)).toMatchObject({ status: 'ended', winner: 'p1' });
    expect(store.apply(gameId, a, 1, { type: 'enterHell' })).toMatchObject({ ok: false });
    // A game nobody joined can be given up too.
    const lone = store.createGame(a);
    expect(store.apply(lone.gameId, a, 0, { type: 'resign', player: 'p1' }).ok).toBe(true);
    expect(store.summary(lone.gameId, a)!.status).toBe('ended');
    // And it replays from the log after a restart.
    expect(store.replay(gameId)).not.toBeNull();
  });

  it('survives a restart: snapshot + command replay reproduce the state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mana-db-'));
    const path = join(dir, 'test.sqlite');
    const store = new GameStore(path);
    const { a, b, gameId, invite } = twoPlayers(store);
    store.join(gameId, invite, b);
    store.apply(gameId, a, 0, { type: 'enterHell' });
    const hex = spawnHexes(store.load(gameId)!.hell)[0]!;
    store.apply(gameId, a, 1, { type: 'hell', cmd: { type: 'spawn', kind: 'delver', hex } });
    store.apply(gameId, a, 2, { type: 'endTurn' });
    store.apply(gameId, b, 3, { type: 'enterHell' });
    const before = store.load(gameId);
    store.close();
    const reopened = new GameStore(path);
    expect(reopened.load(gameId)).toEqual(before);
    expect(reopened.gamesFor(b).map((g) => g.gameId)).toEqual([gameId]);
    reopened.close();
  });

  it('players pick factions: the creator at creation, the joiner when joining', () => {
    const store = new GameStore(':memory:');
    const a = store.createPlayer('Ana');
    const b = store.createPlayer('Bo');
    const { gameId, invite } = store.createGame(a, 'cinder');
    // The open seat's faction stays hidden until the joiner picks.
    expect(store.summary(gameId, a)!.factions).toEqual({ p1: 'cinder' });
    store.join(gameId, invite, b, 'cinder');
    expect(store.summary(gameId, b)!.factions).toEqual({ p1: 'cinder', p2: 'cinder' });
    const units = Object.values(store.load(gameId)!.ow.units).filter((u) => u.owner === 'p2');
    expect(units.some((u) => u.defId === 'cin-sovereign')).toBe(true);
    expect(store.load(gameId)!.hell.players.p2!.traits.hellsworn).toBe(true);
  });

  it('only reveals the seed and log once the game is over', () => {
    const store = new GameStore(':memory:');
    const { gameId } = twoPlayers(store);
    expect(store.replay(gameId)).toBeNull();
  });

  it('serves a replay that rebuilds the game once it has ended', () => {
    const store = new GameStore(':memory:');
    const { a, b, gameId, invite } = twoPlayers(store);
    store.join(gameId, invite, b);
    store.apply(gameId, a, 0, { type: 'enterHell' });
    store.apply(gameId, a, 1, { type: 'endTurn' });
    store.apply(gameId, b, 2, { type: 'enterHell' });
    (store as unknown as { db: { prepare(q: string): { run(...a: unknown[]): void } } }).db
      .prepare("UPDATE games SET status = 'ended' WHERE id = ?")
      .run(gameId);
    const r = parseReplay(JSON.parse(JSON.stringify(store.replay(gameId))));
    expect(r?.names).toEqual({ p1: 'Ana', p2: 'Bo' });
    expect(r?.commands).toHaveLength(3);
    expect(new ReplayCursor(r!).at(3)).toEqual(store.load(gameId));
  });
});

describe('online API', () => {
  const H = (token: string) => ({ authorization: `Bearer ${token}` });

  it('a skirmish stays a skirmish when the joiner picks another faction', () => {
    const store = new GameStore(':memory:');
    const a = store.createPlayer('Ana');
    const b = store.createPlayer('Bo');
    const { gameId, invite } = store.createGame(a, 'concord', undefined, undefined, true);
    expect(store.load(gameId)!.battle).toBe(true);
    store.join(gameId, invite, b, 'thornwild');
    const s = store.load(gameId)!;
    expect(s.ow.factions.p2).toBe('thornwild');
    expect(s.battle).toBe(true);
  });

  it('joins from a retyped link: id case, invite case and punctuation are forgiven', () => {
    const store = new GameStore(':memory:');
    const { b, gameId, invite } = twoPlayers(store);
    expect(gameId).toMatch(/^[a-z2-9]{8}$/);
    expect(invite).toMatch(/^[a-z2-9]{8}$/);
    expect(store.resolveGameId(gameId.toUpperCase())).toBe(gameId);
    expect(store.resolveGameId('nosuchgame')).toBeNull();
    const typed = `${invite.slice(0, 3).toUpperCase()}-${invite.slice(3)}`;
    expect(store.join(gameId, typed, b)).toEqual({ ok: true, seat: 'p2' });
  });

  it("hides the open seat's faction and army until someone joins and picks", async () => {
    app = await buildApp({ basePath: '/mana/' });
    const pa = (
      await app.inject({ method: 'POST', url: '/mana/api/players', payload: { name: 'Ana' } })
    ).json();
    const pb = (
      await app.inject({ method: 'POST', url: '/mana/api/players', payload: { name: 'Bo' } })
    ).json();
    const created = (
      await app.inject({
        method: 'POST',
        url: '/mana/api/games',
        headers: H(pa.token),
        payload: { faction: 'concord', battle: true },
      })
    ).json();
    const before = (
      await app.inject({ url: `/mana/api/games/${created.gameId}`, headers: H(pa.token) })
    ).json();
    const v = before.view as MatchState;
    expect(before.game.factions).toEqual({ p1: 'concord' });
    expect(v.ow.factions.p2).toBeUndefined();
    expect(Object.values(v.ow.units).some((u) => u.owner === 'p2')).toBe(false);
    expect(Object.values(v.ow.units).some((u) => u.owner === 'p1')).toBe(true);
    // Bo joins from a retyped link (wrong case) and picks Tidecourt: now both see it.
    await app.inject({
      method: 'POST',
      url: `/mana/api/games/${created.gameId.toUpperCase()}/join`,
      headers: H(pb.token),
      payload: { invite: created.invite, faction: 'tidecourt' },
    });
    const after = (
      await app.inject({ url: `/mana/api/games/${created.gameId.toUpperCase()}`, headers: H(pa.token) })
    ).json();
    expect(after.game.gameId).toBe(created.gameId);
    expect(after.game.factions).toEqual({ p1: 'concord', p2: 'tidecourt' });
    expect(Object.values((after.view as MatchState).ow.units).some((u) => u.owner === 'p2')).toBe(true);
  });

  it('runs create → join → play over REST and WebSocket', async () => {
    app = await buildApp({ basePath: '/mana/' });
    const pa = (
      await app.inject({ method: 'POST', url: '/mana/api/players', payload: { name: 'Ana' } })
    ).json();
    const pb = (
      await app.inject({ method: 'POST', url: '/mana/api/players', payload: { name: 'Bo' } })
    ).json();
    expect(pa.token).toBeTruthy();
    expect(
      (await app.inject({ method: 'POST', url: '/mana/api/players', payload: { name: '' } })).statusCode,
    ).toBe(400);

    const created = (
      await app.inject({ method: 'POST', url: '/mana/api/games', headers: H(pa.token) })
    ).json();
    expect(created.invite).toBeTruthy();
    expect((await app.inject({ method: 'POST', url: '/mana/api/games', headers: H('bad') })).statusCode).toBe(
      401,
    );
    const joined = await app.inject({
      method: 'POST',
      url: `/mana/api/games/${created.gameId}/join`,
      headers: H(pb.token),
      payload: { invite: created.invite },
    });
    expect(joined.json()).toMatchObject({ yourSeat: 'p2', status: 'playing' });

    const got = (await app.inject({ url: `/mana/api/games/${created.gameId}`, headers: H(pa.token) })).json();
    const view = got.view as MatchState;
    expect(view.seed).toBe('');
    expect(view.hell.rng).toEqual([0, 0, 0, 0]);
    expect((await app.inject({ url: '/mana/api/games', headers: H(pb.token) })).json().games).toHaveLength(1);

    // WebSocket: Ana subscribes and plays; Bo's socket sees the update.
    const wsA = await app.injectWS('/mana/ws');
    const wsB = await app.injectWS('/mana/ws');
    const inbox = (ws: typeof wsA) => {
      const msgs: { t: string; [k: string]: unknown }[] = [];
      ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
      return msgs;
    };
    const aMsgs = inbox(wsA);
    const bMsgs = inbox(wsB);
    const until = async (msgs: { t: string; [k: string]: unknown }[], t: string, n = 1) => {
      for (let i = 0; i < 100 && msgs.filter((m) => m.t === t).length < n; i++)
        await new Promise((r) => setTimeout(r, 10));
      return msgs.filter((m) => m.t === t);
    };
    wsA.send(JSON.stringify({ t: 'hello', client: 'test', token: pa.token }));
    wsB.send(JSON.stringify({ t: 'hello', client: 'test', token: pb.token }));
    await until(aMsgs, 'welcome');
    await until(bMsgs, 'welcome');
    wsA.send(JSON.stringify({ t: 'sub', gameId: created.gameId }));
    wsB.send(JSON.stringify({ t: 'sub', gameId: created.gameId }));
    await until(aMsgs, 'view');
    await until(bMsgs, 'view');

    wsB.send(
      JSON.stringify({ t: 'cmd', gameId: created.gameId, expectedVersion: 0, cmd: { type: 'enterHell' } }),
    );
    const rejects = await until(bMsgs, 'reject');
    expect(rejects[0]).toMatchObject({ reason: "it's not your turn" });

    wsA.send(
      JSON.stringify({ t: 'cmd', gameId: created.gameId, expectedVersion: 0, cmd: { type: 'enterHell' } }),
    );
    const updates = await until(bMsgs, 'update');
    expect(updates[0]).toMatchObject({ by: 'p1', version: 1, cmd: { type: 'enterHell' } });
    expect((updates[0]!.view as MatchState).phase).toBe('hell');
    wsA.terminate();
    wsB.terminate();
  });

  it('offers every play bot, and a faction bot plays its own faction', async () => {
    for (const b of PLAY_BOTS) expect(MATCH_BOTS[b.id], b.id).toBeDefined();
    app = await buildApp({ basePath: '/mana/', aiDelay: 1 });
    const pa = (
      await app.inject({ method: 'POST', url: '/mana/api/players', payload: { name: 'Bo' } })
    ).json();
    const created = (
      await app.inject({
        method: 'POST',
        url: '/mana/api/games',
        headers: H(pa.token),
        payload: { faction: 'concord', vsAi: 'thorn-optimal' },
      })
    ).json();
    expect(created.seats[1].name).toBe('Thornwild bot, strongest');
    expect(created.factions).toMatchObject({ p1: 'concord', p2: 'thornwild' });
  });

  it('plays against the computer: it takes its whole turn on the server and hands back', async () => {
    app = await buildApp({ basePath: '/mana/', aiDelay: 1 });
    const pa = (
      await app.inject({ method: 'POST', url: '/mana/api/players', payload: { name: 'Ana' } })
    ).json();
    const created = (
      await app.inject({
        method: 'POST',
        url: '/mana/api/games',
        headers: H(pa.token),
        payload: { faction: 'concord', vsAi: 'easy' },
      })
    ).json();
    // No invite: it starts at once, against the computer.
    expect(created).toMatchObject({ status: 'playing', invite: null, yourSeat: 'p1', yourTurn: true });
    expect(created.seats[1].name).toBe('Computer, Easy');

    const ws = await app.injectWS('/mana/ws');
    const msgs: { t: string; [k: string]: unknown }[] = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
    const wait = async (ok: () => boolean) => {
      for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    };
    ws.send(JSON.stringify({ t: 'hello', client: 'test', token: pa.token }));
    ws.send(JSON.stringify({ t: 'sub', gameId: created.gameId }));
    await wait(() => msgs.some((m) => m.t === 'view'));
    let v = 0;
    for (const cmd of [{ type: 'enterHell' }, { type: 'endTurn' }]) {
      ws.send(JSON.stringify({ t: 'cmd', gameId: created.gameId, expectedVersion: v++, cmd }));
      await wait(() => msgs.some((m) => m.t === 'update' && m.version === v));
    }
    // The computer (p2) plays its turn and ends it: it's Ana's turn again.
    await wait(() =>
      msgs.some((m) => m.t === 'update' && m.by === 'p2' && (m.game as { yourTurn: boolean }).yourTurn),
    );
    const mine = msgs.filter((m) => m.t === 'update' && m.by === 'p2');
    expect(mine.length).toBeGreaterThan(1);
    expect(mine.at(-1)!.cmd).toMatchObject({ type: 'endTurn' });
    ws.terminate();
  });
});
