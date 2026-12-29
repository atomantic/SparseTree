/**
 * Ancestry Free Hints Automation Service
 *
 * Automates the processing of free hints on Ancestry.com.
 * Supports both single-person hint processing and batch processing via BFS traversal.
 */

import { setTimeout as delayWithSignal } from 'node:timers/promises';
import type { Page } from 'playwright';
import type { AncestryHintResult } from '@fsf/shared';
import { browserService } from './browser.service.js';
import { augmentationService } from './augmentation.service.js';
import { parseAncestryUrl } from './platform-linking.service.js';
import { providerService } from './provider.service.js';
import { logger } from '../lib/logger.js';


// Resilient multi-selector approach for Ancestry hint processing
const HINTS_SELECTORS = {
  // Hint cards on the hints page
  hintCard: '[data-testid="hint-card"], .hintCard, [class*="hint-card"], .recordHint, [data-testid="record-hint"], .hint-record-card',
  // The Review button on a hint card
  reviewButton: 'button:has-text("Review"), [data-testid="review-hint-button"], a:has-text("Review")',
  // "Yes" button to save the hint
  saveYesButton: 'button:has-text("Yes"), [data-testid="save-yes-button"]',
  // Checkboxes for adding related people (more specific - only in person/relationship sections)
  addRelatedCheckbox: '[data-testid="add-person-checkbox"]:not(:checked), .addPersonCheckbox:not(:checked), [class*="person-checkbox"]:not(:checked)',
  // Save to tree button - more specific to avoid matching other save buttons
  saveToTreeButton: 'button:has-text("Save to tree"), button:has-text("Save to Tree"), [data-testid="save-to-tree-button"]',
  // Fallback save button if specific one not found
  saveButtonFallback: "button:has-text(\"Save\"):not(:has-text(\"Don't\"))",
  // Indicator that there are no hints
  noHintsIndicator: ':has-text("No hints"), :has-text("no free hints"), :has-text("No record hints")',
  // Free hints filter might already be applied, check for "Free" indicator
  freeHintBadge: '.free-badge, [data-testid="free-hint"], :has-text("Free")',
  // Loading indicator
  loadingIndicator: '.loading, [data-testid="loading"], .spinner',
  // Modal/dialog container
  modalContainer: '[role="dialog"], .modal, [data-testid="hint-modal"]',
};

/**
 * Wait for hints page to fully load
 */
async function waitForHintsPageLoad(page: Page, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await (signal ? delayWithSignal(2000, undefined, { signal }) : page.waitForTimeout(2000));

  // Wait for loading to finish
  signal?.throwIfAborted();
  const loadingEl = await page.$(HINTS_SELECTORS.loadingIndicator).catch(() => null);
  if (loadingEl) {
    signal?.throwIfAborted();
    await page.waitForSelector(HINTS_SELECTORS.loadingIndicator, { state: 'hidden', timeout: 10000 }).catch(() => null);
  }

  signal?.throwIfAborted();
  await (signal ? delayWithSignal(1000, undefined, { signal }) : page.waitForTimeout(1000));
}

/**
 * Check if we're on a login/auth page
 */
function isAuthPage(url: string): boolean {
  return url.includes('/account/signin') || url.includes('/login') || url.includes('/auth/');
}

function actionableHintCards(page: Page) {
  return page.locator(HINTS_SELECTORS.hintCard).filter({
    has: page.locator(HINTS_SELECTORS.reviewButton).filter({ visible: true }),
  });
}

/**
 * Process a single hint - review and save it
 */
