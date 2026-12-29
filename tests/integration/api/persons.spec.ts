import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';

const listPersons = vi.fn().mockResolvedValue({ results: [], total: 0 });
const getPerson = vi.fn().mockResolvedValue(null);
const quickSearch = vi.fn().mockResolvedValue([]);
const app = createApp({
  env: {},
  routers: {
    persons: createPersonRoutes({
      personService: { listPersons, getPerson } as never,
      searchService: { quickSearch } as never,
    }),
  },
});

afterEach(() => vi.clearAllMocks());

describe('person routes', () => {
  it.each([
    { query: {}, page: 1, limit: 50 },
    { query: { page: '2', limit: '10' }, page: 2, limit: 10 },
  ])('forwards person list page $page and limit $limit', async ({ query, page, limit }) => {
    await request(app).get('/api/persons/test-db').query(query).expect(200);

    expect(listPersons).toHaveBeenCalledExactlyOnceWith('test-db', page, limit);
  });

  it('returns 404 for a missing person', async () => {
    const response = await request(app).get('/api/persons/test-db/missing').expect(404);

    expect(getPerson).toHaveBeenCalledExactlyOnceWith('test-db', 'missing');
    expect(response.body).toEqual({ success: false, error: 'Person not found' });
  });

  it('trims the quick-search query and forwards the requested database', async () => {
    const response = await request(app).get('/api/persons/test-db/quick-search').query({ q: '  John  ' }).expect(200);

    expect(quickSearch).toHaveBeenCalledExactlyOnceWith('test-db', 'John');
    expect(response.body).toEqual({ success: true, data: [] });
  });
});
