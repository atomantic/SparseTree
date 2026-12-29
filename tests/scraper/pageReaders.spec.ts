import { expect, test, type Page } from '@playwright/test';
import { ancestryScraper } from '../../server/src/services/scrapers/ancestry.scraper.ts';
import { findPortraitUrl } from '../../server/src/services/scraper.service.ts';

const open = async (page: Page, url: string, body: string) => {
  await page.route('**/*', route => route.request().resourceType() === 'document'
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body })
    : route.abort());
  await page.goto(url);
};

test('reads names, dates, places, and parents from an Ancestry page', async ({ page }) => {
  await open(page, 'https://www.ancestry.com/family-tree/person/tree/1/person/11/facts', `
    <header class="pageHeader"><h1 class="userCardTitle">Test Person</h1>
      <p>Birth<span>8 NOVEMBER 1878 • Testville, Ohio</span></p><p>Death<span>Unknown</span></p></header>
    <h3>Parents</h3><ul><li><a href="/family-tree/person/tree/1/person/22/facts"><h4>Father Test</h4></a></li></ul>`);

  await expect(ancestryScraper.scrapePersonById!(page, '11')).resolves.toMatchObject({
    name: 'Test Person',
    birth: { date: '8 NOVEMBER 1878', place: 'Testville, Ohio' },
    fatherExternalId: '22',
    fatherName: 'Father Test',
  });
});

const portrait = 'https://example.familysearchcdn.org/tree-portraits/';

for (const [description, ownPortrait, expected] of [
  ['the person\'s own portrait', `<img src="${portrait}own.jpg">`, `${portrait}own.jpg`],
  ['no portrait when only a relative has one', '', null],
] as const) {
  test(`reads ${description} from a FamilySearch page`, async ({ page }) => {
    await open(page, 'https://www.familysearch.org/tree/person/details/TEST-001', `<main>
      <div>${ownPortrait}<button data-testid="update-portrait-button">+</button></div>
      <a href="/tree/person/details/TEST-002"><img src="${portrait}relative.jpg"></a>
    </main>`);

    await expect(findPortraitUrl(page)).resolves.toBe(expected);
  });
}
