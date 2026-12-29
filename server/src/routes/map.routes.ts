/**
 * Map routes - Migration map visualization endpoints
 *
 * Provides map data (person coordinates) and batch geocoding via SSE.
 *
 * IMPORTANT: Static routes (geocode/*) must come before parameterized routes (/:dbId/*)
 * to prevent the router from matching "geocode" as a :dbId parameter.
 */

import { createRouter, type Request, type Response } from '../lib/http.ts';
import { mapService } from '../services/map.service.ts';
import { geocodeService } from '../services/geocode.service.ts';
import { databaseService } from '../services/database.service.ts';
import { logger } from '../lib/logger.ts';
import { initSSEData } from '../utils/sseHelpers.ts';
import { asyncHandler } from '../utils/asyncHandler.ts';

export const mapRouter = createRouter();

/**
 * GET /api/map/geocode/stats
 * Get geocode cache statistics
 */
mapRouter.get('/geocode/stats', async (_req: Request, res: Response) => {
  const stats = await geocodeService.getGeocodeStats();
  res.json({ success: true, data: stats });
});

/**
 * POST /api/map/geocode/reset-not-found
 * Reset all not_found entries to pending so they get retried with broadening
 */
mapRouter.post('/geocode/reset-not-found', async (_req: Request, res: Response) => {
  const count = await geocodeService.resetNotFound();
  logger.api('map', `🔄 Reset ${count} not_found geocode entries to pending`);
  res.json({ success: true, data: { reset: count } });
});

/**
 * GET /api/map/geocode/stream
 * SSE stream for batch geocoding places in a database.
 * Uses EventSource-compatible GET endpoint (POST SSE is unreliable with fetch).
 * Use POST /geocode/reset-not-found first to retry previously failed places.
 */
mapRouter.get('/geocode/stream', async (req: Request, res: Response) => {
  const dbId = typeof req.query.dbId === 'string' ? req.query.dbId : '';

  if (!dbId) {
    res.status(400).json({ success: false, error: 'dbId query param required' });
    return;
  }

  // Validate dbId exists to prevent abuse
  const resolvedDbId = await databaseService.resolveDbId(dbId);
  if (!resolvedDbId) {
    res.status(404).json({ success: false, error: 'Database not found' });
    return;
  }

  const placesToGeocode = await mapService.getUngeocodedPlaces(resolvedDbId);

  if (res.destroyed || res.writableEnded) return;
  const sendEvent = initSSEData(res);

  if (placesToGeocode.length === 0) {
    sendEvent({ type: 'complete', current: 0, total: 0 });
    res.end();
    return;
  }

  logger.api('map', `🗺️ Starting batch geocode of ${placesToGeocode.length} places`);

  const controller = new AbortController();
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    controller.abort();
  };
  res.on('close', cancel);

  const streamResult = await (async () => {
    for await (const progress of geocodeService.batchGeocode(placesToGeocode, controller.signal)) {
      if (cancelled) return 'cancelled';
      sendEvent(progress);
    }
    return 'ok';
  })().catch((err: Error) => {
    logger.api('map', `❌ Batch geocode stream error: ${err.message}`);
    if (!cancelled) {
      sendEvent({ type: 'error', message: err.message });
    }
    return 'error';
  });

  if (streamResult === 'ok' && !cancelled) {
    sendEvent({ type: 'complete', current: placesToGeocode.length, total: placesToGeocode.length });
  }

  res.off('close', cancel);
  if (!res.destroyed) res.end();
});

/**
 * GET /api/map/:dbId/sparse
 * Get sparse tree map data (favorites only)
 */
mapRouter.get('/:dbId/sparse', asyncHandler(async (req: Request<{ dbId: string }>, res: Response) => {
  const { dbId } = req.params;

  logger.api('map', `Sparse tree map data for ${dbId}`);

  const data = await mapService.getSparseTreeMapData(dbId);
  res.json({ success: true, data });
}));

/**
 * GET /api/map/:dbId/:personId
 * Get ancestry tree map data for a person
 */
mapRouter.get('/:dbId/:personId', asyncHandler(async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
  const { dbId, personId } = req.params;
  const MAX_DEPTH = 15;
  const parsedDepth = parseInt(req.query.depth as string);
  const depth = (!Number.isFinite(parsedDepth) || parsedDepth < 1) ? 8 : Math.min(parsedDepth, MAX_DEPTH);

  logger.api('map', `Ancestry map data for ${personId} in ${dbId}, depth=${depth}`);

  const data = await mapService.getAncestryMapData(dbId, personId, depth);
  res.json({ success: true, data });
}));
