import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';
import { createSearchRoutes } from '../../../server/src/routes/search.routes.ts';

const result = { results: [], total: 0, page: 1, limit: 50, totalPages: 0 };
const search = vi.fn().mockResolvedValue(result);
const app = createApp({ env: {}, routers: { search: createSearchRoutes({ search } as never) } });

afterEach(() => vi.clearAllMocks());

describe('GET /api/search/:dbId', () => {
  it('forwards every search filter for the requested database', async () => {
    const query = {
      q: 'Smith', location: 'London', occupation: 'Farmer', birthAfter: '1870', birthBefore: '1900',
      generationMin: '0', generationMax: '1', hasPhoto: 'true', hasBio: 'true', page: '2', limit: '10',
    };
    const response = await request(app).get('/api/search/test-db').query(query).expect(200);

    expect(search).toHaveBeenCalledExactlyOnceWith('test-db', {
      ...query, generationMin: 0, generationMax: 1, hasPhoto: true, hasBio: true, page: 2, limit: 10,
    });
    expect(response.body).toEqual({ success: true, data: result });
  });

  it.each([
    { query: {}, page: 1, limit: 50 },
    { query: { page: '-1', limit: '0' }, page: 1, limit: 50 },
    { query: { page: '99999999999999999999', limit: '999999999' }, page: 1, limit: 100 },
  ])('forwards page $page and limit $limit after normalizing $query', async ({ query, page, limit }) => {
    await request(app).get('/api/search/test-db').query(query).expect(200);

    expect(search).toHaveBeenCalledExactlyOnceWith('test-db', expect.objectContaining({
      generationMin: undefined, generationMax: undefined, hasPhoto: false, hasBio: false, page, limit,
    }));
  });
});
