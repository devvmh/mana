import { expect, type Page, test } from '@playwright/test';

type Vec = { x: number; y: number };
type Unit = { id: string; owner: string; defId: string; pos: Vec; hp: number; movesLeft: number };
type OwState = {
  turn: number;
  activePlayer: string;
  status: string;
  winner: string | null;
  units: Record<string, Unit>;
};

async function open(page: Page, seed = 'e2e') {
  await page.goto(`./?mode=skirmish&seed=${seed}`);
  await page.evaluate(() => window.__mana!.ready);
}
const state = (page: Page) => page.evaluate(() => window.__mana!.state() as OwState);
const screen = (page: Page, p: Vec) => page.evaluate((v) => window.__mana!.worldToScreen(v), p);

// The old M2 skirmish (generic units, ?mode=skirmish) is no longer on the menu, which offers the
// faction skirmish instead (match.spec.ts); its board is still the Overworld test bed here.
test('the old skirmish board still opens by URL', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#menu-tutorial')).toBeVisible();
  await expect(page.locator('#menu-skirmish')).toHaveCount(0);
  await page.goto('./?mode=skirmish');
  await page.evaluate(() => window.__mana!.ready);
  await expect(page.locator('#ow-bar')).toBeVisible();
  await expect(page.locator('#bar')).toBeHidden();
});

test('click to select a unit and click to move it', async ({ page }) => {
  await open(page);
  const s = await state(page);
  const foot = Object.values(s.units).find((u) => u.owner === 'p1' && u.defId === 'footman')!;
  const a = await screen(page, foot.pos);
  await page.mouse.click(a.x, a.y);
  await expect(page.locator('#ow-selection')).toContainText('Footman');
  const to = { x: foot.pos.x + 60, y: foot.pos.y - 120 }; // dry ground north of the pond
  const b = await screen(page, to);
  await page.mouse.click(b.x, b.y);
  const moved = (await state(page)).units[foot.id]!;
  expect(Math.hypot(moved.pos.x - to.x, moved.pos.y - to.y)).toBeLessThan(3);
  expect(moved.movesLeft).toBeLessThan(180);
});

test('hand-off screen between players, and the Sovereign kill ends the game', async ({ page }) => {
  await open(page);
  await page.locator('#ow-end').click();
  await expect(page.locator('#ow-handoff')).toBeVisible();
  await expect(page.locator('#ow-handoff-name')).toHaveText('Red');
  await page.locator('#ow-handoff-go').click();
  await expect(page.locator('#ow-handoff')).toBeHidden();
  expect((await state(page)).activePlayer).toBe('p2');

  // Walk Red's gryphon (a flier, ignores terrain) to Blue's sovereign and attack until it falls.
  let guard = 0;
  for (;;) {
    const s = await state(page);
    if (s.status === 'ended' || guard++ > 40) break;
    if (s.activePlayer !== 'p2') {
      await page.evaluate(() => window.__mana!.dispatch({ type: 'endTurn' }));
      continue;
    }
    const g = Object.values(s.units).find((u) => u.owner === 'p2' && u.defId === 'gryphon');
    const sov = Object.values(s.units).find((u) => u.owner === 'p1' && u.defId === 'sovereign')!;
    if (!g) throw new Error('gryphon died');
    const d = Math.hypot(g.pos.x - sov.pos.x, g.pos.y - sov.pos.y);
    if (d > 36) {
      const step = Math.min(g.movesLeft - 1, d - 34);
      const to = {
        x: g.pos.x + ((sov.pos.x - g.pos.x) * step) / d,
        y: g.pos.y + ((sov.pos.y - g.pos.y) * step) / d,
      };
      await page.evaluate((cmd) => window.__mana!.dispatch(cmd), { type: 'move', unitId: g.id, to });
    }
    await page.evaluate((cmd) => window.__mana!.dispatch(cmd), {
      type: 'attack',
      unitId: g.id,
      targetId: sov.id,
    });
    await page.evaluate(() => window.__mana!.dispatch({ type: 'endTurn' }));
  }
  const s = await state(page);
  expect(s.status).toBe('ended');
  expect(s.winner).toBe('p2');
  await expect(page.locator('#ow-gameover')).toBeVisible();
  await expect(page.locator('#ow-winner')).toHaveText('Red wins!');
});

