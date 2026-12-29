/**
 * Data Integrity Routes
 *
 * Endpoints for database integrity checks and bulk parent ID discovery.
 */

import { createRouter, type Request, type Response } from '../lib/http.ts';
import type { BuiltInProvider } from '@fsf/shared';
import { integrityService } from '../services/integrity.service.ts';
import { bulkDiscoveryService } from '../services/bulk-discovery.service.ts';
import { logger } from '../lib/logger.ts';
import { initSSEData, createSSEOperation } from '../utils/sseHelpers.ts';

const router = createRouter();

/**
 * GET /:dbId - Full integrity summary with counts
 */
router.get('/:dbId', async (req: Request<{ dbId: string }>, res: Response) => {
  const { dbId } = req.params;

  const summary = await integrityService.getIntegritySummary(dbId);
  res.json({ success: true, data: summary });
});

/**
 * GET /:dbId/coverage - Provider coverage gaps
 * Query: ?providers=familysearch,ancestry
 */
router.get('/:dbId/coverage', async (req: Request<{ dbId: string }>, res: Response) => {
  const { dbId } = req.params;
  const providers = req.query.providers
    ? (req.query.providers as string).split(',')
    : undefined;

  const gaps = await integrityService.getProviderCoverageGaps(dbId, providers);
  res.json({ success: true, data: gaps });
});

/**
 * GET /:dbId/parents - Parent linkage gaps
 * Query: ?provider=familysearch
 */
router.get('/:dbId/parents', async (req: Request<{ dbId: string }>, res: Response) => {
  const { dbId } = req.params;
  const provider = req.query.provider as string | undefined;

  const gaps = await integrityService.getParentLinkageGaps(dbId, provider);
  res.json({ success: true, data: gaps });
});

/**
 * GET /:dbId/orphans - Orphaned parent edges
 */
router.get('/:dbId/orphans', async (req: Request<{ dbId: string }>, res: Response) => {
  const { dbId } = req.params;

  const orphans = await integrityService.getOrphanedEdges(dbId);
  res.json({ success: true, data: orphans });
});

/**
 * GET /:dbId/stale - Stale provider cache records
 * Query: ?days=30
 */
router.get('/:dbId/stale', async (req: Request<{ dbId: string }>, res: Response) => {
  const { dbId } = req.params;
  const days = parseInt(req.query.days as string) || 30;

  const stale = await integrityService.getStaleProviderData(dbId, days);
  res.json({ success: true, data: stale });
});

/**
 * POST /:dbId/discover-all - Start bulk parent discovery
 * Body: { provider: 'familysearch' }
 */
router.post('/:dbId/discover-all', (req: Request<{ dbId: string }>, res: Response) => {
  const { dbId } = req.params;
  const { provider } = req.body as { provider: BuiltInProvider };

  if (!provider) {
    res.status(400).json({ success: false, error: 'Provider is required' });
    return;
  }

  const validProviders: BuiltInProvider[] = ['familysearch', 'ancestry', 'wikitree'];
  if (!validProviders.includes(provider)) {
    res.status(400).json({ success: false, error: `Invalid provider: ${provider}. Must be one of: ${validProviders.join(', ')}` });
    return;
  }

  if (bulkDiscoveryService.isRunning()) {
    res.status(409).json({ success: false, error: 'A bulk discovery operation is already running' });
    return;
  }

  // Start in background, return immediately
  const generator = bulkDiscoveryService.discoverAllMissingLinks(dbId, provider);

  // Consume the generator in the background so it runs
  (async () => {
    for await (const _progress of generator) {
      // Events consumed by SSE endpoint
    }
  })().catch(err => {
    logger.error('bulk-discover', `Background bulk discovery failed: ${err.message}`);
  });

  res.json({
    success: true,
    data: {
      message: 'Bulk discovery started',
      provider,
      eventsUrl: `/api/integrity/${dbId}/discover-all/events?provider=${provider}`,
    },
  });
});

/**
 * GET /:dbId/discover-all/events - SSE stream for bulk discovery progress
 * Query: ?provider=familysearch
 */
router.get('/:dbId/discover-all/events', async (req: Request<{ dbId: string }>, res: Response) => {
  const { dbId } = req.params;
  const provider = req.query.provider as BuiltInProvider;

  if (!provider) {
    res.status(400).json({ success: false, error: 'Provider query param is required' });
    return;
  }

  const sendEvent = initSSEData(res);

  // If no operation running, start one
  if (!bulkDiscoveryService.isRunning()) {
    const operation = createSSEOperation(req, res, () => bulkDiscoveryService.requestCancel(), {
      route: '/api/integrity/:dbId/discover-all/events', operationId: () => bulkDiscoveryService.getActiveOperationId(),
    });
    await operation.run(async signal => {
      for await (const progress of bulkDiscoveryService.discoverAllMissingLinks(dbId, provider, signal)) {
        if (signal.aborted) break;
        sendEvent(progress);

        if (progress.type === 'completed' || progress.type === 'error' || progress.type === 'cancelled') {
          break;
        }
      }
    });
  } else {
    // Operation already running - send status
    sendEvent({
      type: 'error',
      operationId: bulkDiscoveryService.getActiveOperationId(),
      provider,
      current: 0,
      total: 0,
      discovered: 0,
      skipped: 0,
      errors: 0,
      message: 'A bulk discovery operation is already running. Cancel it first.',
    });
  }

  if (!res.destroyed && !res.writableEnded) res.end();
});

/**
 * POST /:dbId/discover-all/cancel - Cancel running bulk discovery
 */
router.post('/:dbId/discover-all/cancel', (_req: Request, res: Response) => {
  const cancelled = bulkDiscoveryService.requestCancel();

  if (!cancelled) {
    res.status(404).json({ success: false, error: 'No bulk discovery operation is currently running' });
    return;
  }

  res.json({ success: true, data: { message: 'Cancellation requested' } });
});

export const integrityRouter = router;
