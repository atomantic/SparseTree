import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';

const rootPerson = { id: 'root', name: 'Avery Synthetic', lifespan: '1875 – 1946', gender: 'unknown', hasMoreAncestors: false };
const father = { id: 'father', name: 'Harper Synthetic', lifespan: '1832 – 1904', gender: 'male', hasMoreAncestors: false };
const mother = { id: 'mother', name: 'Rowan Synthetic', lifespan: '1842 – 1921', gender: 'female', hasMoreAncestors: false };
const db = { id: 'synthetic', rootPersonId: rootPerson.id, rootName: rootPerson.name };
const ancestryTree = {
  rootPerson,
  parentUnits: [{ father, mother, relationshipType: 'biological' }],
  maxGenerationLoaded: 5,
};
const sparseTree = {
  root: {
    ...rootPerson, nodeType: 'person', generationFromRoot: 0, hasPaternal: true, hasMaternal: true,
    children: [
      { ...father, nodeType: 'person', generationFromRoot: 1, isFavorite: true, lineageFromParent: 'paternal' },
      { ...mother, nodeType: 'person', generationFromRoot: 3, isFavorite: true, lineageFromParent: 'maternal', generationsSkipped: 2 },
    ],
  },
  totalFavorites: 2,
  maxGeneration: 3,
};

async function transform(content: Locator): Promise<number[]> {
  const value = await content.evaluate(el => el instanceof SVGElement ? el.getAttribute('transform') : (el as HTMLElement).style.transform);
  return value?.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi)?.map(Number) ?? [];
}

async function sparseCanvas(page: Page) {
  await page.goto('/favorites/sparse-tree/synthetic');
  const personButton = { name: rootPerson.name, exact: true };
  const canvas = page.locator('svg').filter({ has: page.getByRole('button', personButton) });
  const card = canvas.getByRole('button', personButton);
  const content = canvas.locator(':scope > g');
  await expect.poll(() => transform(content)).toHaveLength(3);
  return { card, canvas, content };
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const responses: Record<string, unknown> = {
      '/api/databases': [db],
      '/api/databases/synthetic': db,
      '/api/ancestry-tree/synthetic/root': ancestryTree,
      '/api/favorites/sparse-tree/synthetic': sparseTree,
    };
    return route.fulfill({ json: { success: true, data: responses[path] ?? [] } });
  });
});

for (const [mode, selector] of [
  ['fan', 'g.zoom-group'],
  ['horizontal', '.cursor-grab > .inline-block'],
  ['vertical', '.cursor-grab > .relative'],
] as const) {
  test(`${mode} canvas zooms and resets after each zoom`, async ({ page }) => {
    await page.goto(`/tree/synthetic/root/${mode}`);
    const content = page.locator(selector);
    await expect.poll(() => transform(content)).toHaveLength(3);
    const initial = await transform(content);
    const viewport = (await content.locator('xpath=..').boundingBox())!;
    await page.mouse.move(viewport.x + 50, viewport.y + 50);
    await page.mouse.wheel(0, -100);
    await expect.poll(async () => (await transform(content))[2]).toBeCloseTo(initial[2] * 2 ** 0.2);
    await page.getByTitle('Reset view').click();
    await expect.poll(() => transform(content)).toEqual(initial);

    for (const [action, factor] of [['Zoom in', 1.3], ['Zoom out', 0.7]] as const) {
      await page.getByTitle(action).click();
      await expect.poll(async () => (await transform(content))[2]).toBeCloseTo(initial[2] * factor);
      await page.getByTitle('Reset view').click();
      await expect.poll(() => transform(content)).toEqual(initial);
    }
  });
}

