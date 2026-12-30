/**
 * FamilySearch Upload Service
 *
 * Handles uploading local edits to FamilySearch via Playwright browser automation.
 * Comparison uses cached API data (refreshed via familysearch-refresh.service).
 */

import type { Page } from 'playwright';
import { rmSync, symlinkSync, statSync } from 'fs';
import { join, basename, extname, relative, dirname } from 'path';
import { browserService, isFamilySearchAuthUrl } from './browser.service.ts';
import { personService } from './person.service.ts';
import { localOverrideService } from './local-override.service.ts';
import { idMappingService } from './id-mapping.service.ts';
import { familySearchRefreshService } from './familysearch-refresh.service.ts';
import { postgresService } from '../db/postgres.service.ts';
import { providerService } from './provider.service.ts';
import { logger, urlForLog } from '../lib/logger.ts';
import { DATA_DIR, PHOTOS_DIR, findLocalPhoto, hasLocalPhoto, localPhotoRoute, removeOtherPhotoExtension } from '../utils/paths.ts';
import type { PhotoExtension } from '../utils/photo-formats.ts';

export function resolveFamilySearchPhoto(canonicalId: string, photosDir = PHOTOS_DIR) {
  // Preserve upload priority: ancestry > wikitree > wiki > generic.
  const localPhoto = findLocalPhoto(canonicalId, ['ancestry', 'wikitree', 'wiki', 'generic'], photosDir);
  const localPhotoPath = localPhoto?.path ?? null;
  // The upload client adds /api to this route.
  const localPhotoUrl = localPhoto ? localPhotoRoute(canonicalId, localPhoto.source, '') : null;

  // FamilySearch treats the generic scraper image and its own uploaded image as its photo.
  const fsHasPhoto = hasLocalPhoto(canonicalId, 'generic', photosDir) ||
    hasLocalPhoto(canonicalId, 'familysearch', photosDir);

  return { localPhoto, localPhotoPath, localPhotoUrl, fsHasPhoto };
}

export interface FieldDifference {
  field: string;
  label: string;
  localValue: string | string[] | null;
  fsValue: string | string[] | null;
  /** False when there is no local value to send */
  canUpload: boolean;
}

export interface PhotoComparison {
  localPhotoUrl: string | null;
  localPhotoPath: string | null;
  fsHasPhoto: boolean;
  photoDiffers: boolean;
}

export interface UploadComparisonResult {
  differences: FieldDifference[];
  photo: PhotoComparison;
  fsData: {
    name: string;
    birthDate?: string;
    birthPlace?: string;
    deathDate?: string;
    deathPlace?: string;
    alternateNames: string[];
  };
  localData: {
    name: string;
    birthDate?: string;
    birthPlace?: string;
    deathDate?: string;
    deathPlace?: string;
    alternateNames: string[];
  };
}

export interface UploadResult {
  success: boolean;
  uploaded: string[];
  errors: Array<{ field: string; error: string }>;
  photoSynced?: boolean; // True if photo was synced to local FS cache after upload
  refreshed?: boolean; // True if FamilySearch cache was refreshed after upload
}

/**
 * Get cached FamilySearch data from PostgreSQL
 *
 * This reads the cached data that was refreshed via the FamilySearch API
 * (using familysearch-refresh.service.ts) instead of scraping the web page.
 *
 * Data sources:
 * - person table: display_name, living status
 * - vital_event table: birth/death dates and places
 * - life_event table: more detailed event data
 * - claim table: aliases (predicate = 'alias')
 */
