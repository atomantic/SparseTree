import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createServerApp, jsonBody } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { augmentationService, createAugmentationService } from '../../../server/src/services/augmentation.service.ts';
import { createIdMappingService, idMappingService } from '../../../server/src/services/id-mapping.service.ts';

const fetchHtmlMock = vi.hoisted(() => vi.fn(async () => '<title>Test Person | WikiTree FREE Family Tree</title>'));
vi.mock('../../../server/src/utils/fetchHtml.ts', () => ({ fetchHtml: fetchHtmlMock }));
import { linkWikiTree } from '../../../server/src/services/platform-linking.service.ts';
import { augmentationRouter } from '../../../server/src/routes/augmentation.routes.ts';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const PERSON = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const app = createServerApp().use(jsonBody()).use('/api/augment', augmentationRouter);

describePostgres('PostgreSQL WikiTree identity links', () => {
  const schema = `sparsetree_wikitree_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let identities: ReturnType<typeof createIdMappingService>;
  let augmentation: ReturnType<typeof createAugmentationService>;
  let directory: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = createPostgresService({ pool: new Pool({ connectionString, options: `-c search_path=${schema}` }) });
    await store.initDb();
    directory = await mkdtemp(path.join(tmpdir(), 'sparsetree-platform-links-'));
    identities = createIdMappingService(store);
    augmentation = createAugmentationService(store, path.join(directory, 'augment'), async () => true);
  });

  beforeEach(async () => {
    await rm(path.join(directory, 'augment'), { recursive: true, force: true });
    await store.run('TRUNCATE person CASCADE');
    await store.run("INSERT INTO person (person_id, display_name) VALUES (@id, 'Test Person')", { id: PERSON });
    await store.run("INSERT INTO external_identity (person_id, source, external_id) VALUES (@id, 'familysearch', 'FS-PERSON')", { id: PERSON });
    vi.spyOn(databaseService, 'isPostgresEnabled').mockResolvedValue(true);
    vi.spyOn(idMappingService, 'resolveId').mockImplementation(identities.resolveId);
    vi.spyOn(idMappingService, 'registerExternalId').mockImplementation(identities.registerExternalId);
    vi.spyOn(augmentationService, 'assertWritable').mockImplementation(augmentation.assertWritable);
    vi.spyOn(augmentationService, 'updateAugmentation').mockImplementation(augmentation.updateAugmentation.bind(augmentation));
    fetchHtmlMock.mockResolvedValue('<title>Test Person | WikiTree FREE Family Tree</title>');
  });

  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it('stores a newly linked WikiTree profile in augmentation and external identity', async () => {
    const url = 'https://www.wikitree.com/wiki/Smith-42';
    const result = await linkWikiTree('FS-PERSON', url);

    expect(result.platforms).toEqual([expect.objectContaining({ platform: 'wikitree', externalId: 'Smith-42', url })]);
    expect(await identities.getExternalId(PERSON, 'wikitree')).toBe('Smith-42');
    expect(await store.queryOne<{ url: string }>(
      "SELECT url FROM external_identity WHERE person_id = @id AND source = 'wikitree'", { id: PERSON },
    )).toEqual({ url });
  });

  it('does not register LinkedIn profile IDs as provider identities', async () => {
    await augmentation.addPlatform('FS-PERSON', 'linkedin', 'https://www.linkedin.com/in/test-person', 'test-person', {
      registerIdentity: false,
    });

    expect(await identities.getExternalId(PERSON, 'linkedin')).toBeUndefined();
  });

  it('changes and removes a provider link without affecting downloaded photos or other identities', async () => {
    const base = '/api/augment/FS-PERSON';
    const oldUrl = 'https://www.wikitree.com/wiki/Smith-42';
    const newUrl = 'https://www.wikitree.com/wiki/Jones-84';
    await linkWikiTree('FS-PERSON', oldUrl);
    await identities.registerExternalId(PERSON, 'wikitree', 'Stale-93');
    const other = await identities.createPerson('Other person', 'wikitree', 'Other-1');

    await augmentation.updateAugmentation(PERSON, data => {
      data.platforms[0].photoUrl = 'https://www.wikitree.com/old.jpg';
      data.platforms[0].verified = true;
      data.descriptions.push({ source: 'wikitree', text: 'Old description' });
    });
    await augmentation.addDescription(PERSON, 'Research note', 'local');
    await augmentation.addPhoto(PERSON, 'https://www.wikitree.com/old.jpg', 'wikitree', true, 'saved.jpg');

    const changed = await request(app).post(`${base}/wikitree`).send({ url: newUrl }).expect(200);
    expect(changed.body.data.platforms).toEqual([
      expect.objectContaining({ platform: 'wikitree', externalId: 'Jones-84', url: newUrl }),
    ]);
    expect(changed.body.data.platforms[0].photoUrl).toBe('https://www.wikitree.com/old.jpg');
    expect(changed.body.data.platforms[0]).not.toHaveProperty('verified');
    expect(changed.body.data.descriptions).toEqual([
      expect.objectContaining({ source: 'wikitree', text: 'Old description' }),
      expect.objectContaining({ source: 'local', text: 'Research note' }),
    ]);
    expect(await identities.getCanonicalId('wikitree', 'Smith-42')).toBeUndefined();
    expect(await identities.getCanonicalId('wikitree', 'Stale-93')).toBeUndefined();
    expect(await identities.getCanonicalId('wikitree', 'Jones-84')).toBe(PERSON);

    await augmentation.addDescription(PERSON, 'New provider description', 'wikitree');
    await request(app).delete(`${base}/platforms/familysearch`).expect(400);
    const removed = await request(app).delete(`${base}/platforms/wikitree`).expect(200);
    expect(removed.body.data).toMatchObject({
      platforms: [],
      descriptions: [expect.objectContaining({ source: 'local' })],
      photos: [expect.objectContaining({ source: 'wikitree', localPath: 'saved.jpg', isPrimary: true })],
    });
    expect(await identities.getCanonicalId('wikitree', 'Jones-84')).toBeUndefined();
    expect(await identities.getCanonicalId('wikitree', 'Other-1')).toBe(other);
    expect(await identities.getCanonicalId('familysearch', 'FS-PERSON')).toBe(PERSON);
    expect(await augmentation.getAugmentation(PERSON)).toEqual(removed.body.data);

    await request(app).post(`${base}/wikitree`).send({ url: oldUrl }).expect(200);
    expect(await identities.getCanonicalId('wikitree', 'Smith-42')).toBe(PERSON);
  });

  it('rolls back an Ancestry replacement if registering the new identity fails', async () => {
    const oldProfile = {
      url: 'https://www.ancestry.com/family-tree/person/tree/1/person/42/facts',
      externalId: '42',
    };
    await augmentation.addPlatform('FS-PERSON', 'ancestry', oldProfile.url, oldProfile.externalId);

    await store.run(`ALTER TABLE external_identity ADD CONSTRAINT reject_test_id CHECK (external_id <> '84')`);
    try {
      const newUrl = 'https://www.ancestry.com/family-tree/person/tree/1/person/84/facts';
      await expect(augmentation.addPlatform(PERSON, 'ancestry', newUrl, '84', { replaceLink: true })).rejects.toThrow('reject_test_id');
      expect(await augmentation.getLinkedPlatforms(PERSON)).toEqual([
        expect.objectContaining(oldProfile),
      ]);
      expect(await identities.getCanonicalId('ancestry', '42')).toBe(PERSON);
      expect(await identities.getCanonicalId('ancestry', '84')).toBeUndefined();
    } finally {
      await store.run('ALTER TABLE external_identity DROP CONSTRAINT reject_test_id');
    }
  });

  it('preserves existing identities when discovery adds a platform link', async () => {
    await identities.registerExternalId(PERSON, 'wikitree', 'Previous-42');
    await augmentation.addPlatform('FS-PERSON', 'wikitree', 'https://www.wikitree.com/wiki/Discovered-84', 'Discovered-84');
    expect(await identities.getCanonicalId('wikitree', 'Previous-42')).toBe(PERSON);
    expect(await identities.getCanonicalId('wikitree', 'Discovered-84')).toBe(PERSON);
  });

  it('backfills stored WikiTree links and skips identities already assigned', async () => {
    await store.run("INSERT INTO person (person_id, display_name) VALUES ('backfill-owner', 'Backfill owner'), ('existing-owner', 'Existing owner')");
    await store.run("INSERT INTO external_identity (person_id, source, external_id) VALUES ('existing-owner', 'wikitree', 'Existing-8')");
    await store.run(`INSERT INTO person_augmentation (person_id, data) VALUES
      ('backfill-owner', @data::jsonb)`, {
      data: JSON.stringify({ platforms: [
        { platform: 'wikitree', externalId: 'New-7', url: 'https://www.wikitree.com/wiki/New-7' },
        { platform: 'wikitree', externalId: 'Existing-8', url: 'https://www.wikitree.com/wiki/Existing-8' },
        { platform: 'ancestry', externalId: 'Tree-1' },
        { platform: 'wikitree', externalId: '' },
      ] }),
    });

    const migration = await readFile(new URL('../../../server/src/db/postgres-migrations/003_register_wikitree_identities.sql', import.meta.url), 'utf8');
    await store.run(migration);
    await store.run(migration);

    expect(await store.queryAll<{ person_id: string; external_id: string; url: string | null }>(
      "SELECT person_id, external_id, url FROM external_identity WHERE source = 'wikitree' ORDER BY external_id",
    )).toEqual([
      { person_id: 'existing-owner', external_id: 'Existing-8', url: null },
      { person_id: 'backfill-owner', external_id: 'New-7', url: 'https://www.wikitree.com/wiki/New-7' },
    ]);
  });
});
