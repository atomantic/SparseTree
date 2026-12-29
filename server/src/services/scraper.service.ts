import { Page } from 'playwright';
import fs from 'fs';
import { browserService, isFamilySearchAuthUrl } from './browser.service';
import { idMappingService } from './id-mapping.service';
import { providerService } from './provider.service.js';
import { checkForRedirect, type RedirectInfo } from './familysearch-redirect.service.js';
import { isPlaceholderImage } from './scrapers/base.scraper.js';
import { logger, urlForLog } from '../lib/logger.js';
import { PHOTOS_DIR, SCRAPE_DIR, requireFileId, resolveInside } from '../utils/paths.js';
import { downloadImage } from '../utils/downloadImage.js';
import { sanitizePersonId } from '../utils/validation.js';

export interface ScrapedPersonData {
  id: string;
  photoUrl?: string;
  photoPath?: string;
  fullName?: string;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
  scrapedAt: string;
}

export interface ScrapeProgress {
  phase: 'connecting' | 'navigating' | 'scraping' | 'downloading' | 'complete' | 'error' | 'redirect';
  message: string;
  personId?: string;
  data?: ScrapedPersonData;
  error?: string;
  /** Redirect information if person was merged/redirected on FamilySearch */
  redirectInfo?: RedirectInfo;
}

