/**
 * Ancestry Upload Service
 *
 * Handles uploading local data (photos, vital info) to Ancestry via Playwright browser automation.
 * Mirrors the FamilySearch upload service pattern.
 */

import { copyFileSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { Page } from 'playwright';
import { browserService } from './browser.service.ts';
import { augmentationService } from './augmentation.service.ts';
import { parseAncestryUrl } from './platform-linking.service.ts';
import { idMappingService } from './id-mapping.service.ts';
import { credentialsService } from './credentials.service.ts';
import { providerService } from './provider.service.ts';
import { personService } from './person.service.ts';
import { normalizeComparisonValue, parseComparisonDate } from './multi-platform-comparison.service.ts';
import { getScraper } from './scrapers/index.ts';
import { logger } from '../lib/logger.ts';
import type { FieldDifference, PhotoComparison, UploadResult } from './familysearch-upload.service.ts';
import {
  PHOTOS_DIR,
  findLocalPhoto,
  localPhotoRoute,
  removeOtherPhotoExtension,
  requireFileId,
  resolveInside,
} from '../utils/paths.ts';
import type { PhotoExtension } from '../utils/photo-formats.ts';
import { getCachedProviderData, saveProviderCache } from '../utils/providerCache.ts';

type VitalData = Partial<Record<'name' | 'birthDate' | 'birthPlace' | 'deathDate' | 'deathPlace', string>>;

interface AncestryProfile {
  treeId: string;
  ancestryPersonId: string;
  externalId: string;
  url: string;
}

async function getAncestryProfile(canonicalId: string): Promise<AncestryProfile | null> {
  const augmentation = await augmentationService.getAugmentation(canonicalId);
  const platform = augmentation?.platforms?.find(p => p.platform === 'ancestry');
  if (!platform?.url) return null;
  const ids = parseAncestryUrl(platform.url);
  return ids && { ...ids, externalId: platform.externalId || ids.ancestryPersonId, url: platform.url };
}

function valuesMatch(local: string, remote: string | undefined, kind?: 'date' | 'place'): boolean {
  const localText = normalizeComparisonValue(local, kind);
  const remoteText = normalizeComparisonValue(remote ?? null, kind);
  if (localText === remoteText) return true;
  if (kind !== 'date') return false;
  const localDate = parseComparisonDate(localText);
  return localDate !== null && localDate === parseComparisonDate(remoteText);
}

function cacheUploadedVitalData(
  canonicalId: string,
  profile: AncestryProfile,
  uploaded: string[],
  localData: VitalData,
): void {
  const { externalId, url } = profile;
  const cached = getCachedProviderData('ancestry', externalId);
  const scrapedAt = new Date().toISOString();
  const scrapedData = { ...cached?.scrapedData };
  const { name, birthDate, birthPlace, deathDate, deathPlace } = localData;

  if (uploaded.includes('name') && name) scrapedData.name = name;
  if (uploaded.includes('birthDate')) scrapedData.birth = { ...scrapedData.birth, date: birthDate };
  if (uploaded.includes('birthPlace')) scrapedData.birth = { ...scrapedData.birth, place: birthPlace };
  if (uploaded.includes('deathDate')) scrapedData.death = { ...scrapedData.death, date: deathDate };
  if (uploaded.includes('deathPlace')) scrapedData.death = { ...scrapedData.death, place: deathPlace };

  saveProviderCache({
    personId: canonicalId,
    provider: 'ancestry',
    externalId,
    scrapedAt: cached?.scrapedAt ?? scrapedAt,
    sourceUrl: cached?.sourceUrl ?? url,
    scrapedData: {
      externalId,
      provider: 'ancestry',
      name: '',
      scrapedAt,
      sourceUrl: url,
      ...scrapedData,
    },
  });
}

async function photoMatches(source: string, cached: string): Promise<boolean> {
  try {
    const [sourceInfo, cachedInfo] = await Promise.all([stat(source), stat(cached)]);
    if (sourceInfo.size !== cachedInfo.size) return false;
    const [original, copy] = await Promise.all([readFile(source), readFile(cached)]);
    return original.equals(copy);
  } catch {
    return false;
  }
}

function cacheUploadedPhoto(canonicalId: string, source: string): void {
  const extension = extname(source).slice(1) as PhotoExtension;
  const destination = resolveInside(PHOTOS_DIR, `${requireFileId(canonicalId)}-ancestry.${extension}`);
  const tempDir = mkdtempSync(join(PHOTOS_DIR, '.ancestry-upload-'));
  try {
    const copy = join(tempDir, 'photo');
    copyFileSync(source, copy);
    renameSync(copy, destination);
    removeOtherPhotoExtension(canonicalId, 'ancestry', extension, PHOTOS_DIR);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * Find the best local photo for uploading TO Ancestry.
 * Prioritizes non-Ancestry photos since we want to upload new content.
 * Falls back to the generic photo, then ancestry as last resort (for re-upload).
 */
export function resolveAncestryUploadPhoto(
  canonicalId: string,
  photosDir = PHOTOS_DIR,
): { path: string; url: string; isFromAncestry: boolean } | null {
  // Priority: familysearch > wikitree > wiki > generic > ancestry (last resort)
  const photo = findLocalPhoto(canonicalId, ['familysearch', 'wikitree', 'wiki', 'generic', 'ancestry'], photosDir);
  if (!photo) return null;
  return {
    path: photo.path,
    url: localPhotoRoute(canonicalId, photo.source, ''),
    isFromAncestry: photo.source === 'ancestry',
  };
}

export interface AncestryUploadComparisonResult {
  differences: FieldDifference[];
  photo: PhotoComparison;
  ancestryData: VitalData;
  localData: VitalData;
}

export const ancestryUploadService = {
  /**
   * Compare local data with Ancestry for upload (vital info + photo)
   */
  async compareForUpload(dbId: string, personId: string): Promise<AncestryUploadComparisonResult> {
    const canonical = await idMappingService.resolveId(personId, 'familysearch') || personId;

    const profile = await getAncestryProfile(canonical);
    if (!profile) {
      throw new Error('Person has no linked Ancestry profile');
    }

    // Get local person data
    const person = await personService.getPerson(dbId, personId);
    if (!person) {
      throw new Error('Person not found in database');
    }

    const localData = {
      name: person.name,
      birthDate: person.birth?.date,
      birthPlace: person.birth?.place,
      deathDate: person.death?.date,
      deathPlace: person.death?.place,
    };

    // Get cached Ancestry data
    const scrapedData = getCachedProviderData('ancestry', profile.externalId)?.scrapedData;
    const ancestryData = scrapedData ? {
      name: scrapedData.name,
      gender: scrapedData.gender,
      birthDate: scrapedData.birth?.date,
      birthPlace: scrapedData.birth?.place,
      deathDate: scrapedData.death?.date,
      deathPlace: scrapedData.death?.place,
    } : {};

    // Calculate differences
    const differences: FieldDifference[] = [];

    // Name comparison
    if (localData.name && !valuesMatch(localData.name, ancestryData.name)) {
      differences.push({
        field: 'name',
        label: 'Name',
        localValue: localData.name,
        fsValue: ancestryData.name || null,
        canUpload: true,
      });
    }

    // Birth date
    if (localData.birthDate && !valuesMatch(localData.birthDate, ancestryData.birthDate, 'date')) {
      differences.push({
        field: 'birthDate',
        label: 'Birth Date',
        localValue: localData.birthDate,
        fsValue: ancestryData.birthDate || null,
        canUpload: true,
      });
    }

    // Birth place
    if (localData.birthPlace && !valuesMatch(localData.birthPlace, ancestryData.birthPlace, 'place')) {
      differences.push({
        field: 'birthPlace',
        label: 'Birth Place',
        localValue: localData.birthPlace,
        fsValue: ancestryData.birthPlace || null,
        canUpload: true,
      });
    }

    // Death date - handle "Living" status
    const localDeathDateNormalized = normalizeComparisonValue(localData.deathDate ?? null) === 'living' ? undefined : localData.deathDate;

    if (localDeathDateNormalized && !valuesMatch(localDeathDateNormalized, ancestryData.deathDate, 'date')) {
      differences.push({
        field: 'deathDate',
        label: 'Death Date',
        localValue: localDeathDateNormalized,
        fsValue: ancestryData.deathDate || null,
        canUpload: true,
      });
    }

    // Death place
    if (localData.deathPlace && !valuesMatch(localData.deathPlace, ancestryData.deathPlace, 'place')) {
      differences.push({
        field: 'deathPlace',
        label: 'Death Place',
        localValue: localData.deathPlace,
        fsValue: ancestryData.deathPlace || null,
        canUpload: true,
      });
    }

    // Photo comparison
    const localPhoto = resolveAncestryUploadPhoto(canonical);
    const ancestryPhoto = findLocalPhoto(canonical, ['ancestry'], PHOTOS_DIR);
    const photoDiffers = localPhoto !== null && !localPhoto.isFromAncestry &&
      (!ancestryPhoto || !await photoMatches(localPhoto.path, ancestryPhoto.path));

    return {
      differences,
      photo: {
        localPhotoUrl: localPhoto?.url || null,
        localPhotoPath: localPhoto?.path || null,
        fsHasPhoto: ancestryPhoto !== null,
        photoDiffers,
      },
      ancestryData,
      localData,
    };
  },

  /**
   * Upload selected fields to Ancestry (vital info + photo)
   */
  async uploadToAncestry(
    dbId: string,
    personId: string,
    fields: string[]
  ): Promise<UploadResult> {
    const result: UploadResult = {
      success: false,
      uploaded: [],
      errors: [],
    };

    if (fields.length === 0) return result;

    const canonical = await idMappingService.resolveId(personId, 'familysearch') || personId;
    const profile = await getAncestryProfile(canonical);
    if (!profile) {
      result.errors.push({ field: '*', error: 'Person has no linked Ancestry profile' });
      return result;
    }

    // Get comparison data for local values
    const comparison = await this.compareForUpload(dbId, personId);

    // Ensure browser is connected
    if (!browserService.isConnected()) {
      const connected = await browserService.connect().catch(() => null);
      if (!connected) {
        result.errors.push({ field: '*', error: 'Browser not connected' });
        return result;
      }
    }

    // Navigate to the person's facts page
    const factsUrl = `https://www.ancestry.com/family-tree/person/tree/${profile.treeId}/person/${profile.ancestryPersonId}/facts`;
    logger.browser('ancestry-upload', `Navigating to facts page: ${factsUrl}`);
    const page = await browserService.createPage(factsUrl);
    try {
      await page.waitForTimeout(3000);

      // Handle login if redirected
      const loggedIn = await this.handleLoginIfNeeded(page, factsUrl);
      if (loggedIn === false) {
        result.errors.push({ field: '*', error: 'Not logged in to Ancestry. Please log in via the browser or save credentials.' });
        return result;
      }

      // Separate photo from vital info fields
      const vitalFields = fields.filter(f => f !== 'photo');
      const hasPhoto = fields.includes('photo');

      // Upload vital info fields via Quick Edit
      if (vitalFields.length > 0) {
        const vitalResult = await this.uploadVitalInfo(
          page,
          profile.treeId,
          profile.ancestryPersonId,
          vitalFields,
          comparison.localData
        ).catch(err => ({ success: false, uploaded: [], errors: [{ field: '*', error: err.message }] }));

        result.uploaded.push(...vitalResult.uploaded);
        result.errors.push(...vitalResult.errors);
        if (vitalResult.uploaded.length > 0) {
          try {
            cacheUploadedVitalData(canonical, profile, vitalResult.uploaded, comparison.localData);
          } catch (err) {
            logger.error('ancestry-upload', `Could not update comparison cache: ${err}`);
            result.errors.push({ field: '*', error: 'Ancestry saved the changes, but the local comparison could not be updated.' });
          }
        }
      }

      // Upload photo if requested
      if (hasPhoto) {
        const localPhoto = resolveAncestryUploadPhoto(canonical);
        if (!localPhoto) {
          result.errors.push({ field: 'photo', error: 'No local photo found' });
        } else {
          const photoResult = await this.uploadPhoto(
            page,
            profile.treeId,
            profile.ancestryPersonId,
            localPhoto.path
          ).catch(err => ({ success: false, error: err.message }));

          if (photoResult.success) {
            result.uploaded.push('photo');
            if (!localPhoto.isFromAncestry) {
              try {
                cacheUploadedPhoto(canonical, localPhoto.path);
              } catch (err) {
                logger.error('ancestry-upload', `Could not cache the uploaded photo: ${err}`);
                result.errors.push({ field: 'photo', error: 'Ancestry received the photo, but the local copy could not be saved.' });
              }
            }
          } else {
            result.errors.push({ field: 'photo', error: photoResult.error || 'Unknown error' });
          }
        }
      }
    } finally {
      await page.close()?.catch(() => {});
    }

    result.success = result.errors.length === 0 && result.uploaded.length > 0;
    return result;
  },

  /**
   * Upload vital info (name, birth date/place, death date/place) via Quick Edit sidebar
   */
  async uploadVitalInfo(
    page: Page,
    treeId: string,
    ancestryPersonId: string,
    fields: string[],
    localData: VitalData
  ): Promise<{ success: boolean; uploaded: string[]; errors: Array<{ field: string; error: string }> }> {
    const uploaded: string[] = [];
    const errors: Array<{ field: string; error: string }> = [];

    // Ensure we're on the facts page
    const factsUrl = `https://www.ancestry.com/family-tree/person/tree/${treeId}/person/${ancestryPersonId}/facts`;
    const currentUrl = page.url();
    if (!currentUrl.includes(`/person/${ancestryPersonId}/facts`)) {
      await page.goto(factsUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(3000);
    }

    logger.browser('ancestry-upload', 'Opening Quick Edit sidebar...');

    // Step 1: Click the Edit button to open the menu
    const editButton = await page.$('#editToolsButton, button.editToolsButton');
    if (!editButton) {
      return { success: false, uploaded: [], errors: [{ field: '*', error: 'Could not find Edit button on page' }] };
    }

    await editButton.click();
    await page.waitForTimeout(1000);

    // Step 2: Click "Quick edit" in the dropdown menu
    const quickEditButton = await page.$('#quickEdit, button:has-text("Quick edit")');
    if (!quickEditButton) {
      return { success: false, uploaded: [], errors: [{ field: '*', error: 'Could not find Quick Edit button in menu' }] };
    }

    await quickEditButton.click();
    await page.waitForTimeout(2000);

    // Step 3: Wait for the sidebar to appear
    const sidebar = await page.waitForSelector('.sidebarContents, .addPersonSidebar, #addPerson', { timeout: 5000 }).catch(() => null);
    if (!sidebar) {
      return { success: false, uploaded: [], errors: [{ field: '*', error: 'Quick Edit sidebar did not appear' }] };
    }

    logger.browser('ancestry-upload', 'Quick Edit sidebar opened, filling fields...');

    // Step 4: Fill in the requested fields
    for (const field of fields) {
      const fieldResult = await this.fillQuickEditField(page, field, localData).catch(err => ({
        success: false,
        error: err.message,
      }));

      if (fieldResult.success) {
        uploaded.push(field);
      } else {
        errors.push({ field, error: fieldResult.error || 'Unknown error' });
      }
    }

    // Step 5: Click Save button
    if (uploaded.length > 0) {
      const saveButton = await page.$('#saveAddNew, button:has-text("Save")');
      if (saveButton) {
        logger.browser('ancestry-upload', 'Clicking Save button...');
        await saveButton.click();
        await page.waitForTimeout(3000);

        // Check for errors after save
        const errorMessage = await page.$('.errorMessage:not(.hideVisually), .error-message');
        if (errorMessage) {
          const errorText = await errorMessage.textContent();
          if (errorText?.trim()) {
            errors.push({ field: '*', error: `Save failed: ${errorText}` });
            uploaded.length = 0;
          }
        }
      } else {
        errors.push({ field: '*', error: 'Could not find Save button' });
        uploaded.length = 0;
      }
    }

    return {
      success: errors.length === 0 && uploaded.length > 0,
      uploaded,
      errors,
    };
  },

  /**
   * Fill a single field in the Quick Edit sidebar
   */
  async fillQuickEditField(
    page: Page,
    field: string,
    localData: VitalData
  ): Promise<{ success: boolean; error?: string }> {
    let inputSelector: string;
    let value: string | undefined;

    switch (field) {
      case 'name': {
        const fnameInput = await page.$('#fname');
        const lnameInput = await page.$('#lname');

        if (!fnameInput || !lnameInput) {
          return { success: false, error: 'Could not find name input fields' };
        }

        const name = (localData.name ?? '').trim().replace(/\s+/g, ' ');
        const currentSurname = (await lnameInput.inputValue()).trim().replace(/\s+/g, ' ').toLowerCase();
        const nameParts = name.split(' ');
        const givenNameWordCount = nameParts.length - currentSurname.split(' ').length;
        let splitAt: number;

        if (currentSurname && name.toLowerCase().endsWith(` ${currentSurname}`)) {
          splitAt = nameParts.slice(0, givenNameWordCount).join(' ').length;
        } else if (nameParts.length === 2 && name.toLowerCase() !== currentSurname &&
                   !/^(jr|sr|ii|iii|iv)\.?$/i.test(nameParts[1])) {
          splitAt = nameParts[0].length;
        } else {
          return { success: false, error: 'Cannot tell which part is the last name. Change the name on Ancestry.' };
        }

        await fnameInput.fill(name.slice(0, splitAt));
        await lnameInput.fill(name.slice(splitAt + 1));
        logger.browser('ancestry-upload', 'Filled name fields');
        return { success: true };
      }

      case 'birthDate':
        inputSelector = '#bdate';
        value = localData.birthDate;
        break;

      case 'birthPlace':
        inputSelector = '#bplace';
        value = localData.birthPlace;
        break;

      case 'deathDate':
        // Note: Quick Edit may not have death fields if person is marked as Living
        // We'll need to handle the status radio buttons
        inputSelector = '#ddate';
        value = localData.deathDate;

        // If setting a death date, ensure "Deceased" is selected
        if (value) {
          const deceasedRadio = await page.$('#deceasedRadio');
          if (deceasedRadio) {
            await deceasedRadio.click();
            await page.waitForTimeout(500);
          }
        }
        break;

      case 'deathPlace':
        inputSelector = '#dplace';
        value = localData.deathPlace;

        // If setting a death place, ensure "Deceased" is selected
        if (value) {
          const deceasedRadio = await page.$('#deceasedRadio');
          if (deceasedRadio) {
            await deceasedRadio.click();
            await page.waitForTimeout(500);
          }
        }
        break;

      default:
        return { success: false, error: `Unknown field: ${field}` };
    }

    if (!value) {
      return { success: false, error: `No local value for ${field}` };
    }

    const input = await page.$(inputSelector);
    if (!input) {
      // Try alternate selector (different Ancestry UI versions)
      const altSelector = `input[name="${field.replace('Date', 'date').replace('Place', 'place')}"]`;
      const altInput = await page.$(altSelector);
      if (!altInput) {
        return { success: false, error: `Could not find input for ${field}` };
      }
      await altInput.fill(value);
    } else {
      await input.fill(value);
    }

    logger.browser('ancestry-upload', `Filled ${field}`);
    return { success: true };
  },

  /**
   * Detect Ancestry login page and auto-login using stored credentials.
   * Returns true if login succeeded, false if login failed, null if already logged in.
   * Closes the page and throws if the user has not enabled auto-login.
   */
  async handleLoginIfNeeded(page: Page, returnUrl: string): Promise<boolean | null> {
    let currentUrl = page.url();
    if (!currentUrl.includes('/signin') && !currentUrl.includes('/login') && !currentUrl.includes('/account/signin')) {
      return null; // Already logged in
    }

    const autoLoginError = providerService.getAutoLoginError('ancestry');
    if (autoLoginError) {
      await page.close();
      throw new Error(autoLoginError);
    }

    logger.auth('ancestry-upload', 'Login page detected, attempting auto-login...');

    const credentials = credentialsService.getCredentials('ancestry');
    if (!credentials?.password) {
      logger.error('ancestry-upload', 'No saved Ancestry credentials');
      return false;
    }

    const username = credentials.email || credentials.username || '';
    const scraper = getScraper('ancestry');
    const loginSuccess = await scraper.performLogin(page, username, credentials.password).catch(err => {
      logger.error('ancestry-upload', `Auto-login failed: ${err.message}`);
      return false;
    });

    if (!loginSuccess) {
      logger.error('ancestry-upload', 'Auto-login failed');
      return false;
    }

    logger.ok('ancestry-upload', 'Auto-login successful, navigating back to gallery...');
    await page.goto(returnUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    currentUrl = page.url();
    if (currentUrl.includes('/signin') || currentUrl.includes('/login')) {
      logger.error('ancestry-upload', 'Still on login page after auto-login (may need 2FA)');
      return false;
    }

    return true;
  },

  /**
   * Upload photo to Ancestry via the gallery page
   */
  async uploadPhoto(
    page: Page,
    treeId: string,
    ancestryPersonId: string,
    photoPath: string
  ): Promise<{ success: boolean; error?: string }> {
    // Ensure we're on the gallery page
    const galleryUrl = `https://www.ancestry.com/family-tree/person/tree/${treeId}/person/${ancestryPersonId}/gallery`;
    const currentUrl = page.url();
    if (!currentUrl.includes('/gallery')) {
      await page.goto(galleryUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(3000);
    }

    logger.photo('ancestry-upload', `Uploading photo: ${photoPath}`);

    // Step 1: Click "Add" or "Add Media" button to open upload dialog
    const addButton = await page.$(
      'button:has-text("Add"), ' +
      'button:has-text("Add Media"), ' +
      'button:has-text("Upload"), ' +
      '[data-test="add-media-button"], ' +
      '[data-testid="add-media-button"]'
    );

    if (!addButton) {
      return { success: false, error: 'Could not find Add/Upload button on gallery page' };
    }

    logger.browser('ancestry-upload', 'Clicking Add button...');
    await addButton.click();
    await page.waitForTimeout(2000);

    // Step 2: Set the file on the file input
    const fileInput = await page.$('input[type="file"]');
    if (!fileInput) {
      return { success: false, error: 'Could not find file input for photo upload' };
    }

    logger.photo('ancestry-upload', `Setting file input: ${photoPath}`);
    await fileInput.setInputFiles(photoPath);
    await page.waitForTimeout(5000);

    // Step 3: Click Upload/Save/Done button if a confirmation dialog appears
    const confirmButton = await page.$(
      'button:has-text("Upload"), ' +
      'button:has-text("Save"), ' +
      'button:has-text("Done"), ' +
      'button:has-text("Confirm"), ' +
      '[data-test="upload-button"], ' +
      '[data-testid="upload-button"]'
    );

    if (confirmButton) {
      logger.browser('ancestry-upload', 'Clicking confirm button...');
      await confirmButton.click();
      await page.waitForTimeout(5000);
    }

    // Step 4: Check for errors
    const errorEl = await page.$('.error-message, .errorMessage, [data-test="error-message"], [role="alert"]:not(:empty)');
    if (errorEl) {
      const errorText = await errorEl.textContent();
      if (errorText && !errorText.toLowerCase().includes('success')) {
        return { success: false, error: errorText };
      }
    }

    logger.ok('ancestry-upload', 'Photo uploaded successfully to Ancestry');
    return { success: true };
  },
};
