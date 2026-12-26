import { expect, test, type Page } from '@playwright/test';

async function ready(page: Page) {
  await page.waitForFunction(() => window.__mana !== undefined);
  await page.evaluate(() => window.__mana!.ready);
}

test('record a match, then watch it back from a file', async ({ page }) => {
  await page.goto('./?mode=match&seed=e2e-replay&ai=p2&aiDelay=1&fresh=1');
  await ready(page);
  // Blue passes twice; the computer plays its turns in between.
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => window.__mana!.dispatch({ type: 'enterHell' }));
    await page.evaluate(() => window.__mana!.dispatch({ type: 'endTurn' }));
    await expect
      .poll(
        () =>
          page.evaluate(() => (window.__mana!.state() as { ow: { activePlayer: string } }).ow.activePlayer),
        {
          timeout: 30_000,
        },
      )
      .toBe('p1');
  }
  const replay = await page.evaluate(() => JSON.stringify(window.__mana!.recording!()));
  const length = (JSON.parse(replay) as { commands: unknown[] }).commands.length;
  expect(length).toBeGreaterThan(4);
  const final = await page.evaluate(() => JSON.stringify(window.__mana!.state()));

  await page.goto('./?mode=replay');
  await expect(page.locator('#replay-pick')).toBeVisible();
  await page.setInputFiles('#replay-file', {
    name: 'r.json',
    mimeType: 'application/json',
    buffer: Buffer.from(replay),
  });
  await page.waitForURL(/file=1/);
  await ready(page);
  await expect(page.locator('#replay-bar')).toBeVisible();
  await page.locator('#replay-play').click(); // pause
  // Jump to the end: the same game, move for move.
  await page.locator('#replay-range').fill(String(length));
  await expect(page.locator('#replay-pos')).toContainText(`Move ${length} / ${length}`);
  expect(await page.evaluate(() => JSON.stringify(window.__mana!.state()))).toBe(final);
  // And back to the start.
  await page.locator('#replay-restart').click();
  await expect(page.locator('#replay-pos')).toContainText(`Move 0 / ${length}`);
});
