import { createServerApp, jsonBody } from '../../../server/src/lib/http.ts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { createPostgresWriter } from '../../../server/src/lib/postgres-writer.ts';
import type { WritablePerson } from '../../../server/src/lib/postgres-writer.types.ts';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';
import { createIdMappingService } from '../../../server/src/services/id-mapping.service.ts';
import { createDatabaseService } from '../../../server/src/services/database.service.ts';
import { createLocalOverrideService } from '../../../server/src/services/local-override.service.ts';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.ts';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const person = (name: string, extra: Partial<WritablePerson> = {}): WritablePerson => ({
  name, gender: 'unknown', living: false, parents: [], children: [], ...extra,
});
const tree = () => ({
  root: person('Invented Root', { parents: ['parent', 'sharedParent'], spouses: ['spouse'] }),
  parent: person('Invented Provider Parent'),
  sharedParent: person('Invented Shared Parent'),
  relative: person('Invented Local Relative'),
  spouse: person('Invented Spouse'),
});

describePostgres('PostgreSQL rules that protect user data', () => {
  const schema = `sparsetree_rules_${process.pid}_${Date.now()}`;
  const treeId = 'first-tree';
  const otherTreeId = 'other-tree';
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let writer: ReturnType<typeof createPostgresWriter>;
  let overrides: ReturnType<typeof createLocalOverrideService>;
  let db: ReturnType<typeof createPostgresDatabase>;
  let ids: ReadonlyMap<string, string>;

  const rebuild = () => writer.rebuildDatabase({
    rootExternalId: 'root', database: tree(), databaseId: treeId,
  });
  const count = async (tableAndFilter: string, params: Record<string, string> = {}) =>
    (await store.queryOne<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${tableAndFilter}`, params))!.n;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = createPostgresService({ pool: new Pool({ connectionString, options: `-c search_path=${schema}` }) });
    await store.initDb();
    writer = createPostgresWriter(store);
    overrides = createLocalOverrideService(store);
    db = createPostgresDatabase(store);
  });

  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      try {
        await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await admin.end();
      }
    }
  });

  beforeEach(async () => {
    await store.run('TRUNCATE person, local_override, database_info CASCADE');
    ids = (await rebuild()).personIds;
  });

  it('scopes membership rebuilds and tree deletion to the selected tree', async () => {
    const other = await writer.rebuildDatabase({
      rootExternalId: 'other', database: { other: person('Invented Other Root') }, databaseId: otherTreeId,
    });
    const otherRoot = other.personIds.get('other')!;
    for (const [dbId, personId] of [[treeId, ids.get('root')!], [otherTreeId, otherRoot]]) {
      await store.run(
        "INSERT INTO favorite (db_id, person_id, why_interesting) VALUES (@dbId, @personId, 'Research note')",
        { dbId, personId },
      );
    }

    const otherMembership = () => count('database_membership WHERE db_id = @dbId AND person_id = @personId', {
      dbId: otherTreeId, personId: otherRoot,
    });
    await rebuild();
    expect(await otherMembership()).toBe(1);

    await db.deleteDatabase(treeId);
    expect(await count('database_membership WHERE db_id = @dbId', { dbId: treeId })).toBe(0);
    expect(await count('favorite WHERE db_id = @dbId', { dbId: treeId })).toBe(0);
    expect(await otherMembership()).toBe(1);
    expect(await count('favorite WHERE db_id = @dbId AND person_id = @personId', {
      dbId: otherTreeId, personId: otherRoot,
    })).toBe(1);
  });

  it('preserves local relationships and records during full and shallow rebuilds', async () => {
    const root = ids.get('root')!;
    const relative = ids.get('relative')!;
    const parent = ids.get('parent')!;
    const sharedParent = ids.get('sharedParent')!;
    const [person1, person2] = [root, relative].sort();

    // Cover both local-only relationships and relationships also reported by the provider.
    await store.run(
      "INSERT INTO parent_edge (child_id, parent_id, parent_role, source) VALUES (@root, @relative, 'mother', 'manual')",
      { root, relative },
    );
    await store.run(
      "UPDATE parent_edge SET source = 'manual', parent_role = 'father' WHERE child_id = @root AND parent_id = @sharedParent",
      { root, sharedParent },
    );
    await store.run("UPDATE spouse_edge SET source = 'manual' WHERE source = 'familysearch'");
    await store.run(
      "INSERT INTO spouse_edge (person1_id, person2_id, source) VALUES (@person1, @person2, 'manual')",
      { person1, person2 },
    );
    await store.run("INSERT INTO vital_event (person_id, event_type, source) VALUES (@root, 'burial', 'local')", { root });
    await store.run(
      "INSERT INTO life_event (event_id, person_id, event_type, source) VALUES ('local-event', @root, 'residence', 'ancestry')",
      { root },
    );
    await store.run(
      "INSERT INTO note (note_id, person_id, note_type, content, source) VALUES ('local-note', @root, 'custom', 'Research note', 'local')",
      { root },
    );

    await rebuild();
    expect(await count("parent_edge WHERE child_id = @root AND parent_id = @relative AND source = 'manual'", { root, relative })).toBe(1);
    expect(await count("parent_edge WHERE child_id = @root AND parent_id = @sharedParent AND source = 'manual' AND parent_role = 'father'", {
      root, sharedParent,
    })).toBe(1);
    expect(await count("spouse_edge WHERE source = 'manual'")).toBe(2);
    expect(await count("vital_event WHERE person_id = @root AND source = 'local' AND event_type = 'burial'", { root })).toBe(1);
    expect(await count("life_event WHERE person_id = @root AND event_id = 'local-event' AND source = 'ancestry'", { root })).toBe(1);
    expect(await count("note WHERE person_id = @root AND note_id = 'local-note' AND content = 'Research note'", { root })).toBe(1);

    await writer.rebuildDatabase({
      rootExternalId: 'root', database: { root: person('Invented Root') }, databaseId: 'shallow-tree',
    });
    expect(await count("parent_edge WHERE child_id = @root AND parent_id = @parent AND source = 'familysearch'", { root, parent })).toBe(1);
  });

  it('keeps manually linked relatives searchable after rebuilding tree membership', async () => {
    const databaseService = createDatabaseService(store);
    const app = createServerApp().use(jsonBody()).use('/persons', createPersonRoutes({
      databaseService,
      searchService: databaseService,
      idMappingService: createIdMappingService(store),
      postgresService: store,
    }));
    const url = `/persons/${treeId}`;
    const grandfather = await request(app).post(`${url}/${ids.get('parent')}/link-relationship`)
      .send({ relationshipType: 'father', newPerson: { name: 'Invented Grandfather' } }).expect(200);
    const spouse = await request(app).post(`${url}/${grandfather.body.data.targetId}/link-relationship`)
      .send({ relationshipType: 'spouse', newPerson: { name: 'Invented Grandmother' } }).expect(200);
    const quickSearchIds = async (q: string) => {
      const response = await request(app).get(`${url}/quick-search`).query({ q }).expect(200);
      return response.body.data.map(({ personId }: { personId: string }) => personId);
    };
    const manualIds = [grandfather.body.data.targetId, spouse.body.data.targetId];
    expect(await quickSearchIds('Invented Grand')).toEqual(manualIds);

    await rebuild();
    expect(await quickSearchIds('Invented Grand')).toEqual(manualIds);
    expect((await db.getDatabaseInfo(treeId))?.personCount).toBe(7);

    const nextGraph: Record<string, WritablePerson> = tree();
    nextGraph.root.parents = ['parent'];
    delete nextGraph.sharedParent;
    await writer.rebuildDatabase({ rootExternalId: 'root', databaseId: treeId, database: nextGraph });

    expect(await quickSearchIds('Invented Grand')).toEqual(manualIds);
    expect(await quickSearchIds('Invented Shared Parent')).toEqual([]);
    expect(await count('database_membership WHERE db_id = @dbId', { dbId: treeId })).toBe(6);
    expect((await db.getDatabaseInfo(treeId))?.personCount).toBe(6);
  });

  it('reverts only the requested override', async () => {
    const root = ids.get('root')!;
    await overrides.setOverride('person', root, 'name', 'Edited Invented Root', null);
    await overrides.setOverride('person', root, 'bio', 'Research note', null);

    expect(await overrides.removeOverride('person', root, 'name')).toBe(true);
    expect(await overrides.getOverridesForEntity('person', root)).toEqual([
      expect.objectContaining({ fieldName: 'bio', overrideValue: 'Research note' }),
    ]);
  });

  it('stores death edits on the death event and protects ownership of aliases and occupations', async () => {
    const app = createServerApp().use(jsonBody()).use('/persons', createPersonRoutes({
      localOverrideService: overrides,
      idMappingService: createIdMappingService(store),
      postgresService: store,
    }));
    const root = ids.get('root')!;
    const other = ids.get('parent')!;
    const url = `/persons/${treeId}`;

    await request(app).put(`${url}/${root}/use-field`)
      .send({ fieldName: 'deathDate', provider: 'ancestry', value: '1950' }).expect(200);
    await request(app).put(`${url}/${root}/override`)
      .send({ entityType: 'vital_event', fieldName: 'death_place', value: 'York' }).expect(200);
    const [edited] = await db.getPersonsBatch([root]);
    expect(edited.birth).toBeUndefined();
    expect(edited.death).toMatchObject({ date: '1950', place: 'York' });

    for (const [predicate, value] of [['alias', 'Invented Nickname'], ['occupation', 'Cartographer']] as const) {
      const { claimId } = await overrides.addClaim(root, predicate, value);
      await request(app).put(`${url}/${other}/claim/${claimId}`).send({ value: 'Edited value' }).expect(404);
      await request(app).delete(`${url}/${other}/claim/${claimId}`).expect(404);
      expect((await overrides.getClaim(claimId))?.value).toBe(value);
    }
  });
});
