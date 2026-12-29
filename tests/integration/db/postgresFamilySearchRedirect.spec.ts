import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPostgresService, postgresService } from '../../../server/src/db/postgres.service.ts';
import { loadFamilySearchTreeFromJson } from '../../../server/src/lib/json-tree-loader.ts';
import { createPostgresWriter, lockPostgresRebuild } from '../../../server/src/lib/postgres-writer.ts';
import { browserService } from '../../../server/src/services/browser.service.ts';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { familySearchRefreshService } from '../../../server/src/services/familysearch-refresh.service.ts';
import { idMappingService } from '../../../server/src/services/id-mapping.service.ts';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.ts';
import { scraperService } from '../../../server/src/services/scraper.service.ts';
import { createFamilySearchResponse } from '../../utils/fixtures.ts';

const test = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
  const directory = connectionString ? mkdtempSync(join(tmpdir(), 'sparsetree-fs-redirect-')) : undefined;
  return { connectionString, directory, get: vi.fn() };
});

vi.mock('../../../server/src/lib/familysearch/client.ts', () => ({ createFamilySearchClient: () => ({ get: test.get }) }));
vi.mock('../../../server/src/utils/paths.ts', async importOriginal => {
  const original = await importOriginal<typeof import('../../../server/src/utils/paths.ts')>();
  return test.directory ? { ...original, PROVIDER_CACHE_DIR: test.directory, SCRAPE_DIR: path.join(test.directory, 'scraped') } : original;
});

const describePostgres = test.connectionString ? describe : describe.skip;
const ROOT = 'ROOT-449';
const OLD = 'OLD-449';
const SURVIVOR = 'NEW-449';
const conflict = `FamilySearch merged ${OLD} into ${SURVIVOR}, who is already a separate person in SparseTree. Nothing was changed.`;

