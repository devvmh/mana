import { expect, type Page, test } from '@playwright/test';

type Vec = { x: number; y: number };
type Hex = { q: number; r: number };
type Match = {
  phase: 'overworld' | 'hell';
  ow: {
    activePlayer: string;
    mana: Record<string, number>;
    units: Record<string, { id: string; owner: string; defId: string; pos: Vec }>;
    buildings: Record<string, { id: string; owner: string; defId: string; pos: Vec; remaining: number }>;
  };
  hell: {
    activePlayer: string;
    units: Record<string, { owner: string }>;
    gates: { owner: string; hex: Hex }[];
  };
};

async function open(page: Page, seed = 'e2e-match') {
  await page.goto(`./?mode=match&seed=${seed}`);
  await page.evaluate(() => window.__mana!.ready);
}
const state = (page: Page) => page.evaluate(() => window.__mana!.state() as Match);
const toScreen = (page: Page, p: Vec) => page.evaluate((v) => window.__mana!.worldToScreen(v), p);

test('a full turn: build in the Overworld, spawn in Hell, hand over to Red', async ({ page }) => {
  await open(page);
  await expect(page.locator('#phase-name')).toHaveText('Overworld');
  let s = await state(page);
  const builder = Object.values(s.ow.units).find((u) => u.owner === 'p1' && u.defId === 'builder')!;

  // Build a Barracks by clicking: select the builder, pick the building, click a spot nearby.
  const b = await toScreen(page, builder.pos);
  await page.mouse.click(b.x, b.y);
  await page.locator('[data-build="barracks"]').click();
  const site = await toScreen(page, { x: builder.pos.x + 80, y: builder.pos.y - 20 });
  await page.mouse.click(site.x, site.y);
  s = await state(page);
  expect(Object.values(s.ow.buildings).some((x) => x.owner === 'p1' && x.defId === 'barracks')).toBe(true);
  expect(s.ow.mana.p1).toBe(2);

  // To Hell, spawn a delver by clicking.
  await page.locator('#ow-end').click();
  await expect(page.locator('#phase-name')).toHaveText('Hell');
  expect(await page.evaluate(() => window.__mana!.view())).toBe('hell');
  await page.locator('#btn-delver').click();
  const gate = s.hell.gates.find((g) => g.owner === 'p1')!;
  const g = await page.evaluate((h) => window.__mana!.hexToScreen(h), gate.hex);
  await page.mouse.click(g.x, g.y);
  s = await state(page);
  expect(Object.values(s.hell.units).filter((u) => u.owner === 'p1')).toHaveLength(1);

  // End the turn: pass-the-device screen for Red, and Red starts in the Overworld.
  await page.locator('#btn-end').click();
  await expect(page.locator('#ow-handoff')).toBeVisible();
  await expect(page.locator('#ow-handoff-name')).toHaveText('Red');
  await page.locator('#ow-handoff-go').click();
  s = await state(page);
  expect(s.phase).toBe('overworld');
  expect(s.ow.activePlayer).toBe('p2');
  expect(s.hell.activePlayer).toBe('p2');
  await expect(page.locator('#phase-player')).toHaveText('Red');
});

test('peek at the other world without acting in it', async ({ page }) => {
  await open(page);
  await page.locator('#peek').click();
  expect(await page.evaluate(() => window.__mana!.view())).toBe('hell');
  await expect(page.locator('#bar')).toBeVisible();
  await expect(page.locator('#peek')).toHaveText('Back to Overworld');
  await page.locator('#peek').click();
  expect(await page.evaluate(() => window.__mana!.view())).toBe('overworld');
});

test('pick factions from the menu: Concord vs Cinder', async ({ page }) => {
  await page.goto('./');
  await page.locator('#your-faction').selectOption('concord');
  await page.locator('#their-faction').selectOption('cinder');
  await page.locator('#game-start').click();
  await page.waitForURL(/f1=concord&f2=cinder/);
  await page.evaluate(() => window.__mana!.ready);
  const s = await page.evaluate(
    () =>
      window.__mana!.state() as {
        ow: {
          factions: Record<string, string>;
          units: Record<string, { defId: string; owner: string; pos: { x: number; y: number } }>;
        };
      },
  );
  expect(s.ow.factions).toEqual({ p1: 'concord', p2: 'cinder' });
  await expect(page.locator('#phase-player')).toContainText('Skyhold Concord');
  // The Concord builder offers Concord buildings only.
  const mason = Object.values(s.ow.units).find((u) => u.defId === 'sky-builder')!;
  const at = await page.evaluate((v) => window.__mana!.worldToScreen(v), mason.pos);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('[data-build="sky-aerie"]')).toBeVisible();
  await expect(page.locator('[data-build="cin-forge"]')).toHaveCount(0);
  // Cinder gets the Offering in Hell; Concord doesn't.
  await page.locator('#peek').click();
  await expect(page.locator('#btn-offering')).toBeHidden();
});

