import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.js';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.js';
import { createOverrideApplier, loadOverridesBatch } from '../../../server/src/utils/applyOverrides.js';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const personId = (index: number) => `batch-person-${String(index).padStart(3, '0')}`;
const ids = Array.from({ length: 100 }, (_, index) => personId(index));

function isOverrideBatchQuery(sql: string): boolean {
  return /\bFROM\s+local_override\b/i.test(sql) && /\bUNION\s+ALL\b/i.test(sql);
}

describePostgres('PostgreSQL local overrides load once per person batch', () => {
  const schema = `sparsetree_override_batch_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let overrideQueries = 0;

  const countedStore = () => ({
    ...store,
    async queryAll<T>(sql: string, params?: never): Promise<T[]> {
      if (isOverrideBatchQuery(sql)) overrideQueries += 1;
      return store.queryAll<T>(sql, params);
    },
    async queryOne<T>(sql: string, params?: never): Promise<T | undefined> {
      if (isOverrideBatchQuery(sql)) overrideQueries += 1;
      return store.queryOne<T>(sql, params);
    },
    async run(sql: string, params?: never) {
      if (isOverrideBatchQuery(sql)) overrideQueries += 1;
      return store.run(sql, params);
    },
  });

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = createPostgresService({ pool: new Pool({ connectionString, options: `-c search_path=${schema}` }) });
    await store.initDb();
    await store.run(`INSERT INTO person (person_id, display_name, birth_name, gender, living, bio)
      SELECT 'batch-person-' || lpad(i::text, 3, '0'), 'Provider ' || i, 'Birth ' || i, 'unknown', false, 'Bio ' || i
      FROM generate_series(0, 99) AS i`);
    await store.run(`INSERT INTO vital_event (person_id, event_type, date_original, place, source)
      SELECT 'batch-person-' || lpad(i::text, 3, '0'), 'birth', '1900', 'York', 'test'
      FROM generate_series(0, 99) AS i`);
    await store.run(`INSERT INTO vital_event (person_id, event_type, date_original, place, source)
      VALUES ('batch-person-000', 'death', '1950', 'York', 'test')`);
    await store.run(`INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value, updated_at)
      SELECT 'name-' || i, 'person', 'batch-person-' || lpad(i::text, 3, '0'), 'name', 'Edited ' || i, TIMESTAMP '2024-01-01'
      FROM generate_series(2, 99) AS i`);
    await store.run(`INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value, updated_at) VALUES
      ('empty-name', 'person', 'batch-person-001', 'name', '', TIMESTAMP '2024-01-01'),
      ('z-display', 'person', 'batch-person-000', 'display_name', 'Old Display', TIMESTAMP '2019-01-01'),
      ('a-name', 'person', 'batch-person-000', 'name', 'Winning Name', TIMESTAMP '2021-01-01'),
      ('m-birth-name', 'person', 'batch-person-000', 'birth_name', 'Maiden A', TIMESTAMP '2020-06-01'),
      ('z-birth-name', 'person', 'batch-person-000', 'birthName', NULL, TIMESTAMP '2020-06-01'),
      ('bio-clear', 'person', 'batch-person-000', 'bio', NULL, TIMESTAMP '2022-01-01'),
      ('gender-null', 'person', 'batch-person-000', 'gender', NULL, TIMESTAMP '2023-01-01'),
      ('claim-noise', 'claim', 'batch-person-002', 'name', 'Should Not Apply', TIMESTAMP '2099-01-01')`);
    const birth = await store.queryOne<{ id: string }>(
      `SELECT id::text AS id FROM vital_event WHERE person_id = 'batch-person-000' AND event_type = 'birth'`);
    const death = await store.queryOne<{ id: string }>(
      `SELECT id::text AS id FROM vital_event WHERE person_id = 'batch-person-000' AND event_type = 'death'`);
    await store.run(
      `INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value, updated_at) VALUES
        ('birth-date', 'vital_event', @birthId, 'date', '1899', TIMESTAMP '2020-01-01'),
        ('birth-clear', 'vital_event', @birthId, 'birth_date', NULL, TIMESTAMP '2021-01-01'),
        ('birth-place', 'vital_event', @birthId, 'place', NULL, TIMESTAMP '2021-06-01'),
        ('death-date', 'vital_event', @deathId, 'date', '1990', TIMESTAMP '2020-01-01'),
        ('death-later', 'vital_event', @deathId, 'death_date', '1991', TIMESTAMP '2021-01-01')`,
      { birthId: birth?.id, deathId: death?.id },
    );
  });

  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  it('uses the same number of override queries for a batch of 1 and a batch of 100', async () => {
    const db = createPostgresDatabase(countedStore());
    overrideQueries = 0;
    const one = await db.getPersonsBatch([ids[0]]);
    const oneCount = overrideQueries;
    overrideQueries = 0;
    const many = await db.getPersonsBatch(ids);
    expect(oneCount).toBe(overrideQueries);
    expect(overrideQueries).toBe(1);
    expect(one.map(person => person.id)).toEqual([ids[0]]);
    expect(many.map(person => person.id)).toEqual(ids);
    const first = many[0];
    expect(first.name).toBe('Winning Name');
    expect(first.birthName).toBeUndefined();
    expect(first.bio).toBeUndefined();
    expect(first.gender).toBe('unknown');
    expect(first.birth?.date).toBeUndefined();
    expect(first.birth?.place).toBeUndefined();
    expect(first.death?.date).toBe('1991');
    expect(first.death?.place).toBe('York');
    expect(first.location).toBe('York');
    expect(first.lifespan).toBe('-1991');
    expect(many[1].name).toBe('');
    expect(many[2].name).toBe('Edited 2');
    expect(many[99].name).toBe('Edited 99');
  });

  it('keeps single-person override application on the same loader', async () => {
    overrideQueries = 0;
    const person = {
      name: 'Provider 0', birthName: 'Birth 0', gender: 'unknown', bio: 'Bio 0',
      birth: { date: '1900', place: 'York' }, death: { date: '1950', place: 'York' },
    };
    const recomputeLifespan = vi.fn();
    await createOverrideApplier(countedStore())(person, ids[0], { recomputeLifespan });
    expect(overrideQueries).toBe(1);
    expect(recomputeLifespan).toHaveBeenCalledOnce();
    expect(person).toMatchObject({ name: 'Winning Name', gender: 'unknown', death: { date: '1991', place: 'York' } });
    expect(person.birthName).toBeUndefined();
    expect(person.bio).toBeUndefined();
    expect(person.birth.date).toBeUndefined();
    expect(person.birth.place).toBeUndefined();
  });

  it('does not query when the person id list is empty', async () => {
    overrideQueries = 0;
    const counted = countedStore();
    expect(await loadOverridesBatch([], counted)).toEqual(new Map());
    expect(await createPostgresDatabase(counted).getPersonsBatch([])).toEqual([]);
    expect(overrideQueries).toBe(0);
  });
});
