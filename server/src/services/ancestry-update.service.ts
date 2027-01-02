/**
 * Ancestry Update Service
 *
 * Orchestrates BFS traversal of ancestors to synchronize with Ancestry.com.
 * Processes free hints and downloads provider data.
 */

import type { AncestryUpdateProgress, AncestryUpdateStatus } from '@fsf/shared';
import { postgresService } from '../db/postgres.service.ts';
import { idMappingService } from './id-mapping.service.ts';
import { augmentationService } from './augmentation.service.ts';
import { parseAncestryUrl } from './platform-linking.service.ts';
import { ancestryHintsService } from './ancestry-hints.service.ts';
import { providerService } from './provider.service.ts';
import { browserService } from './browser.service.ts';
import { multiPlatformComparisonService } from './multi-platform-comparison.service.ts';
import { logger } from '../lib/logger.ts';
import { createOperationTracker } from '../utils/operationTracker.ts';

const tracker = createOperationTracker('ancestry-update');
let activeProgress: AncestryUpdateProgress | null = null;

interface QueuedPerson {
  personId: string;
  personName: string;
  generation: number;
}

interface QueueBuildResult {
  queue: QueuedPerson[];
  maxGeneration: number;
}

/**
 * Build a BFS queue from the local database starting at rootPersonId.
 * Only follows parent_edge table, not external provider data.
 */
async function buildQueueFromDatabase(
  dbId: string,
  rootPersonId: string,
  maxGenerations: number | 'full'
): Promise<QueueBuildResult> {
  const maxGen = maxGenerations === 'full' ? 100 : maxGenerations;
  const visited = new Set<string>();
  const queue: QueuedPerson[] = [];

  // BFS: start with root
  const bfsQueue: Array<{ personId: string; generation: number }> = [
    { personId: rootPersonId, generation: 0 }
  ];

  while (bfsQueue.length > 0) {
    const current = bfsQueue.shift()!;

    if (visited.has(current.personId)) continue;
    if (current.generation > maxGen) continue;

    visited.add(current.personId);

    // Get person name
    const person = await postgresService.queryOne<{ display_name: string }>(
      'SELECT display_name FROM person_effective WHERE person_id = @personId',
      { personId: current.personId }
    );

    if (!person) continue;

    queue.push({
      personId: current.personId,
      personName: person.display_name,
      generation: current.generation,
    });

    // Get parents from parent_edge table
    const parents = await postgresService.queryAll<{ parent_id: string; parent_role: string }>(
      'SELECT parent_id, parent_role FROM parent_edge WHERE child_id = @personId ORDER BY id',
      { personId: current.personId }
    );

    for (const parent of parents) {
      if (!visited.has(parent.parent_id)) {
        bfsQueue.push({
          personId: parent.parent_id,
          generation: current.generation + 1,
        });
      }
    }
  }

  const actualMaxGen = queue.reduce((max, p) => Math.max(max, p.generation), 0);

  return { queue, maxGeneration: actualMaxGen };
}

/**
 * Check if a person has an Ancestry link.
 * Returns the Ancestry URL if linked, null otherwise.
 */
async function getAncestryLink(personId: string): Promise<{ url: string; treeId: string; ancestryPersonId: string } | null> {
  const augmentation = await augmentationService.getAugmentation(personId);
  const ancestryPlatform = augmentation?.platforms?.find(p => p.platform === 'ancestry');

  if (!ancestryPlatform?.url) return null;

  const parsed = parseAncestryUrl(ancestryPlatform.url);
  if (!parsed) return null;

  return {
    url: ancestryPlatform.url,
    treeId: parsed.treeId,
    ancestryPersonId: parsed.ancestryPersonId,
  };
}

/**
 * Get the count of parents in the queue for a person.
 */
async function countParentsInQueue(personId: string, visited: Set<string>): Promise<number> {
  const parents = await postgresService.queryAll<{ parent_id: string }>(
    'SELECT parent_id FROM parent_edge WHERE child_id = @personId ORDER BY id',
    { personId }
  );

  return parents.filter(p => !visited.has(p.parent_id)).length;
}

/**
 * Create a log entry object.
 */
function makeLogEntry(
  level: string,
  emoji: string,
  message: string
): { timestamp: string; level: string; emoji: string; message: string } {
  return {
    timestamp: new Date().toISOString(),
    level,
    emoji,
    message,
  };
}

/**
 * Main update generator - processes persons in BFS order, yielding progress events.
 */
