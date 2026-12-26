import { settings } from './settings.ts';

/**
 * The animation clock, in seconds. It runs faster with "Reduce motion" on, so every animation
 * (walks, strikes, Hell playback) is shorter without each one needing its own setting. It never
 * jumps when the setting changes mid-animation: only its rate does.
 */
let wall: number | null = null;
let clock = 0;

export const motionRate = (): number => (settings().reduceMotion ? 3 : 1);

export function animNow(): number {
  const t = performance.now();
  // At normal speed it reads the same as performance.now() in seconds; set lazily, on first use.
  if (wall === null) clock = t / 1000;
  else clock += ((t - wall) / 1000) * motionRate();
  wall = t;
  return clock;
}

/** Camera glides: instant with "Reduce motion" on. */
export const glideMs = (ms: number): number => (settings().reduceMotion ? 0 : ms);