async function getFamilySearchDataFromCache(canonicalId: string, fsId: string): Promise<{
  name: string;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
  alternateNames: string[];
  living?: boolean;
}> {
  // Get person data
  const person = await postgresService.queryOne<{
    display_name: string;
    living: boolean;
  }>(
    'SELECT display_name, living FROM person WHERE person_id = @personId',
    { personId: canonicalId }
  );

  if (!person) {
    return {
      name: '',
      alternateNames: [],
    };
  }

  // Get vital events (birth and death)
  const vitalEvents = await postgresService.queryAll<{
    event_type: string;
    date_original: string | null;
    place: string | null;
  }>(
    `SELECT event_type, date_original, place
     FROM vital_event
     WHERE person_id = @personId AND event_type IN ('birth', 'death')`,
    { personId: canonicalId }
  );

  let birthDate: string | undefined;
  let birthPlace: string | undefined;
  let deathDate: string | undefined;
  let deathPlace: string | undefined;

  for (const event of vitalEvents) {
    if (event.event_type === 'birth') {
      birthDate = event.date_original || undefined;
      birthPlace = event.place || undefined;
    } else if (event.event_type === 'death') {
      deathDate = event.date_original || undefined;
      deathPlace = event.place || undefined;
    }
  }

  // If no vital_event data, try life_event table
  if (!birthDate || !deathDate) {
    const lifeEvents = await postgresService.queryAll<{
      event_type: string;
      date_original: string | null;
      place_original: string | null;
    }>(
      `SELECT event_type, date_original, place_original
       FROM life_event
       WHERE person_id = @personId
         AND event_type IN ('http://gedcomx.org/Birth', 'http://gedcomx.org/Death')`,
      { personId: canonicalId }
    );

    for (const event of lifeEvents) {
      if (event.event_type === 'http://gedcomx.org/Birth') {
        if (!birthDate) birthDate = event.date_original || undefined;
        if (!birthPlace) birthPlace = event.place_original || undefined;
      } else if (event.event_type === 'http://gedcomx.org/Death') {
        if (!deathDate) deathDate = event.date_original || undefined;
        if (!deathPlace) deathPlace = event.place_original || undefined;
      }
    }
  }

  // Get alternate names from claims (aliases)
  const aliasClaims = await postgresService.queryAll<{ value_text: string }>(
    `SELECT value_text FROM claim
     WHERE person_id = @personId AND predicate = 'alias' AND source = 'familysearch'`,
    { personId: canonicalId }
  );

  const alternateNames = aliasClaims.map(c => c.value_text).filter(Boolean);

  // Also try to get alternate names from the parsed cached data
  const parsedData = familySearchRefreshService.getParsedCachedData(fsId);
  if (parsedData?.alternateNames) {
    for (const name of parsedData.alternateNames) {
      if (!alternateNames.includes(name)) {
        alternateNames.push(name);
      }
    }
  }
  if (parsedData?.aliases) {
    for (const alias of parsedData.aliases) {
      if (!alternateNames.includes(alias)) {
        alternateNames.push(alias);
      }
    }
  }

  return {
    name: person.display_name || '',
    birthDate,
    birthPlace,
    deathDate,
    deathPlace,
    alternateNames,
    living: person.living,
  };
}