test('Tidecourt on River Delta: map pick, Heal button, Bridge in the build menu', async ({ page }) => {
  await page.goto('./');
  await page.locator('#your-faction').selectOption('tidecourt');
  await page.locator('#game-map').selectOption('river-delta');
  await page.locator('#game-start').click();
  await page.waitForURL(/map=river-delta/);
  await page.evaluate(() => window.__mana!.ready);
  const s = await page.evaluate(
    () =>
      window.__mana!.state() as {
        ow: { map: { id: string }; units: Record<string, { defId: string; pos: { x: number; y: number } }> };
      },
  );
  expect(s.ow.map.id).toBe('river-delta');
  const units = Object.values(s.ow.units);
  const priest = units.find((u) => u.defId === 'tide-priest')!;
  let at = await page.evaluate((v) => window.__mana!.worldToScreen(v), priest.pos);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('[data-act="heal"]')).toBeDisabled(); // nobody is hurt yet
  await page.keyboard.press('Escape');
  const shaper = units.find((u) => u.defId === 'tide-builder')!;
  at = await page.evaluate((v) => window.__mana!.worldToScreen(v), shaper.pos);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('[data-build="tide-bridge"]')).toBeVisible();
  await expect(page.locator('[data-build="tide-harbor"]')).toBeVisible();
});

test('Thornwild: no hall and no Elder; the Elder Mother calls up an Elder beside herself', async ({
  page,
}) => {
  await page.goto('./');
  await page.locator('#your-faction').selectOption('thornwild');
  await page.locator('#game-start').click();
  await page.waitForURL(/f1=thornwild/);
  await page.evaluate(() => window.__mana!.ready);
  const s = await state(page);
  expect(Object.values(s.ow.buildings).filter((b) => b.owner === 'p1')).toHaveLength(0);
  const before = Object.values(s.ow.units).filter((u) => u.owner === 'p1').length;
  expect(Object.values(s.ow.units).some((u) => u.defId === 'thorn-elder')).toBe(false);
  const elder = Object.values(s.ow.units).find((u) => u.defId === 'thorn-sovereign')!;
  const at = await toScreen(page, elder.pos);
  await page.mouse.click(at.x, at.y);
  // Hovering the button shows the Elder's stats; picking it waits for you to place it.
  await page.locator('[data-call="thorn-elder"]').hover();
  await expect(page.locator('#ow-inspect')).toContainText('Elder');
  await page.locator('[data-call="thorn-elder"]').click();
  await expect(page.locator('[data-call="thorn-elder"]')).toHaveAttribute('aria-pressed', 'true');
  // Place it: try spots around her, inside the ring, until one takes.
  let placed = false;
  for (const [dx, dy] of [
    [0, -60],
    [60, 0],
    [0, 60],
    [-60, 0],
    [45, -45],
  ] as const) {
    const spot = await toScreen(page, { x: elder.pos.x + dx, y: elder.pos.y + dy });
    await page.mouse.click(spot.x, spot.y);
    const now = await state(page);
    const called = Object.values(now.ow.units).filter((u) => u.owner === 'p1').length > before;
    if (called) {
      const nu = Object.values(now.ow.units).find((u) => !s.ow.units[u.id])!;
      expect(Math.hypot(nu.pos.x - (elder.pos.x + dx), nu.pos.y - (elder.pos.y + dy))).toBeLessThan(2);
      placed = true;
      break;
    }
  }
  expect(placed).toBe(true);
  await expect(page.locator('#ow-log')).toContainText('calls up an Elder');
  const after = await state(page);
  expect(Object.values(after.ow.units).filter((u) => u.owner === 'p1').length).toBe(before + 1);
  expect(after.ow.mana.p1).toBe(s.ow.mana.p1! - 8); // its plain cost
});

test('vs the computer: Red plays itself, with no pass-the-device screen', async ({ page }) => {
  await page.goto('./');
  await page.locator('#opponent').selectOption('easy');
  await page.locator('#game-start').click();
  await page.waitForURL(/ai=p2&level=easy/);
  // Speed the computer up for the test.
  await page.goto(page.url() + '&aiDelay=5&seed=e2e-ai');
  await page.evaluate(() => window.__mana!.ready);
  await expect(page.locator('#phase-status')).toHaveText('Your turn');
  await page.evaluate(() => window.__mana!.dispatch({ type: 'enterHell' }));
  await page.evaluate(() => window.__mana!.dispatch({ type: 'endTurn' }));
  // Red's whole turn (Overworld, then Hell) runs by itself, and play comes back to Blue.
  await expect
    .poll(
      async () => {
        const s = await state(page);
        return `${s.ow.activePlayer}:${s.phase}`;
      },
      { timeout: 20000 },
    )
    .toBe('p1:overworld');
  await expect(page.locator('#ow-handoff')).toBeHidden();
  await expect(page.locator('#phase-status')).toHaveText('Your turn');
  const s = await page.evaluate(
    () => window.__mana!.state() as { ow: { turn: number; units: Record<string, { owner: string }> } },
  );
  expect(s.ow.turn).toBe(2);
});

