import { expect, type Page, test } from '@playwright/test';
import type { OwState, Vec } from '@mana/engine';

const state = (page: Page) => page.evaluate(() => window.__mana!.state() as OwState);
const screen = (page: Page, p: Vec) => page.evaluate((v) => window.__mana!.worldToScreen(v), p);

test('the encyclopedia lists every faction, unit and the damage table', async ({ page }) => {
  await page.goto('./?mode=codex');
  await expect(page.locator('.codex-page h1')).toHaveText('Encyclopedia');
  for (const f of ['concord', 'cinder', 'tidecourt', 'thornwild'])
    await expect(page.locator(`#faction-${f} .codex-entry`).first()).toBeVisible();
  await expect(page.locator('#thorn-treewalker')).toContainText('Camouflage');
  await expect(page.locator('.damage-table tbody tr')).toHaveCount(5);
});

test('the menu links to the encyclopedia', async ({ page }) => {
  await page.goto('./');
  await page.locator('#menu-codex').click();
  await expect(page.locator('.codex-page h1')).toBeVisible();
});

test('hovering an enemy shows its details; clicking it with nothing selected pins them', async ({ page }) => {
  await page.goto('./?mode=skirmish&seed=e2e');
  await page.evaluate(() => window.__mana!.ready);
  const s = await state(page);
  const enemy = Object.values(s.units).find((u) => u.owner !== s.activePlayer)!;
  const at = await screen(page, enemy.pos);
  await page.mouse.move(at.x, at.y);
  const card = page.locator('#ow-inspect');
  await expect(card).toBeVisible();
  await expect(card).toContainText('HP');
  await expect(card).toContainText('Red');
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('#ow-selection .unit-card')).toBeVisible();
  await expect(page.locator('#ow-selection')).toContainText('Encyclopedia');
  await page.keyboard.press('Escape');
  await expect(page.locator('#ow-selection .unit-card')).toHaveCount(0);
});
