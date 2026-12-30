import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServerApp, jsonBody } from '../../../server/src/lib/http.ts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POSTGRES_MIGRATIONS_DIR, postgresService } from '../../../server/src/db/postgres.service.ts';
import { createPostgresWriter } from '../../../server/src/lib/postgres-writer.ts';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';
import { syncRouter } from '../../../server/src/routes/sync.routes.ts';
import { localOverrideService } from '../../../server/src/services/local-override.service.ts';

const { connectionString, schema } = vi.hoisted(() => ({
  connectionString: process.env.SPARSETREE_TEST_DATABASE_URL,
  schema: `sparsetree_person_override_${process.pid}_${Date.now()}`,
}));

// Point the real person and upload services at the same isolated schema.
vi.mock(import('../../../server/src/db/postgres.service.ts'), async importOriginal => {
  const actual = await importOriginal();
  if (!connectionString) return actual;
  const { Pool } = await import('pg');
  return {
    ...actual,
    postgresService: actual.createPostgresService({
      pool: new Pool({ connectionString, options: `-c search_path=${schema}` }),
    }),
  };
});

const describePostgres = connectionString ? describe : describe.skip;

describePostgres('PostgreSQL person overrides', () => {
  let admin: Pool;
  let personId: string;
  const dbId = 'test-override-tree';
  const externalId = 'MOCK-345';

  const app = createServerApp()
    .use(jsonBody())
    .use('/persons', createPersonRoutes())
    .use('/sync', syncRouter);

  const original = { name: 'Invented Person', birthDate: '1 Jan 1901', birthPlace: 'Bath' };
  const typed = { name: 'Typed Person', birthDate: '2 Feb 1902', birthPlace: 'York' };
  const used = { name: 'Provider Person', birthDate: '3 Mar 1903', birthPlace: 'Leeds' };
  const fields = [
    { field: 'name', entityType: 'person', fieldName: 'display_name', legacy: 'name' },
    { field: 'birthDate', entityType: 'vital_event', fieldName: 'birth_date', legacy: 'date' },
    { field: 'birthPlace', entityType: 'vital_event', fieldName: 'birth_place', legacy: 'place' },
  ] as const;
  const personPath = () => `/persons/${dbId}/${personId}`;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await postgresService.initDb();
  });

  afterAll(async () => {
    await postgresService.closeDb();
    if (admin) {
      try {
        await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await admin.end();
      }
    }
  });

  beforeEach(async () => {
    await postgresService.run('TRUNCATE person, local_override, database_info CASCADE');
    const { personIds } = await createPostgresWriter().rebuildDatabase({
      databaseId: dbId,
      rootExternalId: externalId,
      database: {
        [externalId]: {
          name: original.name, gender: 'unknown', living: false, parents: [], children: [],
          birth: { date: original.birthDate, place: original.birthPlace },
        },
      },
    });
    personId = personIds.get(externalId)!;
    await postgresService.run(
      'INSERT INTO person_augmentation (person_id, data) VALUES (@personId, @data::jsonb)',
      { personId, data: JSON.stringify({
        platforms: [{ platform: 'ancestry', url: 'https://www.ancestry.com/family-tree/person/tree/123/person/456/facts' }],
      }) },
    );
  });

  async function expectCurrentValues(expected: typeof original) {
    const person = await request(app).get(personPath()).expect(200);
    expect(person.body.data).toMatchObject({
      name: expected.name,
      birth: { date: expected.birthDate, place: expected.birthPlace },
    });

    for (const endpoint of ['compare-for-upload', 'compare-for-ancestry-upload']) {
      const comparison = await request(app).get(`/sync/${dbId}/${personId}/${endpoint}`).expect(200);
      expect(comparison.body.data.localData).toMatchObject(expected);
      if (expected !== original) {
        expect(comparison.body.data.differences).toEqual(expect.arrayContaining(fields.map(({ field }) =>
          expect.objectContaining({ field, localValue: expected[field] }),
        )));
      }
    }
  }

  it.each([
    { first: 'typed', last: 'Use', expected: used },
    { first: 'Use', last: 'typed', expected: typed },
  ])('shows the last edit after $first then $last for the name, date and place', async ({ first, last, expected }) => {
    for (const operation of [first, last]) {
      for (const { field, entityType, fieldName } of fields) {
        if (operation === 'typed') {
          await request(app).put(`${personPath()}/override`)
            .send({ entityType, fieldName, value: typed[field], originalValue: original[field] }).expect(200);
        } else {
          await request(app).put(`${personPath()}/use-field`)
            .send({ fieldName: field, provider: 'ancestry', value: used[field] }).expect(200);
        }
      }
    }

    await expectCurrentValues(expected);
    const overrides = await request(app).get(`${personPath()}/overrides`).expect(200);
    expect(overrides.body.data.personOverrides).toMatchObject([
      { fieldName: 'display_name', overrideValue: expected.name },
    ]);
    expect(overrides.body.data.eventOverrides).toHaveLength(2);
    expect(overrides.body.data.eventOverrides).toEqual(expect.arrayContaining([
      expect.objectContaining({ fieldName: 'birth_date', overrideValue: expected.birthDate }),
      expect.objectContaining({ fieldName: 'birth_place', overrideValue: expected.birthPlace }),
    ]));

    for (const { entityType, fieldName } of fields) {
      const reverted = await request(app).delete(`${personPath()}/override`).send({ entityType, fieldName }).expect(200);
      expect(reverted.body.data.removed).toBe(true);
    }
    await expectCurrentValues(original);
  });

  it('records the stored value as the original when a provider value is used', async () => {
    const stored = {
      name: original.name, gender: 'unknown',
      birthDate: original.birthDate, birthPlace: original.birthPlace,
      deathDate: null, deathPlace: null,
    };

    for (const [field, originalValue] of Object.entries(stored)) {
      const value = field === 'gender' ? 'female' : `Provider ${field}`;
      for (const next of [value, field === 'gender' ? 'male' : `Newer ${field}`]) {
        const applied = await request(app).put(`${personPath()}/use-field`)
          .send({ fieldName: field, provider: 'ancestry', value: next }).expect(200);
        expect(applied.body.data).toMatchObject({ overrideValue: next, originalValue });
      }
    }
  });

  describe('with a second row for the same event', () => {
    const birthFields = fields.filter(({ entityType }) => entityType === 'vital_event');
    const values = { typed: '4 Apr 1904', used: '5 May 1905' };
    let providerId: string;
    let localId: string;

    beforeEach(async () => {
      providerId = String(await localOverrideService.getVitalEventId(personId, 'birth'));
      localId = (await postgresService.queryOne<{ id: string }>(
        `INSERT INTO vital_event (person_id, event_type, source) VALUES (@personId, 'birth', 'local') RETURNING id::text`,
        { personId },
      ))!.id;
    });

    const addOverride = (id: string, eventId: string, fieldName: string, value: string, updatedAt: string) =>
      postgresService.run(
        `INSERT INTO local_override (override_id, entity_type, entity_id, field_name, original_value, override_value, updated_at)
         VALUES (@id, 'vital_event', @eventId, @fieldName, 'First original', @value, @updatedAt)`,
        { id, eventId, fieldName, value, updatedAt },
      );
    const getEventOverrides = async () =>
      (await request(app).get(`${personPath()}/overrides`).expect(200)).body.data.eventOverrides;
    const getBirth = async () => (await request(app).get(personPath()).expect(200)).body.data.birth;

    it.each(birthFields)('reverts $fieldName on every row, including the legacy $legacy spelling', async ({ field, fieldName, legacy }) => {
      await addOverride('edit', localId, fieldName, 'Edited', '2020-01-03');
      await addOverride('duplicate', providerId, fieldName, 'Older edit', '2020-01-02');
      await addOverride('legacy', localId, legacy, 'Oldest edit', '2020-01-01');
      const other = birthFields.find(candidate => candidate.field !== field)!;
      await addOverride('unrelated', localId, other.fieldName, 'Keep me', '2020-01-01');

      const revert = () => request(app).delete(`${personPath()}/override`)
        .send({ entityType: 'vital_event', fieldName }).expect(200);
      expect((await revert()).body.data).toEqual({ removed: true });

      expect(await getEventOverrides()).toMatchObject([{ fieldName: other.fieldName, overrideValue: 'Keep me' }]);
      expect((await getBirth())[legacy]).toBe(original[field]);
      expect((await revert()).body.data).toEqual({ removed: false });
    });

    it.each([
      { route: 'override', body: { entityType: 'vital_event', fieldName: 'birth_date', value: values.typed, originalValue: original.birthDate }, expected: values.typed },
      { route: 'use-field', body: { fieldName: 'birthDate', provider: 'ancestry', value: values.used }, expected: values.used },
    ])('updates the edit in place through $route', async ({ route, body, expected }) => {
      await addOverride('edit', localId, 'birth_date', 'Edited', '2020-01-01');

      await request(app).put(`${personPath()}/${route}`).send(body).expect(200);

      expect(await getEventOverrides()).toMatchObject([
        { overrideId: 'edit', entityId: localId, overrideValue: expected, originalValue: 'First original' },
      ]);
      expect((await getBirth()).date).toBe(expected);
    });

    it('updates and lists the newest of two competing edits first', async () => {
      await addOverride('stale', providerId, 'birth_date', 'Stale', '2020-01-01');
      await addOverride('current', localId, 'birth_date', 'Current', '2020-01-02');
      expect((await getEventOverrides()).map((row: { overrideId: string }) => row.overrideId)).toEqual(['current', 'stale']);

      await request(app).put(`${personPath()}/override`)
        .send({ entityType: 'vital_event', fieldName: 'birth_date', value: values.typed }).expect(200);

      expect(await getEventOverrides()).toMatchObject([
        { overrideId: 'current', overrideValue: values.typed },
        { overrideId: 'stale', overrideValue: 'Stale' },
      ]);
      expect((await getBirth()).date).toBe(values.typed);
    });

    it('chooses the most confident row, then the oldest, when nothing is edited', async () => {
      expect(String(await localOverrideService.getVitalEventId(personId, 'birth'))).toBe(providerId);
      await postgresService.run('UPDATE vital_event SET confidence = 0.5 WHERE id = @providerId', { providerId });
      expect(String(await localOverrideService.getVitalEventId(personId, 'birth'))).toBe(localId);
    });
  });

  it('consolidates existing aliases once, preserving the latest row and its metadata', async () => {
    const birthId = String(await localOverrideService.getVitalEventId(personId, 'birth'));
    const deathId = String(await localOverrideService.ensureVitalEvent(personId, 'death'));
    await postgresService.run(
      `INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value, updated_at, source, reason)
       VALUES
       ('old-name', 'person', @personId, 'display_name', @typedName, '2020-01-01', 'local', NULL),
       ('new-name', 'person', @personId, 'name', @usedName, '2020-01-02', 'ancestry', 'Applied from Ancestry'),
       ('old-date', 'vital_event', @birthId, 'date', @usedDate, '2020-01-01', 'ancestry', NULL),
       ('new-date', 'vital_event', @birthId, 'birth_date', @typedDate, '2020-01-02', 'local', NULL),
       ('a-place', 'vital_event', @birthId, 'birth_place', @typedPlace, '2020-01-02', 'local', NULL),
       ('z-place', 'vital_event', @birthId, 'place', @usedPlace, '2020-01-02', 'ancestry', NULL),
       ('death-place', 'vital_event', @deathId, 'place', 'Oxford', '2020-01-02', 'ancestry', NULL)`,
      {
        personId, birthId, deathId,
        typedName: typed.name, usedName: used.name, typedDate: typed.birthDate, usedDate: used.birthDate,
        typedPlace: typed.birthPlace, usedPlace: used.birthPlace,
      },
    );

    // Legacy overrides can also appear after migration when local data is imported.
    const expected = { name: used.name, birthDate: typed.birthDate, birthPlace: used.birthPlace };
    await expectCurrentValues(expected);

    const migrationSql = await readFile(join(POSTGRES_MIGRATIONS_DIR, '006_canonicalize_person_overrides.sql'), 'utf8');
    const getRows = () => postgresService.queryAll('SELECT * FROM local_override ORDER BY override_id');
    const before = await getRows();
    const winners = [
      { id: 'death-place', field: 'death_place' },
      { id: 'new-date', field: 'birth_date' },
      { id: 'new-name', field: 'display_name' },
      { id: 'z-place', field: 'birth_place' },
    ].map(({ id, field }) => ({ ...before.find(row => row.override_id === id), field_name: field }));

    await postgresService.transaction(tx => tx.run(migrationSql));
    expect(await getRows()).toEqual(winners);
    await expectCurrentValues(expected);

    await postgresService.transaction(tx => tx.run(migrationSql));
    expect(await getRows()).toEqual(winners);
  });
});
