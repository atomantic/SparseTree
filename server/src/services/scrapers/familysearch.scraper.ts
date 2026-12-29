import type { Page } from 'playwright';
import type { ScrapedPersonData } from '@fsf/shared';
import type { ProviderScraper, LoginSelectors } from './base.scraper.ts';
import { PROVIDER_DEFAULTS, performLoginWithSelectors } from './base.scraper.ts';
import { isFamilySearchAuthUrl } from '../browser.service.ts';

const PROVIDER_INFO = PROVIDER_DEFAULTS.familysearch;

const LOGIN_SELECTORS: LoginSelectors = {
  usernameInput: '#userName, input[name="userName"]',
  passwordInput: '#password, input[name="password"]',
  submitButton: 'button[type="submit"]',
  errorIndicator: '.error-message, .alert-error, [data-testid="error-message"]'
};

/**
 * FamilySearch browser-based scraper
 */
export const familySearchScraper: ProviderScraper = {
  provider: 'familysearch',
  loginUrl: PROVIDER_INFO.loginUrl,

  async checkLoginStatus(page: Page): Promise<boolean> {
    const url = page.url();

    // If we're on a FamilySearch page, check for login indicators
    if (url.includes('familysearch.org')) {
      // Check if redirected to login/auth page (includes ident.familysearch.org)
      if (isFamilySearchAuthUrl(url)) {
        return false;
      }

      // Check for user menu or logged-in indicator
      const userMenu = await page.$('[data-testid="user-menu"], .user-menu, #user-menu').catch(() => null);
      if (userMenu) return true;

      // Check for sign-in button (indicates NOT logged in)
      const signInBtn = await page.$('[data-testid="sign-in-button"], .sign-in-link, a[href*="/signin"]').catch(() => null);
      return !signInBtn;
    }

    // Navigate to FamilySearch to check
    await page.goto('https://www.familysearch.org/tree/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);

    return !isFamilySearchAuthUrl(page.url());
  },

  async getLoggedInUser(page: Page): Promise<{ name?: string; userId?: string } | null> {
    const isLoggedIn = await this.checkLoginStatus(page);
    if (!isLoggedIn) return null;

    // Extract user name from user menu on current page (don't navigate away)
    const name = await page.$eval(
      '[data-testid="user-menu"] span, .user-menu .user-name, #user-name, [data-testid="header-user-name"]',
      el => el.textContent?.trim()
    ).catch(() => undefined);

    return { name };
  },

  async extractParentIds(page: Page, externalId: string): Promise<{
    fatherId?: string;
    motherId?: string;
    fatherName?: string;
    motherName?: string;
  }> {
    const url = `https://www.familysearch.org/tree/person/details/${externalId}`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);

    if (isFamilySearchAuthUrl(page.url())) {
      return {};
    }

    const ids = await extractParentIds(page, externalId);
    const names = await extractParentNames(page);

    return {
      fatherId: ids.fatherId,
      motherId: ids.motherId,
      fatherName: names.fatherName,
      motherName: names.motherName,
    };
  },

  async performLogin(page: Page, username: string, password: string): Promise<boolean> {
    return performLoginWithSelectors(page, this.loginUrl, LOGIN_SELECTORS, (p) => this.checkLoginStatus(p), username, password);
  }
};

async function extractParentIds(
  page: Page,
  _personId: string
): Promise<{ fatherId?: string; motherId?: string }> {
  const result: { fatherId?: string; motherId?: string } = {};

  // Look for parent links on the person page
  const parentLinks = await page.$$eval(
    'a[href*="/tree/person/"][data-testid*="parent"], a[href*="/tree/person/details/"]',
    (links) => {
      return links
        .filter(link => {
          const text = link.closest('[data-testid*="father"], [data-testid*="mother"], .parent')?.getAttribute('data-testid') || '';
          return text.includes('father') || text.includes('mother');
        })
        .map(link => ({
          href: link.getAttribute('href'),
          role: link.closest('[data-testid*="father"]') ? 'father' : 'mother'
        }));
    }
  ).catch(() => []);

  for (const link of parentLinks) {
    const match = link.href?.match(/\/tree\/person\/(?:details\/)?([A-Z0-9-]+)/);
    if (match) {
      if (link.role === 'father') {
        result.fatherId = match[1];
      } else {
        result.motherId = match[1];
      }
    }
  }

  return result;
}

/**
 * Extract parent names from the family section of a person details page
 */
async function extractParentNames(page: Page): Promise<{ fatherName?: string; motherName?: string }> {
  const result: { fatherName?: string; motherName?: string } = {};

  // Try to get parent names from the family section using data-testid attributes
  const parentInfo = await page.evaluate(() => {
    const names: { father?: string; mother?: string } = {};

    // Try data-testid based selectors for father/mother
    const fatherEl = document.querySelector('[data-testid*="father"] a, [data-testid*="father"] .name, [data-testid*="father"]');
    if (fatherEl) {
      const nameEl = fatherEl.querySelector('a[href*="/tree/person/"]') || fatherEl;
      const text = nameEl.textContent?.trim();
      if (text && text.length > 1 && !text.includes('Add')) names.father = text;
    }

    const motherEl = document.querySelector('[data-testid*="mother"] a, [data-testid*="mother"] .name, [data-testid*="mother"]');
    if (motherEl) {
      const nameEl = motherEl.querySelector('a[href*="/tree/person/"]') || motherEl;
      const text = nameEl.textContent?.trim();
      if (text && text.length > 1 && !text.includes('Add')) names.mother = text;
    }

    // Fallback: look for parent section with links
    if (!names.father || !names.mother) {
      const parentLinks = document.querySelectorAll('a[href*="/tree/person/details/"]');
      parentLinks.forEach(link => {
        const container = link.closest('[data-testid]');
        const testId = container?.getAttribute('data-testid') || '';
        const text = link.textContent?.trim();
        if (!text || text.length < 2) return;
        if (testId.includes('father') && !names.father) names.father = text;
        if (testId.includes('mother') && !names.mother) names.mother = text;
      });
    }

    return names;
  }).catch((): { father?: string; mother?: string } => ({}));

  result.fatherName = parentInfo.father;
  result.motherName = parentInfo.mother;

  return result;
}
