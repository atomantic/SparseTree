import { test, expect } from '@playwright/test';
import { PERSON_PHOTO_EVALUATOR } from '../../server/src/services/scraper.service';

test.describe('FamilySearch person portrait selection', () => {
  test('ignores portraits elsewhere on the page when the person has none', async ({ page }) => {
    await page.setContent(`
      <main>
        <h1>Person without portrait</h1>
        <section data-testid="father-card"><img src="https://example.test/tree-portraits/father.jpg"></section>
        <section data-testid="spouse-card"><img src="https://example.test/spouse.jpg"></section>
        <div data-testid="relative-photo"><img src="https://example.test/relative.jpg"></div>
      </main>
    `);

    expect(await page.evaluate(PERSON_PHOTO_EVALUATOR)).toBeNull();
  });

  test('finds the person portrait from an img src', async ({ page }) => {
    await page.setContent('<div><button data-testid="update-portrait-button"></button><img src="https://example.test/person.jpg"></div>');
    expect(await page.evaluate(PERSON_PHOTO_EVALUATOR)).toBe('https://example.test/person.jpg');
  });

  test('finds lazy-loaded and srcset person images', async ({ page }) => {
    await page.setContent('<div><button data-testid="update-portrait-button"></button><img data-src="https://example.test/lazy.jpg"></div>');
    expect(await page.evaluate(PERSON_PHOTO_EVALUATOR)).toBe('https://example.test/lazy.jpg');
    await page.setContent('<div><button data-testid="update-portrait-button"></button><img srcset="https://example.test/srcset.jpg 1x"></div>');
    expect(await page.evaluate(PERSON_PHOTO_EVALUATOR)).toBe('https://example.test/srcset.jpg');
  });

  test('finds SVG and CSS background person images', async ({ page }) => {
    await page.setContent('<div><button data-testid="update-portrait-button"></button><svg><image href="https://example.test/person.svg.jpg"></image></svg></div>');
    expect(await page.evaluate(PERSON_PHOTO_EVALUATOR)).toBe('https://example.test/person.svg.jpg');
    await page.setContent('<div style="background-image: url(https://example.test/background.jpg)"><button data-testid="update-portrait-button"></button></div>');
    expect(await page.evaluate(PERSON_PHOTO_EVALUATOR)).toBe('https://example.test/background.jpg');
  });
});
