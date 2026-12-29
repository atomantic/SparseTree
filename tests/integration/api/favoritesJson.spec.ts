import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServerApp, jsonBody } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../../server/src/middleware/errorHandler.ts';
import { createFavoritesRouter } from '../../../server/src/routes/favorites.routes.ts';
import { augmentationRouter } from '../../../server/src/routes/augmentation.routes.ts';
import { augmentationService } from '../../../server/src/services/augmentation.service.ts';
import { postgresService } from '../../../server/src/db/postgres.service.ts';
import { createDatabaseService, databaseService } from '../../../server/src/services/database.service.ts';
import { AUGMENT_DIR, DATA_DIR } from '../../../server/src/utils/paths.ts';

vi.mock('../../../server/src/utils/paths.ts', async (importOriginal) => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const actual = await importOriginal<typeof import('../../../server/src/utils/paths.ts')>();
  const DATA_DIR = mkdtempSync(join(tmpdir(), 'sparsetree-json-favorites-'));
  return { ...actual, DATA_DIR, AUGMENT_DIR: join(DATA_DIR, 'augment') };
});

describe('JSON favorites API', () => {
  const app = createServerApp();
  app.use(jsonBody());
  app.use('/api/favorites', createFavoritesRouter());
  app.use('/api/augment', augmentationRouter);
  app.use(errorHandler);

  const sibling = path.join(DATA_DIR, 'unrelated.json');
  const contents = '{"unchanged":true}';

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(postgresService, 'isConfigured').mockReturnValue(false);
    const reads = createDatabaseService(postgresService);
    vi.spyOn(databaseService, 'isPostgresEnabled').mockImplementation(reads.isPostgresEnabled);
    vi.spyOn(databaseService, 'assertWritable').mockImplementation(reads.assertWritable);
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

  it('preserves files and serves JSON reads when a previously available PostgreSQL stops', async () => {
    const personId = 'OUTAGE-1';
    const favoriteUrl = `/api/favorites/db/test-db/${personId}`;
    const augmentUrl = `/api/augment/${personId}`;
    const favoritePath = path.join(DATA_DIR, 'favorites', 'test-db', `${personId}.json`);
    const augmentPath = path.join(AUGMENT_DIR, `${personId}.json`);

    await request(app).post(favoriteUrl).send({ whyInteresting: 'Original' }).expect(200);
    await request(app).put(favoriteUrl).send({ whyInteresting: 'Edited' }).expect(200);
    await request(app).put(augmentUrl).send({ customBio: 'Original', customPhotoUrl: 'https://example.test/photo.jpg' }).expect(200);
    await augmentationService.addPlatform(personId, 'wikitree', 'https://www.wikitree.com/wiki/Test-1');
    await augmentationService.addDescription(personId, 'Description', 'custom');
    const original = await augmentationService.getOrCreate(personId);
    await augmentationService.saveAugmentation(original);
    const before = [readFileSync(favoritePath, 'utf8'), readFileSync(augmentPath, 'utf8')];
    const files = readdirSync(DATA_DIR, { recursive: true }).sort();

    vi.mocked(postgresService.isConfigured).mockReturnValue(true);
    vi.spyOn(postgresService, 'initDb').mockResolvedValue({ applied: [], skipped: [] });
    vi.spyOn(postgresService, 'queryOne').mockResolvedValue({ populated: true });
    expect(await databaseService.isPostgresEnabled()).toBe(true);
    vi.spyOn(postgresService, 'isAvailable').mockResolvedValue(false);

    const error = 'PostgreSQL is not available, so nothing was saved';
    for (const response of [
      await request(app).post(favoriteUrl.replace(personId, 'NEW-1')).send({ whyInteresting: 'New' }).expect(503),
      await request(app).put(favoriteUrl).send({ whyInteresting: 'Changed' }).expect(503),
      await request(app).delete(favoriteUrl).expect(503),
      await request(app).put(augmentUrl).send({ customBio: 'Changed', customPhotoUrl: 'https://example.test/other.jpg' }).expect(503),
      await request(app).post(`${augmentUrl}/wikitree`).send({ url: 'https://www.wikitree.com/wiki/Test-2' }).expect(503),
      await request(app).post(`${augmentUrl}/fetch-photo/wikitree`).expect(503),
    ]) {
      expect(response.body).toEqual({ success: false, error });
    }
    await expect(augmentationService.saveAugmentation({ ...original, descriptions: [] })).rejects.toThrow(error);
    expect(readdirSync(DATA_DIR, { recursive: true }).sort()).toEqual(files);
    expect([readFileSync(favoritePath, 'utf8'), readFileSync(augmentPath, 'utf8')]).toEqual(before);
    expect((await request(app).get(favoriteUrl).expect(200)).body.data.whyInteresting).toBe('Edited');
    expect((await request(app).get(augmentUrl).expect(200)).body.data).toEqual(original);
  });
});
