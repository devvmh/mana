import { expect, type Page, test } from '@playwright/test';

type Vec = { x: number; y: number };
type Unit = { id: string; owner: string; defId: string; pos: Vec; embarked?: boolean; movesLeft: number };
type Match = { ow: { mana: Record<string, number>; units: Record<string, Unit> } };

const state = (page: Page) => page.evaluate(() => window.__mana!.state() as Match);
const toScreen = (page: Page, p: Vec) => page.evaluate((v) => window.__mana!.worldToScreen(v), p);
const spots = (page: Page) => page.evaluate(() => window.__mana!.spots!());
const tap = async (page: Page, p: Vec) => {
  const at = await toScreen(page, p);
  await page.mouse.click(at.x, at.y);
};

test('a land unit embarks from the shore (Thornwild), sails, and lands again', async ({ page }) => {
  // On Twin Isles one of Thornwild's Spitters starts by the shore.
  await page.goto('./?mode=match&f1=thornwild&f2=cinder&map=twin-isles&seed=embark-e2e');
  await page.evaluate(() => window.__mana!.ready);
  let s = await state(page);
  const mana = s.ow.mana.p1!;
  const embark = page.locator('[data-act="embark"]');
  let spitter: Unit | undefined;
  for (const u of Object.values(s.ow.units).filter((o) => o.owner === 'p1' && o.defId === 'thorn-spitter')) {
    await tap(page, u.pos);
    if (await embark.isEnabled()) {
      spitter = u;
      break;
    }
    await page.keyboard.press('Escape');
  }
  expect(spitter).toBeTruthy();
  await expect(embark).toBeEnabled();
  await expect(embark).toContainText('1');
  await embark.click();
  const water = await spots(page);
  expect(water.length).toBeGreaterThan(0);
  await tap(page, water[0]!);
  s = await state(page);
  const boat = s.ow.units[spitter!.id]!;
  expect(boat.embarked).toBe(true);
  expect(boat.movesLeft).toBe(0);
  expect(s.ow.mana.p1).toBe(mana - 1);
  await expect(page.locator('#ow-log')).toContainText(/takes to the water/);

  // Landing is free and works the same way: the boat, the Land button, then a green spot ashore.
  const land = page.locator('[data-act="land"]');
  if (!(await land.isVisible())) await tap(page, boat.pos);
  await land.click();
  const shore = await spots(page);
  expect(shore.length).toBeGreaterThan(0);
  await tap(page, shore[0]!);
  s = await state(page);
  expect(s.ow.units[spitter!.id]!.embarked).toBeFalsy();
  expect(s.ow.mana.p1).toBe(mana - 1);
});

test('Skyhold needs its own bridge to embark: the button says so', async ({ page }) => {
  await page.goto('./?mode=match&f1=concord&f2=cinder&map=twin-isles&seed=embark-e2e');
  await page.evaluate(() => window.__mana!.ready);
  const s = await state(page);
  const builder = Object.values(s.ow.units).find((u) => u.owner === 'p1' && u.defId === 'sky-builder')!;
  await tap(page, builder.pos);
  const embark = page.locator('[data-act="embark"]');
  await expect(embark).toBeDisabled();
  await expect(embark).toHaveAttribute('title', /bridges/);
});