test('hot-seat is still available', async ({ page }) => {
  await page.goto('./');
  await page.locator('#opponent').selectOption('hotseat');
  await page.locator('#game-start').click();
  await page.waitForURL(/mode=match/);
  expect(page.url()).not.toContain('ai=');
});

test('a reload (or a dev server restart) resumes the match; ?fresh=1 starts over', async ({ page }) => {
  await open(page, 'e2e-resume');
  await page.evaluate(() => {
    window.__mana!.dispatch({ type: 'enterHell' });
    window.__mana!.dispatch({ type: 'endTurn' });
  });
  const before = await state(page);
  expect(before.ow.activePlayer).toBe('p2');

  await page.reload();
  await page.evaluate(() => window.__mana!.ready);
  await expect(page.locator('#toast')).toContainText('Resumed your game');
  expect(await state(page)).toEqual(before);

  await page.goto('./?mode=match&seed=e2e-resume&fresh=1');
  await page.evaluate(() => window.__mana!.ready);
  expect((await state(page)).ow.activePlayer).toBe('p1');
  expect(page.url()).not.toContain('fresh');
});

test('queue a build far from the builder: it walks there and builds on arrival', async ({ page }) => {
  await open(page, 'e2e-queue');
  const s = await state(page);
  const builder = Object.values(s.ow.units).find((u) => u.owner === 'p1' && u.defId === 'builder')!;
  const b = await toScreen(page, builder.pos);
  await page.mouse.click(b.x, b.y);
  await page.locator('[data-build="barracks"]').click();
  // The opening view is close in: zoom out so the far site is on screen.
  for (let i = 0; i < 4; i++) await page.locator('body').press('-');
  const far = await toScreen(page, { x: builder.pos.x + 300, y: builder.pos.y + 200 });
  await page.mouse.click(far.x, far.y);
  const after = await page.evaluate(
    (id) =>
      (window.__mana!.state() as { ow: { units: Record<string, { queued?: { defId: string } }> } }).ow.units[
        id
      ],
    builder.id,
  );
  expect(after?.queued?.defId).toBe('barracks');
  await expect(page.locator('#ow-selection')).toContainText('Queued: build a Barracks');
  await expect(page.locator('[data-act="cancel-order"]')).toHaveText('Cancel job');
});

test('resign against the computer: asks twice, then the computer wins', async ({ page }) => {
  await page.goto('./?mode=match&ai=p2&seed=resign&fresh=1');
  await page.evaluate(() => window.__mana!.ready);
  const resign = page.locator('#resign');
  await expect(resign).toBeVisible();
  await resign.click();
  await expect(resign).toHaveText('Really resign?');
  await expect(page.locator('#ow-gameover')).toBeHidden();
  await resign.click();
  await expect(page.locator('#ow-gameover')).toBeVisible();
  await expect(page.locator('#ow-gameover-why')).toContainText('resigned');
  await expect(resign).toBeHidden();
});

test('skirmish from the menu: two ready-made armies, no Hell, against the computer', async ({ page }) => {
  test.setTimeout(90_000); // the computer moves a whole army in its first turn
  await page.goto('./');
  await page.locator('#game-kind').selectOption('battle');
  await expect(page.locator('#game-map option[value="twin-isles"]')).toBeDisabled();
  await page.locator('#opponent').selectOption('normal');
  await page.locator('#game-start').click();
  await page.evaluate(() => window.__mana!.ready);
  await expect(page).toHaveURL(/battle=1/);
  const s = (await page.evaluate(() => window.__mana!.state())) as {
    battle?: boolean;
    ow: { buildings: Record<string, unknown>; units: Record<string, { owner: string }>; turn: number };
  };
  expect(s.battle).toBe(true);
  expect(Object.keys(s.ow.buildings)).toHaveLength(0);
  expect(Object.values(s.ow.units).filter((u) => u.owner === 'p1').length).toBeGreaterThan(6);
  await expect(page.locator('#peek')).toBeHidden();
  await expect(page.locator('#ow-end')).toHaveText(/End turn/);
  await page.locator('#ow-end').click();
  // The computer plays its turn in the Overworld, then it's ours again (turn 2), never in Hell.
  await expect
    .poll(() => page.evaluate(() => (window.__mana!.state() as { ow: { turn: number } }).ow.turn), {
      timeout: 60_000,
    })
    .toBe(2);
  await expect(page.locator('#phase-name')).toHaveText('Overworld');
});
