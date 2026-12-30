import { expect, test, type Page } from '@playwright/test';

const person = {
  id: 'p1', name: 'Avery Montgomery Stone', lifespan: '1911–1983', living: false,
  birth: { date: '14 September 1911', place: 'Springfield, Sangamon County, Illinois, United States' },
  death: { date: '23 November 1983', place: 'Cincinnati, Hamilton County, Ohio, United States' },
  parents: ['p2', 'p3'], children: [],
};

const localValues: Record<string, string> = {
  name: person.name,
  birthDate: person.birth.date,
  birthPlace: person.birth.place,
  deathDate: person.death.date,
  deathPlace: person.death.place,
  fatherName: 'Bartholomew Alexander Stone',
  motherName: 'Wilhelmina Constance Harrington',
};

async function openPerson(page: Page) {
  const db = { id: 'sample', rootId: person.id, rootName: person.name, personCount: 3 };
  const relative = (id: string, name: string) => ({ id, name, lifespan: '', parents: [], children: ['p1'] });
  const link = (platform: string) => ({
    platform, externalId: 'p1', url: `https://example.test/${platform}`, linkedAt: '2026-01-01',
  });
  const differing = new Set(['birthDate', 'birthPlace']);
  const fields = Object.entries(localValues).map(([fieldName, value]) => {
    const providerValue = differing.has(fieldName)
      ? { value: `${value} (estimated)`, status: 'different' }
      : { value, status: 'match' };
    return {
      fieldName, label: fieldName, localValue: value,
      providerValues: { familysearch: providerValue, ancestry: providerValue, wikitree: providerValue },
    };
  });
  const responses: Record<string, unknown> = {
    '/api/databases': [db],
    '/api/databases/sample': db,
    '/api/persons/sample/p1/family': {
      person,
      relatives: { p2: relative('p2', localValues.fatherName), p3: relative('p3', localValues.motherName) },
      photos: {},
    },
    '/api/persons/sample/p1/identities': { canonicalId: person.id, identities: [] },
    '/api/augment/p1': {
      platforms: ['ancestry', 'wikitree', 'wikipedia', 'linkedin'].map(link), photos: [], descriptions: [],
    },
    '/api/sync/sample/p1/multi-platform-compare': {
      fields,
      providers: ['familysearch', 'ancestry', 'wikitree'].map(provider => ({ provider, isLinked: true })),
      summary: { totalFields: fields.length, matchingFields: 5, differingFields: 2, missingOnProviders: {} },
      generatedAt: '2026-01-01',
    },
  };
  await page.route('**/api/**', route => {
    const data = responses[new URL(route.request().url()).pathname] ?? [];
    return route.fulfill({ json: { success: true, data } });
  });
  await page.goto('/person/sample/p1');
  await expect(page.getByRole('heading', { name: 'Provider Data' })).toBeVisible();
}

for (const viewport of [{ width: 375, height: 812 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('provider data uses cards with every action in view', async ({ page }) => {
      await openPerson(page);
      await expect(page.getByRole('columnheader', { name: 'Mother' })).toBeHidden();
      for (const name of ['FamilySearch', 'Ancestry', 'WikiTree']) {
        await expect(page.getByRole('button', { name: `${name} 2 diff` })).toBeVisible();
      }
      for (const name of [
        'Download from FamilySearch', 'Upload to FamilySearch', 'Download from Ancestry', 'Upload to Ancestry',
        'Process free hints on Ancestry', 'Change link for Ancestry', 'Download from WikiTree',
      ]) {
        const box = await page.getByRole('button', { name }).boundingBox();
        expect(box, name).not.toBeNull();
        expect(box!.x + box!.width, name).toBeLessThanOrEqual(viewport.width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    });
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('provider data uses a table that fits with full-size actions', async ({ page }) => {
      await openPerson(page);
      const table = page.getByRole('table');
      await expect(table).toBeVisible();
      for (const name of ['FamilySearch', 'Ancestry', 'WikiTree']) {
        await expect(table.getByRole('row', { name: new RegExp(`^${name}.*2 diff`) })).toBeVisible();
      }
      const { scrollWidth, clientWidth } = await table.evaluate(({ parentElement }) => ({
        scrollWidth: parentElement!.scrollWidth, clientWidth: parentElement!.clientWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);

      const actions = table.locator('td:last-child button');
      await expect(actions).toHaveCount(14);
      for (const action of await actions.all()) {
        const box = (await action.boundingBox())!;
        const name = await action.getAttribute('aria-label');
        expect(box.width, `${name} width`).toBeGreaterThanOrEqual(28);
        expect(box.height, `${name} height`).toBeGreaterThanOrEqual(28);
      }
    });
  });
}
