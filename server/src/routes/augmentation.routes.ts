import { createRouter, type Request, type Response } from '../lib/http.ts';
import fs from 'fs';
import path from 'path';
import { PHOTO_MIME_TYPES, type PhotoExtension } from '../utils/photo-formats.ts';
import type { PlatformType } from '@fsf/shared';
import { augmentationService } from '../services/augmentation.service.ts';
import { linkWikipedia, linkAncestry, linkWikiTree, linkLinkedIn } from '../services/platform-linking.service.ts';
import {
  getWikiPhotoPath,
  getAncestryPhotoPath,
  getWikiTreePhotoPath,
  getFamilySearchPhotoPath,
  getLinkedInPhotoPath,
  fetchPhotoFromPlatform,
} from '../services/augmentation-photo.service.ts';
import { logger } from '../lib/logger.ts';
import { sanitizePersonId, isValidUrl } from '../utils/validation.ts';
import { asyncHandler } from '../utils/asyncHandler.ts';

const router = createRouter();

/**
 * Factory for photo-serve route handlers.
 * All provider photo endpoints follow the same pattern.
 */
function servePhoto(getPath: (id: string) => string | null, label: string) {
  return async (req: Request<{ personId: string }>, res: Response) => {
    const personId = sanitizePersonId(req.params.personId);
    const photoPath = getPath(personId);

    if (!photoPath) {
      res.status(404).json({ success: false, error: `${label} photo not found` });
      return;
    }

    const extension = path.extname(photoPath).slice(1).toLowerCase() as PhotoExtension;
    const contentType = PHOTO_MIME_TYPES[extension];

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    const stream = fs.createReadStream(photoPath);
    stream.on('error', (err) => {
      logger.error('augment', `Stream error serving ${label} photo: ${err.message}`);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Error reading photo file' });
      }
    });
    stream.pipe(res);
  };
}

/**
 * Factory for platform link handlers.
 * Wikipedia, Ancestry, WikiTree, LinkedIn all follow the same: validate URL → call service → return result.
 */
function linkPlatform(
  domain: string,
  label: string,
  linkFn: (personId: string, url: string) => Promise<unknown>
) {
  return asyncHandler(async (req: Request<{ personId: string }>, res: Response) => {
    const personId = sanitizePersonId(req.params.personId);
    const { url } = req.body;

    if (!url) {
      res.status(400).json({ success: false, error: `${label} URL required` });
      return;
    }

    if (!isValidUrl(url, domain)) {
      res.status(400).json({ success: false, error: `Must be a ${label} URL` });
      return;
    }

    await augmentationService.assertWritable();
    const data = await linkFn(personId, url);
    res.json({ success: true, data });
  });
}

// Get augmentation data for a person
router.get('/:personId', async (req: Request<{ personId: string }>, res: Response) => {
  const personId = sanitizePersonId(req.params.personId);
  const data = await augmentationService.getAugmentation(personId);

  if (!data) {
    res.status(404).json({ success: false, error: 'No augmentation data found' });
    return;
  }

  res.json({ success: true, data });
});

// Link a Wikipedia article to a person
router.post('/:personId/wikipedia', linkPlatform('wikipedia.org', 'Wikipedia', (id, url) => linkWikipedia(id, url)));

// Update custom augmentation data
router.put('/:personId', async (req: Request<{ personId: string }>, res: Response) => {
  const personId = sanitizePersonId(req.params.personId);
  const { customBio, customPhotoUrl, notes } = req.body;

  const updated = await augmentationService.updateAugmentation(personId, current => {
    current.customBio = customBio ?? current.customBio;
    current.customPhotoUrl = customPhotoUrl ?? current.customPhotoUrl;
    current.notes = notes ?? current.notes;
  });
  res.json({ success: true, data: updated });
});

// Serve Wikipedia photo
router.get('/:personId/wiki-photo', servePhoto(id => getWikiPhotoPath(id), 'Wiki'));

// Link an Ancestry profile to a person
router.post('/:personId/ancestry', linkPlatform('ancestry.com', 'Ancestry', (id, url) => linkAncestry(id, url)));

// Serve Ancestry photo
router.get('/:personId/ancestry-photo', servePhoto(id => getAncestryPhotoPath(id), 'Ancestry'));

// Link a WikiTree profile to a person
router.post('/:personId/wikitree', linkPlatform('wikitree.com', 'WikiTree', (id, url) => linkWikiTree(id, url)));

// Serve WikiTree photo
router.get('/:personId/wikitree-photo', servePhoto(id => getWikiTreePhotoPath(id), 'WikiTree'));

// Serve FamilySearch photo
router.get('/:personId/familysearch-photo', servePhoto(id => getFamilySearchPhotoPath(id), 'FamilySearch'));

// Link a LinkedIn profile to a person
router.post('/:personId/linkedin', linkPlatform('linkedin.com', 'LinkedIn', (id, url) => linkLinkedIn(id, url)));

// Serve LinkedIn photo
router.get('/:personId/linkedin-photo', servePhoto(id => getLinkedInPhotoPath(id), 'LinkedIn'));

// Fetch and download photo from a linked platform
router.post('/:personId/fetch-photo/:platform', async (req: Request<{ personId: string; platform: string }>, res: Response) => {
  const personId = sanitizePersonId(req.params.personId);
  const { platform } = req.params;

  const validPlatforms = ['wikipedia', 'ancestry', 'wikitree', 'familysearch', 'findagrave', 'geni', 'linkedin'];
  if (!validPlatforms.includes(platform)) {
    res.status(400).json({ success: false, error: `Invalid platform: ${platform}` });
    return;
  }

  const data = await fetchPhotoFromPlatform(personId, platform as PlatformType);
  res.json({ success: true, data });
});

router.delete('/:personId/platforms/:platform', asyncHandler(async (req: Request<{ personId: string; platform: string }>, res: Response) => {
  const personId = sanitizePersonId(req.params.personId);
  const { platform } = req.params;
  if (platform !== 'ancestry' && platform !== 'wikitree' && platform !== 'wikipedia' && platform !== 'linkedin') {
    res.status(400).json({ success: false, error: 'Unsupported platform' });
    return;
  }

  const data = await augmentationService.removePlatformLink(personId, platform);
  res.json({ success: true, data });
}));

export const augmentationRouter = router;
