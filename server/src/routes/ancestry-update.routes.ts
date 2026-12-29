/**
 * Ancestry Update Routes
 *
 * API endpoints for the Ancestry Update automation feature.
 * Provides SSE streaming for real-time progress updates.
 */

import { createRouter, type Request, type Response } from '../lib/http.ts';
import { ancestryUpdateService } from '../services/ancestry-update.service.ts';
import { idMappingService } from '../services/id-mapping.service.ts';
import { logger } from '../lib/logger.ts';
import { initSSEData, createSSEOperation } from '../utils/sseHelpers.ts';

const router = createRouter();

/**
 * GET /status - Check if an update operation is running
 */
router.get('/status', (_req: Request, res: Response) => {
  const status = ancestryUpdateService.getStatus();
  res.json({
    success: true,
    data: status,
  });
});

/**
 * GET /:dbId/events - SSE stream for update progress
 * Query params:
 *   - rootPersonId: Required. The canonical ID or FamilySearch ID of the root person
 *   - maxGenerations: Optional. 1, 2, 3, 4, or 'full'. Default: 4
 *   - testMode: Optional. If 'true', runs in dry-run mode
 */
router.get('/:dbId/events', async (req: Request<{ dbId: string }>, res: Response) => {
  const { dbId } = req.params;
  const { rootPersonId, maxGenerations, testMode } = req.query;

  if (!rootPersonId || typeof rootPersonId !== 'string') {
    res.status(400).json({ success: false, error: 'rootPersonId is required' });
    return;
  }

  // Resolve person ID to canonical
  const canonicalPersonId = await idMappingService.resolveId(rootPersonId, 'familysearch') || rootPersonId;

  // Parse maxGenerations
  let generations: number | 'full' = 4;
  if (maxGenerations === 'full') {
    generations = 'full';
  } else if (maxGenerations && typeof maxGenerations === 'string') {
    const parsed = parseInt(maxGenerations, 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= 100) {
      generations = parsed;
    }
  }

  const isTestMode = testMode === 'true' && process.env.NODE_ENV !== 'production';

  const sendEvent = initSSEData(res);

  // If already running, send error
  if (ancestryUpdateService.isRunning()) {
    sendEvent({
      type: 'error',
      operationId: ancestryUpdateService.getActiveOperationId(),
      dbId,
      queueSize: 0,
      processedCount: 0,
      currentGeneration: 0,
      maxGenerations: generations,
      stats: { recordsLinked: 0, hintsProcessed: 0, dataDownloaded: 0, parentsQueued: 0, skipped: 0, errors: 1 },
      message: 'An Ancestry update operation is already running. Cancel it first.',
    });
    res.end();
    return;
  }

  logger.start('ancestry-update', `Starting SSE stream for dbId=${dbId}, root=${canonicalPersonId}, depth=${generations}`);

  const operation = createSSEOperation(req, res, () => ancestryUpdateService.requestCancel(), {
    route: '/api/ancestry-update/:dbId/events', operationId: () => ancestryUpdateService.getActiveOperationId(),
  });
  await operation.run(async signal => {
    for await (const progress of ancestryUpdateService.runAncestryUpdate(dbId, canonicalPersonId, generations, isTestMode, signal)) {
      if (signal.aborted) break;
      sendEvent(progress);

      if (progress.type === 'completed' || progress.type === 'error' || progress.type === 'cancelled') {
        break;
      }
    }
  });
});

/**
 * POST /:dbId/cancel - Cancel the running update operation
 */
router.post('/:dbId/cancel', (_req: Request, res: Response) => {
  const cancelled = ancestryUpdateService.requestCancel();

  if (!cancelled) {
    res.status(404).json({ success: false, error: 'No Ancestry update operation is currently running' });
    return;
  }

  res.json({ success: true, data: { message: 'Cancellation requested' } });
});

/**
 * GET /:dbId/validate/:personId - Validate that a person can be used as root
 */
router.get('/:dbId/validate/:personId', async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
  const { dbId, personId } = req.params;

  // Resolve to canonical ID
  const canonicalPersonId = await idMappingService.resolveId(personId, 'familysearch') || personId;

  const result = await ancestryUpdateService.validateRoot(dbId, canonicalPersonId);

  if (!result.valid) {
    res.status(404).json({ success: false, error: result.error });
    return;
  }

  res.json({
    success: true,
    data: {
      valid: result.valid,
      hasAncestryLink: result.hasAncestryLink,
      personName: result.personName,
    },
  });
});

export const ancestryUpdateRouter = router;
