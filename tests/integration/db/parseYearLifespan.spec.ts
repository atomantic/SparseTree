import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '@fsf/shared';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import json2person from '../../../server/src/lib/familysearch/transformer.js';
import { createPostgresWriter } from '../../../server/src/lib/postgres-writer.ts';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.ts';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const fixturePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../__fixtures__/persons/familysearch/complete.json',
);

describePostgres('keeps year from anonymized day-first dates', () => {
  const schema = `sparsetree_parseyear_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}`, connectionTimeoutMillis: 2000 });
    pool.on('error', () => {});
    store = createPostgresService({ pool });
    await store.initDb();
  });

  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  it('loads anonymized day-first dates into lifespan', async () => {
    const apiResponse = JSON.parse(await readFile(fixturePath, 'utf8'));
    const person = json2person(apiResponse);
    const externalId = apiResponse.persons[0].id as string;
    expect(person?.birth?.date).toBe('12 March 1820');
    expect(person?.death?.date).toBe('8 April 1890');

    const database: Database = { [externalId]: person };
    const rebuilt = await createPostgresWriter(store).rebuildDatabase({
      rootExternalId: externalId,
      database,
    });
    const loaded = await createPostgresDatabase(store).getPerson(rebuilt.databaseId, externalId);

    expect(loaded?.lifespan).toBe('1820-1890');
  });
});
