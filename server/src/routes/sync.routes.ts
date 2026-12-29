import { createRouter, type Request, type Response } from '../lib/http.ts';
import { BUILT_IN_PROVIDERS, type BuiltInProvider } from '@fsf/shared';
import { familySearchUploadService } from '../services/familysearch-upload.service.ts';
import { ancestryUploadService } from '../services/ancestry-upload.service.ts';
import { familySearchRefreshService } from '../services/familysearch-refresh.service.ts';
import { multiPlatformComparisonService } from '../services/multi-platform-comparison.service.ts';
import { InvalidPathError } from '../utils/paths.ts';

const router = createRouter();

function syncError(error: Error): { error: string } {
  if (error instanceof InvalidPathError) throw error;
  return { error: error.message };
}

/**
 * Get full multi-platform comparison for a person
 *
 * Returns a detailed comparison of person data across all linked providers,
 * showing which fields match, differ, or are missing.
 */
router.get('/:dbId/:personId/multi-platform-compare', async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
  const { dbId, personId } = req.params;

  const comparison = await multiPlatformComparisonService.compareAcrossPlatforms(dbId, personId)
    .catch(syncError);

  if ('error' in comparison) {
    res.status(500).json({ success: false, error: comparison.error });
    return;
  }

  res.json({ success: true, data: comparison });
});

/**
 * Refresh person data from a specific provider
 *
 * Scrapes fresh data from the specified provider and updates the cache.
 */
router.post('/:dbId/:personId/refresh-provider/:provider', async (req: Request<{ dbId: string; personId: string; provider: string }>, res: Response) => {
  const { dbId, personId, provider } = req.params;

  // Validate provider
  if (!BUILT_IN_PROVIDERS.includes(provider as BuiltInProvider)) {
    res.status(400).json({ success: false, error: `Invalid provider: ${provider}` });
    return;
  }

  const result = await multiPlatformComparisonService.refreshFromProvider(
    dbId,
    personId,
    provider as BuiltInProvider
  ).catch(syncError);

  if (!result || 'error' in result) {
    res.status(500).json({ success: false, error: result && 'error' in result ? result.error : 'No data returned from provider' });
    return;
  }

  res.json({ success: true, data: result });
});

/**
 * Compare local data with FamilySearch for upload
 */
router.get('/:dbId/:personId/compare-for-upload', async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
  const { dbId, personId } = req.params;

  const comparison = await familySearchUploadService.compareForUpload(dbId, personId)
    .catch(syncError);

  if ('error' in comparison) {
    res.status(500).json({ success: false, error: comparison.error });
    return;
  }

  res.json({ success: true, data: comparison });
});

/**
 * Refresh person data from FamilySearch API
 *
 * Uses the browser session to extract auth token and fetch fresh data
 * from the FamilySearch API. Updates the local JSON cache and PostgreSQL query store.
 */
router.post('/:dbId/:personId/refresh-from-familysearch', async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
  const { dbId, personId } = req.params;

  const result = await familySearchRefreshService.refreshPerson(dbId, personId)
    .catch(err => ({
      success: false,
      ...syncError(err),
    }));

  if (!result.success) {
    res.status(500).json({ success: false, error: result.error });
    return;
  }

  res.json({ success: true, data: result });
});

/**
 * Upload selected fields to FamilySearch
 */
router.post('/:dbId/:personId/upload-to-familysearch', async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
  const { dbId, personId } = req.params;
  const { fields } = req.body as { fields: string[] };

  if (!fields || !Array.isArray(fields) || fields.length === 0) {
    res.status(400).json({ success: false, error: 'No fields selected for upload' });
    return;
  }

  const result = await familySearchUploadService.uploadToFamilySearch(dbId, personId, fields)
    .catch(err => ({
      success: false,
      uploaded: [],
      errors: [{ field: '*', ...syncError(err) }]
    }));

  res.json({ success: true, data: result });
});

/**
 * Compare local photo with Ancestry for upload
 */
router.get('/:dbId/:personId/compare-for-ancestry-upload', async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
  const { dbId, personId } = req.params;

  const comparison = await ancestryUploadService.compareForUpload(dbId, personId)
    .catch(syncError);

  if ('error' in comparison) {
    res.status(500).json({ success: false, error: comparison.error });
    return;
  }

  res.json({ success: true, data: comparison });
});

/**
 * Upload photo to Ancestry
 */
router.post('/:dbId/:personId/upload-to-ancestry', async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
  const { dbId, personId } = req.params;
  const { fields } = req.body as { fields: string[] };

  if (!fields || !Array.isArray(fields) || fields.length === 0) {
    res.status(400).json({ success: false, error: 'No fields selected for upload' });
    return;
  }

  const result = await ancestryUploadService.uploadToAncestry(dbId, personId, fields)
    .catch(err => ({
      success: false,
      uploaded: [],
      errors: [{ field: '*', ...syncError(err) }]
    }));

  res.json({ success: true, data: result });
});

export const syncRouter = router;