async function processHint(page: Page, hintIndex: number, signal?: AbortSignal): Promise<{ processed: boolean; error?: string }> {
  logger.browser('ancestry-hints', `Processing hint ${hintIndex + 1}...`);

  // Find and click the Review button on the hint card
  signal?.throwIfAborted();
  const reviewButton = actionableHintCards(page).nth(hintIndex).locator(HINTS_SELECTORS.reviewButton).filter({ visible: true }).first();
  if (!(await reviewButton.isVisible())) {
    return { processed: false, error: 'Hint card not found' };
  }

  // Click the Review button
  signal?.throwIfAborted();
  await reviewButton.click();
  signal?.throwIfAborted();
  await (signal ? delayWithSignal(2000, undefined, { signal }) : page.waitForTimeout(2000));

  // Wait for the review modal/page to load
  signal?.throwIfAborted();
  await page.waitForSelector(HINTS_SELECTORS.modalContainer, { timeout: 10000 }).catch(() => null);
  signal?.throwIfAborted();
  await (signal ? delayWithSignal(1500, undefined, { signal }) : page.waitForTimeout(1500));

  // Look for "Yes" button to save the information
  signal?.throwIfAborted();
  const yesButton = await page.$(HINTS_SELECTORS.saveYesButton).catch(() => null);
  if (yesButton) {
    signal?.throwIfAborted();
    const isVisible = await yesButton.isVisible().catch(() => false);
    if (isVisible) {
      signal?.throwIfAborted();
      await yesButton.click();
      signal?.throwIfAborted();
      await (signal ? delayWithSignal(1500, undefined, { signal }) : page.waitForTimeout(1500));
    }
  }

  // Try to check "Add" checkboxes for related people (if any exist)
  // Only check visible checkboxes with specific selectors to avoid scroll loops
  signal?.throwIfAborted();
  const checkboxes = await page.$$(HINTS_SELECTORS.addRelatedCheckbox);
  if (checkboxes.length > 0 && checkboxes.length < 10) {
    // Only process if we have a reasonable number (avoid infinite lists)
    logger.browser('ancestry-hints', `Found ${checkboxes.length} related person checkboxes`);
    for (const checkbox of checkboxes) {
      signal?.throwIfAborted();
      const isVisible = await checkbox.isVisible().catch(() => false);
      signal?.throwIfAborted();
      const box = await checkbox.boundingBox().catch(() => null);
      // Only click if visible and has actual size (not hidden)
      if (isVisible && box && box.width > 0 && box.height > 0) {
        signal?.throwIfAborted();
        await checkbox.click().catch(() => null);
        signal?.throwIfAborted();
        await (signal ? delayWithSignal(300, undefined, { signal }) : page.waitForTimeout(300));
      }
    }
  } else if (checkboxes.length >= 10) {
    logger.warn('ancestry-hints', `Too many checkboxes (${checkboxes.length}), skipping to avoid loops`);
  }

  // Click "Save to tree" button - try specific selector first, then fallback
  signal?.throwIfAborted();
  let saveButton = page.locator(HINTS_SELECTORS.saveToTreeButton).filter({ visible: true }).first();
  if (!(await saveButton.isVisible())) {
    signal?.throwIfAborted();
    saveButton = page.locator(HINTS_SELECTORS.saveButtonFallback).filter({ visible: true }).first();
    if (!(await saveButton.isVisible())) {
      return { processed: false, error: 'Save button not found' };
    }
  }

  logger.browser('ancestry-hints', 'Clicking Save to tree button');
  signal?.throwIfAborted();
  await saveButton.click();
  signal?.throwIfAborted();

  const confirmed = await page.waitForSelector(HINTS_SELECTORS.modalContainer, { state: 'hidden', timeout: 10000 })
    .then(() => true, () => false);
  signal?.throwIfAborted();
  if (!confirmed) {
    return { processed: false, error: 'Ancestry did not confirm the save' };
  }

  logger.ok('ancestry-hints', `Hint ${hintIndex + 1} processed successfully`);
  return { processed: true };
}

/**
 * Process all free hints for a single person.
 * Returns the result with counts.
 */
