import { createServerApp, jsonBody } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../../server/src/middleware/errorHandler.ts';
import { logger } from '../../../server/src/lib/logger.ts';
import { createDatabaseRoutes } from '../../../server/src/routes/database.routes.ts';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';
import { exportRoutes } from '../../../server/src/routes/export.routes.ts';
import { gedcomRouter } from '../../../server/src/routes/gedcom.routes.ts';
import { exportService } from '../../../server/src/services/export.service.ts';
import { gedcomService } from '../../../server/src/services/gedcom.service.ts';
import { createJsonDatabase } from '../../../server/src/services/json-database.ts';
import { createPostgresDatabase, DatabaseNotFoundError } from '../../../server/src/services/postgres-database.ts';

afterEach(() => vi.restoreAllMocks());

describe('API error status handling', () => {
  it('returns parser errors as 400 and 413 with the error envelope and warning logs', async () => {
    const server = createServerApp();
    server.use(jsonBody({ limit: 100 }));
    server.post('/', (_req, res) => res.json({ success: true }));
    server.use(errorHandler);
    const warning = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});

    const malformed = await request(server).post('/').set('Content-Type', 'application/json').send('{').expect(400);
    expect(malformed.body).toEqual({ success: false, error: expect.any(String) });
    const tooLarge = await request(server).post('/').send({ value: 'x'.repeat(200) }).expect(413);
    expect(tooLarge.body).toEqual({ success: false, error: expect.any(String) });
    expect(warning).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();
  });

  it('returns a missing JSON database as 404', async () => {
    const json = createJsonDatabase('/tmp/sparsetree-error-handler-missing', '/tmp/sparsetree-error-handler-no-samples');
    await expect(json.getDatabaseInfo('missing')).rejects.toBeInstanceOf(DatabaseNotFoundError);
    await expect(json.getDatabase('missing')).rejects.toBeInstanceOf(DatabaseNotFoundError);

    const server = createServerApp();
    server.get('/', async (_req, res) => res.json(await json.getDatabaseInfo('missing')));
    server.use(errorHandler);
    const response = await request(server).get('/').expect(404);
    expect(response.body).toEqual({ success: false, error: 'Database missing not found' });
  });

  it('returns 404 for missing trees on database, person, JSON export and GEDCOM export routes', async () => {
    const missing = () => Promise.reject(new DatabaseNotFoundError('Database missing not found'));
    const databaseService = {
      listDatabases: vi.fn(), getDatabaseInfo: missing, getTreeStats: missing,
      getOnThisDay: vi.fn(), deleteDatabase: vi.fn(),
    };
    const personService = { listPersons: missing, getPerson: missing };
    vi.spyOn(exportService, 'exportJson').mockImplementation(missing);
    vi.spyOn(gedcomService, 'exportToGedcom').mockImplementation(missing);
    const server = createServerApp();
    server.use('/api/databases', createDatabaseRoutes(databaseService as never));
    server.use('/api/persons', createPersonRoutes({ personService: personService as never }));
    server.use('/api/export', exportRoutes);
    server.use('/api/gedcom', gedcomRouter);
    server.use(errorHandler);

    for (const route of [
      '/api/databases/missing', '/api/persons/missing', '/api/export/missing/json',
      '/api/gedcom/export/missing', '/api/databases/missing/stats',
    ]) {
      const response = await request(server).get(route).expect(404);
      expect(response.body).toEqual({ success: false, error: 'Database missing not found' });
    }
  });

  it('returns 404 and 409 statuses from createRoot and handles an absent request body', async () => {
    const store = {
      queryOne: vi.fn(async (sql: string, params: { id?: string }) => {
        if (sql.includes('FROM person')) return params.id === 'root' ? { person_id: 'root' } : null;
        return params.id === 'root' ? { db_id: 'root' } : null;
      }),
    };
    const databaseService = createPostgresDatabase(store as never);
    const server = createServerApp();
    server.use(jsonBody());
    server.use('/api/databases', createDatabaseRoutes(databaseService as never));
    server.use(errorHandler);

    const missingBody = await request(server).post('/api/databases').expect(400);
    expect(missingBody.body).toEqual({ success: false, error: 'personId is required' });
    const unknownPerson = await request(server).post('/api/databases').send({ personId: 'unknown' }).expect(404);
    expect(unknownPerson.body).toEqual({ success: false, error: 'Person not found in database' });
    const existingRoot = await request(server).post('/api/databases').send({ personId: 'root' }).expect(409);
    expect(existingRoot.body).toEqual({ success: false, error: 'Person is already a root' });
  });

  it('keeps unexpected failures at 500 and logs their stack trace', async () => {
    const failure = new Error('database unavailable');
    const server = createServerApp();
    server.get('/', (_req, _res, next) => next(failure));
    server.use(errorHandler);
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const warning = vi.spyOn(logger, 'warn').mockImplementation(() => {});

    const response = await request(server).get('/').expect(500);
    expect(response.body).toEqual({ success: false, error: 'database unavailable' });
    expect(error).toHaveBeenCalledWith('server', expect.stringContaining(failure.stack!));
    expect(warning).not.toHaveBeenCalled();
  });
});
