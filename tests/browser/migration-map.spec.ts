import { expect, test } from '@playwright/test';
import type { MapData } from '@fsf/shared';

const db = { id: 'synthetic', rootPersonId: 'root', rootName: 'Avery Synthetic' };
const mapData: MapData = {
  persons: [{
    id: 'root', name: db.rootName, lifespan: '1875 – 1946', gender: 'unknown', generation: 0, lineage: 'self',
    birthCoords: { lat: 38.91, lng: -77.04 }, birthYear: 1875, birthPlace: 'Washington', isFavorite: true,
  }, {
    id: 'father', name: 'Harper Synthetic', lifespan: '1832 – 1904', gender: 'male', generation: 1, lineage: 'paternal',
    birthCoords: { lat: 51.51, lng: -0.13 }, birthYear: 1832, birthPlace: 'London', parentId: 'root',
  }, {
    id: 'mother', name: 'Rowan Synthetic', lifespan: '1842 – 1921', gender: 'female', generation: 1, lineage: 'maternal',
    birthCoords: { lat: 48.86, lng: 2.35 }, birthYear: 1842, birthPlace: 'Paris', parentId: 'root',
  }],
  ungeocoded: [],
  notFoundPlaces: [],
  geocodeStats: { resolved: 3, pending: 0, notFound: 0, error: 0, total: 3 },
};

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const responses: Record<string, unknown> = {
      '/api/databases': [db],
      '/api/databases/synthetic': db,
      '/api/map/synthetic/sparse': mapData,
      '/api/map/synthetic/root': mapData,
    };
    return route.fulfill({ json: { success: true, data: responses[path] ?? [] } });
  });
  await page.route(/^https:\/\/[abc]\.(basemaps\.cartocdn\.com|tile\.openstreetmap\.org)\//, route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="gray"/></svg>',
  }));
});

test('changes tiles and credits by theme and filters markers and lines', async ({ page }) => {
  await page.goto('/tree/synthetic/root/map');
  const map = page.getByRole('region', { name: 'Migration map' });
  const tiles = map.locator('img');
  await expect(tiles.first()).toHaveAttribute('src', /basemaps\.cartocdn\.com\/dark_all\//);
  await expect(map.getByRole('link', { name: 'OSM', exact: true })).toBeVisible();
  await expect(map.getByRole('link', { name: 'CARTO' })).toBeVisible();
  await expect(map.locator('line[stroke-dasharray="4 4"]')).toHaveCount(2);

  await page.getByTitle('Switch to light map').click();
  await expect(tiles.first()).toHaveAttribute('src', /tile\.openstreetmap\.org\//);
  await expect(map.getByRole('link', { name: 'OpenStreetMap' })).toBeVisible();
  await expect(map.getByRole('link', { name: 'CARTO' })).toHaveCount(0);

  await page.getByRole('checkbox', { name: 'Paternal' }).uncheck();
  await expect(map.getByRole('button', { name: 'Harper Synthetic' })).toHaveCount(0);
  await expect(map.locator('line')).toHaveCount(1);
  await page.getByRole('slider', { name: 'Migration map birth year from' }).fill('1850');
  await expect(map.getByRole('button', { name: 'Rowan Synthetic' })).toHaveCount(0);
  await expect(map.getByRole('button', { name: db.rootName })).toBeVisible();
  await expect(map.locator('line')).toHaveCount(0);
});

test('opens person details with mouse and keyboard, but suppresses the click at the end of a drag', async ({ page }) => {
  await page.goto('/favorites/sparse-tree/synthetic/map');
  const map = page.getByRole('region', { name: 'Migration map' });
  const marker = map.getByRole('button', { name: db.rootName });
  const popup = map.getByRole('group', { name: `${db.rootName} details` });
  const close = popup.getByRole('button', { name: 'Close popup' });

  await page.getByTitle('Switch to light map').focus();
  await page.keyboard.press('Tab');
  await expect(marker).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(popup.getByRole('link', { name: db.rootName })).toHaveAttribute('href', '/person/synthetic/root');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(marker).toBeFocused();

  await marker.click();
  await expect(popup.getByText('Born: Washington')).toBeVisible();
  await close.click();
  await expect(popup).toHaveCount(0);
  await marker.click();
  await map.click({ position: { x: 100, y: 30 } });
  await expect(popup).toHaveCount(0);

  const { x, y, width, height } = (await marker.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 48, y + height / 2 + 27, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await marker.boundingBox())?.x).toBeCloseTo(x + 48);
  await expect(popup).toHaveCount(0);

  const tile = map.locator('img').first();
  const beforeZoom = await tile.getAttribute('src');
  await map.getByRole('button', { name: 'Zoom in' }).click();
  await expect(tile).not.toHaveAttribute('src', beforeZoom!);
  await expect.poll(async () => (await marker.boundingBox())?.width).toBe(width);

  const viewport = (await map.boundingBox())!;
  const beforeWheel = await tile.evaluate(element => element.style.width);
  await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
  await page.mouse.wheel(0, -100);
  await expect.poll(() => tile.evaluate(element => Number.parseFloat(element.style.width)))
    .toBeCloseTo(Number.parseFloat(beforeWheel) * 2 ** 0.2);
});
