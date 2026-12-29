import { createRouter } from '../lib/http.ts';
import { pathService } from '../services/path.service.ts';

export const pathRoutes = createRouter();

// POST /api/path/:dbId - Find path between two persons
pathRoutes.post('/:dbId', async (req, res) => {
  const { source, target, method = 'shortest' } = req.body;

  if (!source || !target) {
    return res.status(400).json({
      success: false,
      error: 'source and target are required'
    });
  }

  // Services handle ID resolution internally (accepts both canonical ULID and external IDs)
  const result = await pathService.findPath(
    req.params.dbId,
    source,
    target,
    method as 'shortest' | 'longest' | 'random'
  );

  res.json({ success: true, data: result });
});
