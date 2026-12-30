import { expect, test, type Locator, type Page } from '@playwright/test';

async function openPerson(page: Page) {
  const person = { id: 'p1', name: 'Avery Stone', lifespan: '1911–1983', parents: [], children: [] };
  const db = { id: 'sample', rootId: person.id, rootName: person.name, personCount: 1 };
  const responses: Record<string, unknown> = {
    '/api/databases': [db],
    '/api/databases/sample': db,
    '/api/persons/sample/p1/family': { person, relatives: {}, photos: { familysearch: true } },
    '/api/persons/sample/p1/identities': { canonicalId: person.id, identities: [] },
    '/api/augment/p1': {
      platforms: [{ platform: 'ancestry', externalId: 'p1', url: 'https://example.test/p1' }],
      photos: [], descriptions: [],
    },
    '/api/sync/sample/p1/multi-platform-compare': {
      fields: [], providers: [], summary: { differingFields: 0 },
    },
  };
  await page.route('**/api/**', route => {
    if (route.request().resourceType() === 'image') {
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      });
    }
    const data = responses[new URL(route.request().url()).pathname] ?? [];
    return route.fulfill({ json: { success: true, data } });
  });
  await page.goto('/person/sample/p1');
  const edits = page.getByRole('button', { name: /^Edit / });
  const photo = page.getByRole('button', { name: 'Use FamilySearch photo as primary' });
  await expect(edits).toHaveCount(8);
  await expect(photo).toHaveCount(1);
  // A linked provider with no photo offers Fetch even without hover or focus.
  const fetchPhoto = page.getByRole('button', { name: 'Fetch photo from Ancestry' });
  await expect.poll(() => isPainted(fetchPhoto)).toBe(true);
  return [...(await edits.all()), photo];
}

// Playwright considers opacity: 0 visible. Check the button and its ancestors.
function isPainted(button: Locator) {
  return button.evaluate(el => el.checkVisibility({ opacityProperty: true }));
}

test('person actions appear on Tab and hover with a fine pointer', async ({ page }) => {
  const buttons = await openPerson(page);
  for (const button of buttons) {
    await expect.poll(() => isPainted(button)).toBe(false);
    await button.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await expect(button).not.toHaveCSS('box-shadow', 'none');
    await expect.poll(() => isPainted(button)).toBe(true);
  }
  await page.keyboard.press('Tab');
  await buttons[0].hover();
  await expect.poll(() => isPainted(buttons[0])).toBe(true);
  await page.mouse.move(0, 0);
  await expect.poll(() => isPainted(buttons[0])).toBe(false);
});

test.describe('touch', () => {
  // Wide enough for the provider table, whose photo actions overlay the thumbnails.
  test.use({ hasTouch: true, viewport: { width: 1366, height: 1024 } });

  test('person actions are visible without hover', async ({ page }) => {
    for (const button of await openPerson(page)) {
      await expect.poll(() => isPainted(button)).toBe(true);
    }
  });
});
