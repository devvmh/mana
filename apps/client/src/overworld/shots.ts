import type { Vec } from '@mana/engine';
import type { Graphics } from 'pixi.js';
import { IMPACT, type Shot, type ShotStyle } from './anim.ts';

/**
 * Projectiles and impact bursts, drawn with plain shapes each frame. Every shooter has its own
 * look (anim.ts picks the style). After landing, a short burst plays for IMPACT seconds.
 */

/** How high each style arcs, as a share of the distance (capped). */
const ARC: Partial<Record<ShotStyle, number>> = {
  arrow: 0.12,
  harpoon: 0.05,
  thorns: 0.08,
  fireball: 0.04,
  water: 0.06,
  boulder: 0.35,
  waterspout: 0.35,
};

const IMPACT_COLORS: Record<ShotStyle, number> = {
  arrow: 0xd8cbb0,
  harpoon: 0xbfe8ff,
  wind: 0xe6f7ff,
  fireball: 0xff8a2a,
  water: 0x7fd6ff,
  song: 0xffd76a,
  waterspout: 0x9fe0ff,
  boulder: 0x9a8a78,
  thorns: 0x9fc04a,
  lightning: 0xd8f0ff,
  holy: 0xfff1b0,
  ember: 0xff6a1a,
  splash: 0x7fd6ff,
};

/** A small deterministic hash in [0, 1), so particles don't jitter between frames. */
const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Where the shot is at progress k (0..1), including its arc. */
function at(sh: Shot, k: number): Vec {
  const len = Math.hypot(sh.to.x - sh.from.x, sh.to.y - sh.from.y);
  const lift = Math.min(140, len * (ARC[sh.style] ?? 0)) * Math.sin(Math.PI * k);
  return {
    x: sh.from.x + (sh.to.x - sh.from.x) * k,
    y: sh.from.y + (sh.to.y - sh.from.y) * k - lift,
  };
}

/** Draw one shot at time t (seconds). */
export function drawShot(g: Graphics, sh: Shot, t: number) {
  const k = (t - sh.t0) / sh.dur;
  if (k < 0) return;
  if (k <= 1) flight(g, sh, k, t);
  const q = (t - sh.t0 - sh.dur) / IMPACT;
  if (q >= 0 && q <= 1) impact(g, sh, q);
}

