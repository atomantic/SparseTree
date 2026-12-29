import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { Pool } from 'pg';
import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@fsf/shared';
import { createPostgresService, postgresService } from '../../../server/src/db/postgres.service.js';
import { createPostgresWriter } from '../../../server/src/lib/postgres-writer.js';
import { loadFamilySearchTreeFromJson } from '../../../server/src/lib/json-tree-loader.js';
import { createPostgresSearch } from '../../../server/src/services/postgres-search.js';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.js';
import { databaseService } from '../../../server/src/services/database.service.js';
import { createIdMappingService } from '../../../server/src/services/id-mapping.service.js';
import { createRelationshipService } from '../../../server/src/services/relationship.service.js';
import { pathService } from '../../../server/src/services/path.service.js';
import { sparseTreeService } from '../../../server/src/services/sparse-tree.service.js';
import { favoritesService } from '../../../server/src/services/favorites.service.js';
import { augmentationService } from '../../../server/src/services/augmentation.service.js';
import { ancestryUpdateService } from '../../../server/src/services/ancestry-update.service.js';
import { personService } from '../../../server/src/services/person.service.js';
import { addProviderMapping, removeProviderMapping } from '../../../server/src/services/provider-mapping.service.js';
import { browserService } from '../../../server/src/services/browser.service.js';
import { getScraper } from '../../../server/src/services/scrapers/index.js';
import * as providerCache from '../../../server/src/utils/providerCache.js';
import { exportRoutes } from '../../../server/src/routes/export.routes.js';
import { personRoutes } from '../../../server/src/routes/person.routes.js';
import { augmentationRouter } from '../../../server/src/routes/augmentation.routes.js';
import { pathRoutes } from '../../../server/src/routes/path.routes.js';
import { mapRouter } from '../../../server/src/routes/map.routes.js';
import { integrityRouter } from '../../../server/src/routes/integrity.routes.js';
import { ancestryUpdateRouter } from '../../../server/src/routes/ancestry-update.routes.js';
import { errorHandler } from '../../../server/src/middleware/errorHandler.js';
import { createFamilySearchResponse } from '../../utils/fixtures.js';

vi.mock('../../../server/src/services/scraper.service.js', () => ({ scraperService: { hasPhoto: () => false } }));
vi.mock('../../../server/src/services/browser.service.js', () => ({ browserService: { verifyAndReconnect: async () => true, createPage: vi.fn() } }));
vi.mock('../../../server/src/services/provider.service.js', () => ({ providerService: { ensureAuthenticated: async () => ({ authenticated: true }) } }));

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const graph: Database = {
  'ROOT-152': { name: 'Root Person', gender: 'female', living: true, parents: ['FATHER-152', 'MOTHER-152'], children: [], lifespan: '1900-', birth: { date: '1900', place: 'London' } },
  'FATHER-152': { name: 'Father Person', gender: 'male', living: false, parents: [], children: ['ROOT-152'], lifespan: '1870-1940', birth: { date: '1870', place: 'York' }, death: { date: '1940', place: 'Missing Place' } },
  'MOTHER-152': { name: 'Mother Person', gender: 'female', living: false, parents: [], children: ['ROOT-152'], lifespan: '1880-', birth: { date: '1880', place: 'Pending Place' } },
};

