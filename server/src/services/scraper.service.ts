import type { Page } from 'playwright';
import { browserService, isFamilySearchAuthUrl } from './browser.service.ts';
import { idMappingService } from './id-mapping.service.ts';
import { providerService } from './provider.service.ts';
import { checkForRedirect } from './familysearch-redirect.service.ts';
import { logger, urlForLog } from '../lib/logger.ts';
import { BROWSER_PHOTO_SOURCES, findLocalPhoto, PHOTOS_DIR, requireFileId, resolveInside } from '../utils/paths.ts';
import { downloadImage } from '../utils/downloadImage.ts';
import { sanitizePersonId } from '../utils/validation.ts';

// Keep this script independent of helpers inserted by the server transpiler.
const PERSON_PHOTO_EVALUATOR = `
  (function() {
    var pickSrcFromImg = function(img) {
      if (!img) return null;
      var srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
      var srcsetUrl = srcset ? srcset.split(',')[0].trim().split(' ')[0] : null;
      return img.currentSrc || img.src || img.getAttribute('src') || img.getAttribute('data-src') || srcsetUrl || null;
    };
    var pickSrcFromBackground = function(el) {
      if (!el) return null;
      var style = window.getComputedStyle(el);
      var bg = style && style.backgroundImage;
      if (bg && bg !== 'none') {
        var match = bg.match(/url\\(["']?(.+?)["']?\\)/);
        if (match && match[1]) return match[1];
      }
      return null;
    };
    var pickSrcFromElement = function(el) {
      if (!el) return null;
      if (el.tagName === 'IMG') return pickSrcFromImg(el);
      var imgSrc = pickSrcFromImg(el.querySelector('img'));
      if (imgSrc) return imgSrc;
      var svgImg = el.querySelector('image');
      var svgSrc = svgImg && (svgImg.getAttribute('href') || svgImg.getAttribute('xlink:href'));
      return svgSrc || pickSrcFromBackground(el);
    };
    var isUsable = function(src) {
      return src && src.indexOf('silhouette') === -1 && src.indexOf('default') === -1 && src.indexOf('placeholder') === -1;
    };
    var portraitBtn = document.querySelector('[data-testid="update-portrait-button"]');
    var roots = [];
    if (portraitBtn) {
      roots.push(portraitBtn.parentElement, portraitBtn.previousElementSibling,
        portraitBtn.parentElement && portraitBtn.parentElement.previousElementSibling,
        portraitBtn.parentElement && portraitBtn.parentElement.parentElement);
    }
    var h1 = document.querySelector('h1');
    if (h1) {
      var rowContainer = h1.closest('[class*="rowCss"]');
      roots.push(rowContainer && rowContainer.parentElement, h1.closest('.person-header'), h1.closest('[data-testid="person-header"]'), h1.closest('header'));
    }
    var portraitSelectors = '[data-testid="person-portrait"], .person-portrait, .portrait-container, .fs-person-portrait, [data-testid="artifact-image"], .artifact-image';
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      if (!root) continue;
      var portrait = root.matches(portraitSelectors) ? root : root.querySelector(portraitSelectors);
      var portraitSrc = pickSrcFromElement(portrait);
      if (isUsable(portraitSrc)) return portraitSrc;
      var rootSrc = pickSrcFromElement(root);
      if (isUsable(rootSrc)) return rootSrc;
    }
    return null;
  })()
`;

export async function findPortraitUrl(page: Page): Promise<string | null> {
  const src = await page.evaluate<string | null>(PERSON_PHOTO_EVALUATOR).catch(() => null);
  return src?.startsWith('//') ? `https:${src}` : src;
}

/**
 * Detect FamilySearch login page and auto-login via Google OAuth.
 * Returns the final URL after a successful login, or null otherwise.
 *
 * @param page - The Playwright page
 * @param targetUrl - The URL to navigate back to after login (e.g., person details page)
 */