export const familySearchUploadService = {
  /**
   * Compare local data with FamilySearch data for a person
   *
   * Uses cached PostgreSQL data refreshed via the FamilySearch API.
   * Call refreshPerson() first to ensure data is up-to-date.
   */
  async compareForUpload(dbId: string, personId: string): Promise<UploadComparisonResult> {
    // Resolve to canonical ID
    const canonical = await idMappingService.resolveId(personId, 'familysearch') || personId;

    // Get the FamilySearch ID
    const fsId = await idMappingService.getExternalId(canonical, 'familysearch');
    if (!fsId) {
      throw new Error('Person has no linked FamilySearch ID');
    }

    // Get local person data
    const person = await personService.getPerson(dbId, personId);
    if (!person) {
      throw new Error('Person not found in database');
    }

    const aliasClaims = await localOverrideService.getClaimsForPerson(canonical, 'alias');

    const localData = {
      name: person.name,
      birthDate: person.birth?.date,
      birthPlace: person.birth?.place,
      deathDate: person.death?.date,
      deathPlace: person.death?.place,
      alternateNames: [
        ...(person.alternateNames || []),
        ...aliasClaims.map(c => c.value).filter((value): value is string => value !== null),
      ],
    };

    // Get FamilySearch data from cache (refreshed via API)
    // This avoids slow Playwright scraping - data should be refreshed first via refresh endpoint
    const fsData = await getFamilySearchDataFromCache(canonical, fsId);

    // If no cached data found, we need to refresh first
    if (!fsData.name) {
      throw new Error('No cached FamilySearch data. Please click "Refresh from FamilySearch" first.');
    }

    // Handle "Living" status for death date comparison
    // Normalize "Living" to undefined for both sides so they match
    const fsDeathDate = fsData.living ? undefined : fsData.deathDate;
    const localDeathDateNormalized = localData.deathDate?.toLowerCase() === 'living' ? undefined : localData.deathDate;

    const { localPhoto, localPhotoPath, localPhotoUrl, fsHasPhoto } = resolveFamilySearchPhoto(canonical);
    const photosDir = join(DATA_DIR, 'photos');

    // Uploaded photos can share a file with the source through a symbolic or hard link.
    let fsPhotoMatchesLocal = false;
    if (localPhoto && fsHasPhoto) {
      const source = statSync(localPhoto.path, { throwIfNoEntry: false });
      const cached = statSync(join(photosDir, `${canonical}-familysearch.${localPhoto.extension}`), { throwIfNoEntry: false });
      fsPhotoMatchesLocal = Boolean(source && cached && source.dev === cached.dev && source.ino === cached.ino);
    }

    // Photo differs if:
    // 1. We have a local photo and FS has no photo
    // 2. We have a local photo from a different source than FS that we haven't already uploaded
    const photoDiffers = localPhotoPath !== null && !fsHasPhoto ||
      (localPhoto !== null && fsHasPhoto && !fsPhotoMatchesLocal && localPhoto.source !== 'generic');

    const photo: PhotoComparison = {
      localPhotoUrl,
      localPhotoPath,
      fsHasPhoto,
      photoDiffers,
    };

    // Calculate differences
    const differences: FieldDifference[] = [];

    // Name comparison
    if (localData.name !== fsData.name) {
      differences.push({
        field: 'name',
        label: 'Display Name',
        localValue: localData.name,
        fsValue: fsData.name,
        canUpload: true,
      });
    }

    // Birth date
    if (localData.birthDate !== fsData.birthDate) {
      differences.push({
        field: 'birthDate',
        label: 'Birth Date',
        localValue: localData.birthDate || null,
        fsValue: fsData.birthDate || null,
        canUpload: Boolean(localData.birthDate),
      });
    }

    // Birth place
    if (localData.birthPlace !== fsData.birthPlace) {
      differences.push({
        field: 'birthPlace',
        label: 'Birth Place',
        localValue: localData.birthPlace || null,
        fsValue: fsData.birthPlace || null,
        canUpload: Boolean(localData.birthPlace),
      });
    }

    // Death date - use fsDeathDate which accounts for "Living" status
    // Show "Living" in the display if the person is marked as living on FS
    const fsDeathDateDisplay = fsData.living ? 'Living' : (fsDeathDate || undefined);

    if (localDeathDateNormalized !== fsDeathDate) {
      differences.push({
        field: 'deathDate',
        label: 'Death Date',
        localValue: localDeathDateNormalized || null,
        fsValue: fsDeathDateDisplay || null,
        canUpload: Boolean(localDeathDateNormalized),
      });
    }

    // Death place - only compare if person is not living on FS
    const fsDeathPlace = fsData.living ? undefined : fsData.deathPlace;
    if (localData.deathPlace !== fsDeathPlace) {
      differences.push({
        field: 'deathPlace',
        label: 'Death Place',
        localValue: localData.deathPlace || null,
        fsValue: fsDeathPlace || null,
        canUpload: Boolean(localData.deathPlace),
      });
    }

    // Alternate names - find names in local that aren't in FS
    const newAliases = localData.alternateNames.filter(
      name => !fsData.alternateNames.some(fsName =>
        fsName.toLowerCase() === name.toLowerCase()
      )
    );

    if (newAliases.length > 0) {
      differences.push({
        field: 'alternateNames',
        label: 'Alternate Names',
        localValue: newAliases,
        fsValue: fsData.alternateNames,
        canUpload: true,
      });
    }

    // Build the response fsData with proper death date display
    const responseFsData = {
      name: fsData.name,
      birthDate: fsData.birthDate,
      birthPlace: fsData.birthPlace,
      deathDate: fsDeathDateDisplay,
      deathPlace: fsDeathPlace,
      alternateNames: fsData.alternateNames,
    };

    return {
      differences,
      photo,
      fsData: responseFsData,
      localData,
    };
  },

  /**
   * Upload selected fields to FamilySearch
   */
  async uploadToFamilySearch(
    dbId: string,
    personId: string,
    fields: string[]
  ): Promise<UploadResult> {
    const result: UploadResult = {
      success: false,
      uploaded: [],
      errors: [],
    };

    if (fields.length === 0) {
      return result;
    }

    // Resolve to canonical ID
    const canonical = await idMappingService.resolveId(personId, 'familysearch') || personId;

    // Get the FamilySearch ID
    const fsId = await idMappingService.getExternalId(canonical, 'familysearch');
    if (!fsId) {
      result.errors.push({ field: '*', error: 'Person has no linked FamilySearch ID' });
      return result;
    }

    // Get comparison data
    const comparison = await this.compareForUpload(dbId, personId);

    // Ensure browser is connected
    if (!browserService.isConnected()) {
      logger.browser('upload', 'Browser not connected, attempting to connect...');
      const connected = await browserService.connect().catch(() => null);
      if (!connected) {
        result.errors.push({ field: '*', error: 'Browser not connected' });
        return result;
      }
      logger.ok('upload', 'Browser connected');
    }

    // Navigate to FamilySearch vitals page for editing
    const vitalsUrl = `https://www.familysearch.org/tree/person/vitals/${fsId}`;
    logger.browser('upload', `Navigating to ${urlForLog(vitalsUrl)}`);
    const page = await browserService.createPage();
    try {
      await page.goto(vitalsUrl, { waitUntil: 'domcontentloaded' });

      // Wait for page to load and for auth redirect to complete
      // FamilySearch uses client-side JS to check auth and redirect to login
      logger.browser('upload', `Waiting for domcontentloaded, current URL: ${urlForLog(page.url())}`);
      await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => null);
      logger.browser('upload', `After domcontentloaded, URL: ${urlForLog(page.url())}`);

      // Wait for URL to stabilize - either stays on vitals or redirects to login
      logger.browser('upload', 'Waiting for URL to stabilize (vitals or login)...');
      await page.waitForURL(
        url => url.toString().includes('/vitals/') || url.toString().includes('ident.familysearch.org'),
        { timeout: 10000 }
      ).catch(() => null);
      logger.browser('upload', `URL stabilized at: ${urlForLog(page.url())}`);

      // Handle login if redirected
      const postLoginUrl = await this.handleLoginIfNeeded(page);
      if (postLoginUrl !== null) {
        logger.browser('upload', `Post-login URL: ${urlForLog(postLoginUrl)}`);
        // Only re-navigate if OAuth didn't land us on the vitals page
        if (!postLoginUrl.includes(`/vitals/${fsId}`)) {
          logger.browser('upload', `Re-navigating to vitals page: ${urlForLog(vitalsUrl)}`);
          await page.goto(vitalsUrl, { waitUntil: 'domcontentloaded' });
          logger.browser('upload', `After re-navigation, URL: ${urlForLog(page.url())}`);
        }
      }

      // Verify we're actually logged in now
      const currentUrl = page.url();
      logger.browser('upload', `Final URL check: ${urlForLog(currentUrl)}`);
      if (isFamilySearchAuthUrl(currentUrl) || currentUrl.includes('/identity/login')) {
        logger.error('upload', `Still on login page: ${urlForLog(currentUrl)}`);
        result.errors.push({ field: '*', error: 'Not logged in to FamilySearch. Log in on the Genealogy Providers page.' });
        return result;
      }
      logger.ok('upload', 'Authenticated, ready to upload fields');

      // Process each selected field
      for (const field of fields) {
        // Handle photo specially - it's not in the differences array
        if (field === 'photo') {
          if (comparison.photo?.localPhotoPath) {
            const uploadResult = await this.uploadPhoto(page, fsId, comparison.photo.localPhotoPath)
              .catch(err => ({ success: false, error: err.message }));

            if (uploadResult.success) {
              result.uploaded.push(field);
              // Track if photo was synced to local cache (so UI can update without re-downloading)
              if ('photoSynced' in uploadResult && uploadResult.photoSynced) {
                result.photoSynced = true;
              }
            } else {
              result.errors.push({ field, error: uploadResult.error || 'Unknown error' });
            }
          }
          continue;
        }

        const diff = comparison.differences.find(d => d.field === field);
        if (!diff || !diff.canUpload) continue;

        const uploadResult = await this.uploadField(page, fsId, field, diff.localValue)
          .catch(err => ({ success: false, error: err.message }));

        if (uploadResult.success) {
          result.uploaded.push(field);
        } else {
          result.errors.push({ field, error: uploadResult.error || 'Unknown error' });
        }
      }

      result.success = result.errors.length === 0 && result.uploaded.length > 0;

      // After successful upload, refresh the local FamilySearch cache
      // so the UI shows the updated data without requiring a manual download
      if (result.uploaded.length > 0) {
        logger.sync('upload', `Refreshing FamilySearch cache after uploading ${result.uploaded.length} field(s)...`);
        const refreshResult = await familySearchRefreshService.refreshPerson(dbId, personId).catch(err => {
          logger.warn('upload', `Failed to refresh cache after upload: ${err.message}`);
          return null;
        });
        if (refreshResult?.success) {
          logger.ok('upload', 'FamilySearch cache refreshed successfully');
          result.refreshed = true;
        }
      }

      return result;
    } finally {
      await page.close().catch(() => null);
    }
  },

  /**
   * Upload a single field to FamilySearch
   */
  async uploadField(
    page: Page,
    fsId: string,
    field: string,
    value: string | string[] | null
  ): Promise<{ success: boolean; error?: string }> {
    if (value === null) {
      return { success: false, error: 'Cannot upload null value' };
    }

    // Handle different field types
    switch (field) {
      case 'name':
        return this.uploadName(page, fsId, value as string);

      case 'birthDate':
      case 'birthPlace':
      case 'deathDate':
      case 'deathPlace':
        return this.uploadVitalEvent(page, fsId, field, value as string);

      case 'alternateNames':
        return this.uploadAlternateNames(page, fsId, value as string[]);

      case 'photo':
        return this.uploadPhoto(page, fsId, value as string);

      default:
        return { success: false, error: `Unknown field: ${field}` };
    }
  },

  /**
   * Detect FamilySearch login page and auto-login via Google OAuth.
   * Returns the final URL after login if login was triggered, or null if already logged in.
   */
  async handleLoginIfNeeded(page: Page): Promise<string | null> {
    const url = page.url();
    logger.auth('upload', `Checking if login needed, current URL: ${urlForLog(url)}`);

    const isLoginPage = url.includes('ident.familysearch.org') ||
      url.includes('/identity/login') ||
      url.includes('/signin') ||
      url.includes('/auth/');

    if (!isLoginPage) {
      logger.auth('upload', 'Not on login page, no login needed');
      return null;
    }

    const autoLoginError = providerService.getAutoLoginError('familysearch');
    if (autoLoginError) throw new Error(autoLoginError);

    logger.auth('upload', '🔐 Login page detected, looking for Google button...');

    // Wait for login form to render
    await page.waitForTimeout(1500);

    // Click "Continue with Google" button - try multiple selectors
    // FamilySearch login page uses a link with href="/oauth2/authorization/google"
    const googleButton = await page.$('a[href*="oauth2/authorization/google"], a:has-text("Continue with Google"), #provider-link-google').catch(() => null);
    if (!googleButton) {
      logger.error('upload', '❌ Could not find Google login button');
      return null;
    }

    logger.auth('upload', '🖱️ Clicking Continue with Google button...');
    await googleButton.click();
    logger.auth('upload', `After click, URL: ${urlForLog(page.url())}`);

    // Wait for Google OAuth flow to complete and redirect back to FamilySearch
    // Google may auto-login if session is active, or show account picker
    logger.auth('upload', 'Waiting for OAuth redirect back to familysearch.org/tree/ (30s timeout)...');
    await page.waitForURL(url => url.toString().includes('familysearch.org/tree/'), { timeout: 30000 })
      .catch(() => {
        logger.auth('upload', `OAuth redirect wait timed out, current URL: ${urlForLog(page.url())}`);
      });

    logger.auth('upload', `After OAuth wait, URL: ${urlForLog(page.url())}`);

    // Wait for page to be interactive (no fixed delays - callers wait for elements)
    await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => null);
    logger.auth('upload', `After domcontentloaded, URL: ${urlForLog(page.url())}`);

    const finalUrl = page.url();
    if (finalUrl.includes('ident.familysearch.org') || finalUrl.includes('/identity/login')) {
      logger.error('upload', `❌ Still on login page after OAuth: ${urlForLog(finalUrl)}`);
      return null;
    }

    logger.ok('upload', `✅ Successfully logged in via Google, final URL: ${urlForLog(finalUrl)}`);
    return finalUrl;
  },

  /**
   * Upload photo to FamilySearch
   * Uses the "Update portrait" button on the person details page
   */
  async uploadPhoto(page: Page, fsId: string, photoPath: string): Promise<{ success: boolean; error?: string; photoSynced?: boolean }> {
    // Navigate to person details page
    const detailsUrl = `https://www.familysearch.org/tree/person/details/${fsId}`;
    logger.photo('upload', `Navigating to ${urlForLog(detailsUrl)}`);
    await page.goto(detailsUrl, { waitUntil: 'domcontentloaded' });
    logger.photo('upload', `After navigation, URL: ${urlForLog(page.url())}`);

    // Wait for URL to stabilize - either stays on details or redirects to login
    logger.photo('upload', 'Waiting for URL to stabilize (details or login)...');
    await page.waitForURL(
      url => url.toString().includes('/details/') || url.toString().includes('ident.familysearch.org'),
      { timeout: 10000 }
    ).catch(() => null);
    logger.photo('upload', `URL stabilized at: ${urlForLog(page.url())}`);

    // Handle login if redirected
    const postLoginUrl = await this.handleLoginIfNeeded(page);
    if (postLoginUrl !== null) {
      logger.photo('upload', `Post-login URL: ${urlForLog(postLoginUrl)}`);
      // Only re-navigate if OAuth didn't land us on the details page
      if (!postLoginUrl.includes(`/details/${fsId}`)) {
        logger.photo('upload', `Re-navigating to details page: ${urlForLog(detailsUrl)}`);
        await page.goto(detailsUrl, { waitUntil: 'domcontentloaded' });
        logger.photo('upload', `After re-navigation, URL: ${urlForLog(page.url())}`);
      }
    }

    const currentUrl = page.url();
    logger.photo('upload', `Final URL check: ${urlForLog(currentUrl)}`);
    if (isFamilySearchAuthUrl(currentUrl) || currentUrl.includes('/identity/login')) {
      logger.error('upload', `Still on login page: ${urlForLog(currentUrl)}`);
      return { success: false, error: 'Not logged in to FamilySearch. Log in on the Genealogy Providers page.' };
    }
    logger.photo('upload', 'Authenticated, ready to upload photo');

    // Step 1: Click the portrait/avatar area to open the "Add Portrait" dialog
    // Look for the portrait button or the avatar placeholder
    const portraitSelector =
      '[data-testid="update-portrait-button"], ' +
      'button[aria-label*="Update portrait"], ' +
      'button[aria-label*="portrait"], ' +
      'button[aria-label*="Add portrait"], ' +
      '.noPortraitContainerCss_nges2cu';

    // Wait for portrait button to appear instead of fixed delay
    await page.waitForSelector(portraitSelector, { timeout: 10000 }).catch(() => null);
    const portraitButton = await page.$(portraitSelector);

    if (!portraitButton) {
      return { success: false, error: 'Could not find portrait button on page' };
    }

    logger.browser('upload', 'Clicking portrait button...');
    await portraitButton.click();

    // Wait for upload dialog to appear instead of fixed delay
    await page.waitForSelector('div[role="tab"]:has-text("Upload Photo")', { timeout: 5000 }).catch(() => null);

    // Step 2: Click the "Upload Photo" tab in the dialog
    const uploadTab = await page.$('div[role="tab"]:has-text("Upload Photo")');
    if (!uploadTab) {
      return { success: false, error: 'Could not find "Upload Photo" tab in portrait dialog' };
    }

    logger.browser('upload', 'Clicking "Upload Photo" tab...');
    await uploadTab.click();

    // Step 3: Wait for file input and set the file
    const fileInputSelector = '[data-testid="portraitUploadInput"], input[type="file"]';
    await page.waitForSelector(fileInputSelector, { timeout: 5000 }).catch(() => null);
    const fileInput = await page.$(fileInputSelector);
    if (!fileInput) {
      return { success: false, error: 'Could not find file input for photo upload' };
    }

    logger.photo('upload', `Setting file input: ${photoPath}`);
    await fileInput.setInputFiles(photoPath);

    // Step 4: If crop/confirm dialog appears, zoom out as far as allowed before saving
    // Wait for crop dialog to appear (indicated by zoom button)
    await page.waitForSelector('button[aria-label="Zoom Out"]', { timeout: 5000 }).catch(() => null);
    for (let i = 0; i < 12; i++) {
      const zoomOutButton = await page.$('button[aria-label="Zoom Out"]');
      if (!zoomOutButton) break;
      const ariaDisabled = await zoomOutButton.getAttribute('aria-disabled');
      if (ariaDisabled === 'true') break;
      await zoomOutButton.click();
      await page.waitForTimeout(150);
    }

    // Step 5: After file is selected, FamilySearch may show a crop/confirm dialog
    // Look for Save/Done/Upload/Attach button
    const saveButton = await page.$(
      'button:has-text("Save"), ' +
      'button:has-text("Done"), ' +
      'button:has-text("Upload"), ' +
      'button:has-text("Attach"), ' +
      '[data-testid="save-button"], ' +
      '[data-testid="upload-button"]'
    );

    if (saveButton) {
      logger.browser('upload', 'Clicking save/confirm button...');
      await saveButton.click();
      await page.waitForTimeout(3000);
    }

    // Step 6: Check for success - the dialog should close or show success
    // Also check for any "Set as Portrait" button that may appear after upload
    const setPortraitButton = await page.$('button:has-text("Set as Portrait"), button:has-text("Set Portrait")');
    if (setPortraitButton) {
      logger.browser('upload', 'Clicking "Set as Portrait" button...');
      await setPortraitButton.click();
      await page.waitForTimeout(2000);
    }

    // Check for error messages
    const errorMessage = await page.$('.error-message, [role="alert"]:not(:empty)');
    if (errorMessage) {
      const errorText = await errorMessage.textContent();
      if (errorText && !errorText.toLowerCase().includes('success')) {
        return { success: false, error: errorText };
      }
    }

    logger.ok('upload', 'Photo uploaded successfully');

    // Cache the uploaded photo locally as the FamilySearch photo
    // Extract canonical ID from photoPath (e.g., /path/to/photos/CANONICAL_ID-ancestry.jpg)
    const photoFilename = basename(photoPath);
    const extension = extname(photoFilename);
    const canonicalId = basename(photoFilename, extension).replace(/-(ancestry|wikitree|wiki|familysearch|linkedin)$/i, '');
    const photosDir = join(DATA_DIR, 'photos');
    const ext = extension.slice(1).toLowerCase() as PhotoExtension;
    const fsPhotoPath = join(photosDir, `${canonicalId}-familysearch.${ext}`);

    // Remove any previous entry, including a link whose source was deleted.
    rmSync(fsPhotoPath, { force: true });

    // Use relative path for symlink so it's portable
    const relativeSource = relative(dirname(fsPhotoPath), photoPath);
    symlinkSync(relativeSource, fsPhotoPath);
    removeOtherPhotoExtension(canonicalId, 'familysearch', ext, photosDir);
    logger.photo('upload', `📎 Symlinked ${fsPhotoPath} → ${relativeSource}`);

    return { success: true, photoSynced: true };
  },

  /**
   * Upload display name to FamilySearch
   */
  async uploadName(page: Page, fsId: string, name: string): Promise<{ success: boolean; error?: string }> {
    // Navigate to name edit page
    const nameUrl = `https://www.familysearch.org/tree/person/vitals/${fsId}`;
    await page.goto(nameUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);

    // Click edit button for name
    const editButton = await page.$('[data-test="name-edit-button"], [data-testid="edit-name-button"], button:has-text("Edit"):near(h1)');
    if (!editButton) {
      // Try clicking on the name section to open edit mode
      const nameSection = await page.$('[data-test="NAME"], .name-section');
      if (nameSection) {
        await nameSection.click();
        await page.waitForTimeout(1000);
      } else {
        return { success: false, error: 'Could not find name edit button' };
      }
    } else {
      await editButton.click();
      await page.waitForTimeout(1000);
    }

    // Find and fill the name input
    const nameInput = await page.$('input[name="name"], input[data-test="full-name-input"], #fullName');
    if (!nameInput) {
      return { success: false, error: 'Could not find name input field' };
    }

    await nameInput.fill(name);
    await page.waitForTimeout(500);

    // Click save button
    const saveButton = await page.$('button[type="submit"]:has-text("Save"), button:has-text("Save")');
    if (!saveButton) {
      return { success: false, error: 'Could not find save button' };
    }

    await saveButton.click();
    await page.waitForTimeout(2000);

    // Check for success (no error messages visible)
    const errorMessage = await page.$('.error-message, [role="alert"]');
    if (errorMessage) {
      const errorText = await errorMessage.textContent();
      return { success: false, error: errorText || 'Save failed' };
    }

    return { success: true };
  },

  /**
   * Upload vital event (birth/death date/place) to FamilySearch
   *
   * Handles two scenarios:
   * 1. Event already exists (conclusionDisplay:BIRTH/DEATH) - click to edit
   * 2. Event doesn't exist - click "Add Birth"/"Add Death" button to add new
   */
  async uploadVitalEvent(
    page: Page,
    fsId: string,
    field: string,
    value: string
  ): Promise<{ success: boolean; error?: string }> {
    const eventType = field.includes('birth') ? 'BIRTH' : 'DEATH';
    const eventLabel = eventType.charAt(0) + eventType.slice(1).toLowerCase(); // "Birth" or "Death"
    const fieldType = field.includes('Date') ? 'date' : 'place';

    // Navigate to vitals page
    const vitalsUrl = `https://www.familysearch.org/tree/person/vitals/${fsId}`;
    await page.goto(vitalsUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);

    // FamilySearch vitals page has direct "Edit Birth"/"Edit Death" buttons
    // Look for the edit button first (event already exists)
    const editButton = await page.$(`button[aria-label="Edit ${eventLabel}"]`);

    if (editButton) {
      // Event exists - click the Edit button directly
      logger.browser('upload', `Found "Edit ${eventLabel}" button, clicking...`);
      await editButton.click();
      await page.waitForTimeout(1500);

      // Check if a conclusion dialog opened (intermediate step)
      // If so, we need to click the Edit button inside the dialog
      const conclusionDialog = await page.$('[data-testid="conclusion-dialog"]');
      if (conclusionDialog) {
        logger.browser('upload', 'Conclusion dialog opened, clicking Edit button in dialog...');
        const dialogEditButton = await page.$('[data-testid="ConclusionDialog:edit:button"]');
        if (dialogEditButton) {
          await dialogEditButton.click();
          await page.waitForTimeout(1500);
        }
      }
    } else {
      // Event doesn't exist - look for "Add Birth"/"Add Death" button
      logger.browser('upload', `No "Edit ${eventLabel}" button found, looking for Add button...`);

      const addButton = await page.$(`button[aria-label="Add ${eventLabel}"]`);
      if (!addButton) {
        // Fallback: try clicking on the section heading which might be a button
        const sectionButton = await page.$(`button:has-text("${eventLabel}")`);
        if (sectionButton) {
          logger.browser('upload', `Clicking ${eventLabel} section button...`);
          await sectionButton.click();
          await page.waitForTimeout(1500);
        } else {
          return { success: false, error: `Could not find ${eventLabel} edit or add button. The Vitals section may have a different layout.` };
        }
      } else {
        logger.browser('upload', `Clicking "Add ${eventLabel}" button...`);
        await addButton.click();
        await page.waitForTimeout(1500);
      }
    }

    // Wait for the edit dialog/form to appear
    // FamilySearch opens a dialog for editing vital events
    await page.waitForSelector('[role="dialog"], .dialogContainerCss, form', { timeout: 5000 }).catch(() => null);
    await page.waitForTimeout(500);

    // Find the appropriate input field
    // For date: look for date input in the dialog
    // For place: look for place/location input
    let input = null;

    if (fieldType === 'date') {
      // Date input selectors (in order of preference)
      input = await page.$(
        '[role="dialog"] input[data-testid*="date" i], ' +
        '[role="dialog"] input[name*="date" i], ' +
        '[role="dialog"] input[placeholder*="date" i], ' +
        '[role="dialog"] input[aria-label*="date" i], ' +
        'input[data-testid*="date" i], ' +
        'input[name*="date" i]'
      );
    } else {
      // Place input selectors
      input = await page.$(
        '[role="dialog"] input[data-testid*="place" i], ' +
        '[role="dialog"] input[name*="place" i], ' +
        '[role="dialog"] input[placeholder*="place" i], ' +
        '[role="dialog"] input[aria-label*="place" i], ' +
        '[role="dialog"] input[data-testid*="location" i], ' +
        'input[data-testid*="place" i], ' +
        'input[name*="place" i]'
      );
    }

    if (!input) {
      return { success: false, error: `Could not find ${eventLabel} ${fieldType} input field in the edit dialog` };
    }

    logger.browser('upload', `Filling ${eventLabel} ${fieldType}`);
    await input.fill(value);
    await page.waitForTimeout(1000); // Wait for autocomplete dropdown to appear

    let autocompleteOption;
    if (fieldType === 'place') {
      const suggestions = await page.getByTestId(/^suggestion-\d+$/)
        .or(page.locator('[role="listbox"] [role="option"], [role="listbox"] option, ul[role="listbox"] li'))
        .filter({ visible: true })
        .elementHandles();
      if (suggestions.length > 0) {
        const placeParts = (place: string) => place.split(',')
          .map(part => part.trim().replace(/\.$/, '').toLowerCase())
          .filter(Boolean);
        const requestedParts = placeParts(value);
        const labels = await Promise.all(suggestions.map(suggestion => suggestion.innerText()));
        const match = labels.findIndex(label => {
          const suggestedParts = placeParts(label);
          return requestedParts.length > 0 && requestedParts.every(part => suggestedParts.includes(part));
        });
        if (match === -1) {
          return { success: false, error: `FamilySearch has no matching place for "${value}". Choose the place on FamilySearch.` };
        }
        autocompleteOption = suggestions[match];
      }
    } else {
      autocompleteOption = await page.$(
        '[data-testid="suggestion-0"], ' +
        '[role="listbox"] [role="option"]:first-child, ' +
        '[role="listbox"] option:first-child, ' +
        'ul[role="listbox"] li:first-child'
      );
    }

    if (autocompleteOption) {
      logger.browser('upload', 'Clicking autocomplete suggestion...');
      await autocompleteOption.click();
      await page.waitForTimeout(500);
    } else {
      // If no autocomplete, try pressing Enter to confirm the value
      logger.browser('upload', 'No autocomplete dropdown found, pressing Enter to confirm...');
      await input.press('Enter');
      await page.waitForTimeout(500);
    }

    // Click save button (usually in the dialog)
    const saveButton = await page.$(
      '[role="dialog"] button:has-text("Save"), ' +
      '[role="dialog"] button[type="submit"], ' +
      'button[data-testid="save-button"], ' +
      'button:has-text("Save")'
    );
    if (!saveButton) {
      return { success: false, error: 'Could not find Save button in the edit dialog' };
    }

    logger.browser('upload', 'Clicking Save button...');
    await saveButton.click();
    await page.waitForTimeout(2000);

    // Check for error messages (ignore alert role inside dialogs)
    const errorMessage = await page.$('.error-message, [role="alert"]:not([role="dialog"] *)');
    if (errorMessage) {
      const errorText = await errorMessage.textContent();
      if (errorText && !errorText.toLowerCase().includes('success')) {
        return { success: false, error: errorText || 'Save failed' };
      }
    }

    logger.ok('upload', `${eventLabel} ${fieldType} saved successfully`);
    return { success: true };
  },

  /**
   * Upload alternate names to FamilySearch
   */
  async uploadAlternateNames(
    page: Page,
    fsId: string,
    names: string[]
  ): Promise<{ success: boolean; error?: string }> {
    const errors: string[] = [];

    // Navigate to person details page
    const detailsUrl = `https://www.familysearch.org/tree/person/details/${fsId}`;
    await page.goto(detailsUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);

    for (const name of names) {
      // Click "Add Alternate Name" button - use data-testid which is most reliable
      const addButton = await page.$('[data-testid="add-alternate-name"], button:has-text("Add Alternate Name"), [data-test="add-alternate-name"]');

      if (!addButton) {
        // Try to find the names section and look for an add button there
        const namesSection = await page.$('[data-testid="alternate-names-section"], [data-test="OTHER_NAMES"], .other-names-section');
        if (namesSection) {
          const addInSection = await namesSection.$('button:has-text("Add"), [data-testid="add-alternate-name"]');
          if (addInSection) {
            await addInSection.click();
          } else {
            errors.push(`Could not find add button for name: ${name}`);
            continue;
          }
        } else {
          errors.push(`Could not find alternate names section for: ${name}`);
          continue;
        }
      } else {
        await addButton.click();
      }

      await page.waitForTimeout(1000);

      // Select "Alternate Name" from dropdown if present
      const typeDropdown = await page.$('select[name="nameType"], [data-testid="name-type-select"], [data-test="name-type-select"]');
      if (typeDropdown) {
        await typeDropdown.selectOption({ label: 'Also Known As' });
        await page.waitForTimeout(500);
      }

      // Fill in the name - look for input in a modal/dialog that just appeared
      const nameInput = await page.$('input[name="alternateName"], input[data-testid="alternate-name-input"], input[data-test="name-input"], input[placeholder*="name" i], dialog input[type="text"], [role="dialog"] input[type="text"]');
      if (!nameInput) {
        errors.push(`Could not find input field for name: ${name}`);
        continue;
      }

      await nameInput.fill(name);
      await page.waitForTimeout(500);

      // Save - look in dialog first
      const saveButton = await page.$('dialog button:has-text("Save"), [role="dialog"] button:has-text("Save"), button[type="submit"]:has-text("Save"), button:has-text("Save")');
      if (!saveButton) {
        errors.push(`Could not find save button for name: ${name}`);
        continue;
      }

      await saveButton.click();
      await page.waitForTimeout(2000);

      const errorMessage = await page.$('.error-message, [role="alert"]:not([role="dialog"])');
      if (errorMessage) {
        const errorText = await errorMessage.textContent();
        if (errorText && !errorText.includes('success')) {
          errors.push(`Failed to save "${name}": ${errorText}`);
        }
      }
    }

    return {
      success: errors.length === 0,
      error: errors.length > 0 ? errors.join('; ') : undefined,
    };
  },
};
