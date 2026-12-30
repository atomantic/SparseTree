import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';
import { createServerApp, jsonBody } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import type { Database } from '@fsf/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { createPostgresWriter } from '../../../server/src/lib/postgres-writer.ts';
import { createDatabaseService, databaseService } from '../../../server/src/services/database.service.ts';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.ts';
import { createJsonDatabase } from '../../../server/src/services/json-database.ts';
import { databaseRoutes } from '../../../server/src/routes/database.routes.ts';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';
import { createSearchRoutes } from '../../../server/src/routes/search.routes.ts';
import { createIdMappingService } from '../../../server/src/services/id-mapping.service.ts';
import { errorHandler } from '../../../server/src/middleware/errorHandler.ts';

vi.mock('../../../server/src/services/scraper.service.ts', () => ({ scraperService: { hasPhoto: () => false } }));

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const graph: Database = {
  'ROOT-001': { name: 'Zoe Example', gender: 'female', living: true, parents: ['FATHER-001', 'MOTHER-001'], children: [], lifespan: '1900-1970',
    birth: { date: '12 March 1900', dateFormal: '+1900-03-12', place: 'London, England' }, death: { date: '1970' }, bio: 'Mapped the English coast', occupations: ['Cartographer'], aliases: ['Z'] },
  'FATHER-001': { name: 'Adam Example', gender: 'male', living: false, parents: [], children: ['ROOT-001'], spouses: ['MOTHER-001'], lifespan: '1870-1940',
    birth: { date: '1870', place: 'York, England' }, death: { date: '1940', place: 'London, England' } },
  'MOTHER-001': { name: 'Beth Example', gender: 'female', living: false, parents: [], children: ['ROOT-001'], lifespan: '1880-1950', birth: { date: '1880' }, death: { date: '1950' } },
};