export async function handleLoginIfNeeded(page: Page, targetUrl: string): Promise<string | null> {
  const url = page.url();
  logger.auth('scraper', `Checking if login needed, current URL: ${urlForLog(url)}`);

  if (!isFamilySearchAuthUrl(url)) {
    logger.auth('scraper', 'Not on login page, no login needed');
    return null;
  }

  const autoLoginError = providerService.getAutoLoginError('familysearch');
  if (autoLoginError) throw new Error(autoLoginError);

  logger.auth('scraper', '🔐 Login page detected, looking for Google button...');

  // Wait for login form to render
  await page.waitForTimeout(1500);

  // Click "Continue with Google" button - try multiple selectors
  // FamilySearch login page uses a link with href="/oauth2/authorization/google"
  const googleButton = await page.$('a[href*="oauth2/authorization/google"], a:has-text("Continue with Google"), #provider-link-google').catch(() => null);
  if (!googleButton) {
    logger.error('scraper', '❌ Could not find Google login button');
    return null;
  }

  logger.auth('scraper', '🖱️ Clicking Continue with Google button...');
  await googleButton.click();
  logger.auth('scraper', `After click, URL: ${urlForLog(page.url())}`);

  // Wait for Google OAuth flow to complete and redirect back to FamilySearch
  logger.auth('scraper', 'Waiting for OAuth redirect back to familysearch.org/tree/ (30s timeout)...');
  await page.waitForURL(url => url.toString().includes('familysearch.org/tree/'), { timeout: 30000 })
    .catch(() => {
      logger.auth('scraper', `OAuth redirect wait timed out, current URL: ${urlForLog(page.url())}`);
    });

  logger.auth('scraper', `After OAuth wait, URL: ${urlForLog(page.url())}`);

  // Wait for page to be interactive
  await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => null);

  const finalUrl = page.url();
  if (isFamilySearchAuthUrl(finalUrl)) {
    logger.error('scraper', `❌ Still on login page after OAuth: ${urlForLog(finalUrl)}`);
    return null;
  }

  // After successful login, navigate directly to our target URL
  // This avoids the extra hop through the pedigree page
  if (!finalUrl.includes(targetUrl.split('/').pop() || '')) {
    logger.auth('scraper', `📍 Navigating to target URL: ${urlForLog(targetUrl)}`);
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    logger.auth('scraper', `After navigation, URL: ${urlForLog(page.url())}`);
  }

  logger.ok('scraper', `✅ Successfully logged in via Google, final URL: ${urlForLog(page.url())}`);
  return page.url();
}

export const scraperService = {
  hasPhoto(personId: string): boolean {
    return this.getPhotoPath(personId) !== null;
  },

  getPhotoPath(personId: string): string | null {
    return findLocalPhoto(sanitizePersonId(personId), BROWSER_PHOTO_SOURCES, PHOTOS_DIR)?.path ?? null;
  },

  async scrapePerson(personId: string): Promise<{ photoPath?: string }> {
    const canonicalId = await idMappingService.resolveId(personId) || personId;
    const familySearchId = await idMappingService.getExternalId(canonicalId, 'familysearch') || personId;
    const url = `https://www.familysearch.org/tree/person/details/${familySearchId}`;

    if (!browserService.isConnected()) {
      await browserService.connect();
    }

    // Keep the requested person isolated from other browser operations.
    const page = await browserService.createPage();
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(2000); // Allow the FamilySearch page to render dynamic content.

      if (isFamilySearchAuthUrl(page.url())) {
        const postLoginUrl = await handleLoginIfNeeded(page, url);
        if (postLoginUrl === null || isFamilySearchAuthUrl(page.url())) {
          throw new Error('Not logged in to FamilySearch. Log in on the Providers page.');
        }
        await page.waitForTimeout(2000);
      }

      const redirect = await checkForRedirect(page, familySearchId, canonicalId);
      if (redirect.isDeleted && redirect.newFsId) {
        await page.goto(`https://www.familysearch.org/tree/person/details/${redirect.newFsId}`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(2000);
      }

      const photoUrl = await findPortraitUrl(page);
      if (!photoUrl) return {};

      const ext = photoUrl.includes('.png') ? 'png' : 'jpg';
      const photoPath = resolveInside(PHOTOS_DIR, `${requireFileId(canonicalId)}-familysearch.${ext}`);
      await downloadImage(photoUrl, photoPath);
      return { photoPath };
    } finally {
      await page.close().catch(() => undefined);
    }
  },
};
