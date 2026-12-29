import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.js';
import { databaseService } from '../../../server/src/services/database.service.js';
import { augmentationService, createAugmentationService } from '../../../server/src/services/augmentation.service.js';
import { createIdMappingService, idMappingService } from '../../../server/src/services/id-mapping.service.js';

const fetchHtmlMock = vi.hoisted(() => vi.fn(async () => '<title>Test Person | WikiTree FREE Family Tree</title>'));
vi.mock('../../../server/src/utils/fetchHtml.js', () => ({ fetchHtml: fetchHtmlMock }));
import { linkWikiTree } from '../../../server/src/services/platform-linking.service.js';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const PERSON = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ROOT = '/tmp/sparsetree-c1848af3.dsBs6p/issue-382/postgres-wikitree-identity';

describePostgres('PostgreSQL WikiTree identity links', () => {
  const schema = `sparsetree_wikitree_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let identities: ReturnType<typeof createIdMappingService>;
  let augmentation: ReturnType<typeof createAugmentationService>;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = createPostgresService({ pool: new Pool({ connectionString, options: `-c search_path=${schema}` }) });
    await store.initDb();
    await mkdir(ROOT, { recursive: true });
    identities = createIdMappingService(store);
    augmentation = createAugmentationService(store, path.join(ROOT, 'augment'), async () => true);
  });

  beforeEach(async () => {
    await store.run('TRUNCATE person CASCADE');
    await store.run("INSERT INTO person (person_id, display_name) VALUES (@id, 'Test Person')", { id: PERSON });
    await store.run("INSERT INTO external_identity (person_id, source, external_id) VALUES (@id, 'familysearch', 'FS-PERSON')", { id: PERSON });
    vi.spyOn(databaseService, 'isPostgresEnabled').mockResolvedValue(true);
    vi.spyOn(idMappingService, 'resolveId').mockImplementation(identities.resolveId);
    vi.spyOn(idMappingService, 'registerExternalId').mockImplementation(identities.registerExternalId);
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
    await rm(ROOT, { recursive: true, force: true });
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
