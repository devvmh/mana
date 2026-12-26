import { expect, test, type Page } from '@playwright/test';

/** Collect console errors and uncaught exceptions for the whole test. */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

async function openGame(page: Page) {
  await page.goto('./?mode=hell');
  await page.waitForFunction(() => window.__mana !== undefined);
  await page.evaluate(() => window.__mana!.ready);
}

const camera = (page: Page) => page.evaluate(() => window.__mana!.camera());

test('loads under /mana/ with a rendered canvas and no errors', async ({ page }) => {
  const errors = trackErrors(page);
  await openGame(page);

  await expect(page).toHaveTitle('Mana');
  const canvas = page.locator('#stage canvas');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box?.width).toBeGreaterThan(100);
  expect(box?.height).toBeGreaterThan(100);

  await expect(page.locator('#status-server')).toHaveAttribute('data-state', 'ok');
  await expect(page.locator('#status-socket')).toHaveAttribute('data-state', 'ok');
  expect(errors).toEqual([]);
});

test('redirects /mana to /mana/', async ({ page, baseURL }) => {
  const bare = new URL(baseURL!).origin + '/mana';
  await page.goto(bare);
  expect(new URL(page.url()).pathname).toBe('/mana/');
});

test('drag pans the camera', async ({ page }) => {
  await openGame(page);
  const before = await camera(page);
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(520, 360, { steps: 5 });
  await page.mouse.up();
  const after = await camera(page);
  expect(after.x - before.x).toBeCloseTo(120, 0);
  expect(after.y - before.y).toBeCloseTo(60, 0);
  expect(after.scale).toBe(before.scale);
});

test('wheel zooms the camera around the cursor', async ({ page }) => {
  await openGame(page);
  const before = await camera(page);
  await page.mouse.move(640, 360);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => (await camera(page)).scale).toBeGreaterThan(before.scale);
  await page.mouse.wheel(0, 1200);
  await expect.poll(async () => (await camera(page)).scale).toBeLessThan(before.scale);
});

test('settings: sound sliders persist; sound plays without errors when on', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('./?mode=match&seed=e2e-sound&sound=1');
  await page.evaluate(() => window.__mana!.ready);
  await page.locator('#settings-open').click();
  await expect(page.locator('#settings')).toBeVisible();
  await page.locator('#set-muted').check();
  await page.locator('#set-music').fill('20');
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings')).toBeHidden();
  // Unmute again and play a turn: every event makes a sound.
  await page.locator('#settings-open').click();
  await page.locator('#set-muted').uncheck();
  await page.locator('#settings-close').click();
  await page.evaluate(() => {
    window.__mana!.dispatch({ type: 'enterHell' });
    window.__mana!.dispatch({ type: 'endTurn' });
  });
  await page.waitForTimeout(500);
  await page.reload();
  await page.evaluate(() => window.__mana!.ready);
  await page.locator('#settings-open').click();
  await expect(page.locator('#set-music')).toHaveValue('20');
  await expect(page.locator('#set-muted')).not.toBeChecked();
  expect(errors).toEqual([]);
});

test('accessibility: settings apply page-wide, keys pan and zoom, turns are announced', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('./?mode=match&seed=e2e-a11y');
  await page.evaluate(() => window.__mana!.ready);
  await expect(page.locator('#announce')).toContainText('Turn 1');
  await page.locator('#settings-open').click();
  await page.locator('#set-contrast').check();
  await page.locator('#set-marks').check();
  await page.locator('#set-motion').check();
  await page.locator('#set-text').selectOption('1.25');
  await page.locator('#settings-close').click();
  expect(await page.evaluate(() => document.body.classList.contains('high-contrast'))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--ui-scale'))).toBe(
    '1.25',
  );

  const before = await camera(page);
  await page.locator('body').press('ArrowRight');
  expect((await camera(page)).x).toBeLessThan(before.x);
  await page.locator('body').press('+');
  expect((await camera(page)).scale).toBeGreaterThan(before.scale);

  // Still playable with everything on: end the phase, and the new one is announced.
  await page.evaluate(() => window.__mana!.dispatch({ type: 'enterHell' }));
  await expect(page.locator('#announce')).toContainText('Hell');
  expect(errors).toEqual([]);
});
