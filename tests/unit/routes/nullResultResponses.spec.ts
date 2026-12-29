import { createServerApp, jsonBody } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';
import { createDatabaseRoutes } from '../../../server/src/routes/database.routes.ts';
import { createSearchRoutes } from '../../../server/src/routes/search.routes.ts';
import { indexerRoutes } from '../../../server/src/routes/indexer.routes.ts';
import { exportRoutes } from '../../../server/src/routes/export.routes.ts';
import { ancestryTreeRouter } from '../../../server/src/routes/ancestry-tree.routes.ts';
import { pathRoutes } from '../../../server/src/routes/path.routes.ts';
import { indexerService } from '../../../server/src/services/indexer.service.ts';
import { exportService } from '../../../server/src/services/export.service.ts';
import { ancestryTreeService } from '../../../server/src/services/ancestry-tree.service.ts';
import { pathService } from '../../../server/src/services/path.service.ts';
import { errorHandler } from '../../../server/src/middleware/errorHandler.ts';
import { logger } from '../../../server/src/lib/logger.ts';
import { sseManager } from '../../../server/src/utils/sseManager.ts';
import { openSse } from '../../utils/openSse.ts';

const personService = {
  listPersons: vi.fn(),
  getPerson: vi.fn(),
  getPersonTree: vi.fn(),
};
const personSearch = { quickSearch: vi.fn() };
const databaseService = {
  listDatabases: vi.fn(),
  getOnThisDay: vi.fn(),
  deleteDatabase: vi.fn(),
};
const searchService = { search: vi.fn() };

