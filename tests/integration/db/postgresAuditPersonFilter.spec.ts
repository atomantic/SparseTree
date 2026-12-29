import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.js';
import { createAuditorService } from '../../../server/src/services/auditor-agent.service.js';
import { createAuditPersistence } from '../../../server/src/services/audit-persistence.js';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
describePostgres('audit issue person filter', () => {
  const schema = `sparsetree_audit_person_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = createPostgresService({ pool: new Pool({ connectionString, options: `-c search_path=${schema}` }) });
    await store.initDb();
    await store.run(`INSERT INTO audit_run (run_id, db_id, root_person_id, config) VALUES ('run', 'db', 'root', '{}')`);
    await store.run(`INSERT INTO audit_issue (issue_id, run_id, person_id, issue_type, severity, description)
      SELECT 'error-' || i, 'run', 'other', 'test', 'error', 'error' FROM generate_series(1, 501) i`);
    await store.run(`INSERT INTO audit_issue (issue_id, run_id, person_id, issue_type, severity, description)
      VALUES ('low', 'run', 'target', 'test', 'info', 'low severity')`);
  });
  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.end(); }
  });
  it('filters before the 500 issue limit and combines filters', async () => {
    const audit = createAuditPersistence(store);
    expect(await audit.getIssues('db')).toHaveLength(500);
    expect((await audit.getIssues('db', { personId: 'target', status: 'open' })).map(i => i.issueId)).toEqual(['low']);
    expect(await audit.getIssues('db', { personId: 'target', severity: 'error' })).toEqual([]);
  });

  it('counts findings beyond the list limit and scopes applied changes to the tree', async () => {
    const audit = createAuditorService(store);
    await expect(audit.getCounts('db')).resolves.toEqual({ openIssues: 502, acceptedIssues: 0, changes: 0 });

    await store.run(`
      UPDATE audit_issue SET status = 'accepted' WHERE issue_id = 'low';
      INSERT INTO audit_run (run_id, db_id, root_person_id, config)
        VALUES ('other-run', 'other-db', 'other-root', '{}');
      INSERT INTO audit_issue (issue_id, run_id, person_id, issue_type, severity, description, status)
        VALUES ('other-issue', 'other-run', 'other', 'test', 'info', 'other tree', 'accepted');
      INSERT INTO audit_change (change_id, issue_id, person_id, table_name, field)
        VALUES ('change', 'low', 'target', 'person', 'display_name'),
               ('other-change', 'other-issue', 'other', 'person', 'display_name');
    `);

    await expect(audit.getCounts('db')).resolves.toEqual({ openIssues: 501, acceptedIssues: 1, changes: 1 });
    await expect(audit.getCounts('other-db')).resolves.toEqual({ openIssues: 0, acceptedIssues: 1, changes: 1 });
  });
});
