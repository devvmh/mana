import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { normalizeBasePath } from '../src/config.ts';

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('normalizeBasePath', () => {
  it('adds and collapses slashes', () => {
    expect(normalizeBasePath('mana')).toBe('/mana/');
    expect(normalizeBasePath('//mana//')).toBe('/mana/');
    expect(normalizeBasePath('/')).toBe('/');
    expect(normalizeBasePath('')).toBe('/');
  });
});

describe('server', () => {
  it('serves health under the base path', async () => {
    app = await buildApp({ basePath: '/mana/' });
    const res = await app.inject({ url: '/mana/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
  });

  it('redirects the bare base path to the trailing-slash form', async () => {
    app = await buildApp({ basePath: '/mana/' });
    const res = await app.inject({ url: '/mana' });
    expect(res.statusCode).toBe(301);
    expect(res.headers.location).toBe('/mana/');
  });

  it('serves the client shell and falls back to it for app routes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mana-public-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Mana</title>');
    app = await buildApp({ basePath: '/mana/', publicDir: dir });
    expect((await app.inject({ url: '/mana/' })).body).toContain('Mana');
    expect((await app.inject({ url: '/mana/g/abc' })).body).toContain('Mana');
    expect((await app.inject({ url: '/mana/missing.js' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/mana/api/nope' })).statusCode).toBe(404);
  });

  it('answers hello and ping over the websocket, and rejects bad input', async () => {
    app = await buildApp({ basePath: '/mana/' });
    await app.ready();
    const ws = await app.injectWS('/mana/ws');
    const next = () =>
      new Promise<Record<string, unknown>>((resolve) =>
        ws.once('message', (d) => resolve(JSON.parse(String(d)))),
      );

    ws.send(JSON.stringify({ t: 'hello', client: 'test' }));
    expect(await next()).toMatchObject({ t: 'welcome' });
    ws.send(JSON.stringify({ t: 'ping', n: 7 }));
    expect(await next()).toMatchObject({ t: 'pong', n: 7 });
    ws.send('not json');
    expect(await next()).toMatchObject({ t: 'error' });
    ws.send(JSON.stringify({ t: 'launch-missiles' }));
    expect(await next()).toMatchObject({ t: 'error' });
    ws.terminate();
  });
});
