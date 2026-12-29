/**
 * Ancestry Hints Routes
 *
 * API endpoints for processing free hints on Ancestry.com
 */

import { createRouter, type Request, type Response } from '../lib/http.ts';
import { ancestryHintsService } from '../services/ancestry-hints.service.ts';
import { logger } from '../lib/logger.ts';
import { asyncHandler } from '../utils/asyncHandler.ts';

const router = createRouter();

/**
 * POST /:dbId/:personId - Process free hints for a single person
 * Returns the result with counts of hints processed
 */
router.post('/:dbId/:personId', asyncHandler(async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
  const { personId } = req.params;

  logger.start('ancestry-hints', `Processing hints for person ${personId}`);

  const result = await ancestryHintsService.processPersonHints(personId).catch(err => {
    logger.error('ancestry-hints', `Failed to process hints: ${err.message}`);
    return {
      personId,
      treeId: '',
      hintsFound: 0,
      hintsProcessed: 0,
      hintsSkipped: 0,
      errors: [err.message],
    };
  });

  if (result.errors.length > 0 && result.hintsProcessed === 0) {
    res.status(400).json({ success: false, error: result.errors[0], data: result });
    return;
  }

  res.json({ success: true, data: result });
}));

export const ancestryHintsRouter = router;
