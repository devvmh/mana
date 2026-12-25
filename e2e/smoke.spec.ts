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
