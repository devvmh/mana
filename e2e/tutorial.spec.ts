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

test('the Overworld tutorial: a passive computer, To Hell and back', async ({ page }) => {
  await open(page, 'mode=match&tutorial=overworld');
  await expect(step(page)).toHaveText('Welcome to the Overworld');
  await page.locator('.tutorial-next').click();
  await expect(step(page)).toHaveText('Strike first');
  // An enemy soldier waits near Blue's army.
  const near = await page.evaluate(() => {
    const s = window.__mana!.state() as {
      ow: { units: Record<string, { owner: string; pos: { x: number } }> };
    };
    return Object.values(s.ow.units).filter((u) => u.owner === 'p2').length;
  });
  expect(near).toBeGreaterThan(5);
  for (let i = 0; i < 3; i++) await page.locator('.tutorial-skip').click();
  await expect(step(page)).toHaveText('To Hell');
  await page.getByRole('button', { name: /To Hell/ }).click();
  await expect(step(page)).toHaveText('Harvest, then come back', { timeout: 20_000 });
  await page.getByRole('button', { name: 'End turn' }).click();
  await expect(step(page)).toHaveText('Rifts and the Anchor', { timeout: 30_000 });
});
