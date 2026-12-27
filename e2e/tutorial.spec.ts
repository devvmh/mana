import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, query: string) {
  await page.goto(`./?${query}`);
  await page.waitForFunction(() => window.__mana !== undefined);
  await page.evaluate(() => window.__mana!.ready);
}

const step = (page: Page) => page.locator('#tutorial h3');

test('the Hell tutorial moves on as you play', async ({ page }) => {
  await open(page, 'mode=hell&tutorial=hell');
  await expect(step(page)).toHaveText('Welcome to Hell');
  await page.locator('.tutorial-next').click();
  await expect(step(page)).toHaveText('Spawn a Delver');
  const gate = await page.evaluate(() => window.__mana!.state().gates[0]!.hex);
  await page.getByRole('button', { name: /Delver/ }).click();
  const pt = await page.evaluate((h) => window.__mana!.hexToScreen(h), gate);
  await page.mouse.click(pt.x, pt.y);
  await expect(step(page)).toHaveText('End your turn');
  await page.getByRole('button', { name: 'End turn' }).click();
  await expect(step(page)).toHaveText('Claim a well', { timeout: 15_000 });
  await page.locator('.tutorial-skip').click();
  await expect(step(page)).toHaveText('Read the demons');
});

test('the Overworld tutorial: a passive computer, no Hell, an enemy both soldiers can strike', async ({
  page,
}) => {
  await open(page, 'mode=match&tutorial=overworld');
  await expect(step(page)).toHaveText('Welcome to the Overworld');
  await page.locator('.tutorial-next').click();
  await expect(step(page)).toHaveText('Strike first');
  // No To Hell: the Overworld part's turns just end.
  await expect(page.getByRole('button', { name: /To Hell/ })).toHaveCount(0);
  for (let i = 0; i < 3; i++) await page.locator('.tutorial-skip').click();
  await expect(step(page)).toHaveText('Rifts and the Anchor');
  await page.getByRole('button', { name: 'End turn' }).click();
  // The computer passes and it's Blue's Overworld again, turn 2, never in Hell.
  await expect
    .poll(() => page.evaluate(() => (window.__mana!.state() as { ow: { turn: number } }).ow.turn), {
      timeout: 30_000,
    })
    .toBe(2);
  expect(await page.evaluate(() => (window.__mana!.state() as { phase: string }).phase)).toBe('overworld');
});
