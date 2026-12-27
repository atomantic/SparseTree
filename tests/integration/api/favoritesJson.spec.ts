import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../../server/src/middleware/errorHandler.js';
import { createFavoritesRouter } from '../../../server/src/routes/favorites.routes.js';
import { databaseService } from '../../../server/src/services/database.service.js';
import { DATA_DIR } from '../../../server/src/utils/paths.js';

vi.mock('../../../server/src/utils/paths.js', async (importOriginal) => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const actual = await importOriginal<typeof import('../../../server/src/utils/paths.js')>();
  return { ...actual, DATA_DIR: mkdtempSync(join(tmpdir(), 'sparsetree-json-favorites-')) };
});

describe('JSON favorites API', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/favorites', createFavoritesRouter());
  app.use(errorHandler);

  const sibling = path.join(DATA_DIR, 'unrelated.json');
  const contents = '{"unchanged":true}';

  beforeAll(() => {
    vi.spyOn(databaseService, 'isPostgresEnabled').mockResolvedValue(false);
    writeFileSync(sibling, contents);
  });

  afterAll(() => {
    vi.restoreAllMocks();
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it.each([
    ['post', 'family/person'],
    ['delete', 'family/person'],
    ['post', '../../unrelated'],
    ['delete', '../../unrelated'],
  ] as const)('rejects %s with an encoded invalid person ID %s', async (method, personId) => {
    const favoritesDir = path.join(DATA_DIR, 'favorites');
    const previousEntries = readdirSync(favoritesDir, { recursive: true }).sort();
    // The traversal ID would resolve to the unrelated sentinel outside favorites
    // if the service did not validate the decoded path parameter.
    const url = `/api/favorites/db/test-db/${encodeURIComponent(personId)}`;
    const call = request(app)[method](url);
    const response = await (method === 'post' ? call.send({ whyInteresting: 'Test favorite' }) : call)
      .expect(400);

    expect(response.body).toEqual({ success: false, error: 'Invalid file identifier' });
    expect(readdirSync(DATA_DIR).sort()).toEqual(['favorites', 'unrelated.json']);
    expect(readFileSync(sibling, 'utf8')).toBe(contents);
    expect(readdirSync(favoritesDir, { recursive: true }).sort()).toEqual(previousEntries);
  });

  it('writes and deletes a favorite with ordinary IDs', async () => {
    const url = '/api/favorites/db/test-db/ABCD-123';
    const favorite = path.join(DATA_DIR, 'favorites', 'test-db', 'ABCD-123.json');
    await request(app).post(url).send({ whyInteresting: 'Test favorite' }).expect(200);
    expect(JSON.parse(readFileSync(favorite, 'utf8'))).toMatchObject({ isFavorite: true });
    await request(app).delete(url).expect(200);
    expect(readdirSync(path.dirname(favorite))).toEqual([]);
  });
});