function flight(g: Graphics, sh: Shot, k: number, t: number) {
  const p = at(sh, k);
  const ahead = at(sh, Math.min(1, k + 0.02));
  const behind = at(sh, Math.max(0, k - 0.02));
  const dl = Math.hypot(ahead.x - behind.x, ahead.y - behind.y) || 1;
  const ux = (ahead.x - behind.x) / dl;
  const uy = (ahead.y - behind.y) / dl;
  // Perpendicular, for fletching, barbs and spreads.
  const px = -uy;
  const py = ux;
  switch (sh.style) {
    case 'arrow': {
      g.moveTo(p.x - ux * 26, p.y - uy * 26)
        .lineTo(p.x - ux * 10, p.y - uy * 10)
        .stroke({ width: 1.5, color: 0xffffff, alpha: 0.25 });
      g.moveTo(p.x - ux * 13, p.y - uy * 13)
        .lineTo(p.x, p.y)
        .stroke({ width: 2, color: 0x6b4a2a });
      g.poly([
        p.x + ux * 5,
        p.y + uy * 5,
        p.x + px * 2.5,
        p.y + py * 2.5,
        p.x - px * 2.5,
        p.y - py * 2.5,
      ]).fill({
        color: 0xdedede,
      });
      for (const s of [1, -1])
        g.moveTo(p.x - ux * 13, p.y - uy * 13)
          .lineTo(p.x - ux * 17 + px * 3 * s, p.y - uy * 17 + py * 3 * s)
          .stroke({ width: 1.5, color: 0xf3f0e8 });
      break;
    }
    case 'harpoon': {
      // The line trails back to the thrower, sagging a little.
      const mx = (sh.from.x + p.x) / 2;
      const my = (sh.from.y + p.y) / 2 + 14 * (1 - k);
      g.moveTo(sh.from.x, sh.from.y)
        .quadraticCurveTo(mx, my, p.x - ux * 18, p.y - uy * 18)
        .stroke({ width: 1.2, color: 0xc9b27a, alpha: 0.85 });
      g.moveTo(p.x - ux * 20, p.y - uy * 20)
        .lineTo(p.x, p.y)
        .stroke({ width: 3, color: 0x5a4030 });
      g.poly([p.x + ux * 8, p.y + uy * 8, p.x + px * 4, p.y + py * 4, p.x - px * 4, p.y - py * 4]).fill({
        color: 0xcfd8dc,
      });
      for (const s of [1, -1])
        g.moveTo(p.x - ux * 2 + px * 3.5 * s, p.y - uy * 2 + py * 3.5 * s)
          .lineTo(p.x - ux * 6 + px * 6 * s, p.y - uy * 6 + py * 6 * s)
          .stroke({ width: 1.5, color: 0xcfd8dc });
      break;
    }
    case 'wind': {
      const spin = t * 14;
      for (let i = 0; i < 3; i++) {
        const a0 = spin + (i * Math.PI * 2) / 3;
        const r = 6 + i * 2.5;
        g.moveTo(p.x + Math.cos(a0) * r, p.y + Math.sin(a0) * r)
          .arc(p.x, p.y, r, a0, a0 + 1.9)
          .stroke({ width: 2.2 - i * 0.4, color: 0xe6f7ff, alpha: 0.9 - i * 0.2 });
      }
      for (let i = 1; i <= 3; i++) {
        const o = (i - 2) * 5;
        g.moveTo(p.x - ux * 10 + px * o, p.y - uy * 10 + py * o)
          .lineTo(p.x - ux * (22 + i * 4) + px * o, p.y - uy * (22 + i * 4) + py * o)
          .stroke({ width: 1.2, color: 0xffffff, alpha: 0.35 });
      }
      break;
    }
    case 'fireball': {
      for (let i = 8; i >= 1; i--) {
        const b = at(sh, Math.max(0, k - i * 0.035));
        const j = rnd(i + Math.floor(t * 20));
        const f = 1 - i / 9;
        g.circle(b.x + (j - 0.5) * 4, b.y + (rnd(i * 3) - 0.5) * 4, 2 + 5 * f).fill({
          color: i > 5 ? 0x7a2a10 : i > 2 ? 0xff5a1a : 0xffb030,
          alpha: 0.15 + 0.5 * f,
        });
      }
      const flick = 1 + 0.15 * Math.sin(t * 40);
      g.circle(p.x, p.y, 11 * flick).fill({ color: 0xff7a1a, alpha: 0.3 });
      g.circle(p.x, p.y, 6.5).fill({ color: 0xffb040 });
      g.circle(p.x, p.y, 3.5).fill({ color: 0xfff0b0 });
      break;
    }
    case 'water': {
      for (let i = 1; i <= 5; i++) {
        const b = at(sh, Math.max(0, k - i * 0.05));
        g.circle(b.x + (rnd(i) - 0.5) * 6, b.y + (rnd(i + 9) - 0.5) * 6, 2.2 - i * 0.3).fill({
          color: 0xaee8ff,
          alpha: 0.8 - i * 0.12,
        });
      }
      g.circle(p.x, p.y, 9).fill({ color: 0x3fb0e8, alpha: 0.25 });
      g.circle(p.x, p.y, 6).fill({ color: 0x5fc8f5, alpha: 0.9 });
      g.circle(p.x - 2, p.y - 2, 2).fill({ color: 0xffffff, alpha: 0.9 });
      break;
    }
    case 'song': {
      // Three notes riding a wave toward the target.
      for (let i = 0; i < 3; i++) {
        const b = at(sh, Math.max(0, k - i * 0.12));
        const w = Math.sin(k * 14 + i * 2) * 7;
        const x = b.x + px * w;
        const y = b.y + py * w;
        const color = i === 1 ? 0xff9ad5 : 0xffd76a;
        g.ellipse(x, y, 3.2, 2.4).fill({ color });
        g.moveTo(x + 3, y)
          .lineTo(x + 3, y - 10)
          .lineTo(x + 7, y - 7)
          .stroke({ width: 1.5, color });
      }
      break;
    }
    case 'waterspout':
    case 'boulder': {
      // Shadow on the ground under the arc.
      const gx = sh.from.x + (sh.to.x - sh.from.x) * k;
      const gy = sh.from.y + (sh.to.y - sh.from.y) * k;
      g.ellipse(gx, gy + 6, 8 * (0.6 + 0.4 * k), 3.5).fill({ color: 0x000000, alpha: 0.3 });
      if (sh.style === 'boulder') {
        g.circle(p.x, p.y, 7.5).fill({ color: 0x8a7a68 }).stroke({ width: 1.5, color: 0x2a2420 });
        const a0 = t * 12;
        g.moveTo(p.x + Math.cos(a0) * 5, p.y + Math.sin(a0) * 5)
          .lineTo(p.x - Math.cos(a0) * 3, p.y - Math.sin(a0) * 3)
          .stroke({ width: 1.5, color: 0x5a4c40 });
      } else {
        for (let i = 1; i <= 6; i++) {
          const b = at(sh, Math.max(0, k - i * 0.03));
          g.circle(b.x + (rnd(i) - 0.5) * 8, b.y + (rnd(i + 4) - 0.5) * 8, 4 - i * 0.5).fill({
            color: 0xe8f8ff,
            alpha: 0.7 - i * 0.1,
          });
        }
        g.circle(p.x, p.y, 10).fill({ color: 0x2a8cc0, alpha: 0.9 });
        g.circle(p.x - 3, p.y - 3, 4).fill({ color: 0xcff2ff, alpha: 0.8 });
      }
      break;
    }
    case 'thorns': {
      for (const s of [-1, 0, 1]) {
        const lag = Math.abs(s) * 0.04;
        const b = at(sh, Math.max(0, k - lag));
        const x = b.x + px * s * 6;
        const y = b.y + py * s * 6;
        g.poly([
          x + ux * 7,
          y + uy * 7,
          x - ux * 4 + px * 2,
          y - uy * 4 + py * 2,
          x - ux * 4 - px * 2,
          y - uy * 4 - py * 2,
        ])
          .fill({ color: 0x6a8a2a })
          .stroke({ width: 1, color: 0x2a3a10 });
        g.circle(x + ux * 6, y + uy * 6, 1.2).fill({ color: 0xe8e0c0 });
      }
      break;
    }
    case 'lightning': {
      // A jagged bolt across the whole gap, re-jagged every frame or two.
      const seed = Math.floor(t * 30);
      const pts: Vec[] = [];
      const n = 7;
      for (let i = 0; i <= n; i++) {
        const f = i / n;
        const o = i === 0 || i === n ? 0 : (rnd(seed * 13 + i) - 0.5) * 18;
        pts.push({
          x: sh.from.x + (sh.to.x - sh.from.x) * f + px * o,
          y: sh.from.y + (sh.to.y - sh.from.y) * f + py * o,
        });
      }
      for (const [w, c, a] of [
        [6, 0x6ab0ff, 0.25],
        [2.5, 0xbfe8ff, 0.9],
        [1, 0xffffff, 1],
      ] as const) {
        g.moveTo(pts[0]!.x, pts[0]!.y);
        for (const q of pts.slice(1)) g.lineTo(q.x, q.y);
        g.stroke({ width: w, color: c, alpha: a });
      }
      break;
    }
    default:
      g.circle(p.x, p.y, 4).fill({ color: sh.color });
  }
}

