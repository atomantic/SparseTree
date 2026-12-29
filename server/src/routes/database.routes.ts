import { createRouter } from '../lib/http.ts';
import { databaseService as defaultDatabaseService } from '../services/database.service.ts';

export const createDatabaseRoutes = (databaseService = defaultDatabaseService) => {
  const databaseRoutes = createRouter();

  // GET /api/databases - List all databases (roots)
  databaseRoutes.get('/', async (_req, res) => {
    const result = await databaseService.listDatabases();
    res.json({ success: true, data: result });
  });

  // POST /api/databases - Create a new root from a person
  databaseRoutes.post('/', async (req, res) => {
    const { personId, maxGenerations } = req.body ?? {};

    if (!personId) {
      return res.status(400).json({
        success: false,
        error: 'personId is required'
      });
    }

    const result = await databaseService.createRoot(personId, { maxGenerations });
    res.json({ success: true, data: result });
  });

  // GET /api/databases/:id - Get database info
  databaseRoutes.get('/:id', async (req, res) => {
    const result = await databaseService.getDatabaseInfo(req.params.id);
    res.json({ success: true, data: result });
  });

  // PUT /api/databases/:id - Update root (refresh counts, update max generations)
  databaseRoutes.put('/:id', async (req, res) => {
    const { maxGenerations } = req.body;

    const result = await databaseService.updateRoot(req.params.id, { maxGenerations });
    res.json({ success: true, data: result });
  });

  // POST /api/databases/:id/refresh - Refresh ancestor count
  databaseRoutes.post('/:id/refresh', async (req, res) => {
    const result = await databaseService.refreshRootCount(req.params.id);
    res.json({ success: true, data: result });
  });

  // POST /api/databases/:id/calculate-generations - Calculate max generations
  databaseRoutes.post('/:id/calculate-generations', async (req, res) => {
    const result = await databaseService.calculateMaxGenerations(req.params.id);
    res.json({ success: true, data: result });
  });

  // GET /api/databases/:id/stats - Tree statistics (completeness, coverage, distributions)
  databaseRoutes.get('/:id/stats', async (req, res) => {
    const result = await databaseService.getTreeStats(req.params.id);
    res.json({ success: true, data: result });
  });

  // GET /api/databases/:id/on-this-day - Ancestors with anniversaries on a given date
  databaseRoutes.get('/:id/on-this-day', async (req, res) => {
    const month = req.query.month ? parseInt(req.query.month as string) : new Date().getMonth() + 1;
    const day = req.query.day ? parseInt(req.query.day as string) : new Date().getDate();

    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return res.status(400).json({ success: false, error: 'Invalid month or day' });
    }

    const result = await databaseService.getOnThisDay(req.params.id, month, day);
    res.json({ success: true, data: result });
  });

  // DELETE /api/databases/:id - Delete database (root)
  databaseRoutes.delete('/:id', async (req, res) => {
    await databaseService.deleteDatabase(req.params.id);
    res.json({ success: true });
  });

  return databaseRoutes;
};

export const databaseRoutes = createDatabaseRoutes();