const app = createServerApp();
app.use(jsonBody());
app.use('/api/persons', createPersonRoutes({
  personService: personService as never,
  searchService: personSearch as never,
}));
app.use('/api/databases', createDatabaseRoutes(databaseService as never));
app.use('/api/search', createSearchRoutes(searchService as never));
app.use('/api/indexer', indexerRoutes);
app.use('/api/export', exportRoutes);
app.use('/api/ancestry-tree', ancestryTreeRouter);
app.use('/api/path', pathRoutes);
app.use(errorHandler);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('route results that used to hang or double-send', () => {
  it('returns 404 JSON when a person tree is missing', async () => {
    personService.getPersonTree.mockResolvedValue(null);

    const response = await request(app).get('/api/persons/db-1/missing/tree').expect(404);

    expect(response.body).toEqual({ success: false, error: 'Person not found' });
  });

  it('still returns a found tree', async () => {
    const tree = { id: 'person-1', name: 'Ada', children: [] };
    personService.getPersonTree.mockResolvedValue(tree);

    const response = await request(app).get('/api/persons/db-1/person-1/tree').expect(200);

    expect(response.body).toEqual({ success: true, data: tree });
  });

  it('logs one error and sends one 500 when getPerson rejects', async () => {
    personService.getPerson.mockRejectedValue(new Error('database unavailable'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logged = vi.spyOn(logger, 'error');
    const unhandled: unknown[] = [];
    const onUnhandled = (error: unknown) => { unhandled.push(error); };
    process.on('unhandledRejection', onUnhandled);

    const response = await request(app).get('/api/persons/db-1/person-1');

    process.off('unhandledRejection', onUnhandled);
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ success: false, error: 'database unavailable' });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls.flat().join(' ')).not.toContain('ERR_HTTP_HEADERS_SENT');
    expect(unhandled).toEqual([]);
  });

  it('keeps a missing person as 404 and sends empty lists', async () => {
    personService.getPerson.mockResolvedValue(null);
    personSearch.quickSearch.mockResolvedValue([]);
    personService.listPersons.mockResolvedValue({ results: [], total: 0, page: 1, limit: 50, totalPages: 0 });

    const missing = await request(app).get('/api/persons/db-1/missing').expect(404);
    const quick = await request(app).get('/api/persons/db-1/quick-search?q=zz').expect(200);
    const list = await request(app).get('/api/persons/db-1').expect(200);

    expect(missing.body).toEqual({ success: false, error: 'Person not found' });
    expect(quick.body).toEqual({ success: true, data: [] });
    expect(list.body.data.results).toEqual([]);
  });

  it('returns 500 instead of success when stopping the indexer fails', async () => {
    vi.spyOn(indexerService, 'stopIndexing').mockRejectedValue(new Error('No indexing job is running'));
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => {});

    const response = await request(app).post('/api/indexer/stop').expect(500);

    expect(response.body).toEqual({ success: false, error: 'No indexing job is running' });
    expect(response.body).not.toEqual({ success: true });
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('delivers indexer progress over HTTP and detaches a disconnected observer', async () => {
    const stop = vi.spyOn(indexerService, 'stopIndexing');
    const stream = await openSse(app, '/api/indexer/events');
    try {
      await vi.waitFor(() => expect(stream.text).toContain('"type":"connected"'));
      expect(stream.status).toBe(200);
      expect(sseManager.getClientCount()).toBe(1);
      sseManager.broadcast('progress', { processed: 4 });
      await vi.waitFor(() => expect(stream.text).toContain('event: progress\ndata: {"processed":4}'));
      stream.disconnect();
      await vi.waitFor(() => expect(sseManager.getClientCount()).toBe(0));
      expect(stop).not.toHaveBeenCalled();
    } finally {
      await stream.close();
    }
  });

  it('still reports a successful indexer stop', async () => {
    vi.spyOn(indexerService, 'stopIndexing').mockResolvedValue(undefined);

    const response = await request(app).post('/api/indexer/stop').expect(200);

    expect(response.body).toEqual({ success: true });
  });

  it('sends an empty export instead of hanging', async () => {
    vi.spyOn(exportService, 'exportTsv').mockResolvedValue('');

    const response = await request(app).get('/api/export/db-1/tsv').expect(200);

    expect(response.headers['content-type']).toContain('text/tab-separated-values');
    expect(response.text).toBe('');
  });

  it('keeps ancestry 404s and sends an empty search or anniversary list', async () => {
    vi.spyOn(ancestryTreeService, 'getAncestryTree').mockResolvedValue(null);
    vi.spyOn(ancestryTreeService, 'expandAncestry').mockResolvedValue({ people: [] } as never);
    searchService.search.mockResolvedValue({ results: [], total: 0, page: 1, limit: 50, totalPages: 0 });
    databaseService.getOnThisDay.mockResolvedValue([]);
    databaseService.listDatabases.mockResolvedValue([]);

    const missing = await request(app).get('/api/ancestry-tree/db-1/missing').expect(404);
    const expanded = await request(app).post('/api/ancestry-tree/db-1/expand').send({ fatherId: 'father' }).expect(200);
    const found = await request(app).get('/api/search/db-1?q=nobody').expect(200);
    const anniversaries = await request(app).get('/api/databases/db-1/on-this-day?month=1&day=1').expect(200);
    const databases = await request(app).get('/api/databases').expect(200);

    expect(missing.body).toEqual({ success: false, error: 'Person not found' });
    expect(expanded.body).toEqual({ success: true, data: { people: [] } });
    expect(found.body.data.results).toEqual([]);
    expect(anniversaries.body).toEqual({ success: true, data: [] });
    expect(databases.body).toEqual({ success: true, data: [] });
  });

  it('sends a null path result instead of hanging or reporting 404', async () => {
    vi.spyOn(pathService, 'findPath').mockResolvedValue(null);

    const response = await request(app).post('/api/path/db-1').send({ source: 'a', target: 'b' }).expect(200);

    expect(response.body).toEqual({ success: true, data: null });
  });

  it('returns 500 when deleting a database fails', async () => {
    databaseService.deleteDatabase.mockRejectedValue(new Error('delete failed'));
    vi.spyOn(logger, 'error').mockImplementation(() => {});

    const response = await request(app).delete('/api/databases/db-1').expect(500);

    expect(response.body).toEqual({ success: false, error: 'delete failed' });
  });
});
