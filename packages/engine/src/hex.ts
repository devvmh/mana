/**
 * Axial hex coordinates for the Hell map (pointy-top layout).
 * Reference: https://www.redblobgames.com/grids/hexagons/
 */

export type Hex = { readonly q: number; readonly r: number };
export type HexKey = string;
export type Point = { readonly x: number; readonly y: number };

const SQRT3 = Math.sqrt(3);

/** Avoid -0 so equality checks and keys are stable. */
const clean = (n: number): number => (n === 0 ? 0 : n);

export const hex = (q: number, r: number): Hex => ({ q: clean(q), r: clean(r) });

export const hexKey = (h: Hex): HexKey => `${h.q},${h.r}`;

export function parseHexKey(key: HexKey): Hex {
  const [q, r] = key.split(',').map(Number);
  if (q === undefined || r === undefined || Number.isNaN(q) || Number.isNaN(r)) {
    throw new Error(`Invalid hex key: ${key}`);
  }
  return hex(q, r);
}

export const HEX_DIRECTIONS: readonly Hex[] = [
  hex(1, 0),
  hex(1, -1),
  hex(0, -1),
  hex(-1, 0),
  hex(-1, 1),
  hex(0, 1),
];

export const hexAdd = (a: Hex, b: Hex): Hex => hex(a.q + b.q, a.r + b.r);

export const hexEquals = (a: Hex, b: Hex): boolean => a.q === b.q && a.r === b.r;

export const hexNeighbors = (h: Hex): Hex[] => HEX_DIRECTIONS.map((d) => hexAdd(h, d));

export function hexDistance(a: Hex, b: Hex): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/** All hexes within `radius` steps of `center`, in a stable order (by q, then r). */
export function hexesInRange(center: Hex, radius: number): Hex[] {
  const out: Hex[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    const rMin = Math.max(-radius, -dq - radius);
    const rMax = Math.min(radius, -dq + radius);
    for (let dr = rMin; dr <= rMax; dr++) out.push(hex(center.q + dq, center.r + dr));
  }
  return out;
}

/** Round fractional axial coordinates to the nearest hex (via cube rounding). */
export function hexRound(fq: number, fr: number): Hex {
  const fs = -fq - fr;
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return hex(q, r);
}

/** Centre of a hex in pixel/world space. `size` is the centre-to-corner distance. */
export function hexToPixel(h: Hex, size: number): Point {
  return { x: size * (SQRT3 * h.q + (SQRT3 / 2) * h.r), y: size * 1.5 * h.r };
}

export function pixelToHex(p: Point, size: number): Hex {
  const fq = ((SQRT3 / 3) * p.x - (1 / 3) * p.y) / size;
  const fr = ((2 / 3) * p.y) / size;
  return hexRound(fq, fr);
}

/** The six corners of a pointy-top hex centred on `center`. */
export function hexCorners(center: Point, size: number): Point[] {
  const corners: Point[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    corners.push({ x: center.x + size * Math.cos(angle), y: center.y + size * Math.sin(angle) });
  }
  return corners;
}
