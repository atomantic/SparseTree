import { createRouter } from '../lib/http.ts';
import { exportService } from '../services/export.service.ts';

export const exportRoutes = createRouter();

// GET /api/export/:dbId/tsv - Export as TSV
exportRoutes.get('/:dbId/tsv', async (req, res) => {
  const result = await exportService.exportTsv(req.params.dbId);
  res.setHeader('Content-Type', 'text/tab-separated-values');
  res.setHeader('Content-Disposition', `attachment; filename="db-${req.params.dbId}.tsv"`);
  res.send(result);
});

// GET /api/export/:dbId/json - Export as JSON
exportRoutes.get('/:dbId/json', async (req, res) => {
  const result = await exportService.exportJson(req.params.dbId);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="db-${req.params.dbId}.json"`);
  res.send(result);
});