describePostgres('PostgreSQL relationship and identity services', () => {
  const schema = `sparsetree_relationships_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let identities: ReturnType<typeof createIdMappingService>;
  let root: string;
  let father: string;
  let mother: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}`, connectionTimeoutMillis: 2000 });
    pool.on('error', () => {});
    store = createPostgresService({ pool });
    await store.initDb();
    identities = createIdMappingService(store);
  });
  beforeEach(async () => {
    await store.run('TRUNCATE person, database_info, place_geocode, local_override CASCADE');
    const rebuilt = await createPostgresWriter(store).rebuildDatabase({ rootExternalId: 'ROOT-152', database: graph });
    root = rebuilt.rootPersonId;
    father = rebuilt.personIds.get('FATHER-152')!;
    mother = rebuilt.personIds.get('MOTHER-152')!;
    for (const key of ['queryAll', 'queryOne', 'run', 'transaction', 'isConfigured', 'initDb', 'isAvailable'] as const) {
      vi.spyOn(postgresService, key).mockImplementation(store[key] as never);
    }
    const reads = createPostgresDatabase(store);
    for (const key of ['getDatabaseInfo', 'getAncestorsLimited', 'getDatabase', 'getPerson', 'resolveDbId', 'listPersons'] as const) {
      vi.spyOn(databaseService, key).mockImplementation(reads[key] as never);
    }
    vi.spyOn(databaseService, 'quickSearch').mockImplementation(createPostgresSearch(store, reads).quickSearch);
    vi.spyOn(databaseService, 'isPostgresEnabled').mockResolvedValue(true);
    vi.spyOn(augmentationService, 'getAugmentation').mockResolvedValue(null);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await store.run('DROP TRIGGER IF EXISTS reject_membership ON database_membership');
  });
  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  const app = () => {
    const server = express();
    server.use(express.json());
    server.use('/api/persons', personRoutes);
    server.use('/api/augment', augmentationRouter);
    server.use('/api/export', exportRoutes);
    server.use('/api/path', pathRoutes);
    server.use('/api/map', mapRouter);
    server.use('/api/integrity', integrityRouter);
    server.use('/api/ancestry-update', ancestryUpdateRouter);
    server.use(errorHandler);
    return server;
  };

  it('preserves parent, child, and spouse removals across FamilySearch JSON rebuilds and allows relinking', async ({ onTestFinished }) => {
    const personDir = await mkdtemp(join(tmpdir(), 'sparsetree-relationship-json-'));
    onTestFinished(() => rm(personDir, { recursive: true, force: true }));
    const fixtures = {
      'ROOT-370': createFamilySearchResponse({ id: 'ROOT-370', parents: ['FATHER-370', 'MOTHER-370'] }),
      'FATHER-370': createFamilySearchResponse({ id: 'FATHER-370', spouses: ['MOTHER-370'] }),
      'MOTHER-370': createFamilySearchResponse({ id: 'MOTHER-370', gender: 'Female' }),
    };
    await Promise.all(Object.entries(fixtures).map(([id, fixture]) =>
      writeFile(join(personDir, `${id}.json`), JSON.stringify(fixture))
    ));
    const writer = createPostgresWriter(store);
    const rootExternalId = 'ROOT-370';
    const rebuild = async () => {
      const { database } = await loadFamilySearchTreeFromJson({ rootExternalId, personDir });
      return writer.rebuildDatabase({ rootExternalId, database });
    };
    const { databaseId, rootPersonId: childId, personIds } = await rebuild();
    const fatherId = personIds.get('FATHER-370')!;
    const motherId = personIds.get('MOTHER-370')!;
    const [person1Id, person2Id] = [fatherId, motherId].sort();
    const parent = () => store.queryOne(
      'SELECT source FROM parent_edge WHERE child_id = @childId AND parent_id = @fatherId', { childId, fatherId },
    );
    const spouse = () => store.queryOne(
      'SELECT source FROM spouse_edge WHERE person1_id = @person1Id AND person2_id = @person2Id', { person1Id, person2Id },
    );
    const server = app();
    const unlink = (id: string, relationshipType: string, targetId: string) =>
      request(server).delete(`/api/persons/${databaseId}/${id}/unlink-relationship`).send({ relationshipType, targetId });
    const link = (id: string, relationshipType: string, targetId: string) =>
      request(server).post(`/api/persons/${databaseId}/${id}/link-relationship`).send({ relationshipType, targetId });

    expect(await parent()).toEqual({ source: 'familysearch' });
    expect(await spouse()).toEqual({ source: 'familysearch' });
    await unlink(childId, 'father', fatherId).expect(200);
    await unlink(person2Id, 'spouse', person1Id).expect(200);

    await rebuild();
    expect(await parent()).toBeUndefined();
    expect(await spouse()).toBeUndefined();
    expect(await store.queryAll(
      'SELECT person_id FROM person WHERE person_id = ANY(@ids::text[]) ORDER BY person_id',
      { ids: [...personIds.values()] },
    )).toEqual([...personIds.values()].sort().map(person_id => ({ person_id })));
    expect(await store.queryOne(
      'SELECT source FROM parent_edge WHERE child_id = @childId AND parent_id = @motherId', { childId, motherId },
    )).toEqual({ source: 'familysearch' });

    await link(fatherId, 'child', childId).expect(200);
    await link(person1Id, 'spouse', person2Id).expect(200);
    expect(await store.queryAll("SELECT entity_id FROM local_override WHERE field_name = 'removed'")).toEqual([]);
    await rebuild();
    expect(await parent()).toEqual({ source: 'manual' });
    expect(await spouse()).toEqual({ source: 'manual' });

    await unlink(fatherId, 'child', childId).expect(200);
    await rebuild();
    expect(await parent()).toBeUndefined();
    expect(await spouse()).toEqual({ source: 'manual' });
  });

  it('preserves provider namespaces, confidence ordering, reassignment and removal', async () => {
    await identities.registerExternalId(root, 'ancestry', 'same-id', { confidence: 0.5 });
    await identities.registerExternalId(root, 'ancestry', 'best-id', { confidence: 1 });
    await identities.registerExternalId(father, 'wikitree', 'same-id');
    expect(await identities.resolveId('same-id', 'ancestry')).toBe(root);
    expect(await identities.resolveId('same-id', 'wikitree')).toBe(father);
    expect(await identities.getExternalId(root, 'ancestry')).toBe('best-id');
    await identities.registerExternalId(mother, 'ancestry', 'best-id');
    expect(await identities.getExternalId(root, 'ancestry')).toBe('same-id');
    expect(await identities.removeExternalId('ancestry', 'best-id')).toBe(true);
    expect(await identities.getExternalId(mother, 'ancestry')).toBeUndefined();
    expect(await identities.batchGetCanonicalIds('familysearch', ['ROOT-152', 'missing'])).toEqual(new Map([['ROOT-152', root]]));
    const response = await request(app()).get(`/api/persons/${root}/ROOT-152/identities`).expect(200);
    expect(response.body.data.identities).toContainEqual(expect.objectContaining({ source: 'ancestry', externalId: 'same-id' }));
    expect(await personService.inferParentRole(father)).toBe('father');
    expect(await personService.inferParentRole(mother)).toBe('mother');
    expect(await identities.resolveId('missing')).toBeUndefined();
  });

  it('commits a single person for concurrent creation and rolls back identity failures', async () => {
    const ids = await Promise.all(Array.from({ length: 4 }, () => identities.getOrCreateCanonicalId('ancestry', 'new-id', 'New Person', { living: true })));
    expect(new Set(ids).size).toBe(1);
    expect(await store.queryOne('SELECT living FROM person WHERE person_id = @id', { id: ids[0] })).toEqual({ living: true });
    await expect(identities.createPerson('Duplicate Person', 'ancestry', 'new-id')).rejects.toMatchObject({ code: '23505' });
    expect(await store.queryOne("SELECT person_id FROM person WHERE display_name = 'Duplicate Person'")).toBeUndefined();
    await expect(store.transaction(async tx => {
      await identities.createPersonStub('Rolled Back Stub', {}, tx);
      throw new Error('reject outer operation');
    })).rejects.toThrow('reject outer operation');
    expect(await store.queryOne("SELECT person_id FROM person_search WHERE display_name = 'Rolled Back Stub'")).toBeUndefined();
  });

  it('walks cycles under the existing depth bounds and returns resolved path metadata', async () => {
    await store.run("INSERT INTO parent_edge (child_id, parent_id, parent_role) VALUES (@father, @root, 'mother')", { father, root });
    expect(await pathService.findAncestors(root, 'ROOT-152', 100)).toEqual([{ id: father, depth: 1 }, { id: mother, depth: 1 }]);
    expect(await pathService.findDescendants(root, father, 100)).toEqual([{ id: root, depth: 1 }]);
    expect(await pathService.findAncestors(root, root, 0)).toEqual([]);
    expect(await pathService.findAncestors(root, 'missing', 10)).toEqual([]);
    for (const method of ['shortest', 'longest', 'random'] as const) {
      const result = await pathService.findPath(root, root, father, method);
      expect(result.path[0].name).toBe('Root Person');
      expect(result.path.at(-1)?.name).toBe('Father Person');
      expect(result.path.length).toBeLessThanOrEqual(4);
      if (method === 'shortest') expect(result.path.map(person => person.name)).toEqual(['Root Person', 'Father Person']);
    }
    await expect(pathService.findPath(root, 'missing', father, 'shortest')).rejects.toThrow('Source person missing not found');
    const response = await request(app()).post(`/api/path/${root}`).send({ source: 'ROOT-152', target: 'MOTHER-152' }).expect(200);
    expect(response.body.data.path.map((person: { id: string }) => person.id)).toEqual([root, mother]);
    const tree = await personService.getPersonTree(root, root, 2, 'ancestors');
    expect(tree?.children?.[0].children?.[0]).toMatchObject({ id: root, _collapsed: true });
    vi.spyOn(favoritesService, 'getFavoritesInDatabase').mockResolvedValue([{ personId: 'FATHER-152' }] as never);
    const sparse = await sparseTreeService.getSparseTree(root);
    expect(sparse.totalFavorites).toBe(1);
    expect(JSON.stringify(sparse)).toContain(father);
    const events = [];
    for await (const event of ancestryUpdateService.runAncestryUpdate(root, root, 'full', true)) events.push(event);
    expect(events.find(event => event.type === 'queue_built')?.queueSize).toBe(3);
    expect(events.at(-1)?.type).toBe('completed');
    await request(app()).get(`/api/ancestry-update/${root}/validate/ROOT-152`).expect(200);
  });

  it('finds paths without repeated people for direct ancestors and cousins', async () => {
    const parents = {
      Root: ['Root Parent', 'Root Other Parent'],
      Cousin: ['Cousin Parent', 'Cousin Other Parent'],
      'Root Parent': ['Near Grandparent'],
      'Cousin Parent': ['Near Grandparent'],
      'Root Other Parent': ['Root Grandparent'],
      'Cousin Other Parent': ['Cousin Grandparent'],
      'Root Grandparent': ['Far Grandfather', 'Far Grandmother'],
      'Cousin Grandparent': ['Far Grandfather', 'Far Grandmother'],
      'Near Grandparent': [],
      'Far Grandfather': ['Earlier Ancestor'],
      'Far Grandmother': [],
      'Earlier Ancestor': [],
    };
    const database: Database = Object.fromEntries(Object.entries(parents).map(([name, personParents]) => [
      name, { name, parents: personParents, children: [], living: false, lifespan: '' },
    ]));
    const { databaseId, personIds } = await createPostgresWriter(store).rebuildDatabase({ rootExternalId: 'Root', database });
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.999);
    for (const method of ['shortest', 'longest', 'random'] as const) {
      const result = await pathService.findPath(databaseId, personIds.get('Root')!, personIds.get('Far Grandfather')!, method);
      expect(result.path.map(person => person.name)).toEqual(['Root', 'Root Other Parent', 'Root Grandparent', 'Far Grandfather']);
      expect(result.length).toBe(3);
    }

    const findCousinPath = async (method: 'shortest' | 'longest' | 'random') => {
      const result = await pathService.findPath(databaseId, personIds.get('Root')!, personIds.get('Cousin')!, method);
      const names = result.path.map(person => person.name);
      expect(new Set(names).size).toBe(names.length);
      expect(result.length).toBe(names.length - 1);
      return names;
    };
    const nearPath = ['Root', 'Root Parent', 'Near Grandparent', 'Cousin Parent', 'Cousin'];
    const farPaths = ['Far Grandfather', 'Far Grandmother'].map(ancestor => [
      'Root', 'Root Other Parent', 'Root Grandparent', ancestor, 'Cousin Grandparent', 'Cousin Other Parent', 'Cousin',
    ]);
    expect(await findCousinPath('shortest')).toEqual(nearPath);
    expect(farPaths).toContainEqual(await findCousinPath('longest'));
    const randomPaths = [];
    for (const sample of [0, 0.5, 0.999]) {
      random.mockReturnValue(sample);
      randomPaths.push(await findCousinPath('random'));
    }
    expect(randomPaths).toEqual(expect.arrayContaining([nearPath, ...farPaths]));
  });

  it('creates, rejects duplicates, and removes relationships using production routes', async () => {
    const server = app();
    const linked = await request(server).post(`/api/persons/ROOT-152/ROOT-152/link-relationship`)
      .send({ relationshipType: 'child', newPerson: { name: 'New Child' } }).expect(200);
    const child = linked.body.data.targetId;
    expect(await store.queryOne('SELECT parent_role FROM parent_edge WHERE child_id = @child', { child })).toEqual({ parent_role: 'mother' });
    expect(await store.queryOne('SELECT person_id FROM database_membership WHERE db_id = @root AND person_id = @child', { root, child })).toEqual({ person_id: child });
    expect(await store.queryOne('SELECT person_count FROM database_info WHERE db_id = @root', { root })).toEqual({ person_count: 4 });
    expect(await store.queryOne('SELECT display_name FROM person_search WHERE person_id = @child', { child })).toEqual({ display_name: 'New Child' });
    await request(server).post(`/api/persons/${root}/${root}/link-relationship`).send({ relationshipType: 'child', targetId: child }).expect(409);
    await request(server).delete(`/api/persons/${root}/${root}/unlink-relationship`).send({ relationshipType: 'child', targetId: child }).expect(200);
    expect(await store.queryOne('SELECT id FROM parent_edge WHERE child_id = @child', { child })).toBeUndefined();
    const stranger = await identities.createPersonStub('Other Database');
    await request(server).post(`/api/persons/${root}/${root}/link-relationship`).send({ relationshipType: 'spouse', targetId: stranger }).expect(403);
  });

  it('rolls back the stub, search row and edge when membership insertion fails', async () => {
    await store.run(`CREATE OR REPLACE FUNCTION reject_membership() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture rejects membership'; END; $$;
      CREATE TRIGGER reject_membership BEFORE INSERT ON database_membership FOR EACH ROW EXECUTE FUNCTION reject_membership()`);
    await request(app()).post(`/api/persons/${root}/${root}/link-relationship`)
      .send({ relationshipType: 'spouse', newPerson: { name: 'Failed Stub' } }).expect(500);
    expect(await store.queryOne('SELECT COUNT(*)::int AS count FROM person')).toEqual({ count: 3 });
    expect(await store.queryOne("SELECT person_id FROM person_search WHERE display_name = 'Failed Stub'")).toBeUndefined();
    expect(await store.queryOne('SELECT COUNT(*)::int AS count FROM spouse_edge')).toEqual({ count: 0 });
  });

  it('atomically imports parents and rolls back their identities for a missing child', async () => {
    const relationships = createRelationshipService(store);
    const imported = await relationships.linkProviderParents(father, 'ancestry', [
      { externalId: 'a-father', role: 'father', name: 'Imported Father' },
      { externalId: 'a-mother', role: 'mother', name: 'Imported Mother' },
    ]);
    expect(imported).toHaveLength(2);
    expect(await store.queryOne("SELECT COUNT(*)::int AS count FROM parent_edge WHERE source = 'ancestry'")).toEqual({ count: 2 });
    await expect(relationships.linkProviderParents('missing-child', 'ancestry', [{ externalId: 'orphan-id', role: 'father' }])).rejects.toMatchObject({ code: '23503' });
    expect(await identities.getCanonicalId('ancestry', 'orphan-id')).toBeUndefined();
    expect(await store.queryOne("SELECT COUNT(*)::int AS count FROM person")).toEqual({ count: 5 });
  });

  it('includes a cached provider parent in all the child’s trees and allows adding another generation', async () => {
    const sourceUrl = 'https://www.wikitree.com/wiki/Synthetic-346';
    const scrapedAt = '2026-12-28T00:00:00Z';
    const provider = 'wikitree';
    const externalId = 'Synthetic-346';
    await identities.registerExternalId(father, provider, externalId);
    vi.spyOn(providerCache, 'getCachedProviderData').mockReturnValue({
      personId: father, provider, externalId, scrapedAt,
      scrapedData: {
        externalId, provider, scrapedAt, sourceUrl, name: 'Father Person',
        fatherExternalId: 'Synthetic-347', fatherName: 'Imported Grandfather',
      },
    });
    await store.run(`INSERT INTO database_info (db_id, root_id, person_count)
      VALUES ('second-tree', @father, 1), ('other-tree', NULL, 0)`, { father });
    await store.run("INSERT INTO database_membership (db_id, person_id, generation) VALUES ('second-tree', @father, 0)", { father });

    const server = app();
    const endpoint = `/api/persons/${root}/${father}/use-parent`;
    const applied = await request(server).post(endpoint).send({ parentType: 'father', provider }).expect(200);
    const parentId = applied.body.data.parentId;
    const retried = await request(server).post(endpoint).send({ parentType: 'father', provider }).expect(409);
    expect(retried.body).toEqual({ success: false, error: 'This person already has a father' });
    expect(await store.queryAll('SELECT db_id, generation FROM database_membership WHERE person_id = @parentId ORDER BY generation', { parentId }))
      .toEqual([{ db_id: 'second-tree', generation: 1 }, { db_id: root, generation: 2 }]);
    expect(await store.queryAll('SELECT person_count FROM database_info ORDER BY person_count'))
      .toEqual([{ person_count: 0 }, { person_count: 2 }, { person_count: 4 }]);

    const search = await request(server).get(`/api/persons/${root}/quick-search`).query({ q: 'Imported Grand' }).expect(200);
    expect(search.body.data).toEqual([expect.objectContaining({ personId: parentId, displayName: 'Imported Grandfather' })]);
    const list = await request(server).get(`/api/persons/${root}`).expect(200);
    expect(list.body.data.results).toContainEqual(expect.objectContaining({ id: parentId, name: 'Imported Grandfather' }));
    const exported = await request(server).get(`/api/export/${root}/json`).expect(200);
    expect(exported.body[parentId]).toMatchObject({ name: 'Imported Grandfather' });
    expect(exported.body[father].parents).toContain(parentId);

    await request(server).post(`/api/persons/${root}/${parentId}/link-relationship`)
      .send({ relationshipType: 'father', newPerson: { name: 'Next Generation' } }).expect(200);
  });

  it('rejects using a cached parent for an occupied role without assigning a provider ID', async () => {
    const provider = 'ancestry';
    const externalId = '456';
    const sourceUrl = 'https://www.ancestry.com/family-tree/person/tree/123/person/456/facts';
    const scrapedAt = '2026-12-28T00:00:00Z';
    await identities.registerExternalId(root, provider, externalId);
    vi.spyOn(providerCache, 'getCachedProviderData').mockReturnValue({
      personId: root, provider, externalId, scrapedAt,
      scrapedData: {
        externalId, provider, scrapedAt, sourceUrl, name: 'Root Person',
        motherExternalId: '790', motherName: 'Mother Person',
      },
    });

    const response = await request(app()).post(`/api/persons/${root}/${root}/use-parent`)
      .send({ parentType: 'mother', provider }).expect(409);
    expect(response.body).toEqual({ success: false, error: 'This person already has a mother' });
    expect(await identities.getCanonicalId(provider, '790')).toBeUndefined();
    expect(await store.queryOne('SELECT COUNT(*)::int AS count FROM person')).toEqual({ count: 3 });
    expect(await store.queryAll('SELECT parent_id FROM parent_edge WHERE child_id = @root ORDER BY parent_role', { root }))
      .toEqual([{ parent_id: father }, { parent_id: mother }]);
  });

  const ancestryUrl = 'https://www.ancestry.com/family-tree/person/tree/123/person/456/facts';
  function mockAncestryProfile(childId: string, fatherName: string, motherName: string) {
    const page = {
      url: () => ancestryUrl,
      $eval: vi.fn().mockResolvedValue(null),
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Page;
    vi.mocked(browserService.createPage).mockResolvedValue(page);
    vi.spyOn(getScraper('ancestry'), 'extractParentIds').mockResolvedValue({
      fatherId: '789', fatherName, motherId: '790', motherName,
    });
    const augmentation = { id: childId, platforms: [], photos: [], descriptions: [], updatedAt: '2026-12-28T00:00:00Z' };
    const addPlatform = vi.spyOn(augmentationService, 'addPlatform').mockResolvedValue(augmentation);
    vi.spyOn(augmentationService, 'updateAugmentation').mockImplementation(async (_id, update) => {
      update(augmentation);
      return augmentation;
    });
    return addPlatform;
  }

  it('adds missing parents and tree memberships through the Ancestry link route', async () => {
    mockAncestryProfile(father, 'Ancestry Grandfather', 'Ancestry Grandmother');

    await request(app()).post(`/api/augment/${father}/ancestry`).send({ url: ancestryUrl }).expect(200);

    const grandfather = await identities.getCanonicalId('ancestry', '789');
    const grandmother = await identities.getCanonicalId('ancestry', '790');
    expect(await store.queryAll(`SELECT person_id, generation FROM database_membership
      WHERE db_id = @root AND person_id IN (@grandfather, @grandmother) ORDER BY person_id`, { root, grandfather, grandmother }))
      .toEqual([grandfather, grandmother].sort().map(person_id => ({ person_id, generation: 2 })));
    expect(await store.queryOne('SELECT person_count FROM database_info WHERE db_id = @root', { root })).toEqual({ person_count: 5 });
  });

  it('keeps existing parents and associates only the matching name through the Ancestry link route', async () => {
    const addPlatform = mockAncestryProfile(root, ' FÁTHER PERSON ', 'Unrelated Profile');

    const server = app();
    await request(server).post(`/api/augment/${root}/ancestry`).send({ url: ancestryUrl }).expect(200);
    await request(server).post(`/api/augment/${root}/ancestry`).send({ url: ancestryUrl }).expect(200);

    expect(await identities.getCanonicalId('ancestry', '789')).toBe(father);
    expect(await identities.getCanonicalId('ancestry', '790')).toBeUndefined();
    expect(await store.queryOne('SELECT COUNT(*)::int AS count FROM person')).toEqual({ count: 3 });
    expect(await store.queryAll('SELECT parent_id FROM parent_edge WHERE child_id = @root ORDER BY parent_role', { root }))
      .toEqual([{ parent_id: father }, { parent_id: mother }]);
    expect(addPlatform).toHaveBeenCalledExactlyOnceWith(father, 'ancestry',
      'https://www.ancestry.com/family-tree/person/tree/123/person/789/facts', '789', { registerIdentity: false });
  });

  it('preserves provider IDs already assigned to either the known parent or another person', async () => {
    await identities.registerExternalId(father, 'ancestry', 'original-father');
    await identities.registerExternalId(father, 'ancestry', '790');
    mockAncestryProfile(root, 'Father Person', 'Mother Person');

    await request(app()).post(`/api/augment/${root}/ancestry`).send({ url: ancestryUrl }).expect(200);

    expect(await identities.getCanonicalId('ancestry', 'original-father')).toBe(father);
    expect(await identities.getCanonicalId('ancestry', '789')).toBeUndefined();
    expect(await identities.getCanonicalId('ancestry', '790')).toBe(father);
    expect(await identities.getExternalId(mother, 'ancestry')).toBeUndefined();
  });

  it('serializes competing imports for the same role even when the child is outside a tree', async () => {
    const child = await identities.createPersonStub('Unattached Child');
    const relationships = createRelationshipService(store);

    const results = await Promise.all(['first', 'second'].map(externalId =>
      relationships.linkProviderParents(child, 'ancestry', [{ externalId, role: 'father', name: 'New Father' }]),
    ));

    expect(results.flat().map(result => result.status).sort()).toEqual(['created', 'skipped']);
    expect(await store.queryOne('SELECT COUNT(*)::int AS count FROM parent_edge WHERE child_id = @child', { child }))
      .toEqual({ count: 1 });
    expect(await store.queryOne("SELECT COUNT(*)::int AS count FROM person WHERE display_name = 'New Father'")).toEqual({ count: 1 });
  });

  it('rolls back the provider parent, identity and edge when membership insertion fails', async () => {
    await store.run(`CREATE OR REPLACE FUNCTION reject_membership() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture rejects membership'; END; $$;
      CREATE TRIGGER reject_membership BEFORE INSERT ON database_membership FOR EACH ROW EXECUTE FUNCTION reject_membership()`);
    await expect(createRelationshipService(store).linkProviderParents(father, 'ancestry', [
      { externalId: 'rejected-parent', role: 'father', name: 'Rejected Parent' },
    ])).rejects.toThrow('fixture rejects membership');
    expect(await identities.getCanonicalId('ancestry', 'rejected-parent')).toBeUndefined();
    expect(await store.queryOne("SELECT person_id FROM person WHERE display_name = 'Rejected Parent'")).toBeUndefined();
    expect(await store.queryOne("SELECT id FROM parent_edge WHERE source = 'ancestry'")).toBeUndefined();
    expect(await store.queryOne('SELECT person_count FROM database_info WHERE db_id = @root', { root })).toEqual({ person_count: 3 });
  });

  it('backfills provider-parent chains without importing duplicate roles or FamilySearch and manual edges', async () => {
    await store.run(`INSERT INTO person (person_id, display_name) VALUES
      ('legacy-parent', 'Legacy Parent'), ('legacy-grandparent', 'Legacy Grandparent'),
      ('duplicate-father', 'Duplicate Father'), ('familysearch-only', 'FamilySearch Only'), ('manual-only', 'Manual Only')`);
    await store.run(`INSERT INTO parent_edge (child_id, parent_id, parent_role, source) VALUES
      (@father, 'legacy-parent', 'father', 'ancestry'),
      ('legacy-parent', 'legacy-grandparent', 'mother', 'wikitree'),
      ('legacy-grandparent', @father, 'father', '23andme'),
      (@root, 'duplicate-father', 'father', 'ancestry'),
      (@father, 'familysearch-only', 'mother', 'familysearch'),
      (@mother, 'manual-only', 'mother', 'manual')`, { root, father, mother });

    const migration = await readFile(new URL('../../../server/src/db/postgres-migrations/004_backfill_provider_parent_memberships.sql', import.meta.url), 'utf8');
    await store.transaction(tx => tx.run(migration));
    await store.transaction(tx => tx.run(migration));

    expect(await store.queryAll(`SELECT person_id, generation FROM database_membership
      WHERE db_id = @root AND person_id NOT IN (@root, @father, @mother) ORDER BY generation`, { root, father, mother })).toEqual([
      { person_id: 'legacy-parent', generation: 2 },
      { person_id: 'legacy-grandparent', generation: 3 },
    ]);
    expect(await store.queryOne('SELECT person_count FROM database_info WHERE db_id = @root', { root })).toEqual({ person_count: 5 });
  });

  it('returns native integrity counts and ordered provider gap rows', async () => {
    await identities.registerExternalId(root, 'ancestry', 'a-root');
    const summary = await request(app()).get(`/api/integrity/ROOT-152`).expect(200);
    expect(summary.body.data).toMatchObject({ dbId: root, coverageGaps: 3, parentLinkageGaps: 2, orphanedEdges: 0 });
    const coverage = await request(app()).get(`/api/integrity/${root}/coverage`).expect(200);
    expect(coverage.body.data.find((row: { personId: string }) => row.personId === root).linkedProviders).toEqual(['ancestry', 'familysearch']);
    const parents = await request(app()).get(`/api/integrity/${root}/parents?provider=ancestry`).expect(200);
    expect(parents.body.data.map((row: { parentRole: string }) => row.parentRole)).toEqual(['father', 'mother']);
    const orphans = await request(app()).get(`/api/integrity/${root}/orphans`).expect(200);
    expect(orphans.body.data).toEqual([]);
  });

  it('uses PostgreSQL coordinates, statuses and aliases for map data and reset', async () => {
    await store.run(`INSERT INTO place_geocode (place_text, lat, lng, display_name, geocode_status) VALUES
      ('london', 51.5, -0.1, 'London', 'resolved'), ('york', 53.9, -1.1, 'York', 'resolved'),
      ('missing place', NULL, NULL, NULL, 'not_found'), ('pending place', NULL, NULL, NULL, 'error')`);
    // Multiple provider events for one person must retain a single map entry.
    await store.run("INSERT INTO vital_event (person_id, event_type, place, source) VALUES (@root, 'birth', 'Other', 'ancestry')", { root });
    const map = await request(app()).get(`/api/map/ROOT-152/ROOT-152?depth=2`).expect(200);
    expect(map.body.data.persons).toHaveLength(2);
    expect(map.body.data.persons[0]).toMatchObject({ id: root, birthCoords: { lat: 51.5, lng: -0.1 }, lineage: 'self' });
    expect(map.body.data.ungeocoded).toEqual(expect.arrayContaining(['Other', 'Pending Place']));
    expect(map.body.data.ungeocoded).not.toContain('Missing Place');
    expect(map.body.data.geocodeStats).toEqual({ resolved: 2, pending: 0, notFound: 1, error: 1, total: 4 });
    const reset = await request(app()).post('/api/map/geocode/reset-not-found').expect(200);
    expect(reset.body.data.reset).toBe(1);
  });

  it('upserts and removes provider mappings before resolving the mutation', async () => {
    const augmentation = { id: root, platforms: [], photos: [], descriptions: [], updatedAt: '2026-09-27T00:00:00Z' };
    vi.spyOn(augmentationService, 'getOrCreate').mockResolvedValue(augmentation);
    vi.spyOn(augmentationService, 'getAugmentation').mockResolvedValue(augmentation);
    vi.spyOn(augmentationService, 'updateAugmentation').mockImplementation(async (_id, update) => {
      update(augmentation);
      return augmentation;
    });
    const mapping = { providerId: 'provider-ancestry', platform: 'ancestry', externalId: 'first', confidence: 'high' } as const;
    await addProviderMapping(root, mapping);
    await addProviderMapping(root, { ...mapping, externalId: 'second' });
    expect(await store.queryAll('SELECT account_id FROM provider_mapping WHERE person_id = @root', { root })).toEqual([{ account_id: 'second' }]);
    await removeProviderMapping(root, mapping.providerId);
    expect(await store.queryAll('SELECT account_id FROM provider_mapping WHERE person_id = @root', { root })).toEqual([]);
  });
});
