import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';
import { createFavoritesRouter } from '../../../server/src/routes/favorites.routes.ts';

const setDbFavorite = vi.fn();
const removeDbFavorite = vi.fn();
const app = createApp({
  env: {},
  routers: { favorites: createFavoritesRouter({ favoritesService: { setDbFavorite, removeDbFavorite } as never }) },
});

afterEach(() => vi.resetAllMocks());

describe('database favorites routes', () => {
  const url = '/api/favorites/db/test-db/person-1';

  it('rejects a missing reason before saving a favorite', async () => {
    const response = await request(app).post(url).send({ tags: ['tag'] }).expect(400);

    expect(response.body).toEqual({ success: false, error: 'whyInteresting is required' });
    expect(setDbFavorite).not.toHaveBeenCalled();
  });

  it.each([
    { input: { tags: ['ancestor'] }, tags: ['ancestor'] },
    { input: { tags: [] }, tags: [] },
    { input: {}, tags: [] },
  ])('forwards favorite tags as $tags for $input', async ({ input, tags }) => {
    const favorite = { personId: 'person-1', whyInteresting: 'Ancestor', tags };
    setDbFavorite.mockResolvedValue(favorite);

    const response = await request(app).post(url).send({ whyInteresting: 'Ancestor', ...input }).expect(200);

    expect(setDbFavorite).toHaveBeenCalledExactlyOnceWith('test-db', 'person-1', 'Ancestor', tags);
    expect(response.body).toEqual({ success: true, data: { favorite } });
  });

  it.each(['person-1', 'NONEXISTENT'])('returns 404 when %s has no favorite to remove', async personId => {
    removeDbFavorite.mockResolvedValue(false);

    const response = await request(app).delete(`/api/favorites/db/test-db/${personId}`).expect(404);

    expect(removeDbFavorite).toHaveBeenCalledExactlyOnceWith('test-db', personId);
    expect(response.body).toEqual({ success: false, error: 'Person is not a favorite in this database' });
  });
});
