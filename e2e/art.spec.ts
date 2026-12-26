import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

/**
 * The other e2e tests play with placeholder pieces (art is off in automated browsers). These two
 * turn it on and check every faction's pictures load: between them, all four factions.
 */

type Faction = { units: { id: string }[]; buildings: { id: string }[] };
const faction = (id: string): Faction =>
  JSON.parse(
    readFileSync(new URL(`../packages/engine/src/factions/${id}/faction.json`, import.meta.url), 'utf8'),
  );

/** Units still waiting on a painting (docs/sprites.md). Remove an id once its art lands. */
// Bridges are drawn as plain decks for now; a deck texture is still wanted.
const AWAITING_ART = new Set<string>(['sky-bridge', 'cin-bridge', 'tide-bridge']);

const SHARED = [
  'hell-delver',
  'hell-warden',
  'hell-gate',
  'hell-demon-resident',
  'hell-demon-wanderer',
  'hell-larva',
  'hell-husk',
  'hell-well-shallow',
  'hell-well-middling',
  'hell-well-deep',
  'terrain-ground',
  'terrain-water',
  'terrain-forest',
  'terrain-cliff',
  'terrain-scorch',
];

function expected(id: string): string[] {
  const f = faction(id);
  const prefix = f.units[0]!.id.split('-')[0]!;
  return [
    ...f.units.map((u) => u.id),
    ...f.buildings.map((b) => b.id),
    `${prefix}-delver`,
    `${prefix}-warden`,
    `${prefix}-gate`,
  ].filter((x) => !AWAITING_ART.has(x));
}

async function checkArt(page: Page, f1: string, f2: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`./?mode=match&f1=${f1}&f2=${f2}&seed=art&art=1`);
  await page.evaluate(() => window.__mana!.ready);
  const loaded = new Set(await page.evaluate(() => window.__mana!.art()));
  const missing = [...SHARED, ...expected(f1), ...expected(f2)].filter((id) => !loaded.has(id));
  expect(missing).toEqual([]);
  // Both worlds draw with the art on.
  await page.locator('#ow-end').click();
  await expect.poll(() => page.evaluate(() => window.__mana!.view())).toBe('hell');
  await page.locator('#btn-end').click();
  await expect.poll(() => page.evaluate(() => window.__mana!.view())).toBe('overworld');
  expect(errors).toEqual([]);
}

test('art: Concord vs Cinder Throne', async ({ page }) => {
  await checkArt(page, 'concord', 'cinder');
});

test('art: Tidecourt vs Thornwild', async ({ page }) => {
  await checkArt(page, 'tidecourt', 'thornwild');
});