describePostgres('FamilySearch redirects on PostgreSQL', () => {
  const schema = `sparsetree_fs_redirect_${process.pid}_${Date.now()}`;
  const personDir = path.join(test.directory ?? '', 'familysearch');
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let writer: ReturnType<typeof createPostgresWriter>;
  let people: ReturnType<typeof createPostgresDatabase>;

  const cache = (id: string, name: string, parents?: string[]) => writeFile(path.join(personDir, `${id}.json`),
    JSON.stringify(createFamilySearchResponse({ id, name, parents })));

  const rebuild = async () => {
    const { database, missingPersonIds } = await loadFamilySearchTreeFromJson({
      rootExternalId: ROOT, personDir, aliases: await idMappingService.getFamilySearchAliases(),
    });
    expect(missingPersonIds).toEqual([]);
    return writer.rebuildDatabase({ rootExternalId: ROOT, database });
  };

  const saveLocalData = (dbId: string, personId: string, name: string) => store.transaction(async tx => {
    await tx.run(`INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value)
      VALUES (@personId, 'person', @personId, 'name', @name)`, { personId, name });
    await tx.run(`INSERT INTO favorite (db_id, person_id, why_interesting)
      VALUES (@dbId, @personId, @name)`, { dbId, personId, name });
  });

  const snapshot = async () => ({
    rows: await Promise.all(['person', 'external_identity', 'database_membership', 'parent_edge', 'local_override', 'favorite']
      .map(table => store.queryAll(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)`))),
    files: await Promise.all((await readdir(personDir)).sort().map(async name => [name, await readFile(path.join(personDir, name), 'utf8')])),
  });

  beforeAll(async () => {
    admin = new Pool({ connectionString: test.connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = createPostgresService({ pool: new Pool({ connectionString: test.connectionString, options: `-c search_path=${schema}` }) });
    await store.initDb();
    writer = createPostgresWriter(store);
    people = createPostgresDatabase(store);
  });

  beforeEach(async () => {
    await store.run('TRUNCATE person, database_info, local_override CASCADE');
    await rm(personDir, { recursive: true, force: true });
    await mkdir(personDir);
    await cache(ROOT, 'Child', [OLD]);
    await cache(OLD, 'Original profile');
    vi.spyOn(postgresService, 'queryOne').mockImplementation(store.queryOne);
    vi.spyOn(postgresService, 'queryAll').mockImplementation(store.queryAll);
    vi.spyOn(postgresService, 'transaction').mockImplementation(store.transaction);
    vi.spyOn(databaseService, 'getPerson').mockImplementation(people.getPerson);
    vi.spyOn(browserService, 'verifyAndReconnect').mockResolvedValue(true);
    vi.spyOn(browserService, 'getFamilySearchToken').mockResolvedValue({ token: 'test-token', cookies: [] });
    test.get.mockResolvedValue({ statusCode: 200, data: createFamilySearchResponse({ id: SURVIVOR, name: 'Surviving profile' }) });
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
    if (test.directory) await rm(test.directory, { recursive: true, force: true });
  });

  it('keeps the same edited, favorited person and uses the surviving ID after rebuilding', async () => {
    const original = await rebuild();
    const personId = original.personIds.get(OLD)!;
    await saveLocalData(original.databaseId, personId, 'Locally edited parent');

    expect(await familySearchRefreshService.refreshPerson(original.databaseId, OLD))
      .toMatchObject({ success: true, newFsId: SURVIVOR, person: { id: personId, externalId: SURVIVOR } });
    expect(await idMappingService.getFamilySearchAliases()).toEqual(new Map([[OLD, SURVIVOR]]));
    expect(JSON.parse(await readFile(path.join(personDir, `${OLD}.json`), 'utf8')))
      .toEqual(createFamilySearchResponse({ id: OLD, name: 'Original profile' }));
    await rm(path.join(personDir, `${OLD}.json`));

    const rebuilt = await rebuild();
    expect(rebuilt.personIds.get(OLD)).toBe(personId);
    expect(rebuilt.personCount).toBe(2);
    expect(await people.getPerson(original.databaseId, OLD)).toMatchObject({ id: personId, name: 'Locally edited parent', externalId: SURVIVOR });
    expect(await people.getPerson(original.databaseId, SURVIVOR)).toMatchObject({ id: personId, name: 'Locally edited parent' });
    expect(await store.queryOne('SELECT display_name FROM person WHERE person_id = @personId', { personId }))
      .toEqual({ display_name: 'Surviving profile' });
    expect(await store.queryAll(`SELECT f.person_id, f.why_interesting FROM favorite f
      JOIN database_membership dm USING (person_id, db_id) WHERE f.db_id = @dbId`, { dbId: original.databaseId }))
      .toEqual([{ person_id: personId, why_interesting: 'Locally edited parent' }]);

    // Cached relatives can refer to both external IDs at once.
    await cache(ROOT, 'Child', [OLD, SURVIVOR]);
    expect((await rebuild()).personCount).toBe(2);
    expect(await store.queryOne('SELECT count(*)::int AS count FROM person')).toEqual({ count: 2 });
    expect(await idMappingService.getExternalId(personId, 'familysearch')).toBe(SURVIVOR);
  });

  it('leaves both people and their files alone when the survivor belongs to someone else', async () => {
    await cache(ROOT, 'Child', [OLD, SURVIVOR]);
    await cache(SURVIVOR, 'Separate person');
    const { databaseId, personIds } = await rebuild();
    await saveLocalData(databaseId, personIds.get(OLD)!, 'Original local edits');
    await saveLocalData(databaseId, personIds.get(SURVIVOR)!, 'Separate local edits');
    const before = await snapshot();

    expect(await familySearchRefreshService.refreshPerson(databaseId, OLD)).toMatchObject({ success: false, error: conflict });
    expect(await snapshot()).toEqual(before);

    const page = {
      url: () => `https://www.familysearch.org/tree/person/details/${SURVIVOR}`,
      goto: vi.fn(), waitForLoadState: vi.fn().mockResolvedValue(undefined), waitForTimeout: vi.fn(),
      evaluate: vi.fn().mockResolvedValue({ isDeleted: false }), close: vi.fn().mockResolvedValue(undefined),
    };
    vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
    vi.spyOn(browserService, 'createPage').mockResolvedValue(page as unknown as Page);

    await expect(scraperService.scrapePerson(OLD)).rejects.toThrow(conflict);
    expect(page.evaluate).toHaveBeenCalledTimes(1);
    expect(page.close).toHaveBeenCalledOnce();
    expect(await snapshot()).toEqual(before);
    expect(await readdir(test.directory!)).toEqual(['familysearch']);
  });

  it('leaves the cache alone if another person acquires the ID while refresh waits for the lock', async () => {
    const { databaseId, personIds } = await rebuild();
    const started = Promise.withResolvers<void>();
    vi.spyOn(postgresService, 'transaction').mockImplementation(work => store.transaction(async tx => {
      started.resolve();
      return work(tx);
    }));
    let refresh: ReturnType<typeof familySearchRefreshService.refreshPerson> | undefined;

    const competingOwner = await store.transaction(async tx => {
      await lockPostgresRebuild(tx);
      refresh = familySearchRefreshService.refreshPerson(databaseId, OLD);
      await Promise.race([started.promise, refresh.then(() => {
        throw new Error('Refresh completed before waiting for the rebuild lock');
      })]);
      return idMappingService.createPerson('Competing local person', 'familysearch', SURVIVOR, undefined, tx);
    });

    expect(await refresh).toMatchObject({ success: false, error: conflict });
    expect(await idMappingService.getCanonicalId('familysearch', SURVIVOR)).toBe(competingOwner);
    expect(await idMappingService.getCanonicalId('familysearch', OLD)).toBe(personIds.get(OLD));
    expect((await readdir(personDir)).sort()).toEqual([`${OLD}.json`, `${ROOT}.json`].sort());
  });
});
