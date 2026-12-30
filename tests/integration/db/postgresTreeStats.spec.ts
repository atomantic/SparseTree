import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import type { PostgresStore } from '../../../server/src/services/postgres-database.ts';
import { getPostgresTreeStats } from '../../../server/src/services/postgres-database-stats.ts';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)('PostgreSQL tree statistics', () => {
  const schema = `sparsetree_stats_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = createPostgresService({ pool: new Pool({ connectionString, options: `-c search_path=${schema}` }) });
    await store.initDb();
    // a-d carry every gender spelling the breakdown folds into "unknown"; e is living.
    await store.run(`
      INSERT INTO person (person_id, display_name, gender, living) VALUES
        ('a', 'Ann Lee', NULL, FALSE), ('b', 'Bo Lee', 'unknown', FALSE), ('c', 'Cy Lee', 'male', FALSE),
        ('d', 'Di Roe', 'female', FALSE), ('e', 'Ed Roe', 'male', TRUE), ('f', 'Solo', 'female', FALSE);
      INSERT INTO database_info (db_id, root_id) VALUES ('tree', 'a'), ('empty', 'a');
      INSERT INTO database_membership (db_id, person_id) SELECT 'tree', person_id FROM person;
      INSERT INTO vital_event (id, person_id, event_type, date_original, date_year, place) VALUES
        (1, 'a', 'birth', '1800', 1800, E'York,\\tWales\\n'),
        (2, 'a', 'death', '1850', 1850, ''),
        (3, 'b', 'birth', '1800', 1800, E'Bath, \\u00a0Wales\\u00a0'),
        (4, 'b', 'death', '1861', 1861, NULL),
        (5, 'c', 'birth', '1900', 1900, 'Wales'),
        (6, 'c', 'death', '2021', 2021, 'Kent'),
        (7, 'd', 'death', '1700', 1700, 'Kent'),
        (8, 'e', 'birth', '1900', 1900, E'Town,\\t\\u00a0'),
        (9, 'e', 'death', '1950', 1950, 'Kent'),
        (10, 'f', 'birth', NULL, NULL, '');
      INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value) VALUES
        ('g', 'person', 'd', 'gender', 'other'),
        ('p', 'vital_event', '5', 'place', 'Cork, Ireland');
    `);
  });

  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  it('derives consolidated statistics from effective facts', async () => {
    const stats = await getPostgresTreeStats(store, 'tree');
    expect(stats.totalPersons).toBe(6);
    // NULL, 'unknown' and 'other' add up instead of overwriting each other.
    expect(stats.gender).toEqual({ male: 2, female: 1, unknown: 3 });
    // Death facts of the living are not counted.
    expect(stats.completeness).toEqual({ hasBirthDate: 4, hasBirthPlace: 4, hasDeathDate: 4, hasDeathPlace: 2, hasPhoto: 0 });
    expect(stats.centuries).toEqual([{ century: 18, count: 2 }, { century: 19, count: 2 }]);
    expect(stats.lifespans).toEqual({
      overall: { avgAge: 53.7, count: 3 },
      byGender: [
        { gender: 'male', avgAge: 50, count: 1 },
        { gender: 'unknown', avgAge: 61, count: 1 },
        { gender: 'unknown', avgAge: 50, count: 1 },
      ],
      byCentury: [{ century: 18, avgAge: 55.5, count: 2 }, { century: 19, avgAge: 50, count: 1 }],
    });
    expect(stats.birthPlaces.map(row => row.place).sort())
      .toEqual(['Bath, \u00a0Wales\u00a0', 'Cork, Ireland', 'Town,\t\u00a0', 'York,\tWales\n']);
    // Tabs, newlines and NBSP trim like String.prototype.trim().
    expect(stats.birthCountries).toEqual([{ country: 'Wales', count: 2 }, { country: 'Ireland', count: 1 }]);
    expect(stats.surnames).toEqual([{ surname: 'Lee', count: 3 }, { surname: 'Roe', count: 2 }]);
  });

  it('returns empty lists and no overall lifespan for an empty tree', async () => {
    expect(await getPostgresTreeStats(store, 'empty')).toEqual({
      totalPersons: 0, gender: { male: 0, female: 0, unknown: 0 },
      completeness: { hasBirthDate: 0, hasBirthPlace: 0, hasDeathDate: 0, hasDeathPlace: 0, hasPhoto: 0 },
      providers: {}, favorites: 0, generations: [], centuries: [], surnames: [],
      lifespans: { overall: null, byGender: [], byCentury: [] },
      birthPlaces: [], birthCountries: [], occupations: [],
    });
  });

  it('runs queries concurrently on at most four connections', async () => {
    let active = 0;
    let peak = 0;
    const track = <T>(query: (sql: string, params?: Record<string, unknown>) => Promise<T>) =>
      async (sql: string, params?: Record<string, unknown>) => {
        peak = Math.max(peak, ++active);
        const result = await query(sql, params);
        active--;
        return result;
      };
    await getPostgresTreeStats(
      { ...store, queryOne: track(store.queryOne), queryAll: track(store.queryAll) } as PostgresStore, 'tree');
    expect(peak).toBe(4);
  });
});
