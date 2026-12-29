import { createRouter, type Request, type Response } from '../lib/http.ts';
import type { SparseTreeSource } from '@fsf/shared';
import { favoritesService as defaultFavoritesService, PRESET_TAGS } from '../services/favorites.service.ts';
import { sparseTreeService as defaultSparseTreeService } from '../services/sparse-tree.service.ts';
import { InvalidPathError } from '../utils/paths.ts';
import { asyncHandler } from '../utils/asyncHandler.ts';

function resolveSparseSource(req: Request): SparseTreeSource {
  return req.query.source === 'unusual-deaths' ? 'unusual-deaths' : 'favorites';
}

function fetchSparseTree(dbId: string, source: SparseTreeSource, sparseTreeService = defaultSparseTreeService) {
  return source === 'unusual-deaths'
    ? sparseTreeService.getUnusualDeathTree(dbId)
    : sparseTreeService.getSparseTree(dbId);
}

export interface FavoritesRouterServices {
  favoritesService?: typeof defaultFavoritesService;
  sparseTreeService?: typeof defaultSparseTreeService;
}

export const createFavoritesRouter = (services: FavoritesRouterServices = {}) => {
  const { favoritesService = defaultFavoritesService, sparseTreeService = defaultSparseTreeService } = services;
  const router = createRouter();

  const requireWhyInteresting = (req: Request, res: Response): string | null => {
    const { whyInteresting } = req.body;
    if (!whyInteresting || typeof whyInteresting !== 'string') {
      res.status(400).json({ success: false, error: 'whyInteresting is required' });
      return null;
    }
    return whyInteresting;
  };

  // ============ GLOBAL ENDPOINTS ============

  // List all favorites across all databases (paginated)
  router.get('/', asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 50;

    const result = await favoritesService.listFavorites(page, limit);
    res.json({ success: true, data: result });
  }));

  // Get preset tags and all used tags (global)
  router.get('/tags', asyncHandler(async (_req: Request, res: Response) => {
    const allTags = await favoritesService.getAllTags();
    res.json({ success: true, data: { presetTags: PRESET_TAGS, allTags } });
  }));

  // Get favorites in a specific database (legacy endpoint, kept for backwards compatibility)
  router.get('/in-database/:dbId', async (req: Request<{ dbId: string }>, res: Response) => {
    const { dbId } = req.params;

    const favorites = await favoritesService.getFavoritesInDatabase(dbId).catch(err => {
      if (err instanceof InvalidPathError) throw err;
      res.status(404).json({ success: false, error: err.message });
      return null;
    });

    if (favorites !== null) {
      res.json({ success: true, data: favorites });
    }
  });

  // Get sparse tree for a database (legacy location)
  router.get('/sparse-tree/:dbId', async (req: Request<{ dbId: string }>, res: Response) => {
    const result = await fetchSparseTree(req.params.dbId, resolveSparseSource(req), sparseTreeService).catch(err => {
      if (err instanceof InvalidPathError) throw err;
      res.status(500).json({ success: false, error: err.message });
      return null;
    });
    if (result !== null) {
      res.json({ success: true, data: result });
    }
  });

  // ============ DB-SCOPED ENDPOINTS ============

  // List favorites in a specific database
  router.get('/db/:dbId', asyncHandler(async (req: Request<{ dbId: string }>, res: Response) => {
    const { dbId } = req.params;
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 50;

    const result = await favoritesService.listDbFavorites(dbId, page, limit);
    res.json({ success: true, data: result });
  }));

  // Get tags for a specific database
  router.get('/db/:dbId/tags', asyncHandler(async (req: Request<{ dbId: string }>, res: Response) => {
    const { dbId } = req.params;
    const allTags = await favoritesService.getDbTags(dbId);
    res.json({ success: true, data: { presetTags: PRESET_TAGS, allTags } });
  }));

  // Get sparse tree for a database (new location under db-scoped)
  router.get('/db/:dbId/sparse-tree', async (req: Request<{ dbId: string }>, res: Response) => {
    const result = await fetchSparseTree(req.params.dbId, resolveSparseSource(req), sparseTreeService).catch(err => {
      if (err instanceof InvalidPathError) throw err;
      res.status(500).json({ success: false, error: err.message });
      return null;
    });
    if (result !== null) {
      res.json({ success: true, data: result });
    }
  });

  // Get favorite status for a person in a specific database
  // Accepts both ULID and FamilySearch ID
  router.get('/db/:dbId/:personId', asyncHandler(async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
    const { dbId } = req.params;
    const { personId } = req.params;
    const favorite = await favoritesService.getDbFavorite(dbId, personId);
    res.json({ success: true, data: favorite });
  }));

  // Mark a person as favorite in a specific database
  // Accepts both ULID and FamilySearch ID
  router.post('/db/:dbId/:personId', asyncHandler(async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
    const { dbId } = req.params;
    const { personId } = req.params;
    const whyInteresting = requireWhyInteresting(req, res);
    if (!whyInteresting) return;
    const { tags } = req.body;

    const data = await favoritesService.setDbFavorite(
      dbId,
      personId,
      whyInteresting,
      Array.isArray(tags) ? tags : []
    );

    res.json({ success: true, data: { favorite: data } });
  }));

  // Update favorite details in a specific database
  // Accepts both ULID and FamilySearch ID
  router.put('/db/:dbId/:personId', asyncHandler(async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
    const { dbId } = req.params;
    const { personId } = req.params;
    const whyInteresting = requireWhyInteresting(req, res);
    if (!whyInteresting) return;
    const { tags } = req.body;

    const data = await favoritesService.updateDbFavorite(
      dbId,
      personId,
      whyInteresting,
      Array.isArray(tags) ? tags : []
    );

    if (!data) {
      res.status(404).json({ success: false, error: 'Person is not a favorite in this database' });
      return;
    }

    res.json({ success: true, data: { favorite: data } });
  }));

  // Remove from favorites in a specific database
  // Accepts both ULID and FamilySearch ID
  router.delete('/db/:dbId/:personId', asyncHandler(async (req: Request<{ dbId: string; personId: string }>, res: Response) => {
    const { dbId } = req.params;
    const { personId } = req.params;
    const removed = await favoritesService.removeDbFavorite(dbId, personId);

    if (!removed) {
      res.status(404).json({ success: false, error: 'Person is not a favorite in this database' });
      return;
    }

    res.json({ success: true, data: { removed: true } });
  }));

  return router;
};

export const favoritesRouter = createFavoritesRouter();
