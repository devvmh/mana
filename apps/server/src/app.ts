import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { ENGINE_VERSION, type MatchCommand, viewForMatch } from '@mana/engine';
import {
  ClientMessage,
  CreateGameRequest,
  CreatePlayerRequest,
  type GameSummary,
  type HealthResponse,
  JoinRequest,
  PlayerName,
  type ServerMessage,
} from '@mana/shared';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { normalizeBasePath } from './config.ts';
import { GameStore, type Player } from './store.ts';

export type AppOptions = {
  basePath: string;
  /** Directory holding the built client. Omit (or point at a missing dir) to run API-only, e.g. behind Vite in dev. */
  publicDir?: string;
  logger?: boolean;
  /** SQLite file for online games (':memory:' for tests). */
  dbPath?: string;
};

const MAX_WS_MESSAGE_BYTES = 64 * 1024;

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const base = normalizeBasePath(opts.basePath);
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true });
  const store = new GameStore(opts.dbPath ?? ':memory:');
  app.addHook('onClose', async () => store.close());

  await app.register(fastifyWebsocket, { options: { maxPayload: MAX_WS_MESSAGE_BYTES } });

  const auth = (req: FastifyRequest): Player | null => {
    const h = req.headers.authorization;
    return store.playerByToken(h?.startsWith('Bearer ') ? h.slice(7) : null);
  };

  // ── Players ──
  app.post(`${base}api/players`, async (req, reply) => {
    const body = CreatePlayerRequest.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'name: 1–24 characters' });
    const p = store.createPlayer(body.data.name);
    return { playerId: p.id, name: p.name, token: p.token };
  });
  app.get(`${base}api/me`, async (req, reply) => {
    const me = auth(req);
    if (!me) return reply.code(401).send({ error: 'unknown player' });
    return { playerId: me.id, name: me.name };
  });
  app.put(`${base}api/me`, async (req, reply) => {
    const me = auth(req);
    if (!me) return reply.code(401).send({ error: 'unknown player' });
    const name = PlayerName.safeParse((req.body as { name?: unknown } | null)?.name);
    if (!name.success) return reply.code(400).send({ error: 'name: 1–24 characters' });
    store.renamePlayer(me.id, name.data);
    return { playerId: me.id, name: name.data };
  });

  // ── Games ──
  app.get(`${base}api/games`, async (req, reply) => {
    const me = auth(req);
    if (!me) return reply.code(401).send({ error: 'unknown player' });
    return { games: store.gamesFor(me) };
  });
  app.post(`${base}api/games`, async (req, reply) => {
    const me = auth(req);
    if (!me) return reply.code(401).send({ error: 'unknown player' });
    const body = CreateGameRequest.safeParse(req.body ?? {});
    const { gameId } = store.createGame(
      me,
      body.success ? body.data.faction : undefined,
      body.success ? body.data.map : undefined,
    );
    return store.summary(gameId, me);
  });
  app.post<{ Params: { id: string } }>(`${base}api/games/:id/join`, async (req, reply) => {
    const me = auth(req);
    if (!me) return reply.code(401).send({ error: 'unknown player' });
    const body = JoinRequest.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'missing invite' });
    const r = store.join(req.params.id, body.data.invite, me, body.data.faction);
    if (!r.ok) return reply.code(409).send({ error: r.error });
    const summary = store.summary(req.params.id, me)!;
    broadcastView(req.params.id);
    return summary;
  });
  app.get<{ Params: { id: string } }>(`${base}api/games/:id`, async (req, reply) => {
    const me = auth(req);
    const summary = store.summary(req.params.id, me);
    const state = store.load(req.params.id);
    if (!summary || !state) return reply.code(404).send({ error: 'no such game' });
    return { game: summary, version: state.version, view: viewForMatch(state, summary.yourSeat) };
  });
  app.get<{ Params: { id: string } }>(`${base}api/games/:id/replay`, async (req, reply) => {
    const r = store.replay(req.params.id);
    if (!r) return reply.code(404).send({ error: 'replays are available once a game has ended' });
    return r;
  });

  // ── Live play ──
  type Conn = { socket: WebSocket; player: Player | null; games: Set<string> };
  const conns = new Set<Conn>();
  const sendTo = (c: Conn, msg: ServerMessage) => {
    if (c.socket.readyState === c.socket.OPEN) c.socket.send(JSON.stringify(msg));
  };
  const summaryFor = (gameId: string, c: Conn): GameSummary => store.summary(gameId, c.player)!;
  function broadcastView(gameId: string) {
    const state = store.load(gameId);
    if (!state) return;
    for (const c of conns) {
      if (!c.games.has(gameId)) continue;
      const game = summaryFor(gameId, c);
      sendTo(c, {
        t: 'view',
        gameId,
        version: state.version,
        view: viewForMatch(state, game.yourSeat),
        game,
      });
    }
  }

  app.get(`${base}api/health`, async (): Promise<HealthResponse> => ({
    ok: true,
    engineVersion: ENGINE_VERSION,
  }));

  app.get(`${base}ws`, { websocket: true }, (socket) => {
    const conn: Conn = { socket, player: null, games: new Set() };
    conns.add(conn);
    socket.on('close', () => conns.delete(conn));
    const send = (msg: ServerMessage) => sendTo(conn, msg);
    socket.on('message', (raw) => {
      let parsed;
      try {
        parsed = ClientMessage.safeParse(JSON.parse(String(raw)));
      } catch {
        send({ t: 'error', reason: 'invalid JSON' });
        return;
      }
      if (!parsed.success) {
        send({ t: 'error', reason: 'invalid message' });
        return;
      }
      const msg = parsed.data;
      switch (msg.t) {
        case 'hello':
          conn.player = store.playerByToken(msg.token);
          send({ t: 'welcome', engineVersion: ENGINE_VERSION, playerId: conn.player?.id ?? null });
          break;
        case 'sub': {
          const state = store.load(msg.gameId);
          if (!state) {
            send({ t: 'error', reason: 'no such game' });
            break;
          }
          conn.games.add(msg.gameId);
          const game = summaryFor(msg.gameId, conn);
          send({
            t: 'view',
            gameId: msg.gameId,
            version: state.version,
            view: viewForMatch(state, game.yourSeat),
            game,
          });
          break;
        }
        case 'cmd': {
          if (!conn.player) {
            send({ t: 'reject', gameId: msg.gameId, reason: 'say hello with your token first', version: 0 });
            break;
          }
          const r = store.apply(msg.gameId, conn.player, msg.expectedVersion, msg.cmd as MatchCommand);
          if (!r.ok) {
            send({ t: 'reject', gameId: msg.gameId, reason: r.error, version: r.version });
            const state = store.load(msg.gameId);
            const game = store.summary(msg.gameId, conn.player);
            if (state && game)
              send({
                t: 'view',
                gameId: msg.gameId,
                version: state.version,
                view: viewForMatch(state, game.yourSeat),
                game,
              });
            break;
          }
          for (const c of conns) {
            if (!c.games.has(msg.gameId)) continue;
            const game = summaryFor(msg.gameId, c);
            sendTo(c, {
              t: 'update',
              gameId: msg.gameId,
              version: r.state.version,
              view: viewForMatch(r.state, game.yourSeat),
              by: r.seat,
              cmd: msg.cmd,
              owEvents: r.owEvents,
              hellEvents: r.hellEvents,
              game,
            });
          }
          break;
        }
        case 'ping':
          send({ t: 'pong', n: msg.n, serverTime: Date.now() });
          break;
      }
    });
  });

  if (base !== '/') {
    app.get(base.slice(0, -1), (_req, reply) => reply.redirect(base, 301));
  }

  const publicDir = opts.publicDir;
  if (publicDir && existsSync(join(publicDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: publicDir, prefix: base });
    // Client-side routes (e.g. /mana/g/<id>) fall back to the app shell.
    app.setNotFoundHandler((req, reply) => {
      const isAppRoute =
        req.method === 'GET' && req.url.startsWith(base) && !req.url.startsWith(`${base}api/`);
      if (isAppRoute && !/\.[a-z0-9]+(\?|$)/i.test(req.url)) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'not found' });
    });
  }

  return app;
}
