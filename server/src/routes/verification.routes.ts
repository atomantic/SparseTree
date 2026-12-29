import { Router, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { postgresService } from '../db/postgres.service.js';
import { isQueryStoreUnavailable } from '../services/database.service.js';
import type { PostgresStore } from '../services/postgres-database.js';
import { createVerificationService, VerificationError } from '../services/verification.service.js';

const person = { subjectType: z.literal('person'), personId: z.string().min(1), parentId: z.undefined().optional() };
const edge = { subjectType: z.literal('parent_edge'), personId: z.string().min(1), parentId: z.string().min(1) };
const decisionValue = z.enum(['confirmed', 'rejected', 'needs_research']);
const fields = { decision: decisionValue, note: z.string().trim().max(4000).optional() };
const subject = z.discriminatedUnion('subjectType', [z.object(person), z.object(edge)]);
const decision = z.discriminatedUnion('subjectType', [z.object({ ...person, ...fields }), z.object({ ...edge, ...fields })]);

export function createVerificationRouter(store: PostgresStore = postgresService) {
  const router = Router();
  const verification = createVerificationService(store);

  router.use('/:dbId', async (_req, _res, next) => {
    if (!store.isConfigured()) throw new VerificationError('Guided verification requires PostgreSQL. Configure DATABASE_URL and index this tree.', 503);
    await store.initDb();
    next();
  });

  router.get('/:dbId/next', async (req, res) => {
    const { after, progress } = req.query;
    if (after !== undefined && typeof after !== 'string') throw new VerificationError('Invalid skip cursor.', 400);
    const data = progress === 'true'
      ? await verification.overview(req.params.dbId, after)
      : await verification.next(req.params.dbId, after);
    res.json({ success: true, data });
  });

  router.get('/:dbId/progress', async (req, res) => {
    res.json({ success: true, data: await verification.progress(req.params.dbId) });
  });

  router.get('/:dbId/decisions', async (req, res) => {
    const filter = decisionValue.safeParse(req.query.decision);
    if (!filter.success) throw new VerificationError('Choose confirmed, rejected or needs_research.', 400);
    res.json({ success: true, data: await verification.listDecisions(req.params.dbId, filter.data) });
  });

  router.put('/:dbId/decisions', async (req, res) => {
    const input = decision.safeParse(req.body);
    if (!input.success) throw new VerificationError('Provide a valid subject, decision and optional note of up to 4,000 characters.', 400);
    await verification.decide(req.params.dbId, input.data);
    res.json({ success: true, data: null });
  });

  router.delete('/:dbId/decisions', async (req, res) => {
    const input = subject.safeParse(req.body);
    if (!input.success) throw new VerificationError('Provide a valid verification subject.', 400);
    await verification.clear(req.params.dbId, input.data);
    res.json({ success: true, data: null });
  });

  router.use((error: unknown, _req: unknown, res: Response, next: NextFunction) => {
    if (error instanceof VerificationError) {
      res.status(error.status).json({ success: false, error: error.message });
    } else if (isQueryStoreUnavailable(error)) {
      res.status(503).json({ success: false, error: 'Guided verification requires PostgreSQL. Make sure PostgreSQL is running and try again.' });
    } else {
      next(error);
    }
  });

  return router;
}

export const verificationRouter = createVerificationRouter();