async function* runAncestryUpdate(
  dbId: string,
  rootPersonId: string,
  maxGenerations: number | 'full',
  isTestMode: boolean = false,
  signal?: AbortSignal,
): AsyncGenerator<AncestryUpdateProgress> {
  const operationId = tracker.generateId();
  const cancelSignal = tracker.start(operationId);
  const combinedSignal = signal ? AbortSignal.any([signal, cancelSignal]) : cancelSignal;
  const stats = {
    recordsLinked: 0,
    hintsProcessed: 0,
    dataDownloaded: 0,
    parentsQueued: 0,
    skipped: 0,
    errors: 0,
  };

  // Initial progress state
  const baseProgress: Omit<AncestryUpdateProgress, 'type' | 'message'> = {
    operationId,
    dbId,
    queueSize: 0,
    processedCount: 0,
    currentGeneration: 0,
    maxGenerations,
    stats,
  };

  let currentPerson: QueuedPerson | undefined;
  let personIndex = 0;

  try {
    function report(
      type: AncestryUpdateProgress['type'],
      message: string,
      logEntry: ReturnType<typeof makeLogEntry>,
      extra?: Partial<Pick<AncestryUpdateProgress, 'currentStep' | 'stepMessage' | 'processedCount'>>,
    ): AncestryUpdateProgress {
      activeProgress = {
        ...baseProgress,
        type,
        message,
        logEntry,
        processedCount: personIndex,
        currentGeneration: currentPerson?.generation ?? baseProgress.currentGeneration,
        ...(currentPerson && { currentPerson: { ...currentPerson } }),
        ...extra,
      };
      combinedSignal.throwIfAborted();
      return activeProgress;
    }

    yield report(
      'started',
      'Starting Ancestry update...',
      makeLogEntry('info', '🚀', `Starting update for ${rootPersonId}, depth=${maxGenerations}`),
    );

    logger.start('ancestry-update', `Starting update for root ${rootPersonId}, depth=${maxGenerations}`);

    // Verify browser connection
    combinedSignal.throwIfAborted();
    const isConnected = await browserService.verifyAndReconnect();
    if (!isConnected) {
      combinedSignal.throwIfAborted();
      yield {
        ...baseProgress,
        type: 'error',
        message: 'Browser not connected',
        logEntry: makeLogEntry('error', '❌', 'Browser not connected'),
      };
      return;
    }

    // Check Ancestry authentication
    if (!isTestMode) {
      combinedSignal.throwIfAborted();
      const authResult = await providerService.ensureAuthenticated('ancestry');
      combinedSignal.throwIfAborted();
      if (!authResult.authenticated) {
        stats.errors++;
        const message = authResult.error || 'Not authenticated with Ancestry';
        yield {
          ...baseProgress,
          type: 'error',
          message,
          logEntry: makeLogEntry('error', '❌', message),
        };
        return;
      }
    }

    // Build the queue from local database
    const { queue, maxGeneration } = await buildQueueFromDatabase(dbId, rootPersonId, maxGenerations);

    if (queue.length === 0) {
      combinedSignal.throwIfAborted();
      yield {
        ...baseProgress,
        type: 'error',
        message: 'No persons found in queue',
        logEntry: makeLogEntry('error', '❌', 'No persons found in database'),
      };
      return;
    }

    baseProgress.queueSize = queue.length;
    baseProgress.maxGenerations = maxGenerations === 'full' ? maxGeneration : maxGenerations;

    const queueMessage = `Built queue: ${queue.length} persons across ${maxGeneration} generations`;
    yield report('queue_built', queueMessage, makeLogEntry('info', '📋', queueMessage));

    logger.data('ancestry-update', queueMessage);

    const visited = new Set<string>();

    // Process each person in queue order
    for (; personIndex < queue.length; personIndex++) {
      // Check for cancellation
      if (tracker.isCancelled(operationId)) {
        logger.warn('ancestry-update', `Cancelled at ${personIndex + 1}/${queue.length} persons`);
        signal?.throwIfAborted();
        yield {
          ...baseProgress,
          type: 'cancelled',
          processedCount: personIndex,
          stats,
          message: `Cancelled after processing ${personIndex} persons`,
          logEntry: makeLogEntry('warn', '⚠', `Cancelled at ${personIndex + 1}/${queue.length} persons`),
        };
        return;
      }

      const person = queue[personIndex];
      const previousErrors = stats.errors;
      visited.add(person.personId);

      currentPerson = person;
      const personStarted = `Processing ${person.personName} (gen ${person.generation}, ${personIndex + 1}/${queue.length})`;
      yield report('person_started', personStarted, makeLogEntry('info', '🔍', personStarted));

      logger.browser('ancestry-update', `Processing ${person.personId} (gen ${person.generation}, ${personIndex + 1}/${queue.length})`);

      // Step 1: Check if person has Ancestry link
      const ancestryLink = await getAncestryLink(person.personId);

      const linkMessage = ancestryLink ? 'Ancestry record exists' : 'No Ancestry link - skipping hints';
      yield report(
        'step_complete',
        linkMessage,
        makeLogEntry(ancestryLink ? 'success' : 'warn', ancestryLink ? '✓' : '⚠', `${person.personName}: ${linkMessage}`),
        { currentStep: 'ensureRecord', stepMessage: ancestryLink ? linkMessage : 'No Ancestry link' },
      );

      if (ancestryLink) {
        stats.recordsLinked++;
      }

      // Step 2: Process free hints (only if has Ancestry link and not test mode)
      if (ancestryLink && !isTestMode) {
        combinedSignal.throwIfAborted();
        const authResult = await providerService.ensureAuthenticated('ancestry').catch((error: unknown) => ({
          authenticated: false as const,
          error: error instanceof Error ? error.message : String(error),
        }));
        combinedSignal.throwIfAborted();
        if (!authResult.authenticated) {
          stats.errors++;
          const message = `Signed out of Ancestry after ${personIndex} of ${queue.length} people. Log in, then start again.`;
          yield {
            ...baseProgress,
            type: 'error',
            processedCount: personIndex,
            currentGeneration: person.generation,
            message,
            logEntry: makeLogEntry('error', '❌', authResult.error ? `${message} ${authResult.error}` : message),
          };
          return;
        }

        const hintResult = await ancestryHintsService
          .processPersonHints(person.personId, combinedSignal, { sessionChecked: true })
          .catch((error: unknown) => ({
            hintsFound: 0,
            hintsProcessed: 0,
            errors: [error instanceof Error ? error.message : String(error)],
          }));
        combinedSignal.throwIfAborted();

        stats.hintsProcessed += hintResult.hintsProcessed;
        const hintsFailed = hintResult.errors.length > 0;
        let hintMessage: string;
        if (hintsFailed) {
          stats.errors++;
          hintMessage = `Failed to process hints: ${hintResult.errors.join('; ')}`;
          logger.error('ancestry-update', `${person.personId}: ${hintMessage}`);
        } else if (hintResult.hintsProcessed > 0) {
          hintMessage = `Processed ${hintResult.hintsProcessed} hints`;
        } else {
          hintMessage = hintResult.hintsFound === 0 ? 'No free hints' : 'No hints processed';
        }

        yield report(
          'step_complete',
          hintsFailed ? hintMessage : `Hints: ${hintResult.hintsProcessed}/${hintResult.hintsFound} processed`,
          makeLogEntry(
            hintsFailed ? 'error' : hintResult.hintsProcessed > 0 ? 'success' : 'info',
            hintsFailed ? '❌' : hintResult.hintsProcessed > 0 ? '✓' : '📋',
            `${person.personName}: ${hintMessage}`,
          ),
          { currentStep: 'processHints', stepMessage: hintMessage },
        );
      } else if (!ancestryLink) {
        stats.skipped++;
        const message = 'Skipped hints (no Ancestry link)';
        yield report(
          'step_complete',
          message,
          makeLogEntry('skip', '⏭', `${person.personName}: ${message}`),
          { currentStep: 'processHints', stepMessage: 'Skipped (no Ancestry link)' },
        );
      }

      // Step 3: Download provider data if person has Ancestry link
      let dataDownloaded = false;
      let downloadFailed = false;
      let downloadMessage: string;

      if (ancestryLink && !isTestMode) {
        try {
          combinedSignal.throwIfAborted();
          const cachedData = await multiPlatformComparisonService.getCachedProviderDataForPerson(person.personId);
          combinedSignal.throwIfAborted();
          if (cachedData.ancestry) {
            downloadMessage = 'Provider data already cached';
          } else {
            const refreshResult = await multiPlatformComparisonService.refreshFromProvider(dbId, person.personId, 'ancestry', combinedSignal);
            combinedSignal.throwIfAborted();
            if (!refreshResult) throw new Error('Ancestry returned no provider data');
            downloadMessage = 'Downloaded Ancestry data';
          }
          dataDownloaded = true;
          stats.dataDownloaded++;
        } catch (error) {
          combinedSignal.throwIfAborted();
          downloadFailed = true;
          stats.errors++;
          const reason = error instanceof Error ? error.message : String(error);
          downloadMessage = `Failed to download data: ${reason}`;
          logger.error('ancestry-update', `${person.personId}: ${downloadMessage}`);
        }
      } else if (!ancestryLink) {
        downloadMessage = 'Skipped (no Ancestry link)';
      } else {
        downloadMessage = 'Skipped (test mode)';
      }

      yield report(
        'step_complete',
        downloadMessage,
        makeLogEntry(
          downloadFailed ? 'error' : dataDownloaded ? 'success' : 'info',
          downloadFailed ? '❌' : dataDownloaded ? '📥' : '📭',
          `${person.personName}: ${downloadMessage}`,
        ),
        { currentStep: 'downloadData', stepMessage: downloadMessage },
      );

      // Step 4: Report parents queued
      const parentsInQueue = await countParentsInQueue(person.personId, visited);
      stats.parentsQueued += parentsInQueue;

      const parentsMessage = parentsInQueue > 0 ? `${parentsInQueue} parents queued` : 'No parents in queue';
      yield report(
        'step_complete',
        parentsMessage,
        makeLogEntry('info', '👨‍👩‍👦', `${person.personName}: ${parentsMessage}`),
        { currentStep: 'queueParents', stepMessage: parentsMessage },
      );

      const personFailed = stats.errors > previousErrors;
      const personMessage = `Completed ${person.personName}${personFailed ? ' with errors' : ''}`;
      yield report(
        'person_complete',
        personMessage,
        makeLogEntry(personFailed ? 'warn' : 'success', personFailed ? '⚠' : '✅', personMessage),
        { processedCount: personIndex + 1 },
      );
    }

    const summary = `${stats.hintsProcessed} hints processed, ${stats.errors} errors`;
    const message = `Completed: ${queue.length} persons, ${summary}`;

    if (stats.errors > 0) {
      logger.warn('ancestry-update', message);
    } else {
      logger.done('ancestry-update', message);
    }

    combinedSignal.throwIfAborted();
    yield {
      ...baseProgress,
      type: 'completed',
      processedCount: queue.length,
      stats,
      message,
      logEntry: makeLogEntry(
        stats.errors > 0 ? 'error' : 'success',
        stats.errors > 0 ? '❌' : '✅',
        `Completed: ${queue.length}/${queue.length} persons, ${summary}`
      ),
    };
  } catch (error) {
    if (tracker.isCancelled(operationId) && !signal?.aborted) {
      logger.warn('ancestry-update', `Cancelled at ${personIndex + 1}/${baseProgress.queueSize} persons`);
      yield {
        ...baseProgress,
        type: 'cancelled',
        processedCount: personIndex,
        stats,
        message: `Cancelled after processing ${personIndex} persons`,
        logEntry: makeLogEntry('warn', '⚠', `Cancelled at ${personIndex + 1}/${baseProgress.queueSize} persons`),
      };
      return;
    }
    throw error;
  } finally {
    if (tracker.getActiveId() === operationId) {
      tracker.finish();
      activeProgress = null;
    }
  }
}

