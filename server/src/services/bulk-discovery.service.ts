/**
 * Bulk Discovery Service
 *
 * Orchestrates database-wide parent ID discovery across all persons
 * that have provider coverage gaps. Uses SSE-compatible async generator
 * for real-time progress. Supports cancellation.
 */

import { setTimeout as delayWithSignal } from 'node:timers/promises';
import type { BuiltInProvider, BulkDiscoveryProgress } from '@fsf/shared';
import { integrityService } from './integrity.service.ts';
import { parentDiscoveryService } from './parent-discovery.service.ts';
import { providerService } from './provider.service.ts';
import { logger } from '../lib/logger.ts';
import { createOperationTracker } from '../utils/operationTracker.ts';

const tracker = createOperationTracker('bulk-discover');

/**
 * Discover missing provider links for all persons in a database.
 * Yields BulkDiscoveryProgress events for SSE streaming.
 */
async function* discoverAllMissingLinks(
  dbId: string,
  provider: BuiltInProvider,
  signal?: AbortSignal,
): AsyncGenerator<BulkDiscoveryProgress> {
  const operationId = tracker.generateId();
  const cancelSignal = tracker.start(operationId);
  const combinedSignal = signal ? AbortSignal.any([signal, cancelSignal]) : cancelSignal;
  let current = 0;
  let total = 0;
  let discovered = 0;
  let skipped = 0;
  let errors = 0;
  try {
    logger.start('bulk-discover', `Starting bulk discovery for ${provider} in db ${dbId}`);

    combinedSignal.throwIfAborted();
    yield {
      type: 'started',
      operationId,
      provider,
      current: 0,
      total: 0,
      discovered: 0,
      skipped: 0,
      errors: 0,
      message: 'Analyzing parent linkage gaps...',
    };

    // Pre-flight: ensure authenticated with provider
    combinedSignal.throwIfAborted();
    const authResult = await providerService.ensureAuthenticated(provider);
    if (!authResult.authenticated) {
      logger.error('bulk-discover', `Auth pre-flight failed for ${provider}: ${authResult.error}`);
      combinedSignal.throwIfAborted();
      yield {
        type: 'error',
        operationId,
        provider,
        current: 0,
        total: 0,
        discovered: 0,
        skipped: 0,
        errors: 1,
        message: authResult.error || `Not authenticated with ${provider}`,
      };
      return;
    }

    // Get all parent linkage gaps for this provider
    const gaps = await integrityService.getParentLinkageGaps(dbId, provider);

    // Deduplicate by childId - one scrape discovers both parents
    const uniqueChildIds = [...new Set(gaps.map(g => g.childId))];
    total = uniqueChildIds.length;

    logger.data('bulk-discover', `Found ${total} unique children needing parent discovery for ${provider}`);

    if (total === 0) {
      combinedSignal.throwIfAborted();
      yield {
        type: 'completed',
        operationId,
        provider,
        current: 0,
        total: 0,
        discovered: 0,
        skipped: 0,
        errors: 0,
        message: 'No parent linkage gaps found.',
      };
      return;
    }

    const delays = providerService.getConfig(provider).rateLimit;
    const nameMismatches: NonNullable<BulkDiscoveryProgress['nameMismatches']> = [];

    for (const childId of uniqueChildIds) {
      // Check cancellation
      if (tracker.isCancelled(operationId)) {
        logger.warn('bulk-discover', `Operation ${operationId} cancelled at ${current}/${total}`);
          signal?.throwIfAborted();
          yield {
          type: 'cancelled',
          operationId,
          provider,
          current,
          total,
          discovered,
          skipped,
          errors,
          message: `Cancelled after processing ${current} of ${total} persons.`,
        };
        return;
      }

      current++;

      // Find the child's name from the gaps
      const gap = gaps.find(g => g.childId === childId);
      const childName = gap?.childName || childId;

      combinedSignal.throwIfAborted();
      yield {
        type: 'progress',
        operationId,
        provider,
        current,
        total,
        discovered,
        skipped,
        errors,
        currentPerson: childName,
        message: `Discovering parents for ${childName} (${current}/${total})`,
      };

      // Discover parent IDs for this child
      combinedSignal.throwIfAborted();
      const result = await parentDiscoveryService.discoverParentIds(dbId, childId, provider, combinedSignal)
        .catch(err => ({
          personId: childId,
          provider,
          discovered: [],
          skipped: [],
          error: err.message,
        }));
      combinedSignal.throwIfAborted();

      if (result.error && result.discovered.length === 0) {
        errors++;
        logger.error('bulk-discover', `Error discovering parents for ${childId}`);
      } else {
        discovered += result.discovered.length;
        skipped += result.skipped.length;
        for (const skippedParent of result.skipped) {
          if (skippedParent.reason !== 'name_mismatch_below_threshold' || !skippedParent.localName || !skippedParent.providerName) continue;
          nameMismatches.push({
            childId,
            childName,
            parentId: skippedParent.parentId,
            localName: skippedParent.localName,
            providerName: skippedParent.providerName,
          });
        }
      }

      // Rate limiting between requests
      if (current < total) {
        const delay = delays.minDelayMs + Math.random() * (delays.maxDelayMs - delays.minDelayMs);
        combinedSignal.throwIfAborted();
        await delayWithSignal(delay, undefined, { signal: combinedSignal });
      }
    }

    logger.done('bulk-discover', `Bulk discovery complete: ${discovered} linked, ${skipped} skipped, ${errors} errors out of ${total} persons`);

    combinedSignal.throwIfAborted();
    yield {
      type: 'completed',
      operationId,
      provider,
      current: total,
      total,
      discovered,
      skipped,
      errors,
      nameMismatches,
      message: `Discovery complete. ${discovered} parent links discovered, ${skipped} skipped, ${errors} errors.`,
    };
  } catch (error) {
    if (tracker.isCancelled(operationId) && !signal?.aborted) {
      logger.warn('bulk-discover', `Operation ${operationId} cancelled at ${current}/${total}`);
      yield {
        type: 'cancelled',
        operationId,
        provider,
        current,
        total,
        discovered,
        skipped,
        errors,
        message: `Cancelled after processing ${current} of ${total} persons.`,
      };
      return;
    }
    throw error;
  } finally {
    if (tracker.getActiveId() === operationId) {
      tracker.finish();
    }
  }
}

export const bulkDiscoveryService = {
  discoverAllMissingLinks,
  requestCancel: () => {
    const result = tracker.requestCancel();
    if (result) logger.warn('bulk-discover', `Cancellation requested for ${tracker.getActiveId()}`);
    return result;
  },
  isRunning: () => tracker.isRunning(),
  getActiveOperationId: () => tracker.getActiveId(),
};
