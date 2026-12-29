import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.js';
import { createAuditorService } from '../../../server/src/services/auditor-agent.service.js';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;

describePostgres('PostgreSQL checked-out connection loss', () => {
  const schema = `sparsetree_loss_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const url = new URL(connectionString!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    store = createPostgresService({ connectionString: url.toString() });
    await store.initDb();
  });

  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  it('rejects a transaction and recovers after its backend is terminated', async () => {
    let original: unknown;
    const transaction = store.transaction(async tx => {
      const { pid } = (await tx.queryOne<{ pid: number }>('SELECT pg_backend_pid() AS pid'))!;
      expect((await admin.query('SELECT pg_terminate_backend($1) AS terminated', [pid])).rows[0].terminated).toBe(true);
      try { await tx.run('SELECT pg_sleep(0.1)'); } catch (error) { original = error; throw error; }
    });
    const failure = await transaction.catch(error => error);
    expect(original).toBeInstanceOf(Error);
    expect(failure).toBe(original);
    expect(await store.queryOne('SELECT 1 AS value')).toEqual({ value: 1 });
  });

  it('ends an audit with an error when its worker connection is terminated', async () => {
    await store.run(`INSERT INTO person (person_id, display_name) VALUES ('root', 'Root');
      INSERT INTO database_info (db_id, root_id) VALUES ('db', 'root');
      INSERT INTO database_membership (db_id, person_id) VALUES ('db', 'root');`);
    const auditor = createAuditorService(store);
    const generator = auditor.runAudit('db', { checksEnabled: [] });
    const started = (await generator.next()).value;
    expect(started).toMatchObject({ type: 'started' });
    const lock = await admin.query<{ pid: number }>(
      `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted
       AND classid = hashtext($1)::oid AND objid = hashtext('sparsetree:audit:worker')::oid`, [schema],
    );
    expect(lock.rows).toHaveLength(1);
    expect((await admin.query('SELECT pg_terminate_backend($1) AS terminated', [lock.rows[0].pid])).rows[0].terminated).toBe(true);
    const events = [];
    for await (const event of generator) events.push(event);
    expect(events.map(event => event.type)).toContain('error');
    expect(events.map(event => event.type)).not.toContain('completed');
    expect(await auditor.getRun(started!.runId)).toMatchObject({ status: 'error' });
    expect(auditor.isRunning()).toBe(false);
    expect(await store.queryOne('SELECT 1 AS value')).toEqual({ value: 1 });
  });
});
