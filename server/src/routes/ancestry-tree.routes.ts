import { createRouter } from '../lib/http.ts';
import { ancestryTreeService } from '../services/ancestry-tree.service.ts';
import { parseDepth } from '../utils/validation.ts';
import type { ExpandAncestryRequest } from '@fsf/shared';

export const ancestryTreeRouter = createRouter();

// GET /api/ancestry-tree/:dbId/:personId - Get ancestry tree for a person
// Query params: depth (default 4, 1..15)
ancestryTreeRouter.get('/:dbId/:personId', async (req, res) => {
  const { dbId, personId } = req.params;
  const depth = parseDepth(req.query.depth, 4, 15);

  const result = await ancestryTreeService.getAncestryTree(dbId, personId, depth);
  if (result === null) {
    res.status(404).json({ success: false, error: 'Person not found' });
    return;
  }
  res.json({ success: true, data: result });
});

// POST /api/ancestry-tree/:dbId/expand - Expand ancestry for specific parents
// Body: { fatherId?: string, motherId?: string }
// Query params: depth (default 2, 1..10)
ancestryTreeRouter.post('/:dbId/expand', async (req, res) => {
  const { dbId } = req.params;
  const { fatherId, motherId } = req.body as ExpandAncestryRequest;
  const depth = parseDepth(req.query.depth, 2, 10);

  if (!fatherId && !motherId) {
    res.status(400).json({ success: false, error: 'At least one of fatherId or motherId is required' });
    return;
  }

  const result = await ancestryTreeService.expandAncestry(dbId, fatherId, motherId, depth);
  if (result === null) {
    res.status(404).json({ success: false, error: 'Parents not found' });
    return;
  }
  res.json({ success: true, data: result });
});
