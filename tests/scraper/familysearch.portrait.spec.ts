import { test, expect } from '@playwright/test';
import { scraperService } from '../../server/src/services/scraper.service.ts';

async function extractPhoto(page: Parameters<typeof scraperService.extractPersonData>[0]) {
  // These fixtures do not include vital records; avoid the production wait for them.
  page.waitForSelector = async () => null as never;
  return (await scraperService.extractPersonData(page, 'SYNTHETIC-PERSON')).photoUrl ?? null;
}

test.describe('FamilySearch person portrait selection', () => {
  test('ignores relative artifact and generic portrait elements when the person has none', async ({ page }) => {
    await page.setContent(`
      <main>
        <section class="person-header"><h1>Person without portrait</h1></section>
        <section data-testid="father-card"><div data-testid="artifact-image"><img src="https://example.test/tree-portraits/father.jpg"></div></section>
        <section data-testid="spouse-card"><div class="artifact-image"><img src="https://example.test/spouse.jpg"></div></section>
        <section data-testid="child-card"><div data-testid="person-portrait"><img src="https://example.test/child.jpg"></div></section>
        <div class="portrait-container"><img src="https://example.test/relative.jpg"></div>
      </main>
    `);

    expect(await extractPhoto(page)).toBeNull();
  });

  test('preserves the known person-header portrait fixture', async ({ page }) => {
    await page.setContent(`
      <div class="person-header">
        <div class="portrait-container"><div data-testid="person-portrait"><img src="https://example.test/person.jpg"></div></div>
        <div class="person-info"><h1 class="name">Person</h1></div>
      </div>
    `);
    expect(await extractPhoto(page)).toBe('https://example.test/person.jpg');
  });

  test('finds the person portrait by the update control, including lazy and srcset images', async ({ page }) => {
    await page.setContent('<div><button data-testid="update-portrait-button"></button><img src="https://example.test/person.jpg"></div>');
    expect(await extractPhoto(page)).toBe('https://example.test/person.jpg');
    await page.setContent('<div><button data-testid="update-portrait-button"></button><img data-src="https://example.test/lazy.jpg"></div>');
    expect(await extractPhoto(page)).toBe('https://example.test/lazy.jpg');
    await page.setContent('<div><button data-testid="update-portrait-button"></button><img srcset="https://example.test/srcset.jpg 1x"></div>');
    expect(await extractPhoto(page)).toBe('https://example.test/srcset.jpg');
  });

  test('finds SVG and CSS background person portraits and rejects placeholders', async ({ page }) => {
    await page.setContent('<div><button data-testid="update-portrait-button"></button><svg><image href="https://example.test/person.svg.jpg"></image></svg></div>');
    expect(await extractPhoto(page)).toBe('https://example.test/person.svg.jpg');
    await page.setContent('<div style="background-image: url(https://example.test/background.jpg)"><button data-testid="update-portrait-button"></button></div>');
    expect(await extractPhoto(page)).toBe('https://example.test/background.jpg');
    await page.setContent('<div><button data-testid="update-portrait-button"></button><img src="https://example.test/placeholder.jpg"></div>');
    expect(await extractPhoto(page)).toBeNull();
  });
});
