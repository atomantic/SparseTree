import { readFile } from 'fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  POSTGRES_SCHEMA_PATH,
  createPostgresService,
} from '../../../server/src/db/postgres.service.ts';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;

describePostgres('PostgreSQL schema baseline', () => {
  const schemaName = `sparsetree_test_${process.pid}_${Date.now()}`;
  const quotedSchema = `"${schemaName}"`;
  let pool: Pool;
  let schemaSql: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString, application_name: 'sparsetree-schema-test' });
    await pool.query(`CREATE SCHEMA ${quotedSchema}`);
    const baseline = await readFile(POSTGRES_SCHEMA_PATH, 'utf8');
    schemaSql = `SET search_path TO ${quotedSchema};\n${baseline}`;
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
    await pool.end();
  });

  it('can be applied twice and creates the current derived-store tables', async () => {
    await createPostgresService({ pool, schemaSql }).initDb();
    await createPostgresService({ pool, schemaSql }).initDb();

    const result = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = $1 AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
      [schemaName]
    );

    expect(result.rows.map((row) => row.table_name)).toEqual(expect.arrayContaining([
      'person',
      'external_identity',
      'parent_edge',
      'database_info',
      'database_membership',
      'favorite',
      'local_override',
      'person_search',
      'audit_run',
      'audit_issue',
      'audit_change',
      'migration',
    ]));
  });

  it('repairs only a lone FamilySearch father edge to a female parent', async () => {
    await pool.query(`INSERT INTO person (person_id, display_name, gender) VALUES
      ('female', 'Female Parent', 'female'), ('male', 'Male Parent', 'male'),
      ('unknown', 'Unknown Parent', 'unknown'),
      ('repair', 'Repair', NULL), ('keep-male', 'Keep Male', NULL),
      ('keep-unknown', 'Keep Unknown', NULL), ('keep-manual', 'Keep Manual', NULL),
      ('keep-two', 'Keep Two', NULL), ('keep-mother', 'Keep Mother', NULL)`);
    await pool.query(`INSERT INTO parent_edge (child_id, parent_id, parent_role, source) VALUES
      ('repair', 'female', 'father', 'familysearch'),
      ('keep-male', 'male', 'father', 'familysearch'),
      ('keep-unknown', 'unknown', 'father', 'familysearch'),
      ('keep-manual', 'female', 'father', 'manual'),
      ('keep-two', 'female', 'father', 'familysearch'),
      ('keep-two', 'male', 'parent', 'manual'),
      ('keep-mother', 'female', 'mother', 'familysearch')`);

    const migration = await readFile(new URL('../../../server/src/db/postgres-migrations/008_repair_familysearch_mother_roles.sql', import.meta.url), 'utf8');
    expect((await pool.query(migration)).rowCount).toBe(1);
    expect((await pool.query(migration)).rowCount).toBe(0);
    expect((await pool.query('SELECT child_id, parent_role FROM parent_edge ORDER BY child_id, parent_role')).rows).toEqual([
      { child_id: 'keep-male', parent_role: 'father' },
      { child_id: 'keep-manual', parent_role: 'father' },
      { child_id: 'keep-mother', parent_role: 'mother' },
      { child_id: 'keep-two', parent_role: 'father' },
      { child_id: 'keep-two', parent_role: 'parent' },
      { child_id: 'keep-unknown', parent_role: 'father' },
      { child_id: 'repair', parent_role: 'mother' },
    ]);
  });

  it('touches each affected database once per membership statement and only those databases', async () => {
    await pool.query(`INSERT INTO person (person_id, display_name) VALUES ('touch-a', 'A'), ('touch-b', 'B'),
      ('touch-1', 'One'), ('touch-2', 'Two'), ('touch-3', 'Three'), ('touch-4', 'Four')`);
    await pool.query(`INSERT INTO database_info (db_id, root_id, updated_at) VALUES
      ('touch-db-a', 'touch-a', '2001-01-01T00:00:00Z'), ('touch-db-b', 'touch-b', '2001-01-01T00:00:00Z')`);
    await pool.query(`INSERT INTO database_membership (db_id, person_id) VALUES
      ('touch-db-a', 'touch-1'), ('touch-db-a', 'touch-2'), ('touch-db-a', 'touch-3')`);
    const touched = await pool.query<{ db_id: string; updated: boolean }>(
      `SELECT db_id, updated_at > '2001-01-01T00:00:00Z'::timestamptz AS updated
       FROM database_info WHERE db_id LIKE 'touch-db-%' ORDER BY db_id`,
    );
    expect(touched.rows).toEqual([{ db_id: 'touch-db-a', updated: true }, { db_id: 'touch-db-b', updated: false }]);
  });

  it('defines the membership touch trigger as a statement-level trigger', async () => {
    const trigger = await pool.query<{ row_level: number }>(
      `SELECT tgtype & 1 AS row_level FROM pg_trigger
       WHERE tgname = 'trg_database_membership_insert' AND tgrelid = 'database_membership'::regclass`,
    );
    expect(trigger.rows).toEqual([{ row_level: 0 }]);
  });

  it('uses PostgreSQL-native booleans, timestamps, JSON, and indexed tsvectors', async () => {
    const columns = await pool.query<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT table_name, column_name, data_type
       FROM information_schema.columns
       WHERE table_schema = $1
         AND (table_name, column_name) IN (
           ('person', 'living'),
           ('person', 'created_at'),
           ('favorite', 'tags'),
           ('audit_run', 'config'),
           ('person_search', 'search_document')
         )`,
      [schemaName]
    );

    expect(columns.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ table_name: 'person', column_name: 'living', data_type: 'boolean' }),
      expect.objectContaining({ table_name: 'person', column_name: 'created_at', data_type: 'timestamp with time zone' }),
      expect.objectContaining({ table_name: 'favorite', column_name: 'tags', data_type: 'jsonb' }),
      expect.objectContaining({ table_name: 'audit_run', column_name: 'config', data_type: 'jsonb' }),
      expect.objectContaining({ table_name: 'person_search', column_name: 'search_document', data_type: 'tsvector' }),
    ]));

    const searchIndex = await pool.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
       WHERE schemaname = $1 AND indexname = 'idx_person_search_document'`,
      [schemaName]
    );
    expect(searchIndex.rows[0]?.indexdef).toContain('USING gin');
  });
});