test('sparse tree zooms at the pointer, respects limits, and suppresses card clicks after drags', async ({ page }) => {
  const { card, canvas, content } = await sparseCanvas(page);
  const initial = await transform(content);
  const box = (await canvas.boundingBox())!;
  const anchor = { x: 80, y: 80 };
  await page.mouse.move(box.x + anchor.x, box.y + anchor.y);
  await page.mouse.wheel(0, -100);
  const zoomed = initial[2] * 2 ** 0.2;
  await expect.poll(async () => (await transform(content))[2]).toBeCloseTo(zoomed);
  const [x, y] = await transform(content);
  expect(x).toBeCloseTo(anchor.x - (anchor.x - initial[0]) * zoomed / initial[2]);
  expect(y).toBeCloseTo(anchor.y - (anchor.y - initial[1]) * zoomed / initial[2]);

  // Trackpad pinch is exposed as Ctrl+wheel with a tenfold multiplier.
  await canvas.dispatchEvent('wheel', { deltaY: -10, ctrlKey: true, clientX: box.x + anchor.x, clientY: box.y + anchor.y });
  await expect.poll(async () => (await transform(content))[2]).toBeCloseTo(zoomed * 2 ** 0.2);

  await page.getByTitle('Reset view').click();
  await page.mouse.dblclick(box.x + anchor.x, box.y + anchor.y);
  await expect.poll(async () => (await transform(content))[2]).toBeCloseTo(initial[2] * 2);
  await page.keyboard.down('Shift');
  await page.mouse.dblclick(box.x + anchor.x, box.y + anchor.y);
  await page.keyboard.up('Shift');
  await expect.poll(() => transform(content)).toEqual(initial);

  await canvas.evaluate(el => el.addEventListener('wheel', event => {
    el.setAttribute('data-wheel-consumed', String(event.defaultPrevented));
  }));
  for (const [delta, limit] of [[-4000, 4], [4000, 0.1]]) {
    const wheel = { deltaY: delta, clientX: box.x + anchor.x, clientY: box.y + anchor.y, cancelable: true };
    await canvas.dispatchEvent('wheel', wheel);
    await expect.poll(async () => (await transform(content))[2]).toBe(limit);
    await expect(canvas).toHaveAttribute('data-wheel-consumed', 'true');
    await canvas.dispatchEvent('wheel', wheel);
    await expect(canvas).toHaveAttribute('data-wheel-consumed', 'false');
  }

  await page.getByTitle('Reset view').click();
  await expect.poll(() => transform(content)).toEqual(initial);
  await page.mouse.move(box.x + anchor.x, box.y + anchor.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(box.x + anchor.x + 20, box.y + anchor.y + 20);
  await page.mouse.up({ button: 'right' });
  await expect.poll(() => transform(content)).toEqual(initial);

  await page.keyboard.down('Control');
  await page.mouse.down();
  await page.mouse.move(box.x + anchor.x + 40, box.y + anchor.y + 40);
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect.poll(() => transform(content)).toEqual(initial);

  const cardBox = (await card.boundingBox())!;
  const start = { x: cardBox.x + cardBox.width / 2, y: cardBox.y + cardBox.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 48, start.y + 27, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await transform(content))[0]).toBeCloseTo(initial[0] + 48);
  await expect.poll(async () => (await transform(content))[1]).toBeCloseTo(initial[1] + 27);
  await expect(page.getByRole('link', { name: 'View Details' })).toHaveCount(0);

  await card.focus();
  await card.press('Enter');
  await expect(page.getByRole('link', { name: 'View Details' })).toHaveAttribute('href', '/person/synthetic/root');

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export SVG' }).click();
  const download = await downloading;
  const svg = await readFile(await download.path(), 'utf8');
  expect(download.suggestedFilename()).toBe('sparse-tree-synthetic.svg');
  expect(svg).toContain('2 gen');
  expect(svg).not.toContain('data-tree-card-control');
  expect(svg).not.toContain('var(--color-app-');
});

test('ordinary animated moves settle at the same view as reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const { content } = await sparseCanvas(page);
  const initial = await transform(content);
  await page.getByTitle('Zoom in').click();
  await expect.poll(async () => (await transform(content))[2]).toBe(initial[2] * 1.3);
  await page.getByTitle('Reset view').click();
  await expect.poll(() => transform(content)).toEqual(initial);
});

test.describe('touch input', () => {
  test.use({ hasTouch: true });

  test('two touch points pinch and one point pans without opening a card', async ({ page }) => {
    const { canvas, content } = await sparseCanvas(page);
    const initial = await transform(content);
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + 90;
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: x - 80, y, id: 1 }, { x: x + 80, y, id: 2 }],
    });
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x - 120, y, id: 1 }, { x: x + 120, y, id: 2 }],
    });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(async () => (await transform(content))[2]).toBeCloseTo(initial[2] * 1.5);

    const pinched = await transform(content);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 30, y: y + 26, id: 1 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(async () => (await transform(content))[0]).toBeCloseTo(pinched[0] + 30);
    await expect.poll(async () => (await transform(content))[1]).toBeCloseTo(pinched[1] + 26);
    await expect(page.getByRole('link', { name: 'View Details' })).toHaveCount(0);
  });

  test('taps zoom, reset, and open the selected card', async ({ page }) => {
    const { card, content } = await sparseCanvas(page);
    const initial = await transform(content);

    await page.getByTitle('Zoom in').tap();
    await expect.poll(async () => (await transform(content))[2]).toBeCloseTo(initial[2] * 1.3);
    await page.getByTitle('Reset view').tap();
    await expect.poll(() => transform(content)).toEqual(initial);

    await card.tap();
    await expect(page.getByRole('link', { name: 'View Details' })).toHaveAttribute('href', '/person/synthetic/root');
  });
});
