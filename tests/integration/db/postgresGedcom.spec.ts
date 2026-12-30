import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { createServerApp } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@fsf/shared';
import { createApp } from '../../../server/src/app.ts';
import { createPostgresService, postgresService } from '../../../server/src/db/postgres.service.ts';
import { createPostgresWriter, postgresWriter } from '../../../server/src/lib/postgres-writer.ts';
import json2person from '../../../server/src/lib/familysearch/transformer.js';
import { createDatabaseService, databaseService } from '../../../server/src/services/database.service.ts';
import { createJsonDatabase } from '../../../server/src/services/json-database.ts';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.ts';
import { gedcomService } from '../../../server/src/services/gedcom.service.ts';
import { createDeathsService, deathsService } from '../../../server/src/services/deaths.service.ts';
import { ancestryTreeRouter } from '../../../server/src/routes/ancestry-tree.routes.ts';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';
import { deathsRouter } from '../../../server/src/routes/deaths.routes.ts';
import { createFavoritesRouter } from '../../../server/src/routes/favorites.routes.ts';

const fixture = vi.hoisted(() => ({ directory: '' }));

vi.mock('../../../server/src/utils/paths.ts', async () => {
  const path = await import('node:path');
  const os = await import('node:os');
  const { randomUUID } = await import('node:crypto');
  fixture.directory = path.join(os.tmpdir(), `sparsetree-gedcom-${randomUUID()}`);
  const actual = await vi.importActual<typeof import('../../../server/src/utils/paths.ts')>('../../../server/src/utils/paths.ts');
  return { ...actual, DATA_DIR: fixture.directory };
});
vi.mock('../../../server/src/services/scraper.service.ts', () => ({ scraperService: { hasPhoto: () => false } }));

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;

const graph: Database = {
  'ROOT-001': {
    name: 'Zoe Example', gender: 'female', living: false, parents: ['FATHER-001'], children: [], spouses: [], lifespan: '1900-1970',
    birth: { date: '12 March 1900', place: 'London, England' }, death: { date: '1970' },
  },
  'FATHER-001': {
    name: 'Adam Example', gender: 'male', living: false, parents: [], children: ['ROOT-001'], lifespan: '1870-1940',
    birth: { date: '1870' }, death: { date: '1940' },
  },
};

const aliceGedcom = `0 HEAD
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Alice /One/
1 SEX F
1 FAMC @F1@
0 @I2@ INDI
1 NAME Bob /One/
1 SEX M
1 FAMS @F1@
0 @F1@ FAM
1 HUSB @I2@
1 CHIL @I1@
0 TRLR
`;

const carolGedcom = `0 HEAD
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Carol /Two/
1 SEX F
0 TRLR
`;

