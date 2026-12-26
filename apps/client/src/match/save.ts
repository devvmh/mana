import type { MatchCommand, MatchState, RngState } from '@mana/engine';

/**
 * Offline matches live only in the page, so a reload (or the dev server restarting, which makes
 * Vite reload the page) would end them. Each change is saved to localStorage under a key made
 * from the match's URL, and the same URL resumes it. Only the most recent few are kept.
 */
export type SavedMatch = {
  state: MatchState;
  aiRng: RngState;
  /** For the replay: where the match started and every command since. */
  start?: MatchState;
  log?: MatchCommand[];
};

const PREFIX = 'mana:match:';
const INDEX = 'mana:matches';
const KEEP = 5;

/** The save key for the match the URL describes (seed, factions, map, seats, level). */
export function matchKey(url: URL): string {
  const p = new URLSearchParams(url.search);
  for (const k of ['aiDelay', 'art', 'fresh']) p.delete(k);
  p.sort();
  return p.toString();
}

function index(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(INDEX) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function loadMatch(key: string): SavedMatch | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<SavedMatch>;
    return v.state && Array.isArray(v.aiRng) ? (v as SavedMatch) : null;
  } catch {
    return null;
  }
}

export function storeMatch(key: string, m: SavedMatch): void {
  try {
    const keys = [key, ...index().filter((k) => k !== key)];
    for (const old of keys.splice(KEEP)) localStorage.removeItem(PREFIX + old);
    localStorage.setItem(PREFIX + key, JSON.stringify(m));
    localStorage.setItem(INDEX, JSON.stringify(keys));
  } catch {
    // Storage full or blocked (private mode): the match just won't survive a reload.
  }
}

export function forgetMatch(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
    localStorage.setItem(INDEX, JSON.stringify(index().filter((k) => k !== key)));
  } catch {
    // Ignore: nothing to forget.
  }
}
