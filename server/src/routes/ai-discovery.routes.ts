import { createRouter, type Request, type Response } from '../lib/http.ts';
import {
  aiDiscoveryService as defaultAiDiscoveryService,
} from '../services/ai-discovery.service.ts';
import { favoritesService as defaultFavoritesService } from '../services/favorites.service.ts';
import { aiRunner } from '../services/ai-runner.service.ts';
import { logger } from '../lib/logger.ts';
import { asyncHandler } from '../utils/asyncHandler.ts';

export interface AiDiscoveryRouterServices {
  aiDiscoveryService?: typeof defaultAiDiscoveryService;
  favoritesService?: typeof defaultFavoritesService;
}

export const createAiDiscoveryRouter = (services: AiDiscoveryRouterServices = {}) => {
  const { aiDiscoveryService = defaultAiDiscoveryService, favoritesService = defaultFavoritesService } = services;
  const router = createRouter();

  const validateCandidatesBatch = (candidates: unknown, res: Response): boolean => {
    if (!Array.isArray(candidates)) {
      res.status(400).json({ success: false, error: 'candidates array is required' });
      return false;
    }
    if (candidates.length > 1000) {
      res.status(400).json({ success: false, error: 'Maximum 1000 candidates per batch' });
      return false;
    }
    return true;
  };

  /**
   * Start a quick AI discovery to find interesting ancestors
   * POST /api/ai-discovery/:dbId/quick
   */
  router.post('/:dbId/quick', asyncHandler(async (req: Request<{ dbId: string }>, res: Response) => {
    const { dbId } = req.params;
    const { sampleSize, excludeBiblical, minBirthYear, maxGenerations, customPrompt } = req.body;

    logger.start('ai-discovery', `Quick discovery request dbId=${dbId} sample=${sampleSize || 100} excludeBiblical=${excludeBiblical || false} maxGenerations=${maxGenerations || 'all'} customPrompt=${Boolean(customPrompt)}`);

    const result = await aiDiscoveryService.quickDiscovery(dbId, {
      sampleSize: sampleSize || 100,
      excludeBiblical: excludeBiblical || false,
      minBirthYear,
      maxGenerations,
      customPrompt,
    }).catch(err => {
      logger.error('ai-discovery', `Quick discovery failed: ${err.message}`);
      res.status(500).json({ success: false, error: err.message });
      return null;
    });

    if (result !== null) {
      logger.done('ai-discovery', `Quick discovery complete: analyzed=${result.totalAnalyzed} candidates=${result.candidates.length}`);
      res.json({ success: true, data: result });
    }
  }));

  /**
   * Apply a candidate as a favorite
   * POST /api/ai-discovery/:dbId/apply
   */
  router.post('/:dbId/apply', async (req: Request<{ dbId: string }>, res: Response) => {
    const { dbId } = req.params;
    const { personId, whyInteresting, tags } = req.body;

    if (!personId || !whyInteresting) {
      res.status(400).json({ success: false, error: 'personId and whyInteresting are required' });
      return;
    }

    await favoritesService.setDbFavorite(
      dbId,
      personId,
      whyInteresting,
      Array.isArray(tags) ? tags : []
    );

    res.json({ success: true, data: { applied: true } });
  });

  /**
   * Apply multiple candidates as favorites
   * POST /api/ai-discovery/:dbId/apply-batch
   */
  router.post('/:dbId/apply-batch', async (req: Request<{ dbId: string }>, res: Response) => {
    const { dbId } = req.params;
    const { candidates } = req.body;
    if (!validateCandidatesBatch(candidates, res)) return;

    let applied = 0;
    for (const candidate of candidates) {
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
      const value = candidate as { personId?: unknown; whyInteresting?: unknown; suggestedTags?: unknown };
      if (typeof value.personId === 'string' && value.personId.trim()
        && typeof value.whyInteresting === 'string' && value.whyInteresting.trim()) {
        await favoritesService.setDbFavorite(
          dbId,
          value.personId,
          value.whyInteresting,
          Array.isArray(value.suggestedTags) ? value.suggestedTags : []
        );
        applied++;
      }
    }

    res.json({ success: true, data: { applied } });
  });

  /**
   * Dismiss a candidate (mark as not interesting)
   * POST /api/ai-discovery/:dbId/dismiss
   */
  router.post('/:dbId/dismiss', async (req: Request<{ dbId: string }>, res: Response) => {
    const { dbId } = req.params;
    const { personId, whyInteresting, suggestedTags } = req.body;

    if (!personId) {
      res.status(400).json({ success: false, error: 'personId is required' });
      return;
    }

    const result = await aiDiscoveryService.dismissCandidate(
      dbId,
      personId,
      whyInteresting,
      Array.isArray(suggestedTags) ? suggestedTags : []
    );

    res.json({ success: true, data: result });
  });

  /**
   * Dismiss multiple candidates at once
   * POST /api/ai-discovery/:dbId/dismiss-batch
   */
  router.post('/:dbId/dismiss-batch', async (req: Request<{ dbId: string }>, res: Response) => {
    const { dbId } = req.params;
    const { candidates } = req.body;
    if (!validateCandidatesBatch(candidates, res)) return;

    const result = await aiDiscoveryService.dismissCandidatesBatch(dbId, candidates);
    res.json({ success: true, data: result });
  });

  /**
   * Get dismissed candidates for a database
   * GET /api/ai-discovery/:dbId/dismissed
   */
  router.get('/:dbId/dismissed', async (req: Request<{ dbId: string }>, res: Response) => {
    const { dbId } = req.params;
    const dismissed = await aiDiscoveryService.getDismissedCandidates(dbId);
    const count = await aiDiscoveryService.getDismissedCount(dbId);
    res.json({ success: true, data: { dismissed, count } });
  });

  /**
   * Undo dismiss (restore a candidate)
   * DELETE /api/ai-discovery/:dbId/dismissed/:personId
   */
  router.delete('/:dbId/dismissed/:personId', async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
    const { dbId, personId } = req.params;
    const result = await aiDiscoveryService.undoDismiss(dbId, personId);
    res.json({ success: true, data: result });
  });

  /**
   * Clear all dismissed candidates for a database
   * DELETE /api/ai-discovery/:dbId/dismissed
   */
  router.delete('/:dbId/dismissed', async (req: Request<{ dbId: string }>, res: Response) => {
    const { dbId } = req.params;
    const result = await aiDiscoveryService.clearDismissed(dbId);
    res.json({ success: true, data: result });
  });

  /**
   * Debug endpoints - gated behind ENABLE_AI_DEBUG=1 env var.
   * These expose AI run metadata, prompts, and outputs.
   */
  const debugEnabled = process.env.ENABLE_AI_DEBUG === '1';

  /**
   * Get recent AI run logs for debugging
   * GET /api/ai-discovery/debug/runs
   */
  router.get('/debug/runs', async (_req: Request, res: Response) => {
    if (!debugEnabled) {
      res.status(403).json({ success: false, error: 'Debug endpoints disabled. Set ENABLE_AI_DEBUG=1 to enable.' });
      return;
    }
    const runs = await aiRunner.list(10, 0, 'ai-discovery');
    res.json({ success: true, data: runs });
  });

  /**
   * Get specific run output for debugging
   * GET /api/ai-discovery/debug/runs/:runId
   */
  router.get('/debug/runs/:runId', async (req: Request<{ runId: string }>, res: Response) => {
    if (!debugEnabled) {
      res.status(403).json({ success: false, error: 'Debug endpoints disabled. Set ENABLE_AI_DEBUG=1 to enable.' });
      return;
    }
    const { runId } = req.params;
    const metadata = await aiRunner.get(runId);
    if (metadata?.source !== 'ai-discovery') {
      res.status(404).json({ success: false, error: 'Run not found' });
      return;
    }
    const [output, prompt] = await Promise.all([aiRunner.output(runId), aiRunner.prompt(runId)]);

    res.json({
      success: true,
      data: {
        metadata,
        output: output?.substring(0, 50000), // Limit output size
        promptLength: prompt?.length,
        promptPreview: prompt?.substring(0, 1000),
      }
    });
  });

  return router;
};

export const aiDiscoveryRouter = createAiDiscoveryRouter();