test('clicking an enemy out of range moves into range and strikes, in one click', async ({ page }) => {
  await open(page);
  // Bring Red's gryphon to about 100 from Blue's Sovereign (out of strike range, within a move).
  for (let guard = 0; guard < 20; guard++) {
    await page.evaluate(() => window.__mana!.dispatch({ type: 'endTurn' }));
    await page.locator('#ow-handoff-go').click();
    const s = await state(page);
    const g = Object.values(s.units).find((u) => u.owner === 'p2' && u.defId === 'gryphon')!;
    const sov = Object.values(s.units).find((u) => u.owner === 'p1' && u.defId === 'sovereign')!;
    const d = Math.hypot(g.pos.x - sov.pos.x, g.pos.y - sov.pos.y);
    if (d <= 110) break;
    const step = Math.min(g.movesLeft - 1, d - 100);
    const to = {
      x: g.pos.x + ((sov.pos.x - g.pos.x) * step) / d,
      y: g.pos.y + ((sov.pos.y - g.pos.y) * step) / d,
    };
    await page.evaluate((cmd) => window.__mana!.dispatch(cmd), { type: 'move', unitId: g.id, to });
    if (d - step <= 110) break;
    await page.evaluate(() => window.__mana!.dispatch({ type: 'endTurn' }));
    await page.locator('#ow-handoff-go').click();
  }
  // Next Red turn: click the gryphon, then click the Sovereign.
  await page.evaluate(() => window.__mana!.dispatch({ type: 'endTurn' }));
  await page.locator('#ow-handoff-go').click();
  await page.evaluate(() => window.__mana!.dispatch({ type: 'endTurn' }));
  await page.locator('#ow-handoff-go').click();
  const s = await state(page);
  expect(s.activePlayer).toBe('p2');
  const g = Object.values(s.units).find((u) => u.owner === 'p2' && u.defId === 'gryphon')!;
  const sov = Object.values(s.units).find((u) => u.owner === 'p1' && u.defId === 'sovereign')!;
  let at = await screen(page, g.pos);
  await page.mouse.click(at.x, at.y);
  at = await screen(page, sov.pos);
  await page.mouse.click(at.x, at.y);
  await expect.poll(async () => (await state(page)).units[sov.id]!.hp).toBeLessThan(sov.hp);
  const after = (await state(page)).units[g.id]!;
  expect(Math.hypot(after.pos.x - sov.pos.x, after.pos.y - sov.pos.y)).toBeLessThan(100);
});

test('click beyond reach to give a multi-turn order; it walks at the end of the turn', async ({ page }) => {
  await open(page);
  const s = await state(page);
  const u = Object.values(s.units).find(
    (x) => x.owner === 'p1' && x.defId !== 'sovereign' && x.defId !== 'builder',
  )!;
  const far = { x: u.pos.x + u.movesLeft * 2.5, y: u.pos.y };
  let at = await screen(page, u.pos);
  await page.mouse.click(at.x, at.y);
  at = await screen(page, far);
  await page.mouse.click(at.x, at.y);
  await expect
    .poll(async () => ((await state(page)).units[u.id] as unknown as { order?: Vec }).order ?? null)
    .not.toBeNull();
  expect((await state(page)).units[u.id]!.pos).toEqual(u.pos); // nothing moves yet
  await expect(page.locator('[data-act="cancel-order"]')).toBeVisible();
  await page.locator('#ow-end').click();
  const after = (await state(page)).units[u.id]!;
  expect(Math.hypot(after.pos.x - u.pos.x, after.pos.y - u.pos.y)).toBeGreaterThan(u.movesLeft * 0.5);
});

test('select several (Shift+click, or a Shift+drag box) and send them off together', async ({ page }) => {
  await open(page);
  const s = await state(page);
  const army = Object.values(s.units)
    .filter((u) => u.owner === 'p1' && u.defId !== 'sovereign' && u.defId !== 'builder')
    .sort((a, b) => a.pos.x - b.pos.x || a.pos.y - b.pos.y)
    .slice(0, 3);
  // Click one, Shift+click two more.
  let at = await screen(page, army[0]!.pos);
  await page.mouse.click(at.x, at.y);
  for (const u of army.slice(1)) {
    at = await screen(page, u.pos);
    await page.keyboard.down('Shift');
    await page.mouse.click(at.x, at.y);
    await page.keyboard.up('Shift');
  }
  await expect(page.locator('#ow-selection')).toContainText('3 units');
  // Shift+click takes one back out.
  at = await screen(page, army[2]!.pos);
  await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Shift');
  await expect(page.locator('#ow-selection')).toContainText('2 units');

  // A Shift+drag box round all three selects them.
  const xs = army.map((u) => u.pos.x);
  const ys = army.map((u) => u.pos.y);
  const a = await screen(page, { x: Math.min(...xs) - 25, y: Math.min(...ys) - 25 });
  const b = await screen(page, { x: Math.max(...xs) + 25, y: Math.max(...ys) + 25 });
  await page.keyboard.down('Shift');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const picked = await page.locator('#ow-selection').textContent();
  expect(Number(/(\d+) units/.exec(picked ?? '')?.[1])).toBeGreaterThanOrEqual(3);

  // Click open ground: each sets off for its own spot round the flag (none on another).
  const cx = xs.reduce((t, x) => t + x, 0) / xs.length;
  const cy = ys.reduce((t, y) => t + y, 0) / ys.length;
  const to = { x: cx + 400, y: cy };
  at = await screen(page, to);
  await page.mouse.click(at.x, at.y);
  const after = await state(page);
  const moved = army.map((u) => after.units[u.id]!);
  for (const u of moved) expect(u.pos.x).toBeGreaterThan(s.units[u.id]!.pos.x + 20);
  for (const p of moved)
    for (const q of moved)
      if (p.id < q.id) expect(Math.hypot(p.pos.x - q.pos.x, p.pos.y - q.pos.y)).toBeGreaterThan(10);
});
