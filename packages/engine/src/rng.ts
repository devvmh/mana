/**
 * Seeded PRNG (sfc32). The state is a plain 4-tuple so it can live inside GameState,
 * be serialised, and be stripped from player views. Functions mutate the state in place.
 */

export type RngState = [number, number, number, number];

/** Hash a string seed into 128 bits (cyrb128). */
function cyrb128(str: string): RngState {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

export function seedRng(seed: string): RngState {
  const state = cyrb128(seed);
  // Warm up so similar seeds diverge quickly.
  for (let i = 0; i < 12; i++) nextU32(state);
  return state;
}

export function nextU32(s: RngState): number {
  let [a, b, c, d] = s;
  a >>>= 0;
  b >>>= 0;
  c >>>= 0;
  d >>>= 0;
  const t = (((a + b) | 0) + d) | 0;
  d = (d + 1) | 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) | 0;
  c = (c << 21) | (c >>> 11);
  c = (c + t) | 0;
  s[0] = a >>> 0;
  s[1] = b >>> 0;
  s[2] = c >>> 0;
  s[3] = d >>> 0;
  return t >>> 0;
}

/** Uniform float in [0, 1). */
export const nextFloat = (s: RngState): number => nextU32(s) / 4294967296;

/** Uniform integer in [0, maxExclusive). */
export function nextInt(s: RngState, maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new Error(`nextInt needs a positive integer, got ${maxExclusive}`);
  }
  return Math.floor(nextFloat(s) * maxExclusive);
}

/** Pick one element. Throws on an empty array. */
export function pick<T>(s: RngState, items: readonly T[]): T {
  const item = items[nextInt(s, items.length)];
  if (item === undefined) throw new Error('pick from empty array');
  return item;
}
