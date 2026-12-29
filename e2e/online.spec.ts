import { expect, type Page, test } from '@playwright/test';

type Match = { phase: string; version: number; ow: { activePlayer: string; turn: number } };

const ready = (page: Page) => page.evaluate(() => window.__mana!.ready);
const state = (page: Page) => page.evaluate(() => window.__mana!.state() as Match);
const game = (page: Page) => page.evaluate(() => window.__mana!.game());

/** A game against the computer on the server (the menu plays the computer in the browser). */
async function vsComputer(page: Page, name: string) {
  await page.goto('./');
  const gameId = await page.evaluate(async (name) => {
    const post = async (path: string, body: object, token?: string) => {
      const res = await fetch(`./api/${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      return res.json();
    };
    const p = await post('players', { name });
    localStorage.setItem(
      'mana.identity',
      JSON.stringify({ playerId: p.playerId, token: p.token, name: p.name }),
    );
    return (await post('games', { vsAi: 'easy' }, p.token)).gameId as string;
  }, name);
  await page.goto(`./?game=${gameId}`);
}

test('two players on two devices: create, invite, play, reconnect', async ({ browser }) => {
  // Two browsers, a server round-trip per move and a reconnect: it runs 20–40 s, near the default limit.
  test.setTimeout(60_000);
  const ana = await (await browser.newContext()).newPage();
  const bo = await (await browser.newContext()).newPage();

  // Ana names herself and creates a match from the menu.
  await ana.goto('./');
  await ana.locator('#opponent').selectOption('online');
  await ana.locator('#online-name').fill('Ana');
  await ana.locator('#game-start').click();
  await ana.waitForURL(/\?game=/);
  await ready(ana);
  await expect(ana.locator('#phase-status')).toHaveText('Waiting for an opponent to join');
  await expect(ana.locator('#copy-invite')).toBeVisible();
  const g = (await game(ana))!;
  expect(g.seat).toBe('p1');

  // Bo opens the invite link on another device.
  await bo.goto(`./?game=${g.gameId}&invite=${g.invite}`);
  await expect(bo.locator('#join-dialog')).toBeVisible({ timeout: 15_000 });
  await bo.locator('#join-name').fill('Bo');
  await bo.locator('#join-factions button[data-faction="cinder"]').click();
  await ready(bo);
  expect((await game(bo))!.status).toBe('playing');
  expect((await game(bo))!.seat).toBe('p2');
  await expect(bo.locator('#phase-status')).toHaveText('Their turn');
  await expect(ana.locator('#phase-status')).toHaveText('Your turn');
  await expect(ana.locator('#copy-invite')).toBeHidden();

  // Bo can't act out of turn.
  await bo.evaluate(() => window.__mana!.dispatch({ type: 'enterHell' }));
  expect((await state(bo)).phase).toBe('overworld');

  // Ana goes to Hell and ends her turn; Bo sees it live.
  await ana.locator('#ow-end').click();
  await expect.poll(async () => (await state(bo)).phase).toBe('hell');
  await ana.locator('#btn-end').click();
  await expect.poll(async () => (await state(bo)).ow.activePlayer).toBe('p2');
  await expect(bo.locator('#phase-status')).toHaveText('Your turn');
  await expect(ana.locator('#phase-status')).toHaveText('Their turn');

  // Ana closes her tab; Bo plays on; Ana comes back later to the same seat, up to date.
  const anaContext = ana.context();
  await ana.close();
  await bo.locator('#ow-end').click();
  await expect.poll(async () => (await state(bo)).phase).toBe('hell');
  const ana2 = await anaContext.newPage();
  await ana2.goto(`./?game=${g.gameId}`);
  await ready(ana2);
  expect((await game(ana2))!.seat).toBe('p1');
  await expect.poll(async () => (await state(ana2)).version).toBe((await state(bo)).version);
  expect((await state(ana2)).phase).toBe('hell');
  await expect(ana2.locator('#phase-player')).toContainText('Bo (Red) · Cinder Throne');
});

test('My games lists your matches with whose turn it is', async ({ page }) => {
  await page.goto('./');
  await page.locator('#opponent').selectOption('online');
  await page.locator('#online-name').fill('Cy');
  await page.locator('#game-start').click();
  await page.waitForURL(/\?game=/);
  await ready(page);
  await page.goto('./');
  await expect(page.locator('#my-games li')).toHaveCount(1);
  await expect(page.locator('#my-games li')).toContainText('waiting for an opponent');
});

test('play the computer online: it takes its turn on the server', async ({ page }) => {
  await vsComputer(page, 'Di');
  await ready(page);
  expect(await page.evaluate(() => window.__mana!.game())).toMatchObject({
    seat: 'p1',
    status: 'playing',
    invite: null,
  });
  await expect(page.locator('#copy-invite')).toBeHidden();
  await page.evaluate(() => window.__mana!.dispatch({ type: 'enterHell' }));
  await page.evaluate(() => window.__mana!.dispatch({ type: 'endTurn' }));
  // The computer plays Red's turn and hands back.
  await expect
    .poll(
      async () =>
        page.evaluate(() => (window.__mana!.state() as { ow: { turn: number; activePlayer: string } }).ow),
      {
        timeout: 30_000,
      },
    )
    .toMatchObject({ turn: 2, activePlayer: 'p1' });
  await expect(page.locator('#phase-player')).toContainText('Di');
});

test('a dropped connection: moves made while away are sent once back', async ({ page }) => {
  await vsComputer(page, 'Ed');
  await ready(page);
  await expect(page.locator('#status-socket')).toContainText('connected');
  // Cut the line and play on: the moves wait, then go out on reconnect.
  await page.evaluate(() => {
    window.__mana!.socket!.kill();
    window.__mana!.dispatch({ type: 'enterHell' });
    window.__mana!.dispatch({ type: 'endTurn' });
  });
  await expect
    .poll(async () => (await state(page)).ow, { timeout: 30_000 })
    .toMatchObject({ turn: 2, activePlayer: 'p1' });
  await expect(page.locator('#status-socket')).toContainText('connected');
});

test('a silent dead link is noticed by the heartbeat and replaced', async ({ page }) => {
  await page.goto('./');
  await page.locator('#opponent').selectOption('online');
  await page.locator('#online-name').fill('Flo');
  await page.locator('#game-start').click();
  await page.waitForURL(/\?game=/);
  await ready(page);
  await expect(page.locator('#status-socket')).toContainText('connected');
  await page.evaluate(() => (window.__mana!.socket!.stalled = true));
  await expect(page.locator('#status-socket')).toContainText('reconnecting', { timeout: 12_000 });
  await expect(page.locator('#phase-status')).toContainText('Reconnecting');
  await page.evaluate(() => (window.__mana!.socket!.stalled = false));
  // The next attempt (at most one handshake timeout plus a backoff away) gets through.
  await expect(page.locator('#status-socket')).toContainText('connected', { timeout: 20_000 });
  await expect(page.locator('#phase-status')).toHaveText('Waiting for an opponent to join');
});
