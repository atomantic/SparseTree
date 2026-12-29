/**
 * FamilySearch Redirect/Merge Handler Service
 *
 * Handles detection and resolution of FamilySearch person records that have been
 * deleted or merged. When a person is merged on FamilySearch, the old ID redirects
 * to the surviving person's ID. This service:
 *
 * 1. Detects redirects after browser navigation
 * 2. Extracts the new/surviving FamilySearch ID from the final URL
 * 3. Updates the external_identity mapping to point to the new ID
 * 4. Keeps the old ID available for historical lookups
 *
 * This is a DRY handler used by both photo scraping and profile sync.
 */

import type { Page } from 'playwright';
import { postgresService } from '../db/postgres.service.ts';
import { lockPostgresRebuild } from '../lib/postgres-writer.ts';
import { idMappingService, type IdentityTransaction } from './id-mapping.service.ts';
import { logger } from '../lib/logger.ts';

export interface RedirectInfo {
  /** Whether a redirect was detected */
  wasRedirected: boolean;
  /** The original FamilySearch ID that was requested */
  originalFsId: string;
  /** The new/surviving FamilySearch ID after redirect (undefined if no redirect) */
  newFsId?: string;
  /** The canonical ULID for this person */
  canonicalId: string;
  /** Whether this is a deleted/merged person based on page content */
  isDeleted?: boolean;
  /** The surviving person's name (if detected from page) */
  survivingPersonName?: string;
  /** Error message if detection failed */
  error?: string;
}

/**
 * Extract FamilySearch ID from a URL
 * Handles various URL formats:
 * - https://www.familysearch.org/tree/person/details/XXXX-XXX
 * - https://www.familysearch.org/tree/person/XXXX-XXX
 */
function extractFsIdFromUrl(url: string): string | null {
  // Match various FamilySearch URL patterns
  const patterns = [
    /\/tree\/person\/details\/([A-Z0-9-]+)/i,
    /\/tree\/person\/([A-Z0-9-]+)/i,
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) {
      return match[1];
    }
  }
  return null;
}

/**
 * Check if the current page shows a deleted/merged person notice
 * FamilySearch shows a specific banner when a person has been merged
 */
async function detectDeletedPersonNotice(page: Page): Promise<{
  isDeleted: boolean;
  survivingPersonName?: string;
  survivingPersonId?: string;
}> {
  const result = await page.evaluate(() => {
    // Look for the "Deleted Person" banner that FamilySearch shows
    const deletedBanner = document.querySelector('[data-testid="person-header-banner"]');
    const deletedHeading = Array.from(document.querySelectorAll('h2, h3')).find(
      el => el.textContent?.toLowerCase().includes('deleted person')
    );

    // Also check for text content indicating deletion
    const bodyText = document.body.innerText.toLowerCase();
    const isDeleted = !!deletedBanner ||
      !!deletedHeading ||
      bodyText.includes('this person was deleted by merge') ||
      bodyText.includes('deleted person') ||
      bodyText.includes('surviving person:');

    // Try to extract surviving person info
    let survivingPersonName: string | undefined;
    let survivingPersonId: string | undefined;

    if (isDeleted) {
      // Strategy 1: Find the paragraph containing "Surviving person:" and get the link inside it
      const paragraphs = document.querySelectorAll('p');
      for (const p of paragraphs) {
        if (p.textContent?.toLowerCase().includes('surviving person')) {
          const link = p.querySelector('a[href*="/tree/person/"]');
          if (link) {
            survivingPersonName = link.textContent?.trim();
            const href = link.getAttribute('href');
            if (href) {
              // Match both /tree/person/details/ID and /en/tree/person/details/ID
              const match = href.match(/\/tree\/person\/(?:details\/)?([A-Z0-9-]+)/i);
              if (match) survivingPersonId = match[1];
            }
            break;
          }
        }
      }

      // Strategy 2: Look for any link to /tree/person/details/ that's not the current person
      if (!survivingPersonId) {
        const currentUrl = window.location.href;
        const currentIdMatch = currentUrl.match(/\/tree\/person\/(?:details\/)?([A-Z0-9-]+)/i);
        const currentId = currentIdMatch ? currentIdMatch[1] : null;

        const links = document.querySelectorAll('a[href*="/tree/person/details/"]');
        for (const link of links) {
          const href = link.getAttribute('href');
          if (href) {
            const match = href.match(/\/tree\/person\/(?:details\/)?([A-Z0-9-]+)/i);
            if (match && match[1] !== currentId) {
              survivingPersonId = match[1];
              survivingPersonName = link.textContent?.trim() || survivingPersonName;
              break;
            }
          }
        }
      }

      // Strategy 3: Parse from text pattern "ID numbers: XXX and YYY"
      if (!survivingPersonId) {
        const idMatch = document.body.innerText.match(/ID numbers?:\s*([A-Z0-9-]+)\s+and\s+([A-Z0-9-]+)/i);
        if (idMatch) {
          // The surviving ID is typically the second one, but check which is not the current page
          const currentUrl = window.location.href;
          if (!currentUrl.includes(idMatch[1])) {
            survivingPersonId = idMatch[1];
          } else if (!currentUrl.includes(idMatch[2])) {
            survivingPersonId = idMatch[2];
          }
        }
      }

      // Extract name from text if we still don't have it
      if (!survivingPersonName) {
        const textMatch = document.body.innerText.match(/surviving person:?\s*([^\n]+)/i);
        if (textMatch) {
          survivingPersonName = textMatch[1].trim();
        }
      }
    }

    return { isDeleted, survivingPersonName, survivingPersonId };
  }).catch((err) => {
    logger.error('fs-redirect', `Error in page.evaluate: ${err}`);
    return { isDeleted: false };
  });

  return result;
}

