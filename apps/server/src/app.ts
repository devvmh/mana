import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { ENGINE_VERSION } from '@mana/engine';
import { ClientMessage, type HealthResponse, type ServerMessage } from '@mana/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { normalizeBasePath } from './config.ts';

export type AppOptions = {
  basePath: string;
  /** Directory holding the built client. Omit (or point at a missing dir) to run API-only, e.g. behind Vite in dev. */
  publicDir?: string;
  logger?: boolean;
};

const MAX_WS_MESSAGE_BYTES = 64 * 1024;

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const base = normalizeBasePath(opts.basePath);
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true });

  await app.register(fastifyWebsocket, { options: { maxPayload: MAX_WS_MESSAGE_BYTES } });

  app.get(`${base}api/health`, async (): Promise<HealthResponse> => ({
    ok: true,
    engineVersion: ENGINE_VERSION,
  }));

  app.get(`${base}ws`, { websocket: true }, (socket) => {
    const send = (msg: ServerMessage) => socket.send(JSON.stringify(msg));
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
          send({ t: 'welcome', engineVersion: ENGINE_VERSION });
          break;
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
