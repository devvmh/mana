/**
 * Player settings (sound and accessibility), kept in localStorage and applied as they change.
 * Anything can subscribe to changes with `onSettings`.
 */
export type Settings = {
  /** Sound on/off, and volumes from 0 to 1. */
  muted: boolean;
  master: number;
  music: number;
  sfx: number;
  /** Shorter, calmer animations and no camera glides. Defaults to the OS "reduce motion" setting. */
  reduceMotion: boolean;
  /** Interface text size, as a multiple of normal. */
  textScale: number;
  /** Team marks that don't rely on colour: Red's tokens get a square notch, Blue's a round one. */
  teamMarks: boolean;
  /** Stronger outlines and solid panels. */
  highContrast: boolean;
};

const KEY = 'mana:settings';

function defaults(): Settings {
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return {
    muted: false,
    master: 0.8,
    music: 0.45,
    sfx: 0.8,
    reduceMotion: reduce,
    textScale: 1,
    teamMarks: false,
    highContrast: false,
  };
}

function load(): Settings {
  const base = defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const v = JSON.parse(raw) as Partial<Settings>;
    const num = (x: unknown, d: number, lo: number, hi: number) =>
      typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d;
    return {
      muted: typeof v.muted === 'boolean' ? v.muted : base.muted,
      master: num(v.master, base.master, 0, 1),
      music: num(v.music, base.music, 0, 1),
      sfx: num(v.sfx, base.sfx, 0, 1),
      reduceMotion: typeof v.reduceMotion === 'boolean' ? v.reduceMotion : base.reduceMotion,
      textScale: num(v.textScale, base.textScale, 1, 1.5),
      teamMarks: typeof v.teamMarks === 'boolean' ? v.teamMarks : base.teamMarks,
      highContrast: typeof v.highContrast === 'boolean' ? v.highContrast : base.highContrast,
    };
  } catch {
    return base;
  }
}

let current = load();
const listeners = new Set<(s: Settings) => void>();

export const settings = (): Settings => current;

export function setSettings(patch: Partial<Settings>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Storage blocked: settings last for this visit only.
  }
  for (const l of listeners) l(current);
}

export function onSettings(fn: (s: Settings) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