/**
 * Get current progress status.
 */
function getStatus(): AncestryUpdateStatus {
  return {
    running: tracker.isRunning(),
    operationId: tracker.getActiveId(),
    dbId: activeProgress?.dbId,
    progress: activeProgress,
  };
}

/**
 * Validate that a person can be used as a root for Ancestry update.
 * Returns validation info including whether the person has an Ancestry link.
 */
async function validateRoot(
  dbId: string,
  personId: string
): Promise<{ valid: boolean; hasAncestryLink: boolean; personName: string; error?: string }> {
  // Resolve person ID
  const canonicalId = await idMappingService.resolveId(personId, 'familysearch') || personId;

  // Check if person exists
  const person = await postgresService.queryOne<{ display_name: string }>(
    'SELECT display_name FROM person_effective WHERE person_id = @personId',
    { personId: canonicalId }
  );

  if (!person) {
    return {
      valid: false,
      hasAncestryLink: false,
      personName: '',
      error: 'Person not found',
    };
  }

  // Check for Ancestry link
  const ancestryLink = await getAncestryLink(canonicalId);

  return {
    valid: true,
    hasAncestryLink: !!ancestryLink,
    personName: person.display_name,
  };
}

export const ancestryUpdateService = {
  runAncestryUpdate,
  requestCancel: () => {
    const result = tracker.requestCancel();
    if (result) logger.warn('ancestry-update', `Cancellation requested for ${tracker.getActiveId()}`);
    return result;
  },
  isRunning: () => tracker.isRunning(),
  getActiveOperationId: () => tracker.getActiveId(),
  getStatus,
  validateRoot,
};