async function processPersonHints(
  personId: string,
  signal?: AbortSignal,
  { sessionChecked = false }: { sessionChecked?: boolean } = {},
): Promise<AncestryHintResult> {
  // Get augmentation to find Ancestry URL
  const augmentation = await augmentationService.getAugmentation(personId);
  const ancestryPlatform = augmentation?.platforms?.find(p => p.platform === 'ancestry');

  if (!ancestryPlatform?.url) {
    return {
      personId,
      treeId: '',
      hintsFound: 0,
      hintsProcessed: 0,
      hintsSkipped: 0,
      errors: ['Person not linked to Ancestry'],
    };
  }

  // Parse the Ancestry URL to get treeId and personId
  const parsed = parseAncestryUrl(ancestryPlatform.url);
  if (!parsed) {
    return {
      personId,
      treeId: '',
      hintsFound: 0,
      hintsProcessed: 0,
      hintsSkipped: 0,
      errors: ['Invalid Ancestry URL format'],
    };
  }

  const { treeId, ancestryPersonId } = parsed;
  const result: AncestryHintResult = {
    personId,
    treeId,
    hintsFound: 0,
    hintsProcessed: 0,
    hintsSkipped: 0,
    errors: [],
  };

  // Verify browser connection
  signal?.throwIfAborted();
  const isConnected = await browserService.verifyAndReconnect();
  if (!isConnected) {
    result.errors.push('Browser not connected');
    return result;
  }

  // Bulk updates own the session check so a failed login stops the run.
  if (!sessionChecked) {
    signal?.throwIfAborted();
    const authResult = await providerService.ensureAuthenticated('ancestry');
    if (!authResult.authenticated) {
      result.errors.push(authResult.error || 'Not authenticated with Ancestry');
      return result;
    }
  }

  // Navigate to the hints page with free hints filter
  const hintsUrl = `https://www.ancestry.com/family-tree/person/tree/${treeId}/person/${ancestryPersonId}/hints?usePUBJs=true&Hints.hintStatus=Free`;

  logger.browser('ancestry-hints', `Navigating to hints page: ${hintsUrl}`);

  signal?.throwIfAborted();
  const page = await browserService.getWorkerPage(hintsUrl);
  signal?.throwIfAborted();
  await waitForHintsPageLoad(page, signal);

  // Check if redirected to login
  if (isAuthPage(page.url())) {
    result.errors.push('Authentication required - please log in to Ancestry');
    return result;
  }

  // Check for "no hints" indicator first
  signal?.throwIfAborted();
  const noHintsEl = await page.$(HINTS_SELECTORS.noHintsIndicator).catch(() => null);
  if (noHintsEl) {
    signal?.throwIfAborted();
    const isVisible = await noHintsEl.isVisible().catch(() => false);
    if (isVisible) {
      logger.skip('ancestry-hints', `No free hints indicator found for person ${personId}`);
      return result;
    }
  }

  // Count hint cards that have a Review button (actual actionable hints)
  signal?.throwIfAborted();
  result.hintsFound = await actionableHintCards(page).count();

  logger.data('ancestry-hints', `Found ${result.hintsFound} actionable free hints for person ${personId}`);

  if (result.hintsFound === 0) {
    logger.skip('ancestry-hints', `No free hints available for person ${personId}`);
    return result;
  }

  // Process each hint
  const delays = providerService.getConfig('ancestry').rateLimit;
  let consecutiveFailures = 0;
  const maxConsecutiveFailures = 3;

  for (let i = 0; i < result.hintsFound; i++) {
    signal?.throwIfAborted();
    // Saved cards leave the list. Failed cards stay ahead of the next untried card.
    const hintResult = await processHint(page, result.hintsSkipped, signal);

    if (hintResult.processed) {
      result.hintsProcessed++;
      consecutiveFailures = 0;
    } else {
      result.hintsSkipped++;
      consecutiveFailures++;
      if (hintResult.error) {
        result.errors.push(`Hint ${i + 1}: ${hintResult.error}`);
      }

      // Break out if too many consecutive failures (probably no more hints)
      if (consecutiveFailures >= maxConsecutiveFailures) {
        logger.warn('ancestry-hints', `Stopping after ${maxConsecutiveFailures} consecutive failures`);
        break;
      }
    }

    // Rate limiting between hints
    if (i < result.hintsFound - 1) {
      const delay = delays.minDelayMs + Math.random() * (delays.maxDelayMs - delays.minDelayMs);
      signal?.throwIfAborted();
      await (signal ? delayWithSignal(delay, undefined, { signal }) : page.waitForTimeout(delay));

      // Re-navigate to hints page to get fresh list after processing
      signal?.throwIfAborted();
      await page.goto(hintsUrl, { waitUntil: 'domcontentloaded' });
      signal?.throwIfAborted();
      await waitForHintsPageLoad(page, signal);

      // Re-check if there are still hints available
      signal?.throwIfAborted();
      if (await actionableHintCards(page).count() <= result.hintsSkipped) {
        logger.data('ancestry-hints', `No more hints remaining after processing ${i + 1}`);
        break;
      }
    }
  }

  logger.done('ancestry-hints', `Processed ${result.hintsProcessed}/${result.hintsFound} hints for person ${personId}`);
  return result;
}

export const ancestryHintsService = {
  processPersonHints,
};
