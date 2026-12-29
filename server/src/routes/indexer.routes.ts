import { createRouter } from '../lib/http.ts';
import { indexerService } from '../services/indexer.service.ts';
import { sseManager } from '../utils/sseManager.ts';

export const indexerRoutes = createRouter();

// GET /api/indexer/status - Get current indexer status
indexerRoutes.get('/status', (_req, res) => {
  res.json({ success: true, data: indexerService.getStatus() });
});

// POST /api/indexer/start - Start indexing job
indexerRoutes.post('/start', async (req, res) => {
  const { rootId, maxGenerations, ignoreIds, cacheMode, oldest } = req.body;

  if (!rootId) {
    return res.status(400).json({
      success: false,
      error: 'rootId is required'
    });
  }

  const result = await indexerService.startIndexing({
    rootId,
    maxGenerations,
    ignoreIds,
    cacheMode,
    oldest
  });

  res.json({ success: true, data: result });
});

// POST /api/indexer/stop - Stop current indexing job
indexerRoutes.post('/stop', async (_req, res) => {
  await indexerService.stopIndexing();
  res.json({ success: true });
});

// GET /api/indexer/events - SSE stream for progress updates
indexerRoutes.get('/events', (req, res) => {
  const clientId = sseManager.addClient(res);

  req.on('close', () => {
    sseManager.removeClient(clientId);
  });
});
