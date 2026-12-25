import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, seed: string) {
  await page.goto(`./?seed=${seed}`);
  await page.waitForFunction(() => window.__mana !== undefined);
  await page.evaluate(() => window.__mana!.ready);
}

const state = (page: Page) => page.evaluate(() => window.__mana!.state());

async function clickHex(page: Page, h: { q: number; r: number }) {
  const pt = await page.evaluate((hex) => window.__mana!.hexToScreen(hex), h);
  await page.mouse.click(pt.x, pt.y);
}

test('spawn a delver at the gate through the UI', async ({ page }) => {
  await open(page, 'e2e-spawn');
  const gate = (await state(page)).gates[0]!.hex;
  await page.getByRole('button', { name: /Delver/ }).click();
  await clickHex(page, gate);
  const s = await state(page);
  expect(Object.values(s.units)).toHaveLength(1);
  expect(s.players.p1!.food).toBe(6); // 8 starting Food − 2 for a Delver
  await expect(page.locator('#stat-food')).toHaveText('6 (+8 on turn 10)');
});

test('select a unit and move it by clicking', async ({ page }) => {
  await open(page, 'e2e-move');
  const gate = (await state(page)).gates[0]!.hex;
  await page.evaluate((hex) => window.__mana!.dispatch({ type: 'spawn', kind: 'warden', hex }), gate);
  await page.getByRole('button', { name: 'End turn' }).click();
  const unit = Object.values((await state(page)).units)[0]!;
  await clickHex(page, unit.hex);
  await expect(page.locator('#selection')).toContainText('Warden');
  const dest = { q: unit.hex.q + 1, r: unit.hex.r };
  await clickHex(page, dest);
  expect((await state(page)).units[unit.id]!.hex).toEqual(dest);
});

test('ending a turn runs two demon phases and logs them', async ({ page }) => {
  await open(page, 'e2e-end');
  await page.getByRole('button', { name: 'End turn' }).click();
  await expect(page.locator('#stat-turn')).toHaveText('2 / 15');
  await expect(page.locator('#log')).toContainText('Demon phase 2');
});

test('the same seed plays out the same way', async ({ browser }) => {
  const run = async () => {
    const page = await browser.newPage();
    await open(page, 'e2e-same');
    const out = await page.evaluate(() => {
      const m = window.__mana!;
      for (let i = 0; i < 5; i++) m.dispatch({ type: 'endTurn' });
      return m.state().demons;
    });
    await page.close();
    return out;
  };
  expect(await run()).toEqual(await run());
});

test('the game ends after 15 turns with a score dialog', async ({ page }) => {
  await open(page, 'e2e-over');
  await page.evaluate(() => {
    for (let i = 0; i < 15; i++) window.__mana!.dispatch({ type: 'endTurn' });
  });
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('#go-score')).toHaveText('0');
  await page.getByRole('button', { name: 'New seed' }).last().click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect((await state(page)).turn).toBe(1);
});
