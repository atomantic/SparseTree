import { readFile } from 'node:fs/promises';
import { createServerApp, jsonBody, type Request, type Response, type NextFunction } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditProgress, ProviderCache } from '@fsf/shared';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { createAuditPersistence } from '../../../server/src/services/audit-persistence.ts';
import { createAuditorService } from '../../../server/src/services/auditor-agent.service.ts';
import { createAuditorRouter } from '../../../server/src/routes/auditor.routes.ts';
import { getCachedProviderData } from '../../../server/src/utils/providerCache.ts';

vi.mock('../../../server/src/utils/providerCache.ts', { spy: true });

const readProviderCache = vi.mocked(getCachedProviderData);


const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;

describePostgres('PostgreSQL auditor persistence and lifecycle', () => {
  const schemaName = `sparsetree_auditor_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let auditor: ReturnType<typeof createAuditorService>;
  const generators: AsyncGenerator<AuditProgress>[] = [];
  const walk = (...args: Parameters<typeof auditor.runAudit>) => {
    const generator = auditor.runAudit(...args);
    generators.push(generator);
    return generator;
  };
  const drain = async (generator: AsyncGenerator<AuditProgress>) => {
    const events: AuditProgress[] = [];
    for await (const event of generator) events.push(event);
    return events;
  };

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schemaName}"`);
    store = createPostgresService({ pool: new Pool({ connectionString, options: `-c search_path=${schemaName}` }) });
    await store.initDb();
  });
  beforeEach(async () => {
    readProviderCache.mockReset().mockReturnValue(null);
    auditor = createAuditorService(store);
    await store.run('TRUNCATE audit_run, person, database_info CASCADE');
    await store.run(`
      INSERT INTO person (person_id, display_name) VALUES
        ('root', 'Root'), ('father', 'Father'), ('mother', 'Mother'), ('grandfather', 'Grandfather');
      INSERT INTO external_identity (person_id, source, external_id) VALUES
        ('root', 'familysearch', 'AUDIT-TEST-ROOT'), ('root', 'ancestry', 'AUDIT-TEST-ANCESTRY'),
        ('father', 'familysearch', 'AUDIT-TEST-FATHER'), ('mother', 'familysearch', 'AUDIT-TEST-MOTHER'),
        ('grandfather', 'familysearch', 'AUDIT-TEST-GRANDFATHER');
      INSERT INTO database_info (db_id, root_id) VALUES ('db', 'root');
      INSERT INTO database_membership (db_id, person_id) SELECT 'db', person_id FROM person;
      INSERT INTO parent_edge (child_id, parent_id, parent_role) VALUES
        ('root', 'father', 'father'), ('root', 'mother', 'mother'), ('father', 'grandfather', 'father');
      INSERT INTO vital_event (person_id, event_type, date_year, source) VALUES
        ('root', 'birth', 1900, 'familysearch'), ('root', 'death', 1800, 'familysearch');
    `);
  });
  afterEach(async () => {
    for (const generator of generators.splice(0)) await generator.return(undefined);
  });
  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await admin.end();
    }
  });

  it('persists path issues, JSON config, timestamps and numeric summary/overlay counts', async () => {
    const result = await auditor.auditPath('AUDIT-TEST-ROOT', ['root', 'father']);
    const run = await auditor.getRun(result.runId);
    expect(run).toMatchObject({ status: 'completed', dbId: 'db', personsChecked: 2, issuesFound: 2 });
    expect(run?.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(run?.config.checksEnabled).toContain('impossible_date');
    const issues = await auditor.getIssues('root');
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatchObject({ severity: 'error', issueType: 'impossible_date', personName: 'Root' });
    expect(await auditor.getRunSummary(result.runId)).toMatchObject({
      issuesByType: { impossible_date: 1, missing_gender: 1 }, issuesBySeverity: { error: 1, info: 1 }, issuesByStatus: { open: 2 },
    });
    expect(await auditor.getIssueOverlay('root')).toEqual({
      issues: {
        root: { count: 1, maxSeverity: 'error', types: ['impossible_date'] },
        father: { count: 1, maxSeverity: 'info', types: ['missing_gender'] },
      }, auditedPersonIds: ['root', 'father'],
    });
  });

  it('remembers rejected and dismissed findings and reports a changed finding again', async () => {
    await store.run("UPDATE vital_event SET date_year = 2030 WHERE person_id = 'root' AND event_type = 'death'");
    const checksEnabled = ['impossible_date', 'missing_gender'] as const;
    const config = { checksEnabled: [...checksEnabled] };
    const first = await drain(walk('db', config));
    expect(first.at(-1)).toMatchObject({ type: 'completed', issuesFound: 4 });

    const findings = await auditor.getIssues('db', { status: 'open' });
    const rejected = findings.find(issue => issue.personId === 'father')!;
    const dismissed = findings.find(issue => issue.issueType === 'impossible_date')!;
    expect(rejected.suggestedValue).toBe('male');
    expect(dismissed.suggestedValue).toBeNull();
    expect(await auditor.rejectIssue(rejected.issueId)).toEqual({ success: true });
    expect(await auditor.acceptIssue(dismissed.issueId)).toEqual({ success: true });

    const second = await drain(walk('db', config));
    expect(second.at(-1)).toMatchObject({ type: 'completed', personsChecked: 4, issuesFound: 0 });
    expect((await auditor.getIssues('db', { status: 'open' })).map(issue => issue.personId).sort())
      .toEqual(['grandfather', 'mother']);
    expect(await auditor.getIssue(rejected.issueId)).toMatchObject({ status: 'rejected' });
    expect(await auditor.getIssue(dismissed.issueId)).toMatchObject({ status: 'accepted' });

    await store.run("UPDATE vital_event SET date_year = 2040 WHERE person_id = 'root' AND event_type = 'death'");
    const third = await drain(walk('db', config));
    expect(third.at(-1)).toMatchObject({ type: 'completed', issuesFound: 1 });
    expect(await auditor.getIssues('db', { status: 'open', type: 'impossible_date' })).toEqual([
      expect.objectContaining({ personId: 'root', description: expect.stringContaining('140 years') }),
    ]);
  });

  it('keeps one open copy across tree and path workers while recording new findings for a different tree', async () => {
    const first = await drain(walk('AUDIT-TEST-ROOT'));
    const original = await auditor.getIssues('db', { status: 'open' });
    const second = await drain(walk('root'));
    expect(first.at(-1)).toMatchObject({ type: 'completed', issuesFound: 4 });
    expect(second.at(-1)).toMatchObject({ type: 'completed', personsChecked: 4, issuesFound: 0 });

    const path = await createAuditorService(store).auditPath('db', ['root', 'father', 'mother', 'grandfather']);
    expect(path).toMatchObject({ issues: [], personsChecked: 4 });
    expect(await auditor.getRun(path.runId)).toMatchObject({ status: 'completed', issuesFound: 0 });
    expect(await auditor.getIssues('db', { status: 'open' })).toEqual(original);
    expect(Object.values((await auditor.getIssueOverlay('db')).issues).map(issue => issue.count)).toEqual([1, 1, 1, 1]);

    await store.run("INSERT INTO database_info (db_id, root_id) VALUES ('another-tree', 'father')");
    const other = await auditor.auditPath('another-tree', ['father']);
    expect(other.issues).toEqual([expect.objectContaining({ personId: 'father', issueType: 'missing_gender' })]);
    expect(await auditor.getRun(other.runId)).toMatchObject({ dbId: 'another-tree', issuesFound: 1 });
  });

  it('reports a matching finding after an accepted fix if the problem returns', async () => {
    const { issues: [original] } = await auditor.auditPath('db', ['father'], ['missing_gender']);
    expect(await auditor.acceptIssue(original.issueId)).toEqual({ success: true });
    expect((await auditor.auditPath('db', ['father'], ['missing_gender'])).issues).toEqual([]);

    await store.run("UPDATE person SET gender = NULL WHERE person_id = 'father'");
    const repeated = await auditor.auditPath('db', ['father'], ['missing_gender']);
    expect(repeated.issues).toEqual([
      expect.objectContaining({ personId: original.personId, description: original.description, status: 'open' }),
    ]);
    expect(await auditor.getIssue(original.issueId)).toMatchObject({ status: 'accepted', suggestedValue: 'male' });
    expect(await auditor.getChanges('db')).toEqual([expect.objectContaining({ issueId: original.issueId })]);
  });

  it('migrates older duplicates without deleting decisions, applied fixes, or other trees’ findings', async () => {
    const migration = await readFile(new URL('../../../server/src/db/postgres-migrations/005_deduplicate_audit_issues.sql', import.meta.url), 'utf8');
    await store.run(`
      DROP INDEX idx_audit_issue_repeat_lookup;
      INSERT INTO audit_run (run_id, db_id, root_person_id, config) VALUES
        ('old', 'db', 'root', '{}'), ('new', 'db', 'root', '{}'), ('other', 'other-tree', 'root', '{}');
      INSERT INTO audit_issue (issue_id, run_id, person_id, issue_type, severity, description, suggested_value, status, created_at)
      SELECT issue_id, run_id, 'root', 'impossible_date', 'error', description, suggested_value, status, created_at::timestamptz
      FROM (VALUES
        ('01-old-open', 'old', 'open finding', NULL, 'open', '2020-01-01'),
        ('02-open-repeat', 'new', 'open finding', NULL, 'open', '2020-01-01'),
        ('03-rejected', 'old', 'rejected finding', 'suggestion', 'rejected', '2020-01-01'),
        ('04-rejected-repeat', 'new', 'rejected finding', NULL, 'open', '2020-01-02'),
        ('05-dismissed', 'old', 'dismissed finding', NULL, 'accepted', '2020-01-01'),
        ('06-dismissed-repeat', 'new', 'dismissed finding', NULL, 'open', '2020-01-02'),
        ('07-fixed', 'old', 'fixed finding', 'suggestion', 'accepted', '2020-01-01'),
        ('08-returned-problem', 'new', 'fixed finding', 'suggestion', 'open', '2020-01-02'),
        ('09-other-tree', 'other', 'rejected finding', NULL, 'open', '2020-01-02'),
        ('10-new-description', 'new', 'changed finding', NULL, 'open', '2020-01-02'),
        ('11-second-decision', 'new', 'rejected finding', NULL, 'accepted', '2020-01-03')
      ) AS legacy(issue_id, run_id, description, suggested_value, status, created_at);
      INSERT INTO audit_change (change_id, issue_id, person_id, table_name, field)
      VALUES ('fix', '07-fixed', 'root', 'person', 'gender');
    `);
    await store.run(migration);

    expect((await store.queryAll<{ issue_id: string }>('SELECT issue_id FROM audit_issue ORDER BY issue_id')).map(row => row.issue_id))
      .toEqual(['01-old-open', '03-rejected', '05-dismissed', '07-fixed', '08-returned-problem', '09-other-tree',
        '10-new-description', '11-second-decision']);
    expect(await auditor.getChanges('db')).toEqual([expect.objectContaining({ changeId: 'fix', issueId: '07-fixed' })]);
  });

  it('warns about a differing cached name and reads each linked cache once for all checks', async () => {
    readProviderCache.mockImplementation((source, externalId) => {
      if (externalId === 'AUDIT-TEST-ROOT') {
        return { persons: [{ display: { name: 'Another Person' } }] } as unknown as ProviderCache;
      }
      return { provider: source, scrapedData: { name: '  RÓOT  ' } } as ProviderCache;
    });

    const { issues } = await auditor.auditPath('db', ['root']);
    expect(issues.filter(issue => issue.issueType === 'name_mismatch')).toEqual([
      expect.objectContaining({
        personId: 'root', severity: 'warning', suggestedSource: 'familysearch',
        description: expect.stringContaining('Another Person'),
      }),
    ]);
    expect(readProviderCache.mock.calls).toHaveLength(2);
    expect(readProviderCache).toHaveBeenCalledWith('familysearch', 'AUDIT-TEST-ROOT');
    expect(readProviderCache).toHaveBeenCalledWith('ancestry', 'AUDIT-TEST-ANCESTRY');
  });

  it('flags cached parent names or IDs only when the person has no local parent edge', async () => {
    readProviderCache.mockImplementation((source, externalId) => {
      if (externalId === 'AUDIT-TEST-GRANDFATHER') {
        return { persons: [{ display: { familiesAsChild: [{ parent2: { resourceId: 'PROVIDER-MOTHER' } }] } }] } as unknown as ProviderCache;
      }
      return {
        provider: source,
        scrapedData: externalId === 'AUDIT-TEST-FATHER' ? {} : { fatherName: 'Provider Father' },
      } as ProviderCache;
    });

    const { issues } = await auditor.auditPath('db', ['root', 'father', 'mother', 'grandfather']);
    expect(issues.filter(issue => issue.issueType === 'missing_parents')).toEqual([
      expect.objectContaining({ personId: 'mother', severity: 'info', suggestedSource: 'familysearch' }),
      expect.objectContaining({ personId: 'grandfather', severity: 'info', suggestedSource: 'familysearch' }),
    ]);
    expect(issues.filter(issue => issue.issueType === 'name_mismatch')).toEqual([]);
  });

  it.each([
    ['parents', `INSERT INTO parent_edge (child_id, parent_id) VALUES
      ('a-twin', 'father'), ('b-twin', 'father'), ('a-twin', 'mother'), ('b-twin', 'mother')`],
    ['a child', `INSERT INTO parent_edge (child_id, parent_id) VALUES ('father', 'a-twin'), ('father', 'b-twin')`],
    ['a spouse', `INSERT INTO spouse_edge (person1_id, person2_id) VALUES ('a-twin', 'father'), ('father', 'b-twin')`],
  ])('flags exactly one pair of near-year namesakes sharing %s', async (_relative, edges) => {
    await store.run(`
      INSERT INTO person (person_id, display_name) VALUES ('a-twin', '  Jóse  Example'), ('b-twin', 'Jose Example');
      INSERT INTO database_membership (db_id, person_id) VALUES ('db', 'a-twin'), ('db', 'b-twin');
      INSERT INTO vital_event (person_id, event_type, date_year) VALUES
        ('a-twin', 'birth', NULL), ('b-twin', 'birth', NULL), ('a-twin', 'birth', 1900), ('b-twin', 'birth', 1901);
      ${edges};
    `);

    const scoped = await auditor.auditPath('db', ['b-twin'], ['duplicate_suspect']);
    expect(scoped.issues).toEqual([expect.objectContaining({
      personId: 'a-twin', severity: 'warning', description: expect.stringContaining('b-twin'),
    })]);

    const { issues, personsChecked } = await auditor.auditPath('db', ['b-twin', 'a-twin', 'a-twin'], ['duplicate_suspect']);
    expect(personsChecked).toBe(2);
    expect(issues).toEqual([]);
  });

  it('keeps duplicate pairs deduplicated across a resumed tree audit', async () => {
    await store.run(`
      UPDATE person SET display_name = 'Sam Example' WHERE person_id IN ('father', 'mother');
      INSERT INTO vital_event (person_id, event_type, date_year) VALUES ('father', 'birth', 1870), ('mother', 'birth', 1870);
    `);
    const generator = walk('db', { batchSize: 1, checksEnabled: ['duplicate_suspect'] });
    const { runId } = (await generator.next()).value!;
    await generator.next(); // Root checked.
    await generator.next(); // Root's generation completed.
    await generator.next(); // Father checked and the shared-child pair persisted.
    expect(await auditor.pauseAudit(runId)).toBe(true);
    expect((await drain(generator)).at(-1)?.type).toBe('paused');

    auditor = createAuditorService(store);
    expect((await drain(walk('db', undefined, runId))).at(-1)).toMatchObject({ type: 'completed', issuesFound: 1 });
    expect(await auditor.getIssues('db', { type: 'duplicate_suspect' })).toEqual([
      expect.objectContaining({ personId: 'father' }),
    ]);
  });

  it('excludes same-named cousins, other trees, distant years, missing years, and different names', async () => {
    await store.run(`
      INSERT INTO person (person_id, display_name) VALUES
        ('a-cousin', 'Sam Example'), ('b-cousin', 'Sam Example'), ('c-outsider', 'Sam Example'),
        ('d-older', 'Sam Example'), ('e-undated', 'Sam Example'), ('f-other', 'Sarah Example');
      INSERT INTO database_info (db_id, root_id) VALUES ('other-tree', 'c-outsider');
      INSERT INTO database_membership (db_id, person_id) VALUES
        ('db', 'a-cousin'), ('db', 'b-cousin'), ('db', 'd-older'), ('db', 'e-undated'), ('db', 'f-other'),
        ('other-tree', 'c-outsider'), ('other-tree', 'a-cousin');
      INSERT INTO parent_edge (child_id, parent_id) VALUES
        ('a-cousin', 'father'), ('b-cousin', 'mother'), ('mother', 'grandfather'),
        ('c-outsider', 'father'), ('d-older', 'father'), ('e-undated', 'father'), ('f-other', 'father');
      INSERT INTO vital_event (person_id, event_type, date_year) VALUES
        ('a-cousin', 'birth', 1900), ('b-cousin', 'birth', 1900), ('c-outsider', 'birth', 1900),
        ('d-older', 'birth', 1898), ('f-other', 'birth', 1900);
    `);

    const { issues } = await auditor.auditPath('db', ['a-cousin', 'b-cousin', 'c-outsider', 'd-older', 'e-undated', 'f-other'],
      ['duplicate_suspect']);
    expect(issues).toEqual([]);
  });

  it('resumes a legacy paused audit across restarts and keeps its historical findings readable', async () => {
    const generator = walk('db', { batchSize: 1, checksEnabled: ['missing_gender'] });
    const started = (await generator.next()).value!;
    await generator.next(); // Root checkpoint includes both parents in the next generation.
    expect(await auditor.pauseAudit(started.runId)).toBe(true);
    const other = createAuditorService(store);
    await expect(other.runAudit('db', undefined, started.runId).next()).rejects.toThrow('already running');
    const paused = await drain(generator);
    expect(paused.at(-1)?.type).toBe('paused');
    await store.run(`
      UPDATE audit_run
      SET config = config || '{"checksEnabled":["missing_gender","unlinked_provider"],"autoAccept":true,"autoAcceptTypes":["unlinked_provider"]}'::jsonb,
          cursor = cursor || '{"childAncestryReachable":["father","mother"]}'::jsonb
      WHERE run_id = @runId;
    `, { runId: started.runId });
    await store.run(`
      INSERT INTO audit_issue (issue_id, run_id, person_id, issue_type, severity, description, suggested_value, status)
      VALUES ('legacy-provider', @runId, 'father', 'unlinked_provider', 'hint', 'Historical finding', 'ancestry', 'auto_applied')
    `, { runId: started.runId });
    const persisted = await auditor.getRun(started.runId);
    expect(persisted?.config).toEqual({ depthLimit: null, batchSize: 1, checksEnabled: ['missing_gender'] });
    expect(persisted?.cursor).toEqual({
      currentGeneration: 0, pendingPersonIds: [], nextGenerationPersonIds: ['father', 'mother'], checkedPersonIds: ['root'],
    });

    // A fresh service has no in-memory tracker or frontier from the old process.
    auditor = createAuditorService(store);
    const resumed = walk('db', undefined, started.runId);
    await resumed.next();
    await resumed.next(); // Father checked, mother pending, grandfather queued.
    expect(await auditor.pauseAudit(started.runId)).toBe(true);
    await drain(resumed);
    expect((await auditor.getRun(started.runId))?.cursor).toMatchObject({
      pendingPersonIds: ['mother'], nextGenerationPersonIds: ['grandfather'], checkedPersonIds: ['root', 'father'],
    });
    auditor = createAuditorService(store);
    expect((await drain(walk('db', undefined, started.runId))).at(-1)).toMatchObject({ type: 'completed', personsChecked: 4 });
    const issues = await auditor.getIssues('db');
    expect(issues.filter(i => i.issueType === 'missing_gender')).toHaveLength(3);
    expect(issues.filter(i => i.issueType === 'unlinked_provider')).toEqual([
      expect.objectContaining({ issueId: 'legacy-provider', status: 'auto_applied' }),
    ]);
    expect((await auditor.getIssueOverlay('db')).auditedPersonIds).toEqual(['root', 'father', 'mother', 'grandfather']);
  });

  it('allows exactly one concurrent start and resume across independent services', async () => {
    const first = walk('db');
    const secondService = createAuditorService(store);
    const second = secondService.runAudit('db');
    generators.push(second);
    const starts = await Promise.allSettled([first.next(), second.next()]);
    expect(starts.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(starts.filter(r => r.status === 'rejected')).toHaveLength(1);
    await expect(createAuditorService(store).auditPath('db', ['root'])).rejects.toThrow('already running');
    const started = starts.find(r => r.status === 'fulfilled')!;
    if (started.status !== 'fulfilled') throw new Error('Missing successful start');
    const runId = started.value.value!.runId;
    await first.return(undefined);
    await second.return(undefined);
    expect((await auditor.getRun(runId))?.status).toBe('paused');

    const resumed = [createAuditorService(store), createAuditorService(store)].map(s => s.runAudit('db', undefined, runId));
    generators.push(...resumed);
    const results = await Promise.allSettled(resumed.map(g => g.next()));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);
  });

  it('cancellation wins a competing pause and cannot be overwritten by completion', async () => {
    const generator = walk('db', { batchSize: 1 });
    const { runId } = (await generator.next()).value!;
    await Promise.all([auditor.pauseAudit(runId), auditor.cancelAudit(runId)]);
    expect((await drain(generator)).at(-1)?.type).toBe('cancelled');
    expect(await store.queryOne('SELECT status, owner_token, control_request FROM audit_run WHERE run_id = @runId', { runId }))
      .toEqual({ status: 'cancelled', owner_token: null, control_request: null });
    expect(auditor.isRunning()).toBe(false);
    await expect(walk('db', undefined, runId).next()).rejects.toThrow('not paused');

    const lastPerson = walk('db', { batchSize: 1, depthLimit: 0 });
    const id = (await lastPerson.next()).value!.runId;
    await lastPerson.next();
    await auditor.cancelAudit(id);
    expect((await drain(lastPerson)).at(-1)?.type).toBe('cancelled');
  });

  it('cancels a persisted paused run and rejects a resume for another database', async () => {
    const generator = walk('db');
    const { runId } = (await generator.next()).value!;
    await generator.return(undefined);
    await expect(walk('another-db', undefined, runId).next()).rejects.toThrow('not paused');
    expect(await auditor.cancelAudit(runId)).toBe(true);
    expect((await auditor.getRun(runId))?.status).toBe('cancelled');
    expect(await auditor.pauseAudit(runId)).toBe(false);
  });

  it('recovers an interrupted process only after PostgreSQL releases its worker lease', async () => {
    const generator = walk('db', { batchSize: 1 });
    const { runId } = (await generator.next()).value!;
    await generator.next();
    await generator.return(undefined);
    // Simulate a crash: checkpoint durable, ownership row left behind, session gone.
    await store.run("UPDATE audit_run SET status = 'running', owner_token = 'dead-process' WHERE run_id = @runId", { runId });
    auditor = createAuditorService(store);
    const events = await drain(walk('db', undefined, runId));
    expect(events[0]).toMatchObject({ type: 'started', personsChecked: 1 });
    expect(events.at(-1)).toMatchObject({ type: 'completed', personsChecked: 4 });
    expect(await store.queryOne('SELECT owner_token FROM audit_run WHERE run_id = @runId', { runId })).toEqual({ owner_token: null });
  });

  it.each(['paused', 'cancelled'] as const)('recovers an interrupted audit as %s at startup', async status => {
    const generator = walk('db', { batchSize: 1 });
    const { runId } = (await generator.next()).value!;
    await generator.next();

    const before = await auditor.getRun(runId);
    const { recoverAtStartup } = createAuditPersistence(store);
    await recoverAtStartup();
    expect(await auditor.getRun(runId)).toEqual(before);

    if (status === 'cancelled') await auditor.cancelAudit(runId);
    await generator.return(undefined);
    // Simulate the durable row left by a crash after the session lock is gone.
    await store.run(`UPDATE audit_run SET status = 'running', owner_token = 'dead-process',
      control_request = @request, paused_at = NULL, completed_at = NULL WHERE run_id = @runId`,
    { runId, request: status === 'cancelled' ? status : null });

    await recoverAtStartup();
    expect(await auditor.getRun(runId)).toMatchObject({
      status, cursor: before?.cursor, personsChecked: 1,
      completedAt: status === 'cancelled' ? expect.any(String) : null,
    });
    expect(await store.queryOne('SELECT owner_token, control_request FROM audit_run WHERE run_id = @runId', { runId }))
      .toEqual({ owner_token: null, control_request: null });

    if (status === 'paused') {
      const events = await drain(walk('db', undefined, runId));
      expect(events[0]).toMatchObject({ runId, type: 'started', personsChecked: 1 });
      expect(events.at(-1)).toMatchObject({ runId, type: 'completed', personsChecked: 4 });
    }
  });

  it('serializes accept/reject, preserves live fix counters, and undoes one applied change', async () => {
    const generator = walk('db', { batchSize: 1 });
    const { runId } = (await generator.next()).value!;
    while (!(await auditor.getIssues('db', { type: 'missing_gender' })).length) await generator.next();
    const issue = (await auditor.getIssues('db', { type: 'missing_gender' }))[0];
    const results = await Promise.all([auditor.acceptIssue(issue.issueId), auditor.acceptIssue(issue.issueId)]);
    expect(results.filter(r => r.success)).toHaveLength(1);
    expect((await auditor.rejectIssue(issue.issueId)).success).toBe(false);
    expect((await drain(generator)).at(-1)?.fixesApplied).toBe(1);
    const changes = await auditor.getChanges('db');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ oldValue: null, newValue: 'male' });
    expect(changes[0].appliedAt).toMatch(/^\d{4}-/);
    const undo = await Promise.all([auditor.undoChange(changes[0].changeId), auditor.undoChange(changes[0].changeId)]);
    expect(undo.filter(r => r.success)).toHaveLength(1);
    expect((await auditor.getRun(runId))?.fixesApplied).toBe(0);
    expect((await auditor.getIssue(issue.issueId))?.status).toBe('open');
    expect(await store.queryOne('SELECT gender FROM person WHERE person_id = @id', { id: issue.personId })).toEqual({ gender: null });
  });

  it('keeps bulk successes/error counts and rejects stale or unsupported undo targets', async () => {
    await auditor.auditPath('db', ['father', 'mother']);
    const issues = await auditor.getIssues('db');
    const accepted = await auditor.bulkAcceptIssues([...issues.map(i => i.issueId), 'missing']);
    expect(accepted.accepted).toBe(2);
    expect(accepted.errors).toEqual(['missing: Issue not found']);
    const changes = await auditor.getChanges('db');
    await store.run("UPDATE person SET gender = 'unknown' WHERE person_id = @id", { id: changes[0].personId });
    expect(await auditor.undoChange(changes[0].changeId)).toMatchObject({ success: false, error: 'Person value has changed since this fix' });
    await store.run("UPDATE audit_change SET field = 'unauthorized' WHERE change_id = @id", { id: changes[0].changeId });
    expect(await auditor.undoChange(changes[0].changeId)).toMatchObject({ success: false, error: 'Unsupported undo target: person.unauthorized' });
    await auditor.undoChange(changes[1].changeId);
    expect(await auditor.bulkRejectIssues(issues.map(i => i.issueId))).toMatchObject({ rejected: 1 });
  });

  it('rolls back a failed bulk mutation including earlier persons, issues, changes and counters', async () => {
    const { runId } = await auditor.auditPath('db', ['father', 'mother']);
    const issues = await auditor.getIssues('db');
    await store.run(`CREATE FUNCTION fail_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.person_id = 'mother' THEN RAISE EXCEPTION 'test rollback'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fail_audit_change BEFORE INSERT ON audit_change FOR EACH ROW EXECUTE FUNCTION fail_audit_change()`);
    try {
      await expect(auditor.bulkAcceptIssues(issues.map(i => i.issueId))).rejects.toThrow('test rollback');
      expect((await auditor.getRun(runId))?.fixesApplied).toBe(0);
      expect((await auditor.getIssues('db')).every(i => i.status === 'open')).toBe(true);
      expect(await auditor.getChanges('db')).toEqual([]);
      expect(await store.queryAll("SELECT gender FROM person WHERE person_id IN ('father', 'mother')")).toEqual([{ gender: null }, { gender: null }]);
    } finally {
      await store.run('DROP TRIGGER fail_audit_change ON audit_change; DROP FUNCTION fail_audit_change()');
    }
  });

  it('rolls back a failed checkpoint and releases both persisted and local ownership', async () => {
    await store.run(`CREATE FUNCTION fail_audit_issue() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'checkpoint rollback'; END $$;
      CREATE TRIGGER fail_audit_issue BEFORE INSERT ON audit_issue FOR EACH ROW EXECUTE FUNCTION fail_audit_issue()`);
    try {
      const events = await drain(walk('db'));
      expect(events.at(-1)).toMatchObject({ type: 'error', message: 'checkpoint rollback' });
      expect(await auditor.getRun(events[0].runId)).toMatchObject({
        status: 'error', personsChecked: 0, issuesFound: 0, cursor: { pendingPersonIds: ['root'], checkedPersonIds: [] },
      });
      expect(await auditor.getIssues('db')).toEqual([]);
      expect(auditor.isRunning()).toBe(false);
    } finally {
      await store.run('DROP TRIGGER fail_audit_issue ON audit_issue; DROP FUNCTION fail_audit_issue()');
    }
  });

  it('serves resolved REST payloads and streams lifecycle events through the production router', async () => {
    const app = createServerApp();
    app.use(jsonBody());
    app.use('/api/audit', createAuditorRouter(auditor));
    app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
      res.status(500).json({ success: false, error: error.message });
    });
    const path = await request(app).post('/api/audit/db/path-audit').send({ personIds: ['root', 'father'] });
    expect(path.status).toBe(200);
    expect(path.body.data.issues).toHaveLength(2);
    const runs = await request(app).get('/api/audit/db/runs');
    expect(runs.body.data[0]).toMatchObject({ runId: path.body.data.runId, status: 'completed' });
    const issues = await request(app).get('/api/audit/db/issues?type=missing_gender');
    expect(issues.body.data).toHaveLength(1);
    expect((await request(app).post(`/api/audit/db/issues/${issues.body.data[0].issueId}/accept`)).body.success).toBe(true);
    const changes = await request(app).get('/api/audit/db/changes');
    expect(changes.body.data).toHaveLength(1);

    const generator = walk('db');
    const { runId } = (await generator.next()).value!;
    expect((await request(app).post('/api/audit/db/start').send({})).status).toBe(409);
    const stream = request(app).get('/api/audit/db/events');
    const streamResult = stream.then(response => response);
    // Wait for the production route to attach its listener before publishing.
    while (auditor.eventBus.listenerCount('progress') === 0) await new Promise(resolve => setTimeout(resolve, 5));
    expect((await request(app).post(`/api/audit/db/${runId}/pause`)).status).toBe(200);
    for (const event of await drain(generator)) auditor.eventBus.emit('progress', event);
    const response = await streamResult;
    expect(response.text).toContain('"type":"paused"');
    expect(auditor.eventBus.listenerCount('progress')).toBe(0);
  });
});
