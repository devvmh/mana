import {
  type AiLevel,
  type GameSummary,
  GameListResponse,
  GameSummary as GameSummarySchema,
  PlayerResponse,
} from '@mana/shared';

const base = import.meta.env.BASE_URL;
const KEY = 'mana.identity';

export type Identity = { playerId: string; token: string; name: string };

export function loadIdentity(): Identity | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Identity>;
    return v.playerId && v.token && v.name ? (v as Identity) : null;
  } catch {
    return null;
  }
}

function saveIdentity(id: Identity) {
  try {
    localStorage.setItem(KEY, JSON.stringify(id));
  } catch {
    /* private mode: identity lasts for this tab only */
  }
}

async function api<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.body) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}api/${path}`, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as T;
}

/** A guest identity: created on first use, kept in localStorage. The server only stores a hash of the token. */
export async function ensureIdentity(name?: string): Promise<Identity> {
  const existing = loadIdentity();
  if (existing) {
    // The server may have been reset (dev). Check, and re-register if it forgot us.
    try {
      await api('me', { token: existing.token });
      if (name && name !== existing.name) return rename(existing, name);
      return existing;
    } catch {
      /* fall through */
    }
  }
  const fallback = existing?.name ?? `Guest ${Math.floor(Math.random() * 900 + 100)}`;
  const p = PlayerResponse.parse(
    await api('players', { method: 'POST', body: JSON.stringify({ name: name ?? fallback }) }),
  );
  const id = { playerId: p.playerId, token: p.token ?? '', name: p.name };
  saveIdentity(id);
  return id;
}

async function rename(id: Identity, name: string): Promise<Identity> {
  await api('me', { method: 'PUT', token: id.token, body: JSON.stringify({ name }) });
  const next = { ...id, name };
  saveIdentity(next);
  return next;
}

export async function createGame(
  id: Identity,
  opts: { faction?: string; map?: string; vsAi?: AiLevel; aiFaction?: string; battle?: boolean } = {},
): Promise<GameSummary> {
  return GameSummarySchema.parse(
    await api('games', { method: 'POST', token: id.token, body: JSON.stringify(opts) }),
  );
}

export async function joinGame(
  id: Identity,
  gameId: string,
  invite: string,
  faction?: string,
): Promise<GameSummary> {
  return GameSummarySchema.parse(
    await api(`games/${encodeURIComponent(gameId)}/join`, {
      method: 'POST',
      token: id.token,
      body: JSON.stringify({ invite, faction }),
    }),
  );
}

export async function listGames(id: Identity): Promise<GameSummary[]> {
  return GameListResponse.parse(await api('games', { token: id.token })).games;
}

export async function fetchGame(
  id: Identity | null,
  gameId: string,
): Promise<{ game: GameSummary; version: number; view: unknown }> {
  return api(`games/${encodeURIComponent(gameId)}`, { ...(id ? { token: id.token } : {}) });
}

export function inviteLink(gameId: string, invite: string): string {
  return new URL(
    `${base}?game=${encodeURIComponent(gameId)}&invite=${encodeURIComponent(invite)}`,
    location.origin,
  ).toString();
}

export const gameLink = (gameId: string) => `${base}?game=${encodeURIComponent(gameId)}`;