function impact(g: Graphics, sh: Shot, q: number) {
  const { x, y } = sh.to;
  const color = IMPACT_COLORS[sh.style];
  const fade = 1 - q;
  const big = sh.style === 'boulder' || sh.style === 'waterspout' || sh.style === 'fireball';
  const R = big ? 26 : sh.style === 'arrow' || sh.style === 'thorns' ? 10 : 18;
  // Expanding ring.
  g.circle(x, y, 3 + R * q).stroke({ width: 3 * fade + 0.5, color, alpha: 0.9 * fade });
  // Sparks or droplets flying out.
  const n = big ? 10 : 6;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd(i) * 0.6;
    const r0 = R * 0.3 * q;
    const r1 = R * (0.5 + 0.7 * rnd(i + 7)) * q;
    const wet = sh.style === 'water' || sh.style === 'waterspout' || sh.style === 'splash';
    if (wet)
      g.circle(x + Math.cos(a) * r1, y + Math.sin(a) * r1 - 6 * Math.sin(Math.PI * q), 2 * fade + 0.5).fill({
        color,
        alpha: fade,
      });
    else
      g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0)
        .lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1)
        .stroke({ width: 2 * fade + 0.5, color, alpha: fade });
  }
  if (sh.style === 'fireball' || sh.style === 'ember' || sh.style === 'lightning' || sh.style === 'holy')
    g.circle(x, y, R * 0.6 * (1 - q * 0.5)).fill({ color: 0xffffff, alpha: 0.35 * fade * fade });
  if (sh.style === 'song')
    for (let i = 0; i < 2; i++) {
      const nx = x + (i ? 8 : -8);
      const ny = y - 10 - 18 * q;
      g.ellipse(nx, ny, 3, 2.2).fill({ color, alpha: fade });
      g.moveTo(nx + 3, ny)
        .lineTo(nx + 3, ny - 9)
        .stroke({ width: 1.5, color, alpha: fade });
    }
}