export const PERSON_PHOTO_EVALUATOR = `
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

type ProgressCallback = (progress: ScrapeProgress) => void;

/**
 * Detect FamilySearch login page and auto-login via Google OAuth.
 * Returns the final URL after login if login was triggered, or null if already logged in.
 *
 * @param page - The Playwright page
 * @param targetUrl - The URL to navigate back to after login (e.g., person details page)
 */
export async function handleLoginIfNeeded(page: Page, targetUrl: string, signal?: AbortSignal): Promise<string | null> {
  const url = page.url();
  logger.auth('scraper', `Checking if login needed, current URL: ${urlForLog(url)}`);

  if (!isFamilySearchAuthUrl(url)) {
    logger.auth('scraper', 'Not on login page, no login needed');
    return null;
  }

  signal?.throwIfAborted();
  const autoLoginError = providerService.getAutoLoginError('familysearch');
  if (autoLoginError) throw new Error(autoLoginError);

  logger.auth('scraper', '🔐 Login page detected, looking for Google button...');

  // Wait for login form to render
  signal?.throwIfAborted();
  await page.waitForTimeout(1500);

  // Click "Continue with Google" button - try multiple selectors
  // FamilySearch login page uses a link with href="/oauth2/authorization/google"
  signal?.throwIfAborted();
  const googleButton = await page.$('a[href*="oauth2/authorization/google"], a:has-text("Continue with Google"), #provider-link-google').catch(() => null);
  if (!googleButton) {
    logger.error('scraper', '❌ Could not find Google login button');
    return null;
  }

  logger.auth('scraper', '🖱️ Clicking Continue with Google button...');
  signal?.throwIfAborted();
  await googleButton.click();
  logger.auth('scraper', `After click, URL: ${urlForLog(page.url())}`);

  // Wait for Google OAuth flow to complete and redirect back to FamilySearch
  logger.auth('scraper', 'Waiting for OAuth redirect back to familysearch.org/tree/ (30s timeout)...');
  signal?.throwIfAborted();
  await page.waitForURL(url => url.toString().includes('familysearch.org/tree/'), { timeout: 30000 })
    .catch(() => {
      logger.auth('scraper', `OAuth redirect wait timed out, current URL: ${urlForLog(page.url())}`);
    });

  logger.auth('scraper', `After OAuth wait, URL: ${urlForLog(page.url())}`);

  // Wait for page to be interactive
  signal?.throwIfAborted();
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
    signal?.throwIfAborted();
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    signal?.throwIfAborted();
    await page.waitForTimeout(2000);
    logger.auth('scraper', `After navigation, URL: ${urlForLog(page.url())}`);
  }

  logger.ok('scraper', `✅ Successfully logged in via Google, final URL: ${urlForLog(page.url())}`);
  return page.url();
}

export const scraperService = {
  getScrapedData(personId: string): ScrapedPersonData | null {
    const safeId = sanitizePersonId(personId);
    const filePath = resolveInside(SCRAPE_DIR, `${safeId}.json`);
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  },

  saveScrapedData(data: ScrapedPersonData): void {
    const safeId = sanitizePersonId(data.id);
    const filePath = resolveInside(SCRAPE_DIR, `${safeId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  },

  hasPhoto(personId: string): boolean {
    return this.getPhotoPath(personId) !== null;
  },

  /** Check if a FamilySearch-specific photo exists */
  hasFsPhoto(personId: string): boolean {
    const safeId = sanitizePersonId(personId);
    const extensions = ['.jpg', '.png'];
    for (const ext of extensions) {
      const filePath = resolveInside(PHOTOS_DIR, `${safeId}-familysearch${ext}`);
      if (fs.existsSync(filePath)) return true;
    }
    return false;
  },

  getPhotoPath(personId: string): string | null {
    const safeId = sanitizePersonId(personId);
    const extensions = ['.jpg', '.png'];

    // First check for primary photo (user-selected, no suffix)
    for (const ext of extensions) {
      const primaryPath = resolveInside(PHOTOS_DIR, `${safeId}${ext}`);
      if (fs.existsSync(primaryPath)) return primaryPath;
    }

    // Then check provider-specific photos
    const suffixes = ['-familysearch', '-wiki', '-ancestry', '-wikitree', '-linkedin'];
    for (const suffix of suffixes) {
      for (const ext of extensions) {
        const filePath = resolveInside(PHOTOS_DIR, `${safeId}${suffix}${ext}`);
        if (fs.existsSync(filePath)) return filePath;
      }
    }

    return null;
  },

  async scrapePerson(personId: string, onProgress?: ProgressCallback, signal?: AbortSignal): Promise<ScrapedPersonData> {
    let ownedPage: Page | undefined;
    let pageClose: Promise<void> | undefined;
    const closePage = () => pageClose ??= ownedPage?.close().catch(() => undefined);
    const abortPage = () => { void closePage(); };
    try {
      const sendProgress = (progress: ScrapeProgress) => {
        signal?.throwIfAborted();
        if (onProgress) onProgress(progress);
        logger.browser('scraper', `Phase: ${progress.phase}`);
      };

      // Resolve canonical ULID and FamilySearch external ID
      // personId could be either a ULID or a FamilySearch ID
      const canonicalId = await idMappingService.resolveId(personId) || personId;
      const familySearchId = await idMappingService.getExternalId(canonicalId, 'familysearch') || personId;

      logger.data('scraper', `Resolved IDs - canonical: ${canonicalId}, familysearch: ${familySearchId}`);

      sendProgress({ phase: 'connecting', message: 'Connecting to browser...' });

      if (!browserService.isConnected()) {
        signal?.throwIfAborted();
        await browserService.connect();
      }

      sendProgress({ phase: 'navigating', message: `Navigating to person ${familySearchId}...`, personId: canonicalId });

      // Use FamilySearch ID for the URL, but track with canonical ID
      const url = `https://www.familysearch.org/tree/person/details/${familySearchId}`;
      // Keep the requested person isolated from other browser operations.
      signal?.throwIfAborted();
      const page = ownedPage = await browserService.createPage();
      signal?.addEventListener('abort', abortPage, { once: true });
      signal?.throwIfAborted();
      await page.goto(url, { waitUntil: 'domcontentloaded' });

      // Wait for page to load - use domcontentloaded with shorter timeout
      // FamilySearch pages never fully "idle" due to continuous API calls
      sendProgress({ phase: 'navigating', message: 'Waiting for page to load...', personId });

      signal?.throwIfAborted();
      await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {
        logger.warn('scraper', 'domcontentloaded timeout, continuing anyway');
      });

      // Give a bit more time for dynamic content
      signal?.throwIfAborted();
      await page.waitForTimeout(2000);

      // Check if we're redirected to login page (signin, ident.familysearch.org, etc.)
      if (isFamilySearchAuthUrl(page.url())) {
        sendProgress({
          phase: 'navigating',
          message: 'Checking whether automatic sign-in is enabled...',
          personId: canonicalId
        });

        // Attempt to handle login and navigate back to target page
        signal?.throwIfAborted();
        const postLoginUrl = await handleLoginIfNeeded(page, url, signal);
        if (postLoginUrl === null || isFamilySearchAuthUrl(page.url())) {
          const message = 'Not logged in to FamilySearch. Log in on the Providers page.';
          sendProgress({ phase: 'error', message, personId: canonicalId, error: 'Not authenticated' });
          throw new Error(message);
        }

        // Wait for the target page to load after login redirect
        signal?.throwIfAborted();
        await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => null);
        signal?.throwIfAborted();
        await page.waitForTimeout(2000);
      }

      // Check for FamilySearch redirect/merge (person deleted and merged into another)
      signal?.throwIfAborted();
      const redirectInfo = await checkForRedirect(page, familySearchId, canonicalId, {
        purgeCachedData: true,
      });

      // If redirect detected, notify and navigate to the new page
      if (redirectInfo.wasRedirected && redirectInfo.newFsId) {
        sendProgress({
          phase: 'redirect',
          message: `Person was merged on FamilySearch: ${familySearchId} → ${redirectInfo.newFsId}${redirectInfo.survivingPersonName ? ` (${redirectInfo.survivingPersonName})` : ''}`,
          personId: canonicalId,
          redirectInfo,
        });
        logger.sync('scraper', `FamilySearch redirect detected: ${familySearchId} → ${redirectInfo.newFsId}`);

        // If we detected a redirect but are still on the old (deleted) page, navigate to the new one
        if (redirectInfo.isDeleted && redirectInfo.newFsId) {
          const newUrl = `https://www.familysearch.org/tree/person/details/${redirectInfo.newFsId}`;
          sendProgress({ phase: 'navigating', message: `Navigating to surviving person ${redirectInfo.newFsId}...`, personId: canonicalId });
          signal?.throwIfAborted();
          await page.goto(newUrl, { waitUntil: 'domcontentloaded' });
          signal?.throwIfAborted();
          await page.waitForTimeout(2000);
        }
      }

      sendProgress({ phase: 'scraping', message: 'Extracting person data...', personId: canonicalId });

      // Extract data and store with canonical ID
      signal?.throwIfAborted();
      const data = await this.extractPersonData(page, canonicalId);

      // Download photo if available
      if (data.photoUrl) {
        sendProgress({ phase: 'downloading', message: 'Downloading photo...', personId: canonicalId });

        const ext = data.photoUrl.includes('.png') ? 'png' : 'jpg';
        // Store photo with canonical ID and -familysearch suffix for consistency
        const photoPath = resolveInside(PHOTOS_DIR, `${requireFileId(canonicalId)}-familysearch.${ext}`);

        signal?.throwIfAborted();
        await downloadImage(data.photoUrl, photoPath, signal).catch(err => {
          logger.error('scraper', `Failed to download photo for ${canonicalId}: ${err.message}`);
        });

        if (fs.existsSync(photoPath)) {
          data.photoPath = photoPath;
        }
      }

      // Save scraped data with canonical ID
      signal?.throwIfAborted();
      this.saveScrapedData(data);

      sendProgress({
        phase: 'complete',
        message: 'Scraping complete',
        personId: canonicalId,
        data
      });

      return data;
    } finally {
      signal?.removeEventListener('abort', abortPage);
      await closePage();
    }
  },

  async extractPersonData(page: Page, personId: string): Promise<ScrapedPersonData> {
    const data: ScrapedPersonData = {
      id: personId,
      scrapedAt: new Date().toISOString()
    };

    // The evaluator searches only within the person's portrait control or header.
    const photoSrc = await page.evaluate(PERSON_PHOTO_EVALUATOR).catch(() => null) as string | null;
    if (photoSrc && !isPlaceholderImage(photoSrc)) {
      data.photoUrl = photoSrc.startsWith('//') ? `https:${photoSrc}` : photoSrc;
      logger.photo('scraper', 'Found FamilySearch photo from person context');
    }

    // Get full name - multiple selector options
    const nameSelectors = [
      '[data-testid="fullName"]',  // Current FamilySearch structure
      '[data-testid="person-name"]',
      '.person-name',
      'h1.name',
      '.person-header h1',
      '[data-testid="conclusion-name"]'
    ];

    for (const selector of nameSelectors) {
      const nameEl = await page.$(selector).catch(() => null);
      if (nameEl) {
        const text = await nameEl.textContent().catch(() => null);
        if (text) {
          data.fullName = text.trim();
          break;
        }
      }
    }

    // Get vital information - FamilySearch Vitals section may be collapsed
    // First, try to ensure the Vitals section is expanded
    const vitalsButton = await page.$('[data-testid="expandable-section-Vitals-button"]').catch(() => null);
    if (vitalsButton) {
      const isExpanded = await vitalsButton.getAttribute('aria-expanded').catch(() => null);
      if (isExpanded === 'false') {
        logger.data('scraper', 'Expanding Vitals section...');
        await vitalsButton.click().catch(() => null);
        await page.waitForTimeout(500);
      }
    }

    // Wait briefly for vital content to appear
    await page.waitForSelector('[data-testid="conclusionDisplay:BIRTH"], [data-testid="expandable-section-Vitals-content"]', { timeout: 3000 }).catch(() => {
      logger.warn('scraper', 'Vitals section not found within timeout');
    });

    // Debug: Log what elements we can find
    const debugInfo = await page.evaluate(() => {
      const found: string[] = [];
      if (document.querySelector('[data-testid="conclusionDisplay:BIRTH"]')) found.push('BIRTH container');
      if (document.querySelector('[data-testid="conclusionDisplay:DEATH"]')) found.push('DEATH container');
      if (document.querySelector('[data-testid="conclusion-date"]')) found.push('conclusion-date');
      if (document.querySelector('[data-testid="conclusion-place"]')) found.push('conclusion-place');
      if (document.querySelector('[data-testid="expandable-section-Vitals-content"]')) found.push('Vitals content');
      if (document.querySelector('[data-testid="update-portrait-button"]')) found.push('portrait-button');
      const imgs = document.querySelectorAll('img[src*="portraits"], img[src*="familysearchcdn"]');
      if (imgs.length > 0) found.push(`${imgs.length} portrait images`);
      return found;
    }).catch(() => []);
    logger.data('scraper', `DOM elements found: ${debugInfo.length > 0 ? debugInfo.join(', ') : 'none'}`);

    // Current FamilySearch uses [data-testid="conclusionDisplay:BIRTH"] with child [data-testid="conclusion-date"]
    const birthContainer = await page.$('[data-testid="conclusionDisplay:BIRTH"]').catch(() => null);
    if (birthContainer) {
      const dateEl = await birthContainer.$('[data-testid="conclusion-date"]').catch(() => null);
      if (dateEl) {
        const text = await dateEl.textContent().catch(() => null);
        if (text) data.birthDate = text.trim();
      }
      const placeEl = await birthContainer.$('[data-testid="conclusion-place"]').catch(() => null);
      if (placeEl) {
        const text = await placeEl.textContent().catch(() => null);
        if (text) data.birthPlace = text.trim();
      }
    }

    const deathContainer = await page.$('[data-testid="conclusionDisplay:DEATH"]').catch(() => null);
    if (deathContainer) {
      const dateEl = await deathContainer.$('[data-testid="conclusion-date"]').catch(() => null);
      if (dateEl) {
        const text = await dateEl.textContent().catch(() => null);
        if (text) data.deathDate = text.trim();
      }
      const placeEl = await deathContainer.$('[data-testid="conclusion-place"]').catch(() => null);
      if (placeEl) {
        const text = await placeEl.textContent().catch(() => null);
        if (text) data.deathPlace = text.trim();
      }
    }

    // Fallback to legacy selectors if new structure didn't find data
    if (!data.birthDate || !data.deathDate) {
      const vitalSelectors = {
        birth: '[data-testid="birth-date"], .birth-date, .vital-birth .date, [data-testid="vital-birth"] .date',
        birthPlace: '[data-testid="birth-place"], .birth-place, .vital-birth .place, [data-testid="vital-birth"] .place',
        death: '[data-testid="death-date"], .death-date, .vital-death .date, [data-testid="vital-death"] .date',
        deathPlace: '[data-testid="death-place"], .death-place, .vital-death .place, [data-testid="vital-death"] .place'
      };

      for (const [key, selector] of Object.entries(vitalSelectors)) {
        const el = await page.$(selector).catch(() => null);
        if (el) {
          const text = await el.textContent().catch(() => null);
          if (text) {
            if (key === 'birth' && !data.birthDate) data.birthDate = text.trim();
            else if (key === 'birthPlace' && !data.birthPlace) data.birthPlace = text.trim();
            else if (key === 'death' && !data.deathDate) data.deathDate = text.trim();
            else if (key === 'deathPlace' && !data.deathPlace) data.deathPlace = text.trim();
          }
        }
      }
    }

    return data;
  },

  getPhotoUrl(personId: string): string | null {
    const photoPath = this.getPhotoPath(personId);
    if (photoPath) {
      return `/api/photos/${personId}`;
    }
    return null;
  }
};
