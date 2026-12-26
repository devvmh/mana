import { resolve } from 'node:path';

/** Normalise a base path to have exactly one leading and one trailing slash. */
export function normalizeBasePath(raw: string): string {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '');
  return trimmed === '' ? '/' : `/${trimmed}/`;
}

export type ServerConfig = {
  host: string;
  port: number;
  basePath: string;
  publicDir: string;
  dbPath: string;
  /** Milliseconds between the computer's commands in online games (MANA_AI_DELAY). */
  aiDelay: number;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    host: env.HOST ?? '127.0.0.1',
    port: Number(env.PORT ?? 8787),
    basePath: normalizeBasePath(env.BASE_PATH ?? '/mana/'),
    publicDir: resolve(env.PUBLIC_DIR ?? resolve(import.meta.dirname, '../public')),
    dbPath:
      env.MANA_DB === ':memory:'
        ? ':memory:'
        : resolve(env.MANA_DB ?? resolve(import.meta.dirname, '../../../data/mana.sqlite')),
    aiDelay: Number(env.MANA_AI_DELAY ?? 600),
  };
}