/**
 * Detect if a redirect occurred by comparing requested URL with final URL
 */
function detectRedirect(requestedFsId: string, finalUrl: string): {
  wasRedirected: boolean;
  newFsId?: string;
} {
  const finalFsId = extractFsIdFromUrl(finalUrl);

  // Check if the final URL has a different FamilySearch ID
  if (finalFsId && finalFsId.toUpperCase() !== requestedFsId.toUpperCase()) {
    return {
      wasRedirected: true,
      newFsId: finalFsId,
    };
  }

  return { wasRedirected: false };
}

export class FamilySearchRedirectConflict extends Error {
  constructor(originalFsId: string, newFsId: string) {
    super(`FamilySearch merged ${originalFsId} into ${newFsId}, who is already a separate person in SparseTree. Nothing was changed.`);
  }
}

export async function assertFamilySearchRedirectAvailable(
  canonicalId: string,
  originalFsId: string,
  newFsId: string,
  tx?: IdentityTransaction,
): Promise<void> {
  const owner = await idMappingService.getCanonicalId('familysearch', newFsId, tx);
  if (owner && owner !== canonicalId) throw new FamilySearchRedirectConflict(originalFsId, newFsId);
}

/** Register the survivor and its alias while holding the rebuild lock. */
export async function registerFamilySearchRedirect(
  canonicalId: string,
  originalFsId: string,
  newFsId: string,
  tx: IdentityTransaction,
): Promise<void> {
  await assertFamilySearchRedirectAvailable(canonicalId, originalFsId, newFsId, tx);

  // The conditional upserts also protect against writers outside the rebuild lock.
  const registered = await idMappingService.registerExternalId(canonicalId, 'familysearch', newFsId, {
    url: `https://www.familysearch.org/tree/person/details/${newFsId}`,
    confidence: 1.0,
    preserveOwner: true,
  }, tx);
  if (!registered) throw new FamilySearchRedirectConflict(originalFsId, newFsId);

  const retained = await idMappingService.registerExternalId(canonicalId, 'familysearch', originalFsId, {
    url: `https://www.familysearch.org/tree/person/details/${originalFsId}`,
    confidence: 0.5,
    preserveOwner: true,
  }, tx);
  if (!retained) throw new Error(`The local owner of FamilySearch ID ${originalFsId} changed during the merge check.`);
}

/**
 * Main function to check for and handle FamilySearch redirects after browser navigation
 *
 * Call this after navigating to a FamilySearch person page. It will:
 * 1. Check if the final URL differs from the requested URL (redirect detection)
 * 2. Check if the page shows a "deleted person" notice
 * 3. Update ID mappings if a redirect was detected
 *
 * @param page - Playwright page after navigation
 * @param requestedFsId - The FamilySearch ID that was originally requested
 * @param canonicalId - The canonical ULID for this person
 */
export async function checkForRedirect(
  page: Page,
  requestedFsId: string,
  canonicalId: string,
): Promise<RedirectInfo> {
  const finalUrl = page.url();

  // Check for URL-based redirect
  const { wasRedirected, newFsId } = detectRedirect(requestedFsId, finalUrl);

  // Check for deleted person notice on page
  const { isDeleted, survivingPersonName, survivingPersonId } = await detectDeletedPersonNotice(page);

  // Determine the actual new ID (from URL redirect or from page content)
  const actualNewFsId = newFsId || survivingPersonId;

  const result: RedirectInfo = {
    wasRedirected: wasRedirected || isDeleted,
    originalFsId: requestedFsId,
    newFsId: actualNewFsId,
    canonicalId,
    isDeleted,
    survivingPersonName,
  };

  // If we detected a redirect/merge, update the mappings
  if (actualNewFsId && actualNewFsId.toUpperCase() !== requestedFsId.toUpperCase()) {
    await assertFamilySearchRedirectAvailable(canonicalId, requestedFsId, actualNewFsId);
    await postgresService.transaction(async tx => {
      await lockPostgresRebuild(tx);
      await registerFamilySearchRedirect(canonicalId, requestedFsId, actualNewFsId, tx);
    });

    logger.ok('fs-redirect', `Redirect detected and handled: ${requestedFsId} -> ${actualNewFsId}`);
  }

  return result;
}