describePostgres('core reads from a rebuilt PostgreSQL store', () => {
  const schema = `sparsetree_reads_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let service: ReturnType<typeof createDatabaseService>;
  let directory: string;
  let samples: string;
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
    directory = await mkdtemp(path.join(os.tmpdir(), 'sparsetree-reads-'));
    samples = path.join(directory, 'samples');
    await mkdir(samples);
  });
  beforeEach(async () => {
    await store.run('TRUNCATE person, database_info CASCADE');
    const rebuilt = await createPostgresWriter(store).rebuildDatabase({ rootExternalId: 'ROOT-001', database: graph });
    root = rebuilt.rootPersonId;
    father = rebuilt.personIds.get('FATHER-001')!;
    mother = rebuilt.personIds.get('MOTHER-001')!;
    await writeFile(path.join(directory, 'db-ROOT-001.json'), JSON.stringify(graph));
    const json = createJsonDatabase(directory, samples);
    service = createDatabaseService(store, json, createPostgresDatabase(store));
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

  const app = () => {
    for (const key of ['listDatabases', 'getDatabaseInfo', 'getTreeStats', 'getOnThisDay', 'deleteDatabase', 'getPerson', 'getPersonsBatch', 'listPersons', 'createRoot', 'updateRoot', 'refreshRootCount', 'calculateMaxGenerations', 'isPostgresEnabled', 'resolveDbId'] as const) {
      vi.spyOn(databaseService, key).mockImplementation(service[key] as never);
    }
    const server = createServerApp();
    server.use(jsonBody());
    server.use('/api/databases', databaseRoutes);
    server.use('/api/persons', createPersonRoutes({
      postgresService: store,
      idMappingService: createIdMappingService(store),
      searchService: service,
    }));
    server.use('/api/search', createSearchRoutes(service));
    server.use(errorHandler);
    return server;
  };

  it('resolves external and canonical roots and returns native response types', async () => {
    expect(await service.resolveDbId('ROOT-001')).toBe(root);
    expect(await service.resolveDbId(root)).toBe(root);
    expect(await service.isRoot('ROOT-001')).toBe(true);
    expect(await service.listDatabases()).toEqual([expect.objectContaining({ id: root, rootExternalId: 'ROOT-001', personCount: 3, isSample: false, maxGenerations: 1 })]);
    expect(await service.getPerson(root, 'ROOT-001')).toMatchObject({ id: root, canonicalId: root, externalId: 'ROOT-001', living: true, parents: [father, mother], aliases: ['Z'], occupations: ['Cartographer'] });
    expect(await service.getPerson(root, father)).toMatchObject({ id: father, living: false, spouses: [mother], children: [root] });
    expect(await service.personExists(root, 'FATHER-001')).toBe(true);
    expect(await service.personExists(root, 'MISSING')).toBe(false);
    expect((await service.getPersonsBatch([mother, 'MISSING', root, father])).map(person => person.id)).toEqual([mother, root, father]);
  });

  it('lists several databases in at most two queries with the same identities as getDatabaseInfo', async () => {
    const other = await createPostgresWriter(store).rebuildDatabase({
      rootExternalId: 'OTHER-001',
      database: { 'OTHER-001': { name: 'Other Root', gender: 'male', living: false, parents: [], children: [] } },
    });
    await store.run('DELETE FROM external_identity WHERE person_id = @other', { other: other.rootPersonId });
    await store.run(`UPDATE database_info SET updated_at = '2001-01-01T00:00:00Z' WHERE db_id = @root`, { root });
    await store.run(`UPDATE database_info SET updated_at = '2002-01-01T00:00:00Z' WHERE db_id = @other`, { other: other.rootPersonId });
    await store.run(`INSERT INTO external_identity (person_id, source, external_id, confidence) VALUES
      (@root, 'wikitree', 'Example-1', 0.5), (@root, 'familysearch', 'ROOT-ALT', 0.1)`, { root });
    const database = createPostgresDatabase(store);
    const queryAll = vi.spyOn(store, 'queryAll');
    const queryOne = vi.spyOn(store, 'queryOne');

    const listed = await database.listDatabases();

    expect(queryAll.mock.calls.length + queryOne.mock.calls.length).toBeLessThanOrEqual(2);
    expect(listed.map(info => info.id)).toEqual([other.rootPersonId, root]);
    expect(listed).toEqual([await database.getDatabaseInfo(other.rootPersonId), await database.getDatabaseInfo(root)]);
    expect(listed[1].externalIds).toEqual({ familysearch: 'ROOT-001', wikitree: 'Example-1' });
    expect(listed[0].externalIds).toBeUndefined();
  });

  it('lists no databases without querying identities', async () => {
    await store.run('TRUNCATE database_info CASCADE');
    const queryAll = vi.spyOn(store, 'queryAll');
    expect(await createPostgresDatabase(store).listDatabases()).toEqual([]);
    expect(queryAll).toHaveBeenCalledTimes(1);
  });

  it('runs the independent person batch queries concurrently', async () => {
    const queryAll = store.queryAll;
    let inFlight = 0;
    let peak = 0;
    vi.spyOn(store, 'queryAll').mockImplementation(async (sql, params) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise(resolve => setTimeout(resolve, 5));
      try { return await queryAll(sql, params); } finally { inFlight -= 1; }
    });
    const persons = await createPostgresDatabase(store).getPersonsBatch([root]);
    expect(persons.map(person => person.id)).toEqual([root]);
    expect(peak).toBe(7);
  });

  it('rejects once when one of the concurrent person reads fails', async () => {
    const queryAll = store.queryAll;
    const failure = new Error('connection lost');
    vi.spyOn(store, 'queryAll').mockImplementation(async (sql, params) => {
      if (sql.includes('vital_event_effective')) throw failure;
      return queryAll(sql, params);
    });
    await expect(createPostgresDatabase(store).getPersonsBatch([root])).rejects.toBe(failure);
  });

  it('reserves explicit parent roles before filling vacancies with additional parents', async () => {
    await store.run("DELETE FROM parent_edge WHERE child_id = @root AND parent_role = 'father'", { root });
    expect((await service.getPerson(root, root))?.parents).toEqual([null, mother]);

    await store.run(
      `INSERT INTO person (person_id, display_name) VALUES ('OTHER-MOTHER', 'Other Mother'), ('ADDITIONAL-PARENT', 'Additional Parent')`,
    );
    await store.run(
      `INSERT INTO parent_edge (child_id, parent_id, parent_role) VALUES
       (@root, 'OTHER-MOTHER', 'mother'), (@root, 'ADDITIONAL-PARENT', 'parent')`,
      { root },
    );
    expect((await service.getPerson(root, root))?.parents).toEqual(['OTHER-MOTHER', mother, 'ADDITIONAL-PARENT']);

    await store.run("INSERT INTO parent_edge (child_id, parent_id, parent_role) VALUES (@root, @father, 'father')", { root, father });
    expect((await service.getPerson(root, root))?.parents).toEqual([father, mother, 'OTHER-MOTHER', 'ADDITIONAL-PARENT']);
  });

  it('loads membership, paginates in name order, and limits ancestry depth', async () => {
    expect(Object.keys(await service.getDatabase(root)).sort()).toEqual([root, father, mother].sort());
    expect(await service.listPersons(root, { limit: 1, page: 2 })).toMatchObject({ total: 3, persons: [{ id: mother, externalId: 'MOTHER-001' }] });
    expect(Object.keys(await service.getAncestorsLimited(root, 'ROOT-001', 0))).toEqual([root]);
    expect(Object.keys(await service.getAncestorsLimited(root, root, 1)).sort()).toEqual([root, father, mother].sort());
  });

  it('supports legacy custom database IDs and bounds cyclic ancestry without memberships', async () => {
    await createPostgresWriter(store).rebuildDatabase({ rootExternalId: 'ROOT-001', database: graph, databaseId: 'custom-db' });
    expect(await service.resolveDbId('custom-db')).toBe('custom-db');
    await store.run('DELETE FROM database_membership WHERE db_id = @root', { root });
    await store.run('INSERT INTO parent_edge (child_id, parent_id, parent_role) VALUES (@father, @root, \'parent\')', { father, root });
    expect(Object.keys(await service.getDatabase(root)).sort()).toEqual([root, father, mother].sort());
    expect((await service.refreshRootCount(root)).personCount).toBe(3);
  });

  it('returns PostgreSQL statistics with numeric counts and average-age keys', async () => {
    const stats = await service.getTreeStats(root);
    expect(stats).toMatchObject({ totalPersons: 3, gender: { male: 1, female: 2, unknown: 0 }, providers: { familysearch: 3 },
      generations: [{ generation: 0, count: 1 }, { generation: 1, count: 2 }],
      surnames: [{ surname: 'Example', count: 3 }], lifespans: { overall: { avgAge: 70, count: 3 } },
      occupations: [{ occupation: 'Cartographer', count: 1 }] });
    expect(stats.lifespans.byGender).toContainEqual({ gender: 'female', avgAge: 70, count: 2 });
    expect(stats.completeness.hasDeathDate).toBe(2);
  });

  it('awaits real database and person routes, including anniversaries and updates', async () => {
    const server = app();
    const list = await request(server).get('/api/databases').expect(200);
    expect(list.body.data[0].id).toBe(root);
    const person = await request(server).get(`/api/persons/${root}/ROOT-001`).expect(200);
    expect(person.body.data).toMatchObject({ id: root, name: 'Zoe Example', living: true, bio: 'Mapped the English coast' });
    const family = await request(server).get(`/api/persons/${root}/ROOT-001/family`).expect(200);
    expect(family.body.data.person).toEqual(person.body.data);
    expect(family.body.data.relatives).toEqual({
      [father]: expect.objectContaining({ id: father, name: 'Adam Example', hasPhoto: false }),
      [mother]: expect.objectContaining({ id: mother, name: 'Beth Example', hasPhoto: false }),
    });
    expect(databaseService.getPersonsBatch).toHaveBeenCalledExactlyOnceWith([father, mother], root);
    const people = await request(server).get(`/api/persons/${root}?page=1&limit=1`).expect(200);
    expect(people.body.data).toMatchObject({ results: [{ id: father }], total: 3, page: 1, limit: 1, totalPages: 3 });
    const missingTree = await request(server).get('/api/persons/nonexistent-db').expect(404);
    expect(missingTree.body).toMatchObject({ success: false, error: 'Database nonexistent-db not found' });
    const anniversaries = await request(server).get(`/api/databases/${root}/on-this-day?month=3&day=12`).expect(200);
    expect(anniversaries.body.data).toEqual([expect.objectContaining({ personId: root, year: 1900 })]);
    const updated = await request(server).put(`/api/databases/${root}`).send({ maxGenerations: 10 }).expect(200);
    expect(updated.body.data.maxGenerations).toBe(10);
    const calculated = await request(server).post(`/api/databases/${root}/calculate-generations`).expect(200);
    expect(calculated.body.data.maxGenerations).toBe(1);
    const stats = await request(server).get(`/api/databases/${root}/stats`).expect(200);
    expect(stats.body.data.totalPersons).toBe(3);
  });

  it('exposes a new root and its ancestors to searches, stats, lists, and relationship writes', async () => {
    await store.run("INSERT INTO parent_edge (child_id, parent_id, parent_role) VALUES (@father, @mother, 'parent')", { father, mother });
    const server = app();
    const created = await request(server).post('/api/databases').send({ personId: 'FATHER-001' }).expect(200);
    expect(created.body.data).toMatchObject({ id: father, rootId: father, rootName: 'Adam Example', personCount: 2 });

    const search = await request(server).get(`/api/search/${father}?q=Example`).expect(200);
    const people = await request(server).get(`/api/persons/${father}`).expect(200);
    for (const response of [search, people]) {
      expect(response.body.data.total).toBe(2);
      expect(response.body.data.results.map((person: { id: string }) => person.id)).toEqual([father, mother]);
    }
    const quick = await request(server).get(`/api/persons/${father}/quick-search?q=Example`).expect(200);
    expect(quick.body.data.map((person: { personId: string }) => person.personId)).toEqual([father, mother]);
    const stats = await request(server).get(`/api/databases/${father}/stats`).expect(200);
    expect(stats.body.data).toMatchObject({
      totalPersons: 2,
      generations: [{ generation: 0, count: 1 }, { generation: 1, count: 1 }],
    });

    const linked = await request(server).post(`/api/persons/${father}/${father}/link-relationship`)
      .send({ relationshipType: 'child', newPerson: { name: 'New Child' } }).expect(200);
    expect(await service.personExists(father, linked.body.data.targetId)).toBe(true);
    expect((await service.getDatabaseInfo(father)).personCount).toBe(3);
  });

  it('applies the configured generation limit when creating a root', async () => {
    await store.run(
      `INSERT INTO parent_edge (child_id, parent_id, parent_role) VALUES
       (@father, @mother, 'parent'), (@mother, @root, 'parent')`, { father, mother, root },
    );
    const created = await request(app()).post('/api/databases').send({ personId: father, maxGenerations: 1 }).expect(200);
    expect(created.body.data).toMatchObject({ personCount: 2, maxGenerations: 1 });
    expect(await service.personExists(father, root)).toBe(false);
    expect(await service.personExists(father, mother)).toBe(true);
  });

  it('repairs a legacy root with no memberships, using the shortest generation through cycles', async () => {
    await store.run(
      `INSERT INTO database_info (db_id, root_id, person_count) VALUES ('legacy-db', @father, 1)`, { father },
    );
    // Father reaches Mother directly and via the original Root, which links back to Father.
    await store.run(
      `INSERT INTO parent_edge (child_id, parent_id, parent_role) VALUES
       (@father, @root, 'parent'), (@father, @mother, 'parent')`, { father, mother, root },
    );
    const server = app();
    const repair = () => request(server).post('/api/databases/legacy-db/calculate-generations').expect(200);
    for (const repaired of await Promise.all([repair(), repair()])) {
      expect(repaired.body.data).toMatchObject({ rootId: father, personCount: 3, maxGenerations: 1 });
    }
    const memberships = await store.queryAll(
      "SELECT person_id, generation, is_root FROM database_membership WHERE db_id = 'legacy-db'",
    );
    expect(memberships).toHaveLength(3);
    expect(memberships).toEqual(expect.arrayContaining([
      { person_id: father, generation: 0, is_root: true },
      { person_id: mother, generation: 1, is_root: false },
      { person_id: root, generation: 1, is_root: false },
    ]));
  });

  it('rolls back root creation when a membership cannot be inserted', async () => {
    await store.run(`CREATE FUNCTION reject_root_member() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture rejects root membership'; END; $$`);
    await store.run('CREATE TRIGGER reject_root_member BEFORE INSERT ON database_membership FOR EACH ROW EXECUTE FUNCTION reject_root_member()');
    try {
      await expect(service.createRoot(father)).rejects.toThrow('fixture rejects root membership');
      expect(await service.resolveDbId(father)).toBeNull();
    } finally {
      await store.run('DROP TRIGGER reject_root_member ON database_membership');
      await store.run('DROP FUNCTION reject_root_member()');
    }
  });

  it('creates roots and preserves sample protection before destructive cleanup', async () => {
    expect(await service.createRoot('FATHER-001', { maxGenerations: 2 })).toMatchObject({ rootId: father, personCount: 1, maxGenerations: 2 });
    await expect(service.createRoot(father)).rejects.toThrow('already a root');
    await store.run('UPDATE database_info SET is_sample = TRUE WHERE db_id = @root', { root });
    await expect(service.deleteDatabase(root)).rejects.toThrow('Cannot delete sample');
    expect(JSON.parse(await readFile(path.join(directory, 'db-ROOT-001.json'), 'utf8'))).toEqual(graph);
    expect(await service.personExists(root, father)).toBe(true);
  });

  it('rolls back deletion and keeps JSON when a dependent delete fails', async () => {
    await store.run(`CREATE FUNCTION reject_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture rejection'; END; $$`);
    await store.run('CREATE TRIGGER reject_delete BEFORE DELETE ON database_info FOR EACH ROW EXECUTE FUNCTION reject_delete()');
    await expect(service.deleteDatabase(root)).rejects.toThrow('fixture rejection');
    expect(await service.personExists(root, father)).toBe(true);
    expect(JSON.parse(await readFile(path.join(directory, 'db-ROOT-001.json'), 'utf8'))).toEqual(graph);
    await store.run('DROP TRIGGER reject_delete ON database_info');
    await store.run('DROP FUNCTION reject_delete()');
  });

  it('deletes the root, memberships, favorites, and matching JSON while retaining people', async () => {
    await store.run('INSERT INTO favorite (person_id, db_id) VALUES (@father, @root)', { father, root });
    const server = app();
    await request(server).delete(`/api/databases/${root}`).expect(200);
    expect((await request(server).get('/api/databases').expect(200)).body.data).toEqual([]);
    expect(await store.queryAll('SELECT * FROM database_info')).toEqual([]);
    expect(await store.queryAll('SELECT * FROM database_membership')).toEqual([]);
    expect(await store.queryAll('SELECT * FROM favorite')).toEqual([]);
    expect(await store.queryOne('SELECT COUNT(*)::int AS count FROM person')).toEqual({ count: 3 });
    await expect(readFile(path.join(directory, 'db-ROOT-001.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
