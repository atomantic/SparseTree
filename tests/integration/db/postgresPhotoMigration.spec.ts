import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createServerApp } from '../../../server/src/lib/http.ts';
import { Pool } from 'pg';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { createIdMappingService } from '../../../server/src/services/id-mapping.service.ts';
import { createBlobService } from '../../../server/src/services/blob.service.ts';
import { personService } from '../../../server/src/services/person.service.ts';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';
import { browserRouter } from '../../../server/src/routes/browser.routes.ts';
import { createFamilySearchResponse } from '../../utils/fixtures.ts';

const photoDirectory = vi.hoisted(() => ({ current: '' }));
vi.mock('../../../server/src/utils/paths.ts', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../server/src/utils/paths.ts')>();
  return {
    ...actual,
    get PHOTOS_DIR() { return photoDirectory.current; },
    hasLocalPhoto: (id: string, source: Parameters<typeof actual.hasLocalPhoto>[1]) =>
      actual.hasLocalPhoto(id, source, photoDirectory.current),
  };
});

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const run = promisify(execFile);
const projectDir = join(import.meta.dirname, '../../..');

function getApi(personId: string) {
  const app = createServerApp();
  app.use('/api/browser', browserRouter);
  app.use('/api/persons', createPersonRoutes({
    personService: {
      ...personService,
      getPerson: async () => ({ id: personId, name: 'Test Person', living: false, parents: [], children: [], lifespan: '' }),
    },
    databaseService: { ...databaseService, getPersonsBatch: async () => [] },
  }));
  return request(app);
}

describePostgres('photo migration after enabling PostgreSQL', () => {
  it('restores person photos without changing existing files, including on dry run and retry', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'sparsetree-photo-migration-'));
    const dataDir = join(directory, 'data');
    const photosDir = join(dataDir, 'photos');
    photoDirectory.current = photosDir;
    const schema = `sparsetree_photo_migration_${process.pid}_${Date.now()}`;
    const admin = new Pool({ connectionString });
    const url = new URL(connectionString!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const store = createPostgresService({ connectionString: url.href });
    const runCli = (script: string, ...args: string[]) => run(process.execPath,
      [join(projectDir, 'scripts', script), ...args], { cwd: directory, env: { ...process.env, DATABASE_URL: url.href } });
    const familyRoute = (id: string) => `/api/persons/TEST-123/${id}/family`;
    const photoRoute = (id: string) => `/api/browser/photos/${id}`;
    const portrait = Buffer.from('ffd8ffd9', 'hex');
    const imageBytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
    try {
      await admin.query(`CREATE SCHEMA "${schema}"`);
      await store.initDb();
      await mkdir(photosDir, { recursive: true });
      await mkdir(join(dataDir, 'provider-cache', 'familysearch'), { recursive: true });
      await writeFile(join(dataDir, 'provider-cache/familysearch/TEST-123.json'), JSON.stringify(createFamilySearchResponse()));
      await writeFile(join(photosDir, 'TEST-123.jpg'), portrait);
      await symlink('TEST-123.jpg', join(photosDir, 'TEST-123-familysearch.jpg'));
      const jsonApi = getApi('TEST-123');
      expect((await jsonApi.get(familyRoute('TEST-123')).expect(200)).body.data.photos.primary).toBe(true);
      expect((await jsonApi.get(photoRoute('TEST-123')).expect(200)).body).toEqual(portrait);

      await runCli('rebuild.ts', 'TEST-123');
      const identities = createIdMappingService(store);
      const personId = (await identities.getCanonicalId('familysearch', 'TEST-123'))!;
      expect(personId).toBeDefined();
      const api = getApi(personId);
      expect((await api.get(familyRoute(personId)).expect(200)).body.data.photos.primary).toBe(false);
      await api.get(photoRoute(personId)).expect(404);

      const blobPerson = await identities.createPerson('Blob Test', 'familysearch', 'BLOB-123');
      const blobService = createBlobService({ store, dataDir, photosDir });
      const blob = await blobService.storeBlob(imageBytes, { mimeType: 'image/gif' });
      await blobService.createMedia(blobPerson, blob.hash, 'wikipedia');
      await blobService.createMedia(personId, blob.hash, 'ancestry');
      await api.get(photoRoute(blobPerson)).expect(404);
      const oldCollision = join(photosDir, 'TEST-123-ancestry.jpg');
      const newCollision = join(photosDir, `${personId}-ancestry.jpg`);
      await writeFile(oldCollision, 'old');
      await writeFile(newCollision, 'existing');
      const originalFiles = (await readdir(photosDir)).sort();

      const script = 'migrate-photo-filenames.ts';
      const dryRun = await runCli(script, '--dry-run');
      expect(dryRun.stdout).toContain(`${blobPerson}-wiki.gif`);
      expect((await readdir(photosDir)).sort()).toEqual(originalFiles);
      expect(await readFile(join(photosDir, 'TEST-123.jpg'))).toEqual(portrait);
      const live = await runCli(script);
      expect(live.stdout).toContain('already exists');
      expect((await api.get(familyRoute(personId)).expect(200)).body.data.photos).toMatchObject({ primary: true, familysearch: true });
      expect((await api.get(photoRoute(personId)).expect(200)).body).toEqual(portrait);
      expect(await readFile(join(photosDir, `${personId}-familysearch.jpg`))).toEqual(portrait);
      expect((await getApi(blobPerson).get(familyRoute(blobPerson)).expect(200)).body.data.photos).toMatchObject({ primary: true, wiki: true });
      expect((await api.get(photoRoute(blobPerson)).expect(200).expect('content-type', 'image/gif')).body).toEqual(imageBytes);
      expect(await readFile(oldCollision, 'utf8')).toBe('old');
      expect(await readFile(newCollision, 'utf8')).toBe('existing');
      const finalFiles = (await readdir(photosDir)).sort();
      expect(finalFiles).not.toContain('TEST-123.jpg');
      expect(finalFiles).not.toContain('TEST-123-familysearch.jpg');
      expect(finalFiles).not.toContain(`${personId}-ancestry.gif`);
      expect(await readFile(join(dataDir, blob.path))).toEqual(imageBytes);
      expect((await runCli(script)).stdout).toContain('0 renamed, 0 restored');
      expect((await readdir(photosDir)).sort()).toEqual(finalFiles);
    } finally {
      await store.closeDb();
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
      await rm(directory, { recursive: true, force: true });
    }
  });
});
