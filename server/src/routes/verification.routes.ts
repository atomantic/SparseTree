import { createRouter, type Response, type NextFunction } from '../lib/http.ts';
import type { VerificationDecision as DecisionValue, VerificationDecisionInput, VerificationSubject } from '@fsf/shared';
import { postgresService } from '../db/postgres.service.ts';
import { isQueryStoreUnavailable } from '../services/database.service.ts';
import type { PostgresStore } from '../services/postgres-database.ts';
import { createVerificationService, VerificationError } from '../services/verification.service.ts';

const DECISIONS = new Set(['confirmed', 'rejected', 'needs_research']);
function validDecision(value: unknown): value is DecisionValue {
  return typeof value === 'string' && DECISIONS.has(value);
}

function parseSubject(value: unknown): VerificationSubject | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (typeof input.personId !== 'string' || !input.personId) return null;
  if (input.subjectType === 'person' && input.parentId === undefined) {
    return { subjectType: 'person', personId: input.personId };
  }
  if (input.subjectType === 'parent_edge' && typeof input.parentId === 'string' && input.parentId.length > 0) {
    return { subjectType: 'parent_edge', personId: input.personId, parentId: input.parentId };
  }
  return null;
}

function parseDecision(value: unknown): VerificationDecisionInput | null {
  const subject = parseSubject(value);
  if (!subject || !value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  if (!validDecision(input.decision)) return null;
  if (input.note !== undefined && typeof input.note !== 'string') return null;
  const note = typeof input.note === 'string' ? input.note.trim() : undefined;
  if (note !== undefined && note.length > 4000) return null;
  return subject.subjectType === 'person'
    ? { subjectType: 'person', personId: subject.personId, decision: input.decision, ...(note === undefined ? {} : { note }) }
    : { subjectType: 'parent_edge', personId: subject.personId, parentId: subject.parentId,
        decision: input.decision, ...(note === undefined ? {} : { note }) };
}

export function createVerificationRouter(store: PostgresStore = postgresService) {
  const router = createRouter();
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
    const filter = req.query.decision;
    if (!validDecision(filter)) throw new VerificationError('Choose confirmed, rejected or needs_research.', 400);
    res.json({ success: true, data: await verification.listDecisions(req.params.dbId, filter) });
  });

  router.put('/:dbId/decisions', async (req, res) => {
    const input = parseDecision(req.body);
    if (!input) throw new VerificationError('Provide a valid subject, decision and optional note of up to 4,000 characters.', 400);
    await verification.decide(req.params.dbId, input);
    res.json({ success: true, data: null });
  });

  router.delete('/:dbId/decisions', async (req, res) => {
    const input = parseSubject(req.body);
    if (!input) throw new VerificationError('Provide a valid verification subject.', 400);
    await verification.clear(req.params.dbId, input);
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