describePostgres('GEDCOM import and export against PostgreSQL', () => {
  const schema = `sparsetree_gedcom_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let service: ReturnType<typeof createDatabaseService>;
  let writer: ReturnType<typeof createPostgresWriter>;

  beforeAll(async () => {
    await mkdir(fixture.directory, { recursive: true });
    admin = new Pool({ connectionString, connectionTimeoutMillis: 2000 });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}`, connectionTimeoutMillis: 2000 });
    pool.on('error', () => {});
    store = createPostgresService({ pool });
    await store.initDb();
    writer = createPostgresWriter(store);
    service = createDatabaseService(store, createJsonDatabase(fixture.directory), createPostgresDatabase(store));
  });

  beforeEach(async () => {
    await store.run('TRUNCATE person, database_info, local_override, source_citation CASCADE');
    vi.spyOn(databaseService, 'getDatabase').mockImplementation(id => service.getDatabase(id));
    vi.spyOn(postgresWriter, 'isConfigured').mockReturnValue(true);
    vi.spyOn(postgresWriter, 'databaseExists').mockImplementation(id => writer.databaseExists(id));
    vi.spyOn(postgresWriter, 'rebuildDatabase').mockImplementation(options => writer.rebuildDatabase(options));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
    if (fixture.directory) await rm(fixture.directory, { recursive: true, force: true });
  });

  it('exports an indexed tree by canonical id and includes a local name override', async () => {
    const rebuilt = await writer.rebuildDatabase({ rootExternalId: 'ROOT-001', database: graph });
    await store.run(
      `INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value)
       VALUES ('gedcom-name', 'person', @personId, 'display_name', 'Renamed Ancestor')`,
      { personId: rebuilt.rootPersonId },
    );

    const gedcom = await gedcomService.exportToGedcom(rebuilt.rootPersonId);

    expect(gedcom).toContain('0 HEAD');
    expect(gedcom).toContain('0 TRLR');
    expect(gedcom).toContain('INDI');
    expect(gedcom).toContain('Renamed /Ancestor/');
    expect(gedcom).not.toContain('Zoe Example');
    expect(await readFile(path.join(fixture.directory, `db-${rebuilt.rootPersonId}.json`), 'utf8').catch(() => '')).toBe('');
  });

  it('keeps a lone FamilySearch mother in the mother slot in the API, tree, and GEDCOM', async () => {
    const child = json2person({ persons: [{
      id: 'ROOT-001',
      display: {
        name: 'Zoe Example',
        familiesAsChild: [{ parent2: { resourceId: 'MOTHER-001' } }],
      },
    }] });
    if (!child) throw new Error('FamilySearch fixture did not yield a person');
    const { rootPersonId, personIds } = await writer.rebuildDatabase({
      rootExternalId: 'ROOT-001',
      database: {
        'ROOT-001': child,
        'MOTHER-001': { ...graph['FATHER-001'], name: 'Beth Example', gender: 'female' },
      },
    });
    const motherId = personIds.get('MOTHER-001');
    expect(await store.queryAll('SELECT child_id, parent_id, parent_role, source FROM parent_edge')).toEqual([
      { child_id: rootPersonId, parent_id: motherId, parent_role: 'mother', source: 'familysearch' },
    ]);

    vi.spyOn(databaseService, 'getPerson').mockImplementation(service.getPerson);
    vi.spyOn(databaseService, 'getAncestorsLimited').mockImplementation(service.getAncestorsLimited);
    const app = createServerApp();
    app.use('/api/persons', createPersonRoutes());
    app.use('/api/ancestry-tree', ancestryTreeRouter);
    const api = request(app);
    const person = await api.get(`/api/persons/${rootPersonId}/${rootPersonId}`).expect(200);
    expect(person.body.data.parents).toEqual([null, motherId]);
    const tree = await api.get(`/api/ancestry-tree/${rootPersonId}/${rootPersonId}`).expect(200);
    expect(tree.body.data.parentUnits).toEqual([expect.objectContaining({ mother: expect.objectContaining({ id: motherId }) })]);
    expect(tree.body.data.parentUnits[0]).not.toHaveProperty('father');

    const gedcom = await gedcomService.exportToGedcom(rootPersonId);
    expect(gedcom).toContain(`1 WIFE @I${motherId}@`);
    expect(gedcom).toContain(`1 CHIL @I${rootPersonId}@`);
    expect(gedcom).not.toContain('1 HUSB @');
  });

  it('protects PostgreSQL trees with and without a JSON snapshot', async () => {
    const app = createApp({ env: { HOST: 'localhost' } });
    const importTree = (body: object) => request(app).post('/api/gedcom/import').send(body);
    const jsonPath = path.join(fixture.directory, 'db-indexed-tree.json');

    const initial = await importTree({ dbName: 'Indexed Tree', content: aliceGedcom }).expect(200);
    const { rootId } = initial.body.data;
    const originalTree = await service.getDatabase(rootId);
    const originalJson = await readFile(jsonPath, 'utf8');
    const replacement = { dbName: 'indexed-tree', content: carolGedcom };

    await importTree(replacement).expect(409);
    expect(await readFile(jsonPath, 'utf8')).toBe(originalJson);
    expect(await service.getDatabase(rootId)).toEqual(originalTree);

    await rm(jsonPath);
    await importTree(replacement).expect(409, {
      success: false, error: 'A tree named "indexed-tree" already exists.',
    });
    await expect(readFile(jsonPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await service.getDatabase(rootId)).toEqual(originalTree);

    const replaced = await importTree({ ...replacement, replace: true }).expect(200);
    expect(replaced.body.data).toMatchObject({ dbId: 'indexed-tree', rootId, personCount: 1 });
    expect(JSON.parse(await readFile(jsonPath, 'utf8'))['1'].name).toContain('Carol');
    expect(Object.values(await service.getDatabase(rootId)).map(person => person.name))
      .toEqual([expect.stringContaining('Carol')]);
  });

  it('stores only one tree when simultaneous imports resolve to the same ID', async () => {
    const app = createApp({ env: { HOST: 'localhost' } });
    const api = request(app);
    const responses = await Promise.all([
      api.post('/api/gedcom/import').send({ dbName: 'Concurrent Tree', content: aliceGedcom }),
      api.post('/api/gedcom/import').send({ dbName: 'concurrent-tree', content: carolGedcom }),
    ]);

    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    const winner = responses.findIndex(response => response.status === 200);
    const { rootId } = responses[winner].body.data;
    const name = winner === 0 ? 'Alice' : 'Carol';
    const saved = JSON.parse(await readFile(path.join(fixture.directory, 'db-concurrent-tree.json'), 'utf8'));
    expect(saved['1'].name).toContain(name);
    expect((await service.getDatabase(rootId))[rootId].name).toContain(name);
  });

  it('lists and opens an import, and keeps reused xrefs in separate trees', async () => {
    const first = await gedcomService.importGedcom(aliceGedcom, 'Tree One');
    const second = await gedcomService.importGedcom(carolGedcom, 'Tree Two');

    expect(first.dbId).toBe('tree-one');
    expect(second.dbId).toBe('tree-two');
    expect(first.rootId).not.toBe(second.rootId);
    expect(JSON.parse(await readFile(path.join(fixture.directory, 'db-tree-one.json'), 'utf8'))['1'].name).toContain('Alice');

    const listed = await service.listDatabases();
    expect(listed.map(item => item.id).sort()).toEqual([first.rootId, second.rootId].sort());
    const alice = await service.getDatabase(first.rootId);
    const carol = await service.getDatabase(second.rootId);
    expect(Object.values(alice).map(person => person.name).sort()).toEqual(expect.arrayContaining([expect.stringContaining('Alice'), expect.stringContaining('Bob')]));
    expect(Object.values(carol).map(person => person.name)).toEqual([expect.stringContaining('Carol')]);

    const identities = await store.queryAll<{ person_id: string; external_id: string; source: string }>(
      `SELECT person_id, external_id, source FROM external_identity
       WHERE external_id LIKE '%:1' ORDER BY external_id`,
    );
    expect(identities).toEqual([
      { person_id: first.rootId, external_id: 'tree-one:1', source: 'gedcom' },
      { person_id: second.rootId, external_id: 'tree-two:1', source: 'gedcom' },
    ]);
    expect(new Set(identities.map(row => row.person_id)).size).toBe(2);
  });

  it('returns aliases, occupations and biography after a PostgreSQL round trip', async () => {
    const bio = `${'She kept the whole ledger for the valley school. '.repeat(4)}\n\nThen she farmed.`;
    const first = await gedcomService.importGedcom(`0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Ada /Example/
1 NAME Ada /Married/
1 OCCU Teacher
1 OCCU Farmer
1 DEAT
2 DATE 1900
1 NOTE @N1@
0 @N1@ NOTE ${bio.split('\n')[0]}
1 CONT
1 CONT Then she farmed.
0 TRLR
`, 'Round Trip Tree');
    const expected = { name: 'Ada Example', aliases: ['Ada Married'], occupation: 'Teacher', bio };
    const readPerson = async (rootId: string) => {
      const stored = (await service.getDatabase(rootId))[rootId];
      expect(stored).toMatchObject(expected);
      expect(stored.occupations).toEqual(['Teacher', 'Farmer']);
    };
    await readPerson(first.rootId);

    const exported = await gedcomService.exportToGedcom(first.rootId);
    const second = await gedcomService.importGedcom(exported, 'Round Trip Copy');

    await readPerson(second.rootId);
  });

  it('stores sources with their fact, replaces them on reimport and keeps them through an export', async () => {
    const content = `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Ada /Example/
1 SOUR Family Bible
2 PAGE Entry 4
1 BIRT
2 DATE 1800
2 SOUR @S1@
3 PAGE 12
2 SOUR @S1@
3 PAGE 11
1 DEAT
2 SOUR Letter
1 BURI
2 SOUR @S1@
0 @I2@ INDI
1 NAME Ben /Example/
0 @S1@ SOUR
1 TITL Parish Register
1 AUTH Oldtown Parish
1 PUBL Oldtown Press
1 REPO @R1@
0 @R1@ REPO
1 NAME County Archive
0 TRLR
`;
    const register = {
      title: 'Parish Register', author: 'Oldtown Parish', publisher: 'Oldtown Press', repository: 'County Archive',
    };
    const inFile = [
      { title: 'Family Bible', page: 'Entry 4' },
      { fact: 'birth', ...register, page: '12' },
      { fact: 'birth', ...register, page: '11' },
      { fact: 'death', title: 'Letter' },
      { fact: 'burial', ...register },
    ];
    const rows = () => store.queryAll(
      `SELECT c.entity_type, COALESCE(e.event_type, c.entity_id) AS target, c.title, c.page
       FROM source_citation c
       LEFT JOIN vital_event e ON c.entity_type = 'vital_event' AND e.id::text = c.entity_id
       WHERE c.provider = 'gedcom' ORDER BY c.citation_id`,
    );

    const { rootId } = await gedcomService.importGedcom(content, 'Sourced Tree');
    const stored = [
      { entity_type: 'person', target: rootId, title: 'Family Bible', page: 'Entry 4' },
      { entity_type: 'vital_event', target: 'birth', title: 'Parish Register', page: '12' },
      { entity_type: 'vital_event', target: 'birth', title: 'Parish Register', page: '11' },
      { entity_type: 'vital_event', target: 'death', title: 'Letter', page: null },
      { entity_type: 'vital_event', target: 'burial', title: 'Parish Register', page: null },
    ];
    expect(await rows()).toEqual(stored);
    const tree = await service.getDatabase(rootId);
    expect(tree[rootId].sources).toEqual(inFile);
    expect(Object.values(tree).find(person => person.name === 'Ben Example')?.sources).toBeUndefined();

    await gedcomService.importGedcom(content, 'Sourced Tree', true);
    expect(await rows()).toEqual(stored);

    const exported = await gedcomService.exportToGedcom(rootId);
    const copy = await gedcomService.importGedcom(exported, 'Sourced Copy');
    const { sources } = (await service.getPerson(copy.dbId, copy.rootId))!;
    // The export writes events before the citations of the person
    expect(sources).toEqual([...inFile.slice(1), inFile[0]]);
    await store.run(
      `DELETE FROM source_citation WHERE entity_id = @id
       OR entity_id IN (SELECT id::text FROM vital_event WHERE person_id = @id)`, { id: copy.rootId },
    );

    // Dropping the burial also deletes its event, so its citation must not be left behind.
    await store.run(
      `INSERT INTO source_citation (citation_id, entity_type, entity_id, title, provider)
       VALUES ('other-provider', 'person', @rootId, 'Kept', 'familysearch')`, { rootId },
    );
    await gedcomService.importGedcom(content.replace('1 BURI\n2 SOUR @S1@\n', ''), 'Sourced Tree', true);
    expect(await rows()).toEqual(stored.slice(0, -1));
    expect((await service.getPerson(rootId, rootId))?.sources).toEqual([...inFile.slice(0, -1), { title: 'Kept' }]);
  });

  it('preserves GEDCOM fact identities and overrides across the source migration and reimport', async () => {
    const gedcom = aliceGedcom.replace('1 SEX F', '1 SEX F\n1 BIRT\n2 DATE 1900');
    const importTree = () => gedcomService.importGedcom(gedcom, 'Fact Source Tree', true);
    // Exercise every fact writer, including fact types the GEDCOM parser does not emit yet.
    vi.mocked(postgresWriter.rebuildDatabase).mockImplementation(options => {
      Object.assign(options.database[options.rootExternalId], {
        occupation: 'Carpenter',
        allLifeEvents: [{ eventType: 'residence', sourceId: 'residence-1' }],
        notes: [{ content: 'Family history', sourceId: 'note-1' }],
      });
      return writer.rebuildDatabase(options);
    });

    const { rootId } = await importTree();
    const familySearch = await writer.rebuildDatabase({ rootExternalId: 'ROOT-001', database: graph });
    await store.run(
      `INSERT INTO external_identity (person_id, source, external_id)
       VALUES (@personId, 'gedcom', 'linked:1')`, { personId: familySearch.rootPersonId },
    );

    const facts = `SELECT 'vital_event' AS type, id::text AS id, source FROM vital_event WHERE person_id = @personId
      UNION ALL SELECT 'claim', claim_id, source FROM claim WHERE person_id = @personId
      UNION ALL SELECT 'life_event', event_id, source FROM life_event WHERE person_id = @personId
      UNION ALL SELECT 'note', note_id, source FROM note WHERE person_id = @personId
      ORDER BY type, id`;
    const readFacts = (personId: string) =>
      store.queryAll<{ type: string; id: string; source: string }>(facts, { personId });
    const importedFacts = await readFacts(rootId);
    expect(importedFacts.map(({ type, source }) => [type, source])).toEqual([
      ['claim', 'gedcom'], ['life_event', 'gedcom'], ['note', 'gedcom'], ['vital_event', 'gedcom'],
    ]);
    const familySearchFacts = await readFacts(familySearch.rootPersonId);
    expect(familySearchFacts.map(({ source }) => source)).toEqual(['familysearch', 'familysearch']);
    await store.run(
      `INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value)
       VALUES ('gedcom-birth-override', 'vital_event', @id, 'date_original', '1901')`,
      { id: importedFacts.find(fact => fact.type === 'vital_event')!.id },
    );
    const readOverrides = () => store.queryAll(
      "SELECT * FROM local_override WHERE override_id = 'gedcom-birth-override'",
    );
    const overrides = await readOverrides();
    expect(overrides).toHaveLength(1);

    for (const { type } of importedFacts) {
      await store.run(`UPDATE ${type} SET source = 'familysearch' WHERE person_id = @rootId`, { rootId });
    }

    const migration = await readFile(new URL(
      '../../../server/src/db/postgres-migrations/007_correct_gedcom_fact_sources.sql', import.meta.url,
    ), 'utf8');
    await store.run(migration);
    expect(await readFacts(rootId)).toEqual(importedFacts);
    expect(await readFacts(familySearch.rootPersonId)).toEqual(familySearchFacts);
    expect(await readOverrides()).toEqual(overrides);

    expect((await importTree()).rootId).toBe(rootId);
    expect(await readFacts(rootId)).toEqual(importedFacts);
    expect(await readOverrides()).toEqual(overrides);
  });

  it('lists GEDCOM deaths by either the root person id or stored database id', async () => {
    const imported = await gedcomService.importGedcom(`0 HEAD
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Alice /One/
1 DEAT
2 DATE 1 JAN 1900
2 CAUS Accident
0 TRLR
`, 'Death Tree');
    await store.run(
      `INSERT INTO claim (claim_id, person_id, predicate, value_text)
       VALUES ('gedcom-death-cause', @personId, 'causeOfDeath', 'Accident')`,
      { personId: imported.rootId },
    );

    const deaths = createDeathsService(store);
    const byRoot = await deaths.listDeaths({ dbId: imported.rootId });
    const byStoredId = await deaths.listDeaths({ dbId: imported.dbId });

    expect(imported.dbId).toBe('death-tree');
    expect(byRoot).toEqual(byStoredId);
    expect(byRoot.items).toEqual([expect.objectContaining({
      personId: imported.rootId,
      displayName: 'Alice One',
      cause: 'Accident',
    })]);

    const familySearch = await writer.rebuildDatabase({ rootExternalId: 'FS-ROOT', database: {
      'FS-ROOT': { name: 'FamilySearch Example', gender: 'female', living: false, parents: [], children: [], spouses: [], death: { date: '1901' } },
    } });
    const familySearchDbId = (await store.queryOne<{ db_id: string }>(
      'SELECT db_id FROM database_info WHERE root_id = @rootId', { rootId: familySearch.rootPersonId },
    ))!.db_id;
    await store.run(
      `INSERT INTO claim (claim_id, person_id, predicate, value_text)
       VALUES ('fs-death-cause', @personId, 'causeOfDeath', 'Illness')`,
      { personId: familySearch.rootPersonId },
    );
    const familySearchByRoot = await deaths.listDeaths({ dbId: familySearch.rootPersonId });
    const familySearchByStoredId = await deaths.listDeaths({ dbId: familySearchDbId });
    expect(familySearch.rootPersonId).toBe(familySearchDbId);
    expect(familySearchByRoot).toEqual(familySearchByStoredId);

    const unfiltered = await deaths.listDeaths();
    expect(unfiltered.items.map(item => item.personId)).toEqual(expect.arrayContaining([
      imported.rootId,
      familySearch.rootPersonId,
    ]));
    await deaths.addKeyword('accident');

    vi.spyOn(databaseService, 'getDatabaseInfo').mockImplementation(service.getDatabaseInfo);
    vi.spyOn(postgresService, 'queryOne').mockImplementation(store.queryOne);
    vi.spyOn(postgresService, 'queryAll').mockImplementation(store.queryAll);
    vi.spyOn(deathsService, 'listDeaths').mockImplementation(deaths.listDeaths);

    const app = createServerApp().use('/api/deaths', deathsRouter).use('/api/favorites', createFavoritesRouter());
    const listDeaths = (dbId: string) => request(app).get('/api/deaths').query({ dbId }).expect(200);
    const sparseTree = (dbId: string) => request(app)
      .get(`/api/favorites/db/${dbId}/sparse-tree`)
      .query({ source: 'unusual-deaths' })
      .expect(200);
    const [deathsByRoot, deathsById, sparseByRoot, sparseById] = await Promise.all([
      listDeaths(imported.rootId),
      listDeaths(imported.dbId),
      sparseTree(imported.rootId),
      sparseTree(imported.dbId),
    ]);

    expect(deathsByRoot.body.data).toEqual(deathsById.body.data);
    expect(deathsByRoot.body.data.items).toEqual([expect.objectContaining({
      personId: imported.rootId,
      cause: 'Accident',
    })]);
    expect(sparseByRoot.body.data).toEqual(sparseById.body.data);
    expect(sparseByRoot.body.data).toMatchObject({
      totalFavorites: 1,
      root: { id: imported.rootId, whyInteresting: 'Accident' },
    });
  });
});
